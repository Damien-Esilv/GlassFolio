/** Who is signed in, and what they can do. On its own: the public site reads it without the code of the accounts. */
import { createContext, useContext } from 'react';
import type { User, UserPreferences } from '../types';
import type { AuthResult, SecondFactorMethod, SignUpOptions, TotpChallengeFactor } from '../services/security/authTypes';
import type { GoogleCallbackResult } from '../services/security/googleOidcService';

export interface AuthContextType {
  user: User | null;
  login: (email: string, password: string, options?: { captchaToken?: string }) => Promise<AuthResult>;
  signup: (email: string, password: string, name: string, options?: SignUpOptions) => Promise<void>;
  verifySignupOtp: (email: string, token: string) => Promise<string>;
  /** Address confirmed through the emailed link: creates the vault with the in-memory password. */
  continueSignupAfterLink: () => Promise<string>;
  /** Cloud: a verified account whose vault was never finalized is waiting (after a sign-in). */
  pendingSignupCompletion: boolean;
  resumeSignup: () => Promise<string>;
  cancelSignup: () => Promise<void>;
  completeSignup: () => Promise<void>;
  unlockLocalVault: (password: string, vaultId?: string) => Promise<AuthResult>;
  selectLocalVaultProfile: (vaultId: string) => Promise<void>;
  /** Methods offered while a sign-in waits for its second factor; null when none is pending. */
  pendingSecondFactor: SecondFactorMethod[] | null;
  /** Enrolled TOTP factors for the pending second-factor challenge (empty when none). */
  pendingTotpFactors: TotpChallengeFactor[];
  completeSecondFactor: (code: string, factorId?: string) => Promise<AuthResult>;
  completeSecondFactorWithPasskey: () => Promise<AuthResult>;
  /** Direct Google OIDC callback: may leave a second factor pending, like a password sign-in. */
  handleGoogleCallback: (params: GoogleCallbackResult) => Promise<AuthResult>;
  cancelSecondFactor: () => Promise<void>;
  /** Google account: goes through Google again for an action that needs the Drive key file. */
  startGoogleReauth: (intent: 'delete-account' | 'recovery-key' | 'step-up', options?: { returnTo?: string }) => Promise<void>;
  /** After a Google step-up round trip: renews the session so the sign-in counts as recent. */
  confirmGoogleStepUp: (params: GoogleCallbackResult) => Promise<void>;
  /** After that round trip: removes the Drive key file, then deletes the account. */
  handleGoogleAccountDeletion: (params: GoogleCallbackResult) => Promise<void>;
  /** After that round trip: creates the emergency recovery key and returns it once. */
  createGoogleRecoveryKey: (params: GoogleCallbackResult) => Promise<string>;
  /** Reloads the profile from the unlocked vault (used once a sign-in flow finished outside the context). */
  loadUserFromRepo: () => Promise<void>;
  /** Local: passwordless vault unlock. Cloud: Supabase passkey sign-in. */
  signInWithPasskey: (vaultId?: string) => Promise<AuthResult>;
  setupLocalVault: (name: string, password: string, options?: { overwriteExisting?: boolean }) => Promise<string | undefined>;
  logout: () => void;
  lockVault: () => Promise<void>;
  deleteAccount: (options?: { password?: string; confirmationText?: string }) => Promise<void>;
  /** Saves profile fields; `preferences` may be partial (merged). Rejects when nothing could be saved. */
  updateProfile: (data: ProfileUpdate) => Promise<void>;
  isAuthenticated: boolean;
  isVaultLocked: boolean;
  isLoading: boolean;
}

export type ProfileUpdate = Omit<Partial<User>, 'preferences'> & { preferences?: Partial<UserPreferences> };

/** Without a provider, on the public site, nobody is signed in: accounts are the app's (AuthProvider). */
export const AuthContext = createContext<AuthContextType>({ user: null, isAuthenticated: false, isVaultLocked: false, isLoading: false } as AuthContextType);

export const useAuth = (): AuthContextType => useContext(AuthContext);
