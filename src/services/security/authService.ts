/**
 * Unified Authentication Service (TGLA-047, TGLA-059, TGLA-060 & Epic 20).
 *
 * Implements:
 *   - LocalAuthProvider (E2EE local mode, single-vault direct unlock, PBKDF2/HKDF dual-key unlock, lockout protection).
 *   - SupabaseAuthProvider (E2EE cloud mode, GoTrue Auth, Google OAuth PKCE 0-password, automated encrypted vault sync).
 *   - Multi-slot KEK/DEK lifecycle with 256-bit emergency recovery key.
 *   - 2FA/TOTP step-up verification and anti-bot hardening.
 *   - Factory keyed strictly on VITE_DEPLOYMENT_MODE & Supabase configuration.
 */

import { getDeploymentMode } from '../../config/deployment';
import { User } from '../../types/domain';
import { isErr } from '../../types/result';
import { db, delay } from '../db';
import { userRepository } from '../repositories';
import { AuthResult, AuthSession, SignUpOptions, EmailTokenHashType, IAuthProvider, PendingSignup, SecondFactorMethod, StepUpProof, VerifyTokenHashResult } from './authTypes';
import { evaluatePassword } from './passwordValidator';
import { vaultService } from './vaultService';
import { totpService } from './totpService';
import { passkeyService } from './passkeyService';
import { deviceRecognitionService, type KnownDevice } from './deviceRecognitionService';
import { auditLogService } from './auditLogService';
import { ExistingVaultError } from './vaultTypes';
import { appStorage } from '../storage/appStorage';
import { PUBLIC_LANG_STORAGE_KEY, PUBLIC_THEME_STORAGE_KEY, VAULT_HEADER_KEY } from '../storage/storageKeys';
import { getLocalVaultProvider, getSyncedStorageProvider, requireLocalPersistence } from '../storage/storageFactory';
import { purgeLocalAccountFootprint } from '../storage/accountErasure';
import { googleOidcService, GoogleCallbackResult, GoogleCeremonyIntent, readIdTokenEmail } from './googleOidcService';
import { googleDriveVaultKeyService } from './googleDriveVaultKeyService';
import {
    isSupabaseConfigured,
    SupabaseAuthSession,
    supabaseClient,
    consumeInitialOAuthHash,
    getSessionAssurance,
    SupabaseRequestError,
    SupabaseUserData,
} from '../supabase/supabaseClient';

function getInitialAuthPreferences(): NonNullable<User['preferences']> {
    const storedTheme = appStorage.getItem(PUBLIC_THEME_STORAGE_KEY);
    const domTheme = typeof document !== 'undefined' ? document.documentElement.getAttribute('data-theme') : null;
    // Light unless a dark theme was chosen (stored, or already applied to the page)
    const validTheme = storedTheme === 'light' || storedTheme === 'dark' || storedTheme === 'night'
        ? storedTheme
        : (domTheme === 'dark' || domTheme === 'night' ? domTheme : 'light');

    const storedLang = appStorage.getItem(PUBLIC_LANG_STORAGE_KEY);
    const validLang = storedLang === 'fr' || storedLang === 'en'
        ? storedLang
        : (typeof document !== 'undefined' && document.documentElement.lang?.toLowerCase().startsWith('fr') ? 'fr' : 'en');

    const currency = validLang === 'fr' ? 'EUR' : 'USD';

    return {
        theme: validTheme,
        currency,
        notifications: true,
        language: validLang,
        dateFormat: 'DD/MM/YYYY',
    };
}

const BASE_LOCKOUT_SECONDS = 30;
const LOCAL_EMAIL_UNAVAILABLE = 'Email verification is not available in local mode.';
const SIGN_IN_EXPIRED = 'Your sign-in session expired. Please sign in again.';
const VAULT_UNREACHABLE = 'Your encrypted vault could not be reached. Check your connection and try again.';
const SESSION_REFRESH_MARGIN_MS = 60_000;

/** The password was right but the address is not confirmed yet: the user must enter the emailed code. */
export class EmailNotConfirmedError extends Error {
    constructor() {
        super('Your email address is not verified yet.');
        this.name = 'EmailNotConfirmedError';
    }
}

// Helper to create in-memory session record
function createSessionRecord(userId: string): AuthSession {
    return {
        id: `sess-${crypto.randomUUID()}`,
        userId,
        createdAt: new Date().toISOString(),
        lastSeenAt: new Date().toISOString(),
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'Node/Test',
        deviceLabel: 'Current Device',
    };
}

// ── LOCAL AUTH PROVIDER (Offline-first & Docker single-vault) ─────────────────

export class LocalAuthProvider implements IAuthProvider {
    protected maxAttempts: number;
    private failedAttempts = 0;
    private lockoutUntil: number | null = null;
    protected currentSession: AuthSession | null = null;
    /** User whose vault is open but who still owes their second factor. */
    protected pendingLocalSignIn: User | null = null;

    constructor(maxAttempts = 5) {
        this.maxAttempts = maxAttempts;
    }

    public getFailedAttemptsCount(): number {
        return this.failedAttempts;
    }

    public getLockoutRemainingSeconds(): number {
        if (!this.lockoutUntil) return 0;
        const diff = Math.ceil((this.lockoutUntil - Date.now()) / 1000);
        if (diff <= 0) {
            this.lockoutUntil = null;
            return 0;
        }
        return diff;
    }

    protected checkLockout(): void {
        const remaining = this.getLockoutRemainingSeconds();
        if (remaining > 0) {
            throw new Error(`Account temporarily locked. Please wait ${remaining} seconds.`);
        }
    }

    protected registerFailure(): void {
        this.failedAttempts++;
        // Logged and notified (E27, TGLA-308); while the vault is locked the entry waits for the next unlock
        void auditLogService.record('login_failed', `Failed attempt ${this.failedAttempts}`, 'warning').catch(() => undefined);
        if (this.failedAttempts >= this.maxAttempts) {
            const multiplier = Math.pow(2, this.failedAttempts - this.maxAttempts);
            const lockoutDurationSec = BASE_LOCKOUT_SECONDS * multiplier;
            this.lockoutUntil = Date.now() + lockoutDurationSec * 1000;
            void auditLogService
                .record('lockout_triggered', `Locked for ${lockoutDurationSec} s after ${this.failedAttempts} failed attempts`, 'critical')
                .catch(() => undefined);
        }
    }

    protected resetFailures(): void {
        this.failedAttempts = 0;
        this.lockoutUntil = null;
    }

    /**
     * Whether the vault cached on this device may be discarded without the user's confirmation.
     * In local mode it is the only copy of the user's data.
     */
    protected canDiscardLocalVault(): boolean {
        return false;
    }

    /** Throws unless the device holds no vault, a demo vault, or one the user agreed to replace. */
    protected assertVaultReplaceable(overwriteExisting = false): void {
        if (overwriteExisting || this.canDiscardLocalVault()) return;
        if (vaultService.isInitialized() && !vaultService.isDemoVault()) {
            throw new ExistingVaultError();
        }
    }

    public async selectLocalVaultProfile(vaultId: string): Promise<void> {
        const localProvider = getLocalVaultProvider();
        if (localProvider?.getStatus().mode !== 'server') return;
        if (vaultService.isUnlocked()) {
            await vaultService.lock();
        }
        await localProvider.selectProfile(vaultId);
        vaultService.syncStatus();
        this.pendingLocalSignIn = null;
        this.resetFailures();
    }

    public async setupLocalVault(
        name: string,
        masterPassword: string,
        options?: { overwriteExisting?: boolean }
    ): Promise<AuthResult> {
        await delay(300);

        const validation = evaluatePassword(masterPassword);
        if (!validation.isValid) {
            throw new Error('Password does not meet NIST security requirements (minimum 12 characters, complexity required).');
        }

        const cleanName = name.trim() || 'Local Vault Master';
        const localProvider = getLocalVaultProvider();
        const isServerMultiVault = !this.canDiscardLocalVault() && localProvider?.getStatus().mode === 'server';

        if (isServerMultiVault) {
            if (options?.overwriteExisting) {
                await vaultService.resetVault();
                await localProvider.renameActiveProfile(cleanName);
            } else {
                if (vaultService.isUnlocked()) {
                    await vaultService.lock();
                }
                const created = await localProvider.createProfile(cleanName);
                if (!created) {
                    throw new Error(VAULT_UNREACHABLE);
                }
                vaultService.syncStatus();
            }
        } else {
            this.assertVaultReplaceable(options?.overwriteExisting);
            await vaultService.resetVault();
        }

        const setupRes = await vaultService.setup(masterPassword);
        const recoveryKey = setupRes.recoveryKey;

        const userId = `usr-local-${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 9)}`;
        const localUser: User = {
            id: userId,
            name: cleanName,
            email: 'local@glassfolio.vault',
            avatar: '',
            preferences: getInitialAuthPreferences(),
            xp: 0,
            level: 1,
            authProvider: 'local',
            emailVerified: true,
        };

        await userRepository.saveUser(localUser);
        if (isServerMultiVault) {
            await requireLocalPersistence();
        }
        this.resetFailures();
        const session = createSessionRecord(localUser.id);
        this.currentSession = session;

        await auditLogService.record('auth_login', 'Local master vault initialized successfully');

        return { user: localUser, recoveryKey, session };
    }

    public async unlockLocalVault(masterPassword: string, vaultId?: string): Promise<AuthResult> {
        await delay(250);
        this.checkLockout();

        const localProvider = getLocalVaultProvider();
        if (!this.canDiscardLocalVault() && localProvider?.getStatus().mode === 'server') {
            if (vaultId && vaultId !== localProvider.getStatus().activeVaultId) {
                await this.selectLocalVaultProfile(vaultId);
            } else if (!vaultId && localProvider.getStatus().activeVaultId === 'demo') {
                await this.selectLocalVaultProfile('personal');
            }
        }

        if (!vaultService.isInitialized()) {
            throw new Error('No vault exists on this device yet. Initialize one first.');
        }
        // Always prove the password, even when the vault happens to be open already.
        if (!(await vaultService.verifyPassword(masterPassword))) {
            this.registerFailure();
            throw new Error('Invalid master password.');
        }
        if (!vaultService.isUnlocked()) {
            await vaultService.unlock(masterPassword);
        }
        return this.requireLocalSecondFactor(await this.loadLocalUser(), 'Local vault unlocked');
    }

    /** Local vault profile (created on first unlock of a vault set up without one). */
    protected async loadLocalUser(): Promise<User> {
        const stored = await userRepository.getUser();
        if (stored) {
            const localProvider = getLocalVaultProvider();
            if (!this.canDiscardLocalVault() && localProvider?.getStatus().mode === 'server' && stored.name && !vaultService.isDemoVault()) {
                const activeId = localProvider.getStatus().activeVaultId;
                const activeProfile = localProvider.getStatus().profiles.find(p => p.id === activeId);
                if (activeProfile && activeProfile.name !== stored.name) {
                    void localProvider.renameActiveProfile(stored.name);
                }
            }
            return stored;
        }
        const user: User = {
            id: 'usr-local-default',
            name: 'Local Vault Master',
            email: 'local@glassfolio.vault',
            avatar: '',
            preferences: getInitialAuthPreferences(),
            xp: 0,
            level: 1,
            authProvider: 'local',
            emailVerified: true,
        };
        await userRepository.saveUser(user);
        return user;
    }

    /**
     * Passwordless unlock through a PRF passkey. A passkey with user verification is a strong
     * factor on its own, so no second factor is asked on top of it.
     */
    public async signInWithPasskey(vaultId?: string): Promise<AuthResult> {
        const localProvider = getLocalVaultProvider();
        if (!this.canDiscardLocalVault() && localProvider?.getStatus().mode === 'server') {
            if (vaultId && vaultId !== localProvider.getStatus().activeVaultId) {
                await this.selectLocalVaultProfile(vaultId);
            } else if (!vaultId && localProvider.getStatus().activeVaultId === 'demo') {
                await this.selectLocalVaultProfile('personal');
            }
        }
        if (!vaultService.isInitialized()) {
            throw new Error('No vault exists on this device yet. Initialize one first.');
        }
        await passkeyService.unlockVault();
        await auditLogService.record('passkey_authenticated', 'Vault unlocked with a passkey');
        return this.completeLocalSignIn(await this.loadLocalUser(), 'Local vault unlocked with a passkey');
    }

    /** Second factor with a registered passkey; any other credential is rejected. */
    public async verifySecondFactorWithPasskey(): Promise<AuthResult> {
        const user = this.pendingLocalSignIn;
        if (!user || !vaultService.isUnlocked()) {
            throw new Error(SIGN_IN_EXPIRED);
        }
        const records = await passkeyService.listPasskeys();
        if (records.length === 0) {
            throw new Error('No passkey is registered for this account.');
        }
        await passkeyService.authenticate({ allowCredentials: records.map(record => ({ id: record.id, transports: record.transports })) });
        await auditLogService.record('passkey_authenticated', 'Passkey second factor verified');
        return this.completeLocalSignIn(user, `Login successful for ${user.email}`);
    }

    /**
     * Local second factor. It is checked after the unlock because its secret lives inside the
     * vault; the user stays signed out (and the vault is locked on cancel) until it is verified.
     */
    protected async requireLocalSecondFactor(user: User, auditDetails: string): Promise<AuthResult> {
        const methods: SecondFactorMethod[] = [];
        const localFactors = await totpService.listFactors();
        const totpFactors = localFactors.map(factor => ({ id: factor.id, friendlyName: factor.friendlyName }));
        if (totpFactors.length > 0) methods.push('totp');
        if ((await passkeyService.listPasskeys()).length > 0) methods.push('passkey');
        if (methods.length > 0) {
            this.pendingLocalSignIn = user;
            return {
                user,
                session: createSessionRecord(user.id),
                requiresTwoFactor: true,
                secondFactorMethods: methods,
                ...(totpFactors.length > 0 ? { totpFactors } : {}),
                tempUserId: user.id,
            };
        }
        return this.completeLocalSignIn(user, auditDetails);
    }

    protected async completeLocalSignIn(user: User, auditDetails: string): Promise<AuthResult> {
        this.pendingLocalSignIn = null;
        this.resetFailures();
        const session = createSessionRecord(user.id);
        this.currentSession = session;
        await auditLogService.record('auth_login', auditDetails);
        return { user, session };
    }

    public async signUp(email: string, password: string, name: string): Promise<AuthResult> {
        await delay(300);

        // Strict password policy validation
        const validation = evaluatePassword(password);
        if (!validation.isValid) {
            throw new Error('Password does not meet NIST security requirements (minimum 12 characters, complexity required).');
        }

        // Reset any previous demo remnants so the new account gets a clean, unlocked E2EE vault
        this.assertVaultReplaceable();
        await vaultService.resetVault();

        // Initialize encrypted vault
        const setupRes = await vaultService.setup(password);
        const recoveryKey = setupRes.recoveryKey;

        const userId = `usr-${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
        const newUser: User = {
            id: userId,
            name: name.trim(),
            email: email.trim().toLowerCase(),
            avatar: '',
            preferences: getInitialAuthPreferences(),
            xp: 0,
            level: 1,
            authProvider: 'local',
            emailVerified: true,
        };

        await userRepository.saveUser(newUser);
        this.resetFailures();
        const session = createSessionRecord(newUser.id);
        this.currentSession = session;

        await auditLogService.record('auth_login', `Account created for ${newUser.email}`);

        return {
            user: newUser,
            recoveryKey,
            session,
        };
    }

    public async signIn(email: string, password: string): Promise<AuthResult> {
        await delay(300);
        this.checkLockout();

        const cleanEmail = email.trim().toLowerCase();

        // 1. Demo account handling
        if (cleanEmail === 'demo@glassfolio.com' && password === 'password') {
            // Guard: ensure no Supabase session can ever sync demo data to the cloud
            getSyncedStorageProvider()?.setSupabaseSession(null);
            if (typeof localStorage !== 'undefined') {
                localStorage.removeItem('gf_sb_session');
            }

            // Guard: a real vault is only replaced when it is a disposable cache (cloud).
            // In local server mode, the demo account switches to an isolated 'demo' vault profile.
            const localProvider = getLocalVaultProvider();
            if (!this.canDiscardLocalVault() && localProvider?.getStatus().mode === 'server') {
                await this.selectLocalVaultProfile('demo');
            } else if (vaultService.isInitialized() && !vaultService.isDemoVault()) {
                this.assertVaultReplaceable();
                await vaultService.resetVault();
            }

            try {
                if (!vaultService.isInitialized()) {
                    await vaultService.setup('password', { isDemo: true });
                } else if (!vaultService.isUnlocked()) {
                    await vaultService.unlock('password');
                }
            } catch (err) {
                console.error('[authService] Failed to unlock demo vault', err);
            }

            const existingDemo = await userRepository.getUser();
            const storedTheme = appStorage.getItem(PUBLIC_THEME_STORAGE_KEY) as NonNullable<User['preferences']>['theme'];
            const storedLang = appStorage.getItem(PUBLIC_LANG_STORAGE_KEY) as NonNullable<User['preferences']>['language'];

            const demoUser: User = {
                id: 'demo-123',
                name: 'Thomas Martin',
                email: 'demo@glassfolio.com',
                avatar: '/avatars/demo-user.jpg',
                preferences: {
                    ...getInitialAuthPreferences(),
                    currency: 'EUR',
                    dateFormat: 'DD/MM/YYYY',
                    notifications: true,
                    ...(existingDemo?.preferences || {}),
                    theme: storedTheme || existingDemo?.preferences?.theme || 'light',
                    language: storedLang || existingDemo?.preferences?.language || 'fr',
                    fiscalProfile: {
                        familyStatus: 'married',
                        fiscalShares: 3,
                        taxResidenceCountries: ['FR'],
                        department: '75',
                        taxZone: 'zone_3',
                        otherTaxableIncome: 68000,
                        estimatedTMI: 30,
                        hasOpted2OP: false,
                        lossCarryforwards: {},
                        ...(existingDemo?.preferences?.fiscalProfile || {}),
                    },
                },
                xp: existingDemo?.xp ?? 2150,
                level: existingDemo?.level ?? 5,
                authProvider: 'local',
                emailVerified: true,
            };

            await userRepository.saveUser(demoUser);
            this.resetFailures();
            const session = createSessionRecord(demoUser.id);
            this.currentSession = session;
            return { user: demoUser, session };
        }

        // 2. Custom account handling via encrypted vault
        try {
            if (vaultService.isInitialized() && !vaultService.isUnlocked()) {
                await vaultService.unlock(password);
            } else if (vaultService.isUnlocked() && !(await vaultService.verifyPassword(password))) {
                // An already open vault proves nothing about who is typing: check the password anyway
                throw new Error('Invalid master password.');
            }
            const storedUser = await userRepository.getUser();
            if (storedUser && storedUser.email.toLowerCase() === cleanEmail) {
                return await this.requireLocalSecondFactor(storedUser, `Login successful for ${storedUser.email}`);
            }
        } catch {
            // credentials invalid for vault
        }

        this.registerFailure();
        throw new Error('Invalid email or password.');
    }

    public async verifySecondFactor(tokenOrCode: string, factorId?: string): Promise<AuthResult> {
        this.checkLockout();

        const user = this.pendingLocalSignIn;
        if (!user || !vaultService.isUnlocked()) {
            throw new Error(SIGN_IN_EXPIRED);
        }
        if (!(await totpService.verify(tokenOrCode, factorId))) {
            this.registerFailure();
            throw new Error('Invalid two-factor authentication code or backup code.');
        }

        await auditLogService.record('totp_verified', 'Two-factor authentication challenge passed');
        return this.completeLocalSignIn(user, `Login successful for ${user.email}`);
    }

    public async cancelSecondFactor(): Promise<void> {
        if (!this.pendingLocalSignIn) return;
        this.pendingLocalSignIn = null;
        await vaultService.lock();
    }

    public async changeEmail(currentPassword: string, newEmail: string): Promise<void> {
        this.checkLockout();

        const cleanNewEmail = newEmail.trim().toLowerCase();
        if (!cleanNewEmail.includes('@') || !cleanNewEmail.includes('.')) {
            throw new Error('Please enter a valid email address.');
        }

        const user = await userRepository.getUser();
        if (user?.authProvider === 'google') {
            throw new Error('Email change is disabled for Google OAuth accounts.');
        }

        const isPasswordValid = await vaultService.verifyPassword(currentPassword);
        if (!isPasswordValid) {
            this.registerFailure();
            throw new Error('Invalid current password.');
        }

        if (user) {
            const cleanNewEmail = newEmail.trim().toLowerCase();
            user.email = cleanNewEmail;
            user.pendingEmail = undefined;
            await userRepository.saveUser(user);
            await auditLogService.record('email_change_completed', `Email changed to ${cleanNewEmail}`);
        }
    }

    public async changePassword(oldPassword: string, newPassword: string, options?: { nonce?: string; totpCode?: string; factorId?: string }): Promise<void> {
        this.checkLockout();

        const user = await userRepository.getUser();
        if (user?.authProvider === 'google') {
            throw new Error('Password change is disabled for Google OAuth accounts.');
        }

        const validation = evaluatePassword(newPassword);
        if (!validation.isValid) {
            throw new Error('Password does not meet NIST security requirements (minimum 12 characters, complexity required).');
        }

        // The settings form asks for the code when 2FA is on: it must really be checked
        if (await totpService.isEnabled()) {
            if (!options?.totpCode) throw new Error('Two-factor authentication code is required.');
            if (!(await totpService.verify(options.totpCode, options.factorId))) {
                this.registerFailure();
                throw new Error('Invalid two-factor authentication code or backup code.');
            }
        }

        await vaultService.changePassword(oldPassword, newPassword);
        this.resetFailures();
        await auditLogService.record('password_changed', 'Master password changed and DEK re-wrapped');
    }

    public async recoverPassword(recoveryKey: string, newPassword: string): Promise<{ newRecoveryKey: string }> {
        this.checkLockout();

        const validation = evaluatePassword(newPassword);
        if (!validation.isValid) {
            throw new Error('Password does not meet NIST security requirements (minimum 12 characters, complexity required).');
        }

        const res = await vaultService.recoverPasswordWithRecoveryKey(recoveryKey, newPassword);
        if (isErr(res)) {
            throw new Error(res.error.message);
        }
        this.resetFailures();

        await auditLogService.record('recovery_key_used', 'Emergency recovery key used to unlock vault', 'warning');
        await auditLogService.record('recovery_key_rotated', 'Emergency recovery key rotated automatically', 'info');

        return { newRecoveryKey: res.value.newRecoveryKey };
    }

    public async requestPasswordReset(email: string, _redirectTo?: string, _options?: { captchaToken?: string }): Promise<void> {
        await delay(200);
        // Generic response to prevent account enumeration
        await auditLogService.record('password_reset_requested', `Password reset requested for ${email}`);
    }

    // Local mode has no email channel: verification calls fail instead of pretending to succeed.
    public async resendEmailVerification(_email?: string, _options?: { captchaToken?: string }): Promise<void> {
        throw new Error(LOCAL_EMAIL_UNAVAILABLE);
    }

    public async verifyEmailOtp(_email: string, _token: string): Promise<AuthResult> {
        throw new Error(LOCAL_EMAIL_UNAVAILABLE);
    }

    public async verifyEmailTokenHash(_tokenHash: string, _type: EmailTokenHashType = 'signup'): Promise<VerifyTokenHashResult> {
        throw new Error(LOCAL_EMAIL_UNAVAILABLE);
    }

    public async syncEmailLocale(_locale: string): Promise<void> {
        // Local mode sends no emails: nothing to sync.
    }

    public async signInWithOAuth(provider: 'google' | 'apple'): Promise<never> {
        await delay(400);
        if (provider === 'apple') {
            throw new Error('Apple Sign-In is disabled.');
        }
        throw new Error('Google Login requires Supabase to be configured in .env.local.');
    }

    /** Signing out locks the vault; the profile stays inside it (it is the account in local mode). */
    public async signOut(): Promise<void> {
        this.currentSession = null;
        this.pendingLocalSignIn = null;
        await vaultService.lock();
        const localProvider = getLocalVaultProvider();
        if (!this.canDiscardLocalVault() && localProvider?.getStatus().mode === 'server' && localProvider.getStatus().activeVaultId === 'demo') {
            await localProvider.selectProfile('personal');
            vaultService.syncStatus();
        }
    }

    public async getCurrentUser(): Promise<User | null> {
        return userRepository.getUser();
    }

    /** Local step-up: the vault password, plus the local TOTP or a registered passkey if any. */
    public async reauthenticate(proof: StepUpProof): Promise<void> {
        this.checkLockout();
        if (!proof.password || !(await vaultService.verifyPassword(proof.password))) {
            this.registerFailure();
            throw new Error('Invalid master password.');
        }
        const hasTotp = await totpService.isEnabled();
        const passkeys = await passkeyService.listPasskeys();
        if (proof.usePasskey && passkeys.length > 0) {
            await passkeyService.authenticate({ allowCredentialIds: passkeys.map(record => record.id) });
        } else if (hasTotp) {
            if (!proof.totpCode || !(await totpService.verify(proof.totpCode, proof.factorId))) {
                this.registerFailure();
                throw new Error('Invalid two-factor authentication code or backup code.');
            }
        } else if (passkeys.length > 0) {
            throw new Error('Confirm with one of your passkeys.');
        }
        this.resetFailures();
    }

    public async deleteAccountPermanently(options?: { password?: string; confirmationText?: string }): Promise<void> {
        if (vaultService.isInitialized() && !vaultService.isDemoVault()) {
            if (!options?.password || !(await vaultService.verifyPassword(options.password))) {
                throw new Error('Invalid master password.');
            }
        }

        const localProvider = getLocalVaultProvider();
        const isServerMultiVault = !this.canDiscardLocalVault() && localProvider?.getStatus().mode === 'server';

        await vaultService.resetVault();
        await userRepository.clearUser();
        db.resetToInitialData();
        await this.signOut();
        purgeLocalAccountFootprint();
        if (isServerMultiVault) {
            await localProvider.deleteActiveProfile();
            vaultService.syncStatus();
        }
        await requireLocalPersistence();
    }
}

// ── SUPABASE AUTH PROVIDER (Cloud E2EE Sync) ──────────────────────────────────

export class SupabaseAuthProvider extends LocalAuthProvider implements IAuthProvider {
    private supabaseSession: SupabaseAuthSession | null = null;
    private pendingSignupSession: SupabaseAuthSession | null = null;
    private pendingSignupUser: User | null = null;
    /**
     * Credentials of a sign-up in progress, kept in memory only so the vault can be created with
     * the password once the address is verified (code, link, or a later sign-in).
     */
    private signupDraft: { email: string; password: string; name: string } | null = null;
    /**
     * AAL1 session waiting for its TOTP code. It is never persisted nor used to read the vault,
     * and `complete` (which may hold the password) is dropped once verified or cancelled.
     */
    private pendingMfa: {
        session: SupabaseAuthSession;
        methods: SecondFactorMethod[];
        complete: (session: SupabaseAuthSession) => Promise<AuthResult>;
    } | null = null;
    private refreshTimer: ReturnType<typeof setTimeout> | null = null;

    constructor() {
        super(3); // Enforce 3-attempt lockout for cloud auth
        this.restoreSessionFromStorage();
        if (typeof window !== 'undefined') window.addEventListener('storage', this.onSessionStorage);
        // A restored session can pull, but only writes once the same user has unlocked their vault.
        vaultService.subscribeStatus((status) => {
            if (status === 'unlocked') {
                void this.enableReplicationIfOwner();
            } else {
                getSyncedStorageProvider()?.disableReplication();
            }
        });
    }

    /** The local vault is a cache of the server copy, so it can always be re-pulled. */
    protected override canDiscardLocalVault(): boolean {
        return true;
    }

    private async enableReplicationIfOwner(): Promise<void> {
        const session = this.supabaseSession;
        if (!session) return;
        try {
            const user = await userRepository.getUser();
            if (user && user.id === session.user.id) {
                getSyncedStorageProvider()?.enableReplication(user.id);
            }
        } catch {
            // Vault locked again before the profile could be read
        }
    }

    /** Uploads this device's freshly created vault header, then lets the vault replicate. */
    private async publishNewVault(session: SupabaseAuthSession): Promise<void> {
        const header = vaultService.getVaultHeader();
        if (!header) throw new Error('Vault header is missing.');
        await supabaseClient.upsertVaultHeader(session.accessToken, header as unknown as Record<string, unknown>);
        getSyncedStorageProvider()?.enableReplication(session.user.id);
    }

    private restoreSessionFromStorage(): void {
        if (typeof window === 'undefined') return;
        try {
            const raw = localStorage.getItem('gf_sb_session');
            if (raw) {
                const parsed = JSON.parse(raw) as SupabaseAuthSession;
                // An expired access token is kept while it can still be refreshed.
                if (parsed.expiresAt > Date.now() || parsed.refreshToken) {
                    this.supabaseSession = parsed;
                    getSyncedStorageProvider()?.setSupabaseSession(parsed);
                    this.scheduleRefresh(parsed);
                } else {
                    localStorage.removeItem('gf_sb_session');
                }
            }
        } catch {
            // Silent fallback
        }
    }

    private persistSession(session: SupabaseAuthSession | null): void {
        this.supabaseSession = session;
        getSyncedStorageProvider()?.setSupabaseSession(session);
        this.scheduleRefresh(session);
        if (typeof window === 'undefined') return;
        if (session) {
            localStorage.setItem('gf_sb_session', JSON.stringify(session));
        } else {
            localStorage.removeItem('gf_sb_session');
        }
    }

    /** Refreshes the access token shortly before it expires so sync never silently stops. */
    private scheduleRefresh(session: SupabaseAuthSession | null): void {
        if (this.refreshTimer) clearTimeout(this.refreshTimer);
        this.refreshTimer = null;
        if (!session?.refreshToken || typeof window === 'undefined') return;
        const delayMs = Math.max(session.expiresAt - Date.now() - SESSION_REFRESH_MARGIN_MS, 5_000);
        this.refreshTimer = setTimeout(() => {
            void this.refreshActiveSession().catch(() => undefined);
        }, delayMs);
    }

    /** One refresh at a time: Supabase rotates the refresh token, so a second use could revoke the session. */
    private refreshInFlight: Promise<SupabaseAuthSession | null> | null = null;

    private refreshActiveSession(): Promise<SupabaseAuthSession | null> {
        if (this.refreshInFlight) return this.refreshInFlight;
        const current = this.supabaseSession;
        if (!current?.refreshToken) return Promise.resolve(null);
        this.refreshInFlight = (async () => {
            try {
                const refreshed = await supabaseClient.refreshSession(current.refreshToken);
                this.persistSession({ ...refreshed, user: refreshed.user ?? current.user });
                return this.supabaseSession;
            } finally {
                this.refreshInFlight = null;
            }
        })();
        return this.refreshInFlight;
    }

    /** The current session, refreshed first when its access token is about to expire. */
    private async getActiveSession(): Promise<SupabaseAuthSession | null> {
        const current = this.supabaseSession;
        if (!current) return null;
        if (current.expiresAt - Date.now() > SESSION_REFRESH_MARGIN_MS) return current;
        try {
            return await this.refreshActiveSession();
        } catch (err) {
            // Only a refused refresh token ends the session; offline or a server hiccup keeps it for a retry
            if (err instanceof SupabaseRequestError && err.status >= 400 && err.status < 500 && err.status !== 429) {
                this.persistSession(null);
                return null;
            }
            return current.expiresAt > Date.now() ? current : null;
        }
    }

    /** Another tab refreshed the session (rotating its refresh token): adopt it instead of reusing the old one. */
    private readonly onSessionStorage = (event: StorageEvent): void => {
        if (event.key !== 'gf_sb_session' || !event.newValue) return;
        try {
            const next = JSON.parse(event.newValue) as SupabaseAuthSession;
            if (!this.supabaseSession || next.user?.id !== this.supabaseSession.user.id) return;
            this.supabaseSession = next;
            getSyncedStorageProvider()?.setSupabaseSession(next);
            this.scheduleRefresh(next);
        } catch {
            // Malformed value: keep this tab's session
        }
    };

    private provisionalUser(session: SupabaseAuthSession, email: string, authProvider: User['authProvider']): User {
        return {
            id: session.user.id,
            name: session.user.user_metadata?.name || email.split('@')[0],
            email,
            avatar: session.user.user_metadata?.avatar_url || '',
            preferences: getInitialAuthPreferences(),
            xp: 0,
            level: 1,
            authProvider,
            emailVerified: Boolean(session.user.email_confirmed_at),
        };
    }

    /**
     * Opt-in MFA: an account with a verified TOTP factor must reach AAL2 before its vault is
     * touched (listing failures abort the sign-in). Without TOTP, a password sign-in still asks
     * for a registered passkey; that check is app-level since Supabase has no passkey MFA level.
     */
    private async continueAfterPrimaryAuth(
        session: SupabaseAuthSession,
        authProvider: User['authProvider'],
        complete: (session: SupabaseAuthSession) => Promise<AuthResult>,
        options?: { offerPasskey?: boolean }
    ): Promise<AuthResult> {
        const factors = await supabaseClient.listMfaFactors(session.accessToken);
        const methods: SecondFactorMethod[] = [];
        const verifiedTotpFactors = factors
            .filter(factor => factor.factor_type === 'totp')
            .map((factor, idx) => ({
                id: factor.id,
                friendlyName: factor.friendly_name?.trim() || (idx === 0 ? 'Authenticator' : `Authenticator (${idx + 1})`),
            }));
        if (verifiedTotpFactors.length > 0) {
            if (getSessionAssurance(session.accessToken).aal !== 'aal2') methods.push('totp');
        }
        if (options?.offerPasskey) {
            const passkeys = await supabaseClient.listPasskeys(session.accessToken).catch(() => []);
            if (passkeys.length > 0) methods.push('passkey');
        }

        if (methods.length > 0) {
            this.pendingMfa = { session, methods, complete };
            return {
                user: this.provisionalUser(session, (session.user.email || '').toLowerCase(), authProvider),
                session: createSessionRecord(session.user.id),
                requiresTwoFactor: true,
                secondFactorMethods: methods,
                ...(methods.includes('totp') ? { totpFactors: verifiedTotpFactors } : {}),
                tempUserId: session.user.id,
            };
        }
        return complete(session);
    }

    /**
     * A reload keeps the Supabase session but drops the decrypted vault. A Google account has no
     * password to type: its vault reopens with the non-extractable device key stored at sign-in.
     */
    public async resumeDeviceSession(): Promise<boolean> {
        const session = this.supabaseSession;
        if (!session || !vaultService.isInitialized() || vaultService.isUnlocked()) return false;
        if (vaultService.isGoogleDriveVault()) return vaultService.unlockWithDeviceKey(session.user.id);
        if (vaultService.isLegacyIdentityGoogleVault() && session.user.email) {
            try {
                await vaultService.unlockOAuthVault(`gf-oauth-e2ee-v1:${session.user.id}:${(session.user.email ?? '').trim().toLowerCase()}`);
                return true;
            } catch {
                return false;
            }
        }
        return false;
    }

    public async getActiveAccessToken(): Promise<string | undefined> {
        return (await this.getActiveSession())?.accessToken;
    }

    /** Supabase passkey sign-in: the same gesture yields the PRF secret that unlocks the vault. */
    public override async signInWithPasskey(): Promise<AuthResult> {
        const ceremony = await supabaseClient.startPasskeyAuthentication();
        const rpId = typeof ceremony.options.rpId === 'string' ? ceremony.options.rpId : undefined;
        passkeyService.rememberServerRpId(rpId);
        const assertion = await passkeyService.authenticate({ serverOptions: ceremony.options, withPrf: true });
        const session = await supabaseClient.verifyPasskeyAuthentication(ceremony.challenge_id, assertion.credentialJson);
        return this.finishPasskeySignIn(session, { ...assertion, rpId });
    }

    private async finishPasskeySignIn(
        session: SupabaseAuthSession,
        assertion: { credentialId: string; prfSecret?: Uint8Array; rpId?: string }
    ): Promise<AuthResult> {
        this.persistSession(session);
        const synced = getSyncedStorageProvider();
        const pull = synced ? await synced.pullFromRemote() : { ok: true, hasRemoteHeader: vaultService.isInitialized() };
        if (!pull.ok) {
            throw new Error(VAULT_UNREACHABLE);
        }
        if (!pull.hasRemoteHeader || !assertion.prfSecret || !vaultService.hasPasskeySlot(assertion.credentialId)) {
            await this.signOut();
            throw new Error('This passkey cannot unlock your vault on this device. Sign in with your password.');
        }

        if (vaultService.isUnlocked()) await vaultService.lock();
        await vaultService.unlockWithPasskeyPrf(assertion.credentialId, assertion.prfSecret);
        // Self-heal slots enrolled before the RP ID was stored, so the lock screen finds them
        if (assertion.rpId) vaultService.updatePasskeySlotMeta(assertion.credentialId, { rpId: assertion.rpId });

        const user = await this.resolveEmailUser(session, (session.user.email || '').toLowerCase());
        getSyncedStorageProvider()?.enableReplication(session.user.id);
        this.resetFailures();
        await auditLogService.record('passkey_authenticated', `Passkey sign-in for ${user.email}`);
        this.reportDeviceSignIn();
        return { user, session: createSessionRecord(user.id) };
    }

    /** Profile of an email account from its unlocked vault, rebuilt if missing or foreign. */
    private async resolveEmailUser(session: SupabaseAuthSession, cleanEmail: string): Promise<User> {
        const isEmailConfirmed = Boolean(session.user.email_confirmed_at);
        let user = await userRepository.getUser();
        if (user && (user.id === 'u1' || user.email.toLowerCase() === 'demo@glassfolio.com' || (user.id !== session.user.id && user.email.toLowerCase() !== cleanEmail))) {
            user = null;
        }
        if (!user) {
            user = { ...this.provisionalUser(session, cleanEmail, 'email'), emailVerified: isEmailConfirmed };
            await userRepository.saveUser(user);
        } else if (user.authProvider !== 'email' || user.emailVerified !== isEmailConfirmed) {
            user.authProvider = 'email';
            user.emailVerified = isEmailConfirmed;
            await userRepository.saveUser(user);
        }
        return user;
    }

    public async handleOAuthCallback(): Promise<AuthResult | null> {
        if (typeof window === 'undefined') return null;

        let accessToken: string | null = null;
        let refreshToken: string | null = null;
        let expiresIn: string | null = null;

        // Check 1: PKCE code query parameter (?code=...) in window.location.search or window.location.hash
        const urlParams = new URLSearchParams(window.location.search);
        let code = urlParams.get('code');
        let codeInHash = false;

        if (!code && window.location.hash) {
            const hash = window.location.hash;
            const qIndex = hash.indexOf('?');
            if (qIndex !== -1) {
                const hashParams = new URLSearchParams(hash.slice(qIndex + 1));
                code = hashParams.get('code');
                codeInHash = true;
            } else if (hash.includes('code=')) {
                const cleanHash = hash.replace(/^[#/?]+/, '');
                const hashParams = new URLSearchParams(cleanHash);
                code = hashParams.get('code');
                codeInHash = true;
            }
        }

        if (code) {
            try {
                const pkceSession = await supabaseClient.exchangePkceCode(code);
                accessToken = pkceSession.accessToken;
                refreshToken = pkceSession.refreshToken;
                expiresIn = String(Math.floor((pkceSession.expiresAt - Date.now()) / 1000));

                // Clean URL search query without page reload
                if (window.location.search.includes('code=')) {
                    urlParams.delete('code');
                    const newSearch = urlParams.toString() ? `?${urlParams.toString()}` : '';
                    window.history.replaceState(null, '', window.location.pathname + newSearch + window.location.hash);
                }
                if (codeInHash && window.location.hash.includes('code=')) {
                    const cleanHash = window.location.hash.replace(/[?&]code=[^&#]+/, '').replace(/\?$/, '');
                    window.history.replaceState(null, '', window.location.pathname + window.location.search + cleanHash);
                }
            } catch (pkceErr) {
                console.error('[authService] PKCE exchange error', pkceErr);
            }
        }

        // Check 2: Hash fragment (#access_token=...) — only accepted if a flow was initiated by this tab (Finding #2).
        if (!accessToken) {
            const pending = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('gf_oauth_pending') : null;
            if (typeof sessionStorage !== 'undefined') {
                sessionStorage.removeItem('gf_oauth_pending');
            }
            const isAuthorizedFlow = pending === '1';
            if (isAuthorizedFlow) {
                const hash = consumeInitialOAuthHash() || window.location.hash;
                if (hash && hash.includes('access_token=')) {
                    const cleanFragment = hash.replace(/^[#/?]+/, '');
                    const hashParams = new URLSearchParams(cleanFragment);
                    const hashType = hashParams.get('type');
                    if (!hashType || hashType === 'oauth' || hashType === 'bearer') {
                        accessToken = hashParams.get('access_token');
                        refreshToken = hashParams.get('refresh_token');
                        expiresIn = hashParams.get('expires_in');
                        window.history.replaceState(null, '', window.location.pathname + window.location.search);
                    }
                }
            }
        }

        if (!accessToken) return null;

        // 1. Fetch verified user profile from Supabase Auth
        let sbUser: SupabaseUserData;
        try {
            sbUser = await supabaseClient.getUser(accessToken);
        } catch (err) {
            console.error('[authService] Failed to retrieve Supabase user from OAuth token', err);
            return null;
        }

        if (this.currentSession && this.currentSession.userId !== sbUser.id) {
            throw new Error('An active session already exists for another user.');
        }

        const session: SupabaseAuthSession = {
            accessToken,
            refreshToken: refreshToken || '',
            expiresAt: Date.now() + (Number(expiresIn) || 3600) * 1000,
            user: {
                id: sbUser.id,
                email: sbUser.email,
                user_metadata: sbUser.user_metadata,
            },
        };

        return this.continueAfterPrimaryAuth(session, 'google', (verified) => this.finishOAuthSignIn(verified, sbUser));
    }

    /**
     * Handles direct Google OIDC callback from /auth/google-callback.
     * Authenticates with Supabase using id_token (grant_type=id_token) and sets up or unlocks
     * the Google Drive appDataFolder E2EE vault without sending the Drive access_token to Supabase.
     */
    public async handleGoogleOidcCallback(callbackResult: GoogleCallbackResult): Promise<AuthResult & { recoveryKey?: string }> {
        // 1. Authenticate id_token with Supabase GoTrue
        const session = await supabaseClient.signInWithIdToken({
            provider: 'google',
            token: callbackResult.idToken,
            nonce: callbackResult.rawNonce,
        });

        if (this.currentSession && this.currentSession.userId !== session.user.id) {
            throw new Error('An active session already exists for another user.');
        }

        // An account with a verified TOTP must reach AAL2 BEFORE its vault is read or written: the MFA
        // row-level policy hides the vault from an AAL1 session, so pulling now would look like "no vault
        // yet" and the new-vault path would then try (and fail) to create one over the real vault.
        return this.continueAfterPrimaryAuth(session, 'google', (verified) =>
            this.completeGoogleSignIn(verified, callbackResult)
        );
    }

    private async completeGoogleSignIn(
        session: SupabaseAuthSession,
        callbackResult: GoogleCallbackResult
    ): Promise<AuthResult & { recoveryKey?: string }> {
        // 2. Clear any leftover demo vault if present so demo data never mixes with Google account
        if (vaultService.isDemoVault()) {
            await vaultService.resetVault();
        }

        this.persistSession(session);

        // 3. Pull user's encrypted vault from Supabase PostgREST. This comes BEFORE touching the Drive
        //    key: a new root secret may only be created when no vault exists on the server yet.
        const synced = getSyncedStorageProvider();
        const pull = synced ? await synced.pullFromRemote() : { ok: true, hasRemoteHeader: false };
        if (!pull.ok) {
            throw new Error('Your encrypted vault could not be reached. Check your connection and try again.');
        }

        let recoveryKey: string | undefined;

        if (pull.hasRemoteHeader) {
            const header = vaultService.getVaultHeader();
            if (header && (header.authProvider === 'email' || header.authProvider === 'local')) {
                await auditLogService.record('account_conflict_blocked', `Account conflict for ${session.user.email}: user has password vault`, 'warning').catch(() => undefined); // best effort: the vault is locked at sign-in, and this must not hide the conflict error
                throw new Error('An account already exists with this email address using password authentication. Please log in with your master password.');
            }

            // Check if legacy identity-derived Google vault exists and needs DEK rotation
            if (vaultService.isLegacyIdentityGoogleVault()) {
                const driveKey = await googleDriveVaultKeyService.getOrCreateRootSecret(
                    callbackResult.accessToken,
                    session.user.id
                );
                const legacyOAuthSecret = `gf-oauth-e2ee-v1:${session.user.id}:${(session.user.email ?? '').trim().toLowerCase()}`;
                const migrateRes = await vaultService.migrateLegacyGoogleVault(
                    legacyOAuthSecret,
                    driveKey.driveSecret,
                    driveKey.keyId,
                    session.user.id
                );
                recoveryKey = migrateRes.recoveryKey;
                // The rotation re-sealed every record under a new DEK. Header and records go to the
                // server in ONE transaction: a network cut can never leave a new header over old-DEK
                // records. If it fails nothing changed server-side and the next login simply retries
                // (the pull restores the legacy header and records).
                const migratedHeader = vaultService.getVaultHeader();
                const migratedSynced = getSyncedStorageProvider();
                if (!migratedHeader || !migratedSynced) throw new Error('Vault header is missing.');
                await supabaseClient.commitVaultMigration(
                    session.accessToken,
                    migratedHeader as unknown as Record<string, unknown>,
                    migratedSynced.collectSensitiveEnvelopes()
                );
                migratedSynced.enableReplication(session.user.id);
                await auditLogService.record('vault_migrated', 'Legacy Google OAuth vault migrated to Google Drive appDataFolder E2EE');
            } else {
                // An existing Drive vault: only READ the key. A missing key must never be replaced by
                // a fresh one, it would make the vault unreadable (recovery key only).
                const existingKey = await googleDriveVaultKeyService.readRootSecret(
                    callbackResult.accessToken,
                    session.user.id
                );
                if (!existingKey) {
                    throw new Error('DRIVE_KEY_MISSING: the vault key file is not in your Google Drive app data. Use your recovery key.');
                }
                await vaultService.unlockGoogleDriveVault(existingKey.driveSecret, session.user.id);
            }
        } else {
            // The server holds no vault for this account. Whatever this device still caches is a
            // leftover, never the only copy (cloud mode): a first attempt that failed before its header
            // was published, or another account's cache. A new vault must not be blocked by it.
            if (vaultService.isInitialized()) {
                this.assertVaultReplaceable();
                await vaultService.resetVault();
            }
            // No vault on the server: a key file naming another account is the leftover of a deleted
            // account, and may be replaced (an unreadable file is still refused).
            const driveKey = await googleDriveVaultKeyService.getOrCreateRootSecret(
                callbackResult.accessToken,
                session.user.id,
                { replaceForeignKey: true }
            );
            // No recovery key is imposed: signing in with Google is meant to leave the user without a key
            // to manage. It can be created later from the security settings (createGoogleRecoveryKey).
            const setupRes = await vaultService.setupGoogleDriveVault(
                driveKey.driveSecret,
                driveKey.keyId,
                session.user.id,
                { withRecoveryKey: false }
            );
            recoveryKey = setupRes.recoveryKey;
            await this.publishNewVault(session);
            await auditLogService.record('vault_created', 'E2EE Google Drive Split-Trust vault initialized');
        }

        getSyncedStorageProvider()?.enableReplication(session.user.id);

        // 5. Construct or retrieve user profile
        let user = await userRepository.getUser();
        const metadata = (session.user.user_metadata || {}) as Record<string, unknown>;
        const googleName = (typeof metadata.full_name === 'string' && metadata.full_name)
            || (typeof metadata.name === 'string' && metadata.name)
            || (session.user.email ?? '').split('@')[0]
            || 'Investor';
        const googleAvatar = (typeof metadata.avatar_url === 'string' && metadata.avatar_url)
            || (typeof metadata.picture === 'string' && metadata.picture)
            || '';

        if (user && (user.id === 'u1' || user.email.toLowerCase() === 'demo@glassfolio.com' || (user.id !== session.user.id && user.email.toLowerCase() !== (session.user.email ?? '').toLowerCase()))) {
            user = null;
        }

        if (!user) {
            user = {
                id: session.user.id,
                email: session.user.email ?? '',
                name: googleName,
                avatar: googleAvatar,
                authProvider: 'google',
                preferences: getInitialAuthPreferences(),
                xp: 0,
                level: 1,
                emailVerified: true,
            };
            await userRepository.saveUser(user);
        }

        const authSession = createSessionRecord(session.user.id);
        this.currentSession = authSession;
        this.reportDeviceSignIn(); // new Google account: its first device

        return {
            user,
            session: authSession,
            recoveryKey,
        };
    }

    private async finishOAuthSignIn(session: SupabaseAuthSession, sbUser: SupabaseUserData): Promise<AuthResult> {
        this.persistSession(session);

        // 2. Clear any leftover demo vault if present so demo data never mixes with Google account
        if (vaultService.isDemoVault()) {
            await vaultService.resetVault();
        }

        // 3. Pull user's encrypted vault from Supabase PostgREST. An unreachable vault must never be
        //    mistaken for a missing one: creating a new vault would orphan the user's data.
        const synced = getSyncedStorageProvider();
        const pull = synced ? await synced.pullFromRemote() : { ok: true, hasRemoteHeader: false };
        if (!pull.ok) {
            throw new Error('Your encrypted vault could not be reached. Check your connection and try again.');
        }

        // 4. Zero-Password Seamless Vault Initialization or Unlock (Option A)
        const oauthEmail = (sbUser.email || '').trim().toLowerCase();
        const oauthVaultSecret = `gf-oauth-e2ee-v1:${sbUser.id}:${oauthEmail}`;

        if (pull.hasRemoteHeader) {
            const header = vaultService.getVaultHeader();
            if (header && (header.authProvider === 'email' || header.authProvider === 'local')) {
                await auditLogService.record('account_conflict_blocked', `Account conflict for ${oauthEmail}: user already has password vault`, 'warning').catch(() => undefined); // best effort: the vault is locked at sign-in, and this must not hide the conflict error
                throw new Error('An account already exists with this email address using password authentication. Please log in with your master password.');
            }

            try {
                if (!vaultService.isUnlocked()) {
                    await vaultService.unlockOAuthVault(oauthVaultSecret);
                }
                getSyncedStorageProvider()?.enableReplication(sbUser.id);
            } catch (err) {
                // The server copy itself cannot be opened with this account's secret: it is unrecoverable.
                // Never recreate (and overwrite) a vault from here: sign in again with Google to retry.
                console.error('[authService] Legacy Google vault could not be unlocked', err);
                throw new Error('GOOGLE_VAULT_UNLOCK_FAILED: sign in with Google again, or use your recovery key.');
            }
        } else {
            // Identity-derived vaults are legacy: new Google vaults only exist through the Drive flow.
            throw new Error('GOOGLE_CLIENT_ID_NOT_CONFIGURED: new Google vaults require the Google Drive flow.');
        }

        // 5. Construct or retrieve user profile
        let user = await userRepository.getUser();
        const googleName = sbUser.user_metadata?.full_name || sbUser.user_metadata?.name || oauthEmail.split('@')[0] || 'Investor';
        const googleAvatar = sbUser.user_metadata?.avatar_url || sbUser.user_metadata?.picture || '';

        if (user && (user.id === 'u1' || user.email.toLowerCase() === 'demo@glassfolio.com' || (user.id !== sbUser.id && user.email.toLowerCase() !== oauthEmail))) {
            user = null;
        }

        if (!user) {
            user = {
                id: sbUser.id,
                name: googleName,
                email: oauthEmail,
                avatar: googleAvatar,
                preferences: getInitialAuthPreferences(),
                xp: 0,
                level: 1,
                authProvider: 'google',
                emailVerified: true,
            };
            await userRepository.saveUser(user);
        } else {
            let updated = false;
            if (user.authProvider !== 'google') {
                user.authProvider = 'google';
                updated = true;
            }
            if (!user.emailVerified) {
                user.emailVerified = true;
                updated = true;
            }
            if (googleName && user.name !== googleName) {
                user.name = googleName;
                updated = true;
            }
            if (googleAvatar && user.avatar !== googleAvatar) {
                user.avatar = googleAvatar;
                updated = true;
            }
            if (updated) {
                await userRepository.saveUser(user);
            }
        }

        this.resetFailures();
        await auditLogService.record('oauth_google_login', `Google OAuth login succeeded for ${oauthEmail}`);
        this.reportDeviceSignIn();

        return {
            user,
            session: createSessionRecord(user.id),
        };
    }

    public override async signUp(
        email: string,
        password: string,
        name: string,
        options?: SignUpOptions
    ): Promise<AuthResult> {
        const pending = await this.beginSignupVerification(email, password, name, options);
        // Projects with email confirmation disabled return a live session. They may
        // complete setup immediately without weakening the verified-email flow.
        if (this.pendingSignupSession?.accessToken && this.pendingSignupSession.user.email_confirmed_at !== null) {
            const recoveryKey = await this.preparePendingSignup(pending.email, password, pending.name);
            const completed = await this.completePendingSignup(true);
            return { ...completed, recoveryKey };
        }
        return {
            user: {
                id: '', name: pending.name, email: pending.email, avatar: '', preferences: getInitialAuthPreferences(),
                xp: 0, level: 1, authProvider: 'email', emailVerified: false,
            },
            session: createSessionRecord('pending-signup'),
        };
    }

    public async beginSignupVerification(
        email: string,
        password: string,
        name: string,
        options?: SignUpOptions
    ): Promise<PendingSignup> {
        this.checkLockout();
        const validation = evaluatePassword(password);
        if (!validation.isValid) {
            throw new Error('Password does not meet NIST security requirements (minimum 12 characters, complexity required).');
        }
        const session = await supabaseClient.signUp(email.trim().toLowerCase(), password, name, {
            ...options,
            locale: getInitialAuthPreferences().language,
        });
        if (session.accessToken && session.user && session.user.email_confirmed_at !== null) this.pendingSignupSession = session;
        this.signupDraft = { email: email.trim().toLowerCase(), password, name: name.trim() };
        return { email: email.trim().toLowerCase(), name: name.trim() || 'Investor' };
    }

    public getSignupDraftEmail(): string | null {
        return this.signupDraft?.email ?? null;
    }

    /** The address was confirmed through the link (another tab or device): sign in with the draft password. */
    public async continueSignupAfterLinkVerification(): Promise<string> {
        const draft = this.signupDraft;
        if (!draft) throw new Error(SIGN_IN_EXPIRED);
        this.pendingSignupSession = await supabaseClient.signInWithPassword(draft.email, draft.password);
        return this.preparePendingSignup();
    }

    /** Abandons the sign-up: ends its session and drops the vault that was never published. */
    public async cancelPendingSignup(): Promise<void> {
        const session = this.pendingSignupSession;
        const vaultWasPrepared = this.pendingSignupUser !== null;
        this.pendingSignupSession = null;
        this.pendingSignupUser = null;
        this.signupDraft = null;
        if (session?.accessToken) await supabaseClient.signOut(session.accessToken);
        if (vaultWasPrepared) await vaultService.resetVault();
    }

    public async preparePendingSignup(email?: string, password?: string, name?: string): Promise<string> {
        const draft = this.signupDraft;
        const cleanEmail = (email ?? draft?.email ?? '').trim().toLowerCase();
        const secret = password ?? draft?.password;
        const session = this.pendingSignupSession;
        if (!session || !secret || session.user.email?.toLowerCase() !== cleanEmail) {
            throw new Error('Verify your email before creating the vault.');
        }

        // Signing up again with an unconfirmed address keeps the first password at Supabase:
        // align it with the vault password, which is the same secret.
        try {
            await supabaseClient.updateUser(session.accessToken, { password: secret });
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message : '';
            if (!/different from the old password|same_password/i.test(message)) throw err;
        }

        await vaultService.resetVault();
        const setupRes = await vaultService.setup(secret, { authProvider: 'email' });
        db.resetAccountDataToZero();
        this.pendingSignupUser = {
            id: session.user.id,
            name: (name ?? draft?.name ?? '').trim() || session.user.user_metadata?.name || 'Investor',
            email: cleanEmail,
            avatar: session.user.user_metadata?.avatar_url || '',
            preferences: getInitialAuthPreferences(),
            xp: 0,
            level: 1,
            authProvider: 'email',
            emailVerified: true,
        };
        return setupRes.recoveryKey;
    }

    public async completePendingSignup(legacyImmediateSignup = false): Promise<AuthResult> {
        if (!this.pendingSignupSession || !this.pendingSignupUser) {
            throw new Error('No verified signup is waiting for completion.');
        }
        const session = this.pendingSignupSession;
        const user = this.pendingSignupUser;
        this.persistSession(session);
        const rawHeader = appStorage.getBacking().getItem(VAULT_HEADER_KEY);
        if (!rawHeader && !legacyImmediateSignup) throw new Error('Vault header is missing.');
        if (!legacyImmediateSignup && rawHeader) {
            await supabaseClient.upsertVaultHeader(session.accessToken, JSON.parse(rawHeader) as Record<string, unknown>);
            // Informative only: the header insert stamps app_metadata server-side (migration 0003).
            await supabaseClient.updateUser(session.accessToken, { data: { glassfolio_signup_state: 'complete' } }).catch(() => undefined);
        }
        getSyncedStorageProvider()?.enableReplication(session.user.id);
        await userRepository.saveUser(user);
        this.pendingSignupSession = null;
        this.pendingSignupUser = null;
        this.signupDraft = null;
        this.resetFailures();
        await auditLogService.record('auth_login', `Supabase signup completed for ${user.email}`);
        this.reportDeviceSignIn(); // the account's first device: recorded, never reported
        return {
            user,
            session: createSessionRecord(user.id),
        };
    }

    public override async signIn(
        email: string,
        password: string,
        options?: { captchaToken?: string }
    ): Promise<AuthResult> {
        this.checkLockout();

        const cleanEmail = email.trim().toLowerCase();
        if (cleanEmail === 'demo@glassfolio.com') {
            return super.signIn(email, password);
        }

        let sbSession: SupabaseAuthSession;
        try {
            sbSession = await supabaseClient.signInWithPassword(cleanEmail, password, options);
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message : 'Invalid credentials.';
            if (/email not confirmed|email_not_confirmed/i.test(message)) {
                this.signupDraft = { email: cleanEmail, password, name: '' };
                throw new EmailNotConfirmedError();
            }
            this.registerFailure();
            throw new Error(message);
        }

        return this.continueAfterPrimaryAuth(
            sbSession,
            'email',
            (session) => this.finishPasswordSignIn(session, password, cleanEmail),
            { offerPasskey: true }
        );
    }

    /** Opens the account's vault with the password once the session has the required assurance. */
    private async finishPasswordSignIn(session: SupabaseAuthSession, password: string, cleanEmail: string): Promise<AuthResult> {
        const synced = getSyncedStorageProvider();
        synced?.setSupabaseSession(session);
        const pull = synced ? await synced.pullFromRemote() : { ok: true, hasRemoteHeader: vaultService.isInitialized() };
        if (!pull.ok) {
            throw new Error(VAULT_UNREACHABLE);
        }
        if (!pull.hasRemoteHeader) {
            // Verified address but the vault was never finalized: resume the sign-up (new recovery key).
            synced?.setSupabaseSession(this.supabaseSession);
            this.pendingSignupSession = session;
            this.signupDraft = { email: cleanEmail, password, name: session.user.user_metadata?.name || '' };
            return {
                user: this.provisionalUser(session, cleanEmail, 'email'),
                session: createSessionRecord(session.user.id),
                requiresSignupCompletion: true,
            };
        }
        this.persistSession(session);

        // Unlock with this password even if a vault was left open: it proves they match.
        if (vaultService.isUnlocked()) await vaultService.lock();
        try {
            await vaultService.unlock(password);
        } catch {
            this.registerFailure();
            throw new Error('Your vault could not be opened with this password. Use your recovery key to reset it.');
        }

        const user = await this.resolveEmailUser(session, cleanEmail);
        getSyncedStorageProvider()?.enableReplication(session.user.id);
        this.resetFailures();
        await auditLogService.record('auth_login', `Supabase signin for ${user.email}`);
        this.reportDeviceSignIn();

        return {
            user,
            session: createSessionRecord(user.id),
        };
    }

    public override async changeEmail(currentPassword: string, newEmail: string): Promise<void> {
        this.checkLockout();

        const cleanNewEmail = newEmail.trim().toLowerCase();
        if (!cleanNewEmail.includes('@') || !cleanNewEmail.includes('.')) {
            throw new Error('Please enter a valid email address.');
        }

        const user = await userRepository.getUser();
        if (user?.authProvider === 'google') {
            throw new Error('Email change is disabled for Google OAuth accounts.');
        }

        // Step 1: Re-authenticate locally
        const isPasswordValid = await vaultService.verifyPassword(currentPassword);
        if (!isPasswordValid) {
            this.registerFailure();
            throw new Error('Invalid current password.');
        }

        const active = await this.getActiveSession();
        if (!active) {
            throw new Error('Active session required for email update.');
        }

        // Step 2: Request Secure Email Change on Supabase
        await supabaseClient.updateUser(active.accessToken, { email: cleanNewEmail });

        // Step 3: Record pending email state
        if (user) {
            user.pendingEmail = cleanNewEmail;
            await userRepository.saveUser(user);
        }

        this.resetFailures();
        await auditLogService.record('email_change_requested', `Confirmation emails sent to verify change to ${cleanNewEmail}`);
    }

    public override async changePassword(oldPassword: string, newPassword: string, options?: { nonce?: string; totpCode?: string; factorId?: string }): Promise<void> {
        this.checkLockout();

        const user = await userRepository.getUser();
        if (user?.authProvider === 'google') {
            throw new Error('Password change is disabled for Google OAuth accounts.');
        }

        const validation = evaluatePassword(newPassword);
        if (!validation.isValid) {
            throw new Error('Password does not meet NIST security requirements (minimum 12 characters, complexity required).');
        }

        if (!(await vaultService.verifyPassword(oldPassword))) {
            this.registerFailure();
            throw new Error('Invalid current password.');
        }
        let active = await this.getActiveSession();
        if (!active) {
            throw new Error('Your session expired. Sign in again to change your password.');
        }

        // In cloud mode, ensure we have an active session with proper AAL assurance
        if (user?.email) {
            let freshSession: SupabaseAuthSession = active;
            try {
                freshSession = await supabaseClient.signInWithPassword(user.email, oldPassword);
            } catch {
                // If re-authenticating with oldPassword network call fails or isn't stubbed, proceed with active session
            }
            const factors = await supabaseClient.listMfaFactors(freshSession.accessToken).catch(() => []);
            const hasTotp = factors.some(f => f.factor_type === 'totp' && f.status === 'verified');
            if (hasTotp) {
                if (options?.totpCode) {
                    freshSession = await this.verifyTotpForSession(freshSession, options.totpCode, options.factorId);
                } else if (getSessionAssurance(active.accessToken).aal === 'aal2') {
                    freshSession = active;
                } else {
                    throw new Error('Two-factor authentication code is required.');
                }
            }
            active = freshSession;
            this.persistSession(active);
        }

        if (!user || active.user.id !== user.id) {
            throw new Error('Session principal mismatch.');
        }

        // Supabase first: the account and vault passwords are the same secret, so if the server
        // refuses (AAL2, reauthentication) the vault must keep the old one too.
        await supabaseClient.updateUser(active.accessToken, { password: newPassword, ...(options?.nonce ? { nonce: options.nonce } : {}) });
        const backing = appStorage.getBacking();
        const previousHeader = backing.getItem(VAULT_HEADER_KEY);
        try {
            await vaultService.changePassword(oldPassword, newPassword);
            const header = vaultService.getVaultHeader();
            if (header) {
                await supabaseClient.upsertVaultHeader(
                    active.accessToken,
                    header as unknown as Record<string, unknown>,
                    Boolean(header.totpEnabled)
                );
            }
            // Revoke other active sessions on password change
            await supabaseClient.signOut(active.accessToken, 'others')
                .then(() => auditLogService.record('sessions_revoked', 'Other sessions signed out after a password change', 'warning'))
                .catch(() => undefined);
        } catch (err) {
            // Back to the old password everywhere: the re-wrapped header may already be stored locally
            // and replicated, and it would no longer open with the password the account has again.
            if (previousHeader !== null && backing.getItem(VAULT_HEADER_KEY) !== previousHeader) {
                backing.setItem(VAULT_HEADER_KEY, previousHeader);
                await supabaseClient.upsertVaultHeader(
                    active.accessToken,
                    JSON.parse(previousHeader) as Record<string, unknown>,
                    Boolean((JSON.parse(previousHeader) as { totpEnabled?: boolean }).totpEnabled)
                ).catch(() => undefined);
            }
            await supabaseClient.updateUser(active.accessToken, { password: oldPassword }).catch(() => undefined);
            throw err;
        }

        this.resetFailures();
        await auditLogService.record('password_changed', 'Account password changed and vault key re-wrapped');
    }

    public override async requestPasswordReset(email: string, redirectTo?: string, options?: { captchaToken?: string }): Promise<void> {
        await delay(200);
        try {
            if (options?.captchaToken) {
                await supabaseClient.resetPasswordForEmail(email.trim().toLowerCase(), redirectTo, options.captchaToken);
            } else {
                await supabaseClient.resetPasswordForEmail(email.trim().toLowerCase(), redirectTo);
            }
        } catch {
            // Anti-enumeration: do not leak whether user exists
        }
        await auditLogService.record('password_reset_requested', `Password reset requested for ${email}`);
    }

    public override async recoverPassword(recoveryKey: string, newPassword: string): Promise<{ newRecoveryKey: string }> {
        this.checkLockout();

        const validation = evaluatePassword(newPassword);
        if (!validation.isValid) {
            throw new Error('Password does not meet NIST security requirements (minimum 12 characters, complexity required).');
        }

        // The reset-email link opened a recovery session: without it the account password could not
        // change, and the user could never sign in with the new one.
        const active = await this.getActiveSession();
        if (!active) {
            throw new Error('Recovery session expired: invalid link.');
        }

        // The server copy is the source of truth: a fresh device has no header, and a stale one
        // would be re-wrapped and then pushed over the newer remote header.
        const synced = getSyncedStorageProvider();
        if (synced) {
            synced.setSupabaseSession(active);
            const pull = await synced.pullFromRemote();
            if (!pull.ok) throw new Error('Your encrypted vault could not be reached.');
        }

        const backing = appStorage.getBacking();
        const previousHeader = backing.getItem(VAULT_HEADER_KEY);
        const restorePreviousHeader = async (): Promise<void> => {
            await vaultService.lock().catch(() => undefined);
            if (previousHeader !== null) backing.setItem(VAULT_HEADER_KEY, previousHeader);
        };

        // Recover DEK and rotate Recovery Key in client vault (validates the recovery key first)
        const res = await vaultService.recoverPasswordWithRecoveryKey(recoveryKey, newPassword);
        if (isErr(res)) {
            throw new Error(res.error.message);
        }

        // Account password first: if the header upload then fails, the server keeps the old header,
        // which the unchanged recovery key still opens, so the user can simply retry.
        try {
            await supabaseClient.updateUser(active.accessToken, { password: newPassword });
        } catch (err) {
            await restorePreviousHeader();
            throw err;
        }
        const header = vaultService.getVaultHeader();
        try {
            if (!header) throw new Error('Vault header is missing.');
            await supabaseClient.upsertVaultHeader(
                active.accessToken,
                header as unknown as Record<string, unknown>,
                Boolean(header.totpEnabled)
            );
        } catch (err) {
            await restorePreviousHeader();
            throw err;
        }
        await supabaseClient.signOut(active.accessToken, 'others')
            .then(() => auditLogService.record('sessions_revoked', 'Other sessions signed out after a recovery', 'warning'))
            .catch(() => undefined);

        this.resetFailures();
        await auditLogService.record('recovery_key_used', 'Emergency recovery key used to unlock vault', 'warning');
        await auditLogService.record('recovery_key_rotated', 'Recovery key rotated following emergency reset', 'info');

        return { newRecoveryKey: res.value.newRecoveryKey };
    }

    public override async resendEmailVerification(email?: string, options?: { captchaToken?: string }): Promise<void> {
        const targetEmail = email || this.signupDraft?.email || this.supabaseSession?.user.email;
        if (!targetEmail) {
            throw new Error('Email address required to resend verification.');
        }
        if (options?.captchaToken) {
            await supabaseClient.resendVerificationEmail(targetEmail, options.captchaToken);
        } else {
            await supabaseClient.resendVerificationEmail(targetEmail);
        }
    }

    public override async verifyEmailOtp(email: string, token: string): Promise<AuthResult> {
        const session = await supabaseClient.verifyEmailOtp(email.trim().toLowerCase(), token.trim());
        this.pendingSignupSession = session;
        return {
            user: { id: session.user.id, name: session.user.user_metadata?.name || 'Investor', email: email.trim().toLowerCase(), avatar: '', preferences: getInitialAuthPreferences(), xp: 0, level: 1, authProvider: 'email', emailVerified: true },
            session: createSessionRecord(session.user.id),
        };
    }

    /**
     * Email link. It only proves ownership of the address: no session or profile is kept here.
     * The vault is created by the tab or device that knows the password (sign-up tab or a later sign-in).
     */
    public override async verifyEmailTokenHash(
        tokenHash: string,
        type: EmailTokenHashType = 'signup'
    ): Promise<VerifyTokenHashResult> {
        const session = await supabaseClient.verifyTokenHash(tokenHash.trim(), type);
        const email = (session.user?.email || '').toLowerCase();
        const pendingEmail = session.user?.user_metadata?.new_email || session.user?.email;

        if (this.currentSession && session.user?.id && this.currentSession.userId !== session.user.id) {
            throw new Error('Email verification link belongs to another user account.');
        }

        if (type === 'recovery') {
            // Keep the active session in memory so the recovery/reset flow can call updateUser({ password })
            this.supabaseSession = session;
            return { email, type, hasSession: Boolean(session.accessToken) };
        }

        if (type === 'signup' || type === 'email') {
            // Address ownership confirmed. The vault is created by the sign-up tab or subsequent sign-in.
            if (session.accessToken) {
                await supabaseClient.signOut(session.accessToken).catch(() => undefined);
            }
            return { email, type, hasSession: false };
        }

        if (type === 'email_change') {
            if (session.accessToken) {
                this.supabaseSession = session;
                const user = await userRepository.getUser();
                if (user && user.email !== email) {
                    user.email = email;
                    delete user.pendingEmail;
                    await userRepository.saveUser(user);
                }
                return { email, type, hasSession: true };
            }
            // First confirmation (awaiting 2nd confirmation link on the other address)
            return { email, type, hasSession: false, pendingEmail };
        }

        // magiclink / invite
        if (session.accessToken) {
            this.supabaseSession = session;
        }
        return { email, type, hasSession: Boolean(session.accessToken) };
    }

    public override async syncEmailLocale(locale: string): Promise<void> {
        const normalized = locale.slice(0, 2).toLowerCase();
        const active = await this.getActiveSession();
        if (!active) return;
        await supabaseClient.updateUser(active.accessToken, { data: { locale: normalized } }).catch(() => undefined);
    }

    public override async verifySecondFactor(tokenOrCode: string, factorId?: string): Promise<AuthResult> {
        if (!this.pendingMfa) return super.verifySecondFactor(tokenOrCode, factorId);
        this.checkLockout();

        const pending = this.pendingMfa;
        if (!pending.methods.includes('totp')) {
            throw new Error('Confirm this sign-in with one of your passkeys.');
        }
        let upgraded: SupabaseAuthSession;
        try {
            upgraded = await this.verifyTotpForSession(pending.session, tokenOrCode, factorId);
        } catch {
            this.registerFailure();
            throw new Error('Invalid two-factor authentication code.');
        }
        this.pendingMfa = null;

        const result = await pending.complete({ ...upgraded, user: upgraded.user ?? pending.session.user });
        await auditLogService.record('totp_verified', 'Two-factor authentication challenge passed').catch(() => undefined);
        return result;
    }

    /** Password sign-in confirmed by a Supabase passkey of the same account. */
    public override async verifySecondFactorWithPasskey(): Promise<AuthResult> {
        if (!this.pendingMfa) return super.verifySecondFactorWithPasskey();
        const pending = this.pendingMfa;
        if (!pending.methods.includes('passkey')) {
            throw new Error('A code from your authenticator app is required.');
        }

        const ceremony = await supabaseClient.startPasskeyAuthentication();
        const assertion = await passkeyService.authenticate({ serverOptions: ceremony.options });
        let passkeySession: SupabaseAuthSession;
        try {
            passkeySession = await supabaseClient.verifyPasskeyAuthentication(ceremony.challenge_id, assertion.credentialJson);
        } catch {
            this.registerFailure();
            throw new Error('This passkey could not be verified.');
        }
        if (passkeySession.user.id !== pending.session.user.id) {
            await supabaseClient.signOut(passkeySession.accessToken);
            this.registerFailure();
            throw new Error('This passkey belongs to another account.');
        }

        this.pendingMfa = null;
        await supabaseClient.signOut(pending.session.accessToken);
        const result = await pending.complete(passkeySession);
        await auditLogService.record('passkey_authenticated', 'Passkey second factor verified').catch(() => undefined);
        return result;
    }

    public override async cancelSecondFactor(): Promise<void> {
        const pending = this.pendingMfa;
        this.pendingMfa = null;
        if (pending) {
            await supabaseClient.signOut(pending.session.accessToken);
        }
        await super.cancelSecondFactor();
    }

    public getSupabaseAccessToken(): string | undefined {
        return this.supabaseSession?.accessToken;
    }

    public async enrollMfaTotp(friendlyName?: string): Promise<{ id: string; secret: string; uri?: string } | null> {
        const active = await this.getActiveSession();
        if (!active) return null;
        const accessToken = active.accessToken;
        // Abandoned enrollments leave unverified factors behind; they would collide with a new one.
        const stale = await supabaseClient.listMfaFactors(accessToken, { includeUnverified: true });
        await Promise.all(stale
            .filter(factor => factor.factor_type === 'totp' && factor.status === 'unverified')
            .map(factor => supabaseClient.unenrollMfaFactor(accessToken, factor.id).catch(() => undefined)));
        const name = friendlyName || `Authenticator ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`;
        const res = await supabaseClient.enrollMfaFactor(accessToken, 'totp', name);
        const totpData = res.totp as { secret?: string; uri?: string } | undefined;
        return {
            id: res.id as string,
            secret: totpData?.secret || '',
            uri: totpData?.uri,
        };
    }

    /** Proves possession of the TOTP factor and upgrades the current session to AAL2. */
    public async verifyTotpCode(code: string, factorId?: string): Promise<void> {
        const active = await this.getActiveSession();
        if (!active) throw new Error('Active session required for two-factor verification.');
        const upgraded = await this.verifyTotpForSession(active, code, factorId);
        this.persistSession(upgraded);
    }

    private async verifyTotpForSession(session: SupabaseAuthSession, code: string, factorId?: string): Promise<SupabaseAuthSession> {
        const factors = await supabaseClient.listMfaFactors(session.accessToken);
        const totpFactors = factors.filter(candidate => candidate.factor_type === 'totp');
        const factor = factorId
            ? totpFactors.find(candidate => candidate.id === factorId)
            : totpFactors[0];
        if (!factor) throw new Error('No verified authenticator app is enrolled on this account.');
        const challenge = await supabaseClient.challengeMfaFactor(session.accessToken, factor.id);
        return supabaseClient.verifyMfaFactor(session.accessToken, factor.id, challenge.id, code.trim());
    }

    public async verifyMfaEnrollment(factorId: string, code: string): Promise<void> {
        const active = await this.getActiveSession();
        if (!active) throw new Error('Active session required for MFA enrollment.');
        const challenge = await supabaseClient.challengeMfaFactor(active.accessToken, factorId);
        const upgradedSession = await supabaseClient.verifyMfaFactor(active.accessToken, factorId, challenge.id, code);
        this.persistSession(upgradedSession);
    }

    /**
     * Reports the device of a completed sign-in (E36, TGLA-315): the server remembers it and emails the
     * account when it is new. Runs in the background; a failure never touches the sign-in.
     */
    protected reportDeviceSignIn(): void {
        void (async () => {
            const active = await this.getActiveSession();
            if (!active) return;
            await deviceRecognitionService.checkSignIn(active.accessToken, active.user.id, getInitialAuthPreferences().language);
        })().catch(() => undefined);
    }

    /** Devices this account was opened from (Settings > Security). */
    public async listKnownDevices(): Promise<KnownDevice[]> {
        const active = await this.getActiveSession();
        if (!active) throw new Error('Active session required to list devices.');
        return deviceRecognitionService.listKnownDevices(active.accessToken, active.user.id);
    }

    /** Forgets a device: its next sign-in is reported as new again. */
    public async forgetKnownDevice(deviceHash: string): Promise<void> {
        const active = await this.getActiveSession();
        if (!active) throw new Error('Active session required to forget a device.');
        await deviceRecognitionService.forgetKnownDevice(active.accessToken, deviceHash);
    }

    /** Ends every other session of the account (other browsers, phones, the desktop app); this one stays open. */
    public async signOutOtherSessions(): Promise<void> {
        const active = await this.getActiveSession();
        if (!active) throw new Error('Active session required to sign out other devices.');
        await supabaseClient.signOut(active.accessToken, 'others');
        await auditLogService.record('sessions_revoked', 'Other sessions signed out from this device', 'warning');
    }

    public async unenrollMfa(factorId: string): Promise<void> {
        const active = await this.getActiveSession();
        if (!active) throw new Error('Active session required to remove factor.');
        await supabaseClient.unenrollMfaFactor(active.accessToken, factorId);
    }

    public async listMfaFactors(): Promise<Array<{ id: string; factor_type: string; friendly_name?: string; created_at?: string }>> {
        const active = await this.getActiveSession();
        if (!active) return [];
        return supabaseClient.listMfaFactors(active.accessToken);
    }

    protected redirectToUrl(url: string): void {
        if (typeof window !== 'undefined' && window.location?.assign) {
            window.location.assign(url);
        }
    }

    public override async signInWithOAuth(provider: 'google' | 'apple'): Promise<never> {
        if (provider === 'apple') {
            throw new Error('Apple Sign-In is disabled.');
        }
        if (!isSupabaseConfigured() || typeof window === 'undefined') {
            return super.signInWithOAuth(provider);
        }

        if (typeof sessionStorage !== 'undefined') {
            sessionStorage.setItem('gf_oauth_pending', '1');
        }

        if (provider === 'google' && googleOidcService.isConfigured()) {
            await googleOidcService.startCeremony();
            // Returns promise that never resolves as browser is redirecting to accounts.google.com
            return new Promise(() => {});
        }

        // No silent fallback: the Supabase-hosted Google flow only knows the account identity, which
        // the server also holds, so a vault created through it would not be end-to-end encrypted.
        if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem('gf_oauth_pending');
        throw new Error('GOOGLE_CLIENT_ID_NOT_CONFIGURED: Google sign-in needs VITE_GOOGLE_CLIENT_ID.');
    }

    public override async signOut(): Promise<void> {
        this.pendingMfa = null;
        if (this.supabaseSession) {
            await supabaseClient.signOut(this.supabaseSession.accessToken);
        }
        this.persistSession(null);
        await super.signOut();
    }

    /**
     * Cloud step-up: a fresh password sign-in (renews the `amr` timestamp checked by the account
     * deletion RPC), raised to AAL2 with TOTP when enrolled, or confirmed by a passkey otherwise.
     * Google accounts have no password: they must have signed in recently (see isRecentlyAuthenticated).
     */
    public override async reauthenticate(proof: StepUpProof): Promise<void> {
        this.checkLockout();
        const current = await this.getActiveSession();
        if (!current?.user.email) throw new Error(SIGN_IN_EXPIRED);
        if (!proof.password) throw new Error('Invalid master password.');

        let session: SupabaseAuthSession;
        try {
            session = await supabaseClient.signInWithPassword(current.user.email, proof.password);
        } catch {
            this.registerFailure();
            throw new Error('Invalid master password.');
        }
        if (session.user.id !== current.user.id) throw new Error(SIGN_IN_EXPIRED);

        const factors = await supabaseClient.listMfaFactors(session.accessToken);
        if (factors.some(factor => factor.factor_type === 'totp')) {
            try {
                session = await this.verifyTotpForSession(session, proof.totpCode || '', proof.factorId);
            } catch {
                await supabaseClient.signOut(session.accessToken);
                this.registerFailure();
                throw new Error('Invalid two-factor authentication code.');
            }
        } else if (proof.usePasskey) {
            const ceremony = await supabaseClient.startPasskeyAuthentication();
            const assertion = await passkeyService.authenticate({ serverOptions: ceremony.options });
            const passkeySession = await supabaseClient.verifyPasskeyAuthentication(ceremony.challenge_id, assertion.credentialJson);
            await supabaseClient.signOut(session.accessToken);
            if (passkeySession.user.id !== current.user.id) {
                await supabaseClient.signOut(passkeySession.accessToken);
                throw new Error('This passkey belongs to another account.');
            }
            session = passkeySession;
        }

        this.persistSession({ ...session, user: session.user ?? current.user });
        await supabaseClient.signOut(current.accessToken);
        this.resetFailures();
    }

    public isRecentlyAuthenticated(maxAgeSeconds: number): boolean {
        if (!this.supabaseSession) return false;
        const newest = Math.max(0, ...getSessionAssurance(this.supabaseSession.accessToken).amr.map(entry => entry.timestamp));
        return Date.now() / 1000 - newest <= maxAgeSeconds;
    }

    public override async deleteAccountPermanently(options?: { password?: string; confirmationText?: string }): Promise<void> {
        const user = await userRepository.getUser().catch(() => null);
        // Back from Google the vault may still be locked: the session tells which kind of account this is
        const authProvider = user?.authProvider
            ?? (this.supabaseSession?.user.app_metadata?.provider === 'google' ? 'google' : undefined);
        if (authProvider === 'email' || !authProvider) {
            if (!options?.password) {
                throw new Error('Password is required to delete an email-based account.');
            }
            if (vaultService.isInitialized()) {
                const isValid = await vaultService.verifyPassword(options.password);
                if (!isValid) {
                    throw new Error('Invalid master password.');
                }
            }
        } else if (authProvider === 'google') {
            const confirm = (options?.confirmationText || '').trim().toUpperCase();
            if (confirm !== 'DELETE' && confirm !== 'SUPPRIMER') {
                throw new Error('Confirmation text must match DELETE or SUPPRIMER.');
            }
        }

        const active = await this.getActiveSession();
        if (!active) {
            throw new Error('Your session expired. Sign in again to delete your account.');
        }
        await this.deleteRemoteAccountAndWipeLocal(active);
    }

    /** The account is deleted server-side first; nothing local is wiped if that fails. */
    private async deleteRemoteAccountAndWipeLocal(active: SupabaseAuthSession): Promise<void> {
        await supabaseClient.deleteOwnAccount(active.accessToken);

        await vaultService.resetVault();
        await userRepository.clearUser();
        db.resetToInitialData();
        await this.signOut();
        purgeLocalAccountFootprint();
        await requireLocalPersistence();
    }

    /**
     * Sends the browser through Google again for an action that needs the Drive key file. The Drive
     * access token is never kept after sign-in, so these actions cannot reuse it.
     */
    public async startGoogleReauth(intent: Exclude<GoogleCeremonyIntent, 'sign-in'>, options?: { returnTo?: string }): Promise<void> {
        const user = await userRepository.getUser().catch(() => null);
        await googleOidcService.startCeremony({
            intent,
            loginHint: user?.email || this.supabaseSession?.user.email,
            returnTo: options?.returnTo,
        });
    }

    /**
     * The Google account chosen in the round trip must be the one this account is signed in with. Its
     * fresh id_token then renews the Supabase session, so the sign-in is recent again (the account
     * deletion RPC checks it). An account with TOTP keeps its AAL2 session: a new one would be AAL1.
     */
    private async requireSameGoogleAccount(
        callbackResult: GoogleCallbackResult
    ): Promise<SupabaseAuthSession> {
        const active = await this.getActiveSession();
        if (!active) {
            throw new Error('Your session expired. Sign in again.');
        }
        const email = readIdTokenEmail(callbackResult.idToken);
        if (!email || email !== (active.user.email || '').trim().toLowerCase()) {
            throw new Error('GOOGLE_ACCOUNT_MISMATCH');
        }
        const fresh = await supabaseClient.signInWithIdToken({
            provider: 'google',
            token: callbackResult.idToken,
            nonce: callbackResult.rawNonce,
        });
        if (fresh.user.id !== active.user.id) {
            await supabaseClient.signOut(fresh.accessToken).catch(() => undefined);
            throw new Error('GOOGLE_ACCOUNT_MISMATCH');
        }
        const factors = await supabaseClient.listMfaFactors(fresh.accessToken).catch(() => null);
        if (factors === null || factors.some(factor => factor.factor_type === 'totp')) {
            await supabaseClient.signOut(fresh.accessToken).catch(() => undefined);
            return active;
        }
        this.persistSession({ ...fresh, user: fresh.user ?? active.user });
        await supabaseClient.signOut(active.accessToken).catch(() => undefined);
        return fresh;
    }

    /** Google step-up: the round trip itself is the proof; the renewed session satisfies the recency check. */
    public async confirmGoogleStepUp(callbackResult: GoogleCallbackResult): Promise<void> {
        await this.requireSameGoogleAccount(callbackResult);
    }

    /**
     * Deletes a Google account: the account first (the server refuses when the sign-in is not recent
     * or the second factor is missing, and then nothing changed), then the Drive key file. The key file
     * goes last: deleted first, a refused deletion would leave a vault nobody can open.
     */
    public async completeGoogleAccountDeletion(callbackResult: GoogleCallbackResult): Promise<void> {
        const active = await this.requireSameGoogleAccount(callbackResult);
        await this.deleteRemoteAccountAndWipeLocal(active);
        try {
            await googleDriveVaultKeyService.deleteOwnedRootSecret(callbackResult.accessToken, active.user.id);
        } catch (err) {
            // The account and its encrypted vault are gone: the leftover key file opens nothing
            console.warn('[auth] Account deleted, but its Drive key file could not be removed', err);
        }
    }

    /**
     * Creates (or replaces) the emergency recovery key of a Google vault, which is created without one.
     * The Drive key is read back to unwrap the DEK, then the new header is published before the key is shown.
     */
    public async createGoogleRecoveryKey(callbackResult: GoogleCallbackResult): Promise<string> {
        const active = await this.requireSameGoogleAccount(callbackResult);
        const driveKey = await googleDriveVaultKeyService.readRootSecret(callbackResult.accessToken, active.user.id);
        if (!driveKey) {
            throw new Error('DRIVE_KEY_MISSING: the vault key file is not in your Google Drive app data.');
        }
        if (!vaultService.isUnlocked()) {
            await vaultService.unlockGoogleDriveVault(driveKey.driveSecret, active.user.id);
        }
        const recoveryKey = await vaultService.createRecoveryKeyFromDriveSecret(driveKey.driveSecret);
        const header = vaultService.getVaultHeader();
        if (!header) throw new Error('Vault header is missing.');
        await supabaseClient.upsertVaultHeader(active.accessToken, header as unknown as Record<string, unknown>);
        return recoveryKey;
    }
}

// ── FACTORY ───────────────────────────────────────────────────────────────────

export const createAuthProvider = (mode: string): IAuthProvider => {
    switch (mode) {
        case 'cloud':
            if (isSupabaseConfigured()) {
                return new SupabaseAuthProvider();
            }
            return new LocalAuthProvider();
        case 'local':
        default:
            return new LocalAuthProvider();
    }
};

export const authService = createAuthProvider(getDeploymentMode());
