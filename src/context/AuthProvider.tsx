import React, { useState, useEffect, useRef, useCallback } from 'react';
import type { FiscalProfile, User } from '../types';
import { AuthContext, type ProfileUpdate } from './AuthContext';
import { useDisplayPreferences } from '../hooks/useDisplayPreferences';
import { userRepository } from '../services/repositories';
import { vaultService } from '../services/security/vaultService';
import { authService } from '../services/security/authService';
import type { AuthResult, SecondFactorMethod, SignUpOptions, TotpChallengeFactor } from '../services/security/authTypes';
import type { GoogleCallbackResult } from '../services/security/googleOidcService';
import {
  getSyncedPublicTheme,
  setSyncedPublicTheme,
  setSyncedPublicLanguage,
  applyDomTheme,
} from '../services/storage/publicPreferencesSync';

import { consumeUrlBootstrapParams } from '../config/urlBootstrap';
import { demoAvailability } from '../services/demoAvailability';
import { loadDemoData } from '../services/demoData';
import { getLocalVaultProvider } from '../services/storage/storageFactory';
import { DEMO_ACCOUNT_EMAIL, DEMO_ACCOUNT_PASSWORD, isDemoAccount } from '../services/security/demoAccount';
import { FISCAL_PROFILE_CHANGED_EVENT } from '../services/tax/fiscalProfileEvent';

const isValidAvatar = (avatar: string): boolean => {
  if (!avatar) return true;
  if (avatar.length > 2 * 1024 * 1024) return false;
  return (
    avatar.startsWith('/avatars/') ||
    avatar.startsWith('https://') ||
    avatar.startsWith('data:image/')
  );
};

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [vaultStatus, setVaultStatus] = useState<string>(() => vaultService.getStatus());
  const [pendingSecondFactor, setPendingSecondFactor] = useState<SecondFactorMethod[] | null>(null);
  const [pendingTotpFactors, setPendingTotpFactors] = useState<TotpChallengeFactor[]>([]);
  const [pendingSignupCompletion, setPendingSignupCompletion] = useState(false);
  // Local vault created but its recovery key not confirmed yet: the user is signed in on confirmation.
  const pendingLocalUserRef = useRef<User | null>(null);
  const userRef = useRef<User | null>(null);
  useEffect(() => {
    userRef.current = user;
  }, [user]);

  // An AI tool the user approved changed the tax profile: the pages must not keep the former one (TGLA-366)
  useEffect(() => {
    const onFiscalProfileChanged = (event: Event): void => {
      const { detail: fiscalProfile } = event as CustomEvent<FiscalProfile>;
      setUser(current => (current ? { ...current, preferences: { ...current.preferences, fiscalProfile } as User['preferences'] } : current));
    };
    window.addEventListener(FISCAL_PROFILE_CHANGED_EVENT, onFiscalProfileChanged);
    return () => window.removeEventListener(FISCAL_PROFILE_CHANGED_EVENT, onFiscalProfileChanged);
  }, []);

  /** Signs the user in only once nothing is pending (second factor, signup completion). */
  const applyAuthResult = (res: AuthResult): AuthResult => {
    if (res.requiresTwoFactor) {
      setPendingSecondFactor(res.secondFactorMethods ?? ['totp']);
      setPendingTotpFactors(res.totpFactors ?? []);
    } else if (res.requiresSignupCompletion) {
      setPendingSignupCompletion(true);
    } else {
      setPendingSecondFactor(null);
      setPendingTotpFactors([]);
      setUser(res.user);
    }
    return res;
  };

  const loadUserFromRepo = async () => {
    // A profile is only trusted from an unlocked vault: never a plaintext leftover (TGLA-101).
    if (!vaultService.isUnlocked()) return;
    try {
      // Opened by its sign-in, except when another tab replaced the account by the demo
      if (vaultService.isDemoVault()) await loadDemoData();
      const storedUser = await userRepository.getUser();
      if (storedUser) {
        const parsedUser = { ...storedUser };
        // Ensure preferences exist (for legacy data)
        if (!parsedUser.preferences) {
          parsedUser.preferences = { theme: 'light', currency: 'EUR', notifications: true, language: 'fr', dateFormat: 'DD/MM/YYYY' };
        }
        if (!parsedUser.preferences.language) {
          parsedUser.preferences.language = 'en';
        }
        if (!parsedUser.preferences.dateFormat) {
          parsedUser.preferences.dateFormat = 'DD/MM/YYYY';
        }
        setUser(parsedUser);
      }
    } catch (err) {
      console.error('Failed to load user from repository', err);
    }
  };

  // Subscribe to vault status changes
  useEffect(() => {
    const unsub = vaultService.subscribeStatus((newStatus) => {
      setVaultStatus(newStatus);
      // Unlocking only refreshes a user who is already signed in (lock screen). Signing in goes
      // through the explicit flows below, which check the second factor first (TGLA-101).
      if (newStatus === 'unlocked' && userRef.current) {
        loadUserFromRepo();
      }
    });
    return unsub;
  }, []);

  // Check repository on mount and handle URL bootstrap handoff (TGLA-058)
  useEffect(() => {
    const loadUser = async () => {
      try {
        if (authService.handleOAuthCallback) {
          const oauthRes = await authService.handleOAuthCallback();
          if (oauthRes) {
            applyAuthResult(oauthRes);
            return;
          }
        }

        const { demoRequested, theme: bootstrappedTheme, lang: bootstrappedLang } = consumeUrlBootstrapParams();

        // A local install opens the demo only when started for it (see demoAvailability)
        if (demoRequested && await demoAvailability.isDemoOffered()) {
          await authService.signIn(DEMO_ACCOUNT_EMAIL, DEMO_ACCOUNT_PASSWORD);
          const storedUser = await userRepository.getUser();
          if (storedUser) {
            if (bootstrappedTheme || bootstrappedLang) {
              storedUser.preferences = {
                ...storedUser.preferences,
                theme: bootstrappedTheme || storedUser.preferences?.theme || 'light',
                language: bootstrappedLang || storedUser.preferences?.language || 'fr',
                currency: storedUser.preferences?.currency || 'EUR',
                notifications: storedUser.preferences?.notifications ?? true,
                dateFormat: storedUser.preferences?.dateFormat || 'DD/MM/YYYY',
              };
              await userRepository.saveUser(storedUser);
            }
            setUser(storedUser);
          }
        } else {
          // A Google account reopens its vault with this device's key, so a reload keeps it signed in
          await authService.resumeDeviceSession?.().catch(() => false);
          await loadUserFromRepo();
          if ((bootstrappedTheme || bootstrappedLang) && vaultService.isUnlocked()) {
            const storedUser = await userRepository.getUser();
            if (storedUser) {
              storedUser.preferences = {
                ...storedUser.preferences,
                theme: bootstrappedTheme || storedUser.preferences?.theme || 'light',
                language: bootstrappedLang || storedUser.preferences?.language || 'fr',
                currency: storedUser.preferences?.currency || 'EUR',
                notifications: storedUser.preferences?.notifications ?? true,
                dateFormat: storedUser.preferences?.dateFormat || 'DD/MM/YYYY',
              };
              await userRepository.saveUser(storedUser);
              setUser(storedUser);
            }
          }
        }
      } catch (err) {
        console.error('Failed to load user or bootstrap demo session', err);
      } finally {
        setIsLoading(false);
      }
    };
    loadUser();
  }, []);

  useDisplayPreferences(user?.preferences);

  const login = async (email: string, password: string, options?: { captchaToken?: string }): Promise<AuthResult> => {
    return applyAuthResult(await authService.signIn(email, password, options));
  };

  const unlockLocalVault = async (password: string, vaultId?: string): Promise<AuthResult> => {
    if (!authService.unlockLocalVault) throw new Error('Local vault unlock is unavailable.');
    return applyAuthResult(await authService.unlockLocalVault(password, vaultId));
  };

  const selectLocalVaultProfile = async (vaultId: string): Promise<void> => {
    setPendingSecondFactor(null);
    setPendingTotpFactors([]);
    await authService.selectLocalVaultProfile?.(vaultId);
  };

  const completeSecondFactor = async (code: string, factorId?: string): Promise<AuthResult> => {
    if (!authService.verifySecondFactor) throw new Error('Second factor verification is unavailable.');
    return applyAuthResult(
      factorId
        ? await authService.verifySecondFactor(code, factorId)
        : await authService.verifySecondFactor(code)
    );
  };

  const completeSecondFactorWithPasskey = async (): Promise<AuthResult> => {
    if (!authService.verifySecondFactorWithPasskey) throw new Error('Passkey verification is unavailable.');
    return applyAuthResult(await authService.verifySecondFactorWithPasskey());
  };

  const handleGoogleCallback = async (params: GoogleCallbackResult): Promise<AuthResult> => {
    if (!authService.handleGoogleOidcCallback) throw new Error('Google authentication is not supported in this deployment mode.');
    return applyAuthResult(await authService.handleGoogleOidcCallback(params));
  };

  const startGoogleReauth = async (intent: 'delete-account' | 'recovery-key' | 'step-up', options?: { returnTo?: string }): Promise<void> => {
    if (!authService.startGoogleReauth) throw new Error('Google authentication is not supported in this deployment mode.');
    await authService.startGoogleReauth(intent, options);
  };

  const confirmGoogleStepUp = async (params: GoogleCallbackResult): Promise<void> => {
    if (!authService.confirmGoogleStepUp) throw new Error('Google authentication is not supported in this deployment mode.');
    await authService.confirmGoogleStepUp(params);
  };

  const handleGoogleAccountDeletion = async (params: GoogleCallbackResult): Promise<void> => {
    if (!authService.completeGoogleAccountDeletion) throw new Error('Google authentication is not supported in this deployment mode.');
    await authService.completeGoogleAccountDeletion(params);
    setUser(null);
  };

  const createGoogleRecoveryKey = async (params: GoogleCallbackResult): Promise<string> => {
    if (!authService.createGoogleRecoveryKey) throw new Error('Google authentication is not supported in this deployment mode.');
    return authService.createGoogleRecoveryKey(params);
  };

  const signInWithPasskey = async (vaultId?: string): Promise<AuthResult> => {
    if (!authService.signInWithPasskey) throw new Error('Passkey sign-in is unavailable.');
    return applyAuthResult(await authService.signInWithPasskey(vaultId));
  };

  const cancelSecondFactor = async (): Promise<void> => {
    setPendingSecondFactor(null);
    setPendingTotpFactors([]);
    await authService.cancelSecondFactor?.();
  };

  const setupLocalVault = async (name: string, password: string, options?: { overwriteExisting?: boolean }): Promise<string | undefined> => {
    if (!authService.setupLocalVault) throw new Error('Local vault setup is unavailable.');
    const res = await authService.setupLocalVault(name, password, options);
    // Signed in only once the recovery key is confirmed (completeSignup).
    pendingLocalUserRef.current = res.user;
    return res.recoveryKey;
  };

  const signup = async (email: string, password: string, name: string, options?: SignUpOptions): Promise<void> => {
    if (authService.beginSignupVerification) {
      await authService.beginSignupVerification(email, password, name, options);
      return;
    }
    await authService.signUp(email, password, name, options);
  };

  const verifySignupOtp = async (email: string, token: string): Promise<string> => {
    if (!authService.verifyEmailOtp || !authService.preparePendingSignup) throw new Error('Email verification is unavailable.');
    await authService.verifyEmailOtp(email, token);
    return authService.preparePendingSignup();
  };

  const continueSignupAfterLink = async (): Promise<string> => {
    if (!authService.continueSignupAfterLinkVerification) throw new Error('Email verification is unavailable.');
    return authService.continueSignupAfterLinkVerification();
  };

  const resumeSignup = async (): Promise<string> => {
    if (!authService.preparePendingSignup) throw new Error('Account completion is unavailable.');
    return authService.preparePendingSignup();
  };

  const cancelSignup = async (): Promise<void> => {
    setPendingSignupCompletion(false);
    await authService.cancelPendingSignup?.();
  };

  const completeSignup = async (): Promise<void> => {
    if (pendingLocalUserRef.current) {
      const localUser = pendingLocalUserRef.current;
      pendingLocalUserRef.current = null;
      setUser(localUser);
      return;
    }
    if (!authService.completePendingSignup) throw new Error('Account completion is unavailable.');
    const res = await authService.completePendingSignup();
    setPendingSignupCompletion(false);
    setUser(res.user);
  };

  const logout = useCallback(() => {
    setUser(null);
    authService.signOut().catch(err => console.error('Error locking vault on logout', err));
    // Apply synced public base theme
    const storedPublicTheme = getSyncedPublicTheme();
    applyDomTheme(storedPublicTheme);
  }, []);

  const lockVault = async () => {
    if (user?.authProvider === 'google') {
      await logout();
      return;
    }
    await vaultService.lock();
  };

  const deleteAccount = async (options?: { password?: string; confirmationText?: string }) => {
    if (typeof authService.deleteAccountPermanently === 'function') {
      await authService.deleteAccountPermanently(options);
    } else {
      await authService.signOut();
    }
    setUser(null);
  };

  // Profile writes run one after another: two quick changes must not both start from the same copy.
  const profileQueueRef = useRef<Promise<void>>(Promise.resolve());

  const applyProfileUpdate = useCallback(async (data: ProfileUpdate): Promise<void> => {
    await new Promise(resolve => setTimeout(resolve, 500)); // Simulate network delay
    const current = userRef.current;
    if (!current) return;
    if (data.avatar && !isValidAvatar(data.avatar)) {
      throw new Error('Invalid avatar image.');
    }
    // Start from the stored profile: services write fields of their own there (pendingEmail, email)
    // that this in-memory copy may not have seen yet.
    const stored = await userRepository.getUser().catch(() => null);
    const base: User = stored && stored.id === current.id ? { ...current, ...stored } : current;
    const { preferences, ...fields } = data;
    const updatedUser: User = { ...base, ...fields };
    if (preferences) {
      updatedUser.preferences = {
        ...(base.preferences || {}),
        ...preferences,
        theme: preferences.theme ?? base.preferences?.theme ?? 'light',
        currency: preferences.currency ?? base.preferences?.currency ?? 'EUR',
        notifications: preferences.notifications ?? base.preferences?.notifications ?? true,
        language: preferences.language ?? base.preferences?.language ?? 'en',
        dateFormat: preferences.dateFormat ?? base.preferences?.dateFormat ?? 'DD/MM/YYYY'
      };
    }
    await userRepository.saveUser(updatedUser);
    if (typeof data.name === 'string' && updatedUser.name.trim() && !isDemoAccount(updatedUser)) {
      const localProvider = getLocalVaultProvider();
      if (localProvider?.getStatus().mode === 'server') {
        await localProvider.renameActiveProfile(updatedUser.name.trim());
      }
    }
    userRef.current = updatedUser;
    setUser(updatedUser);
    if (preferences && updatedUser.preferences) {
      if (updatedUser.preferences.theme) {
        setSyncedPublicTheme(updatedUser.preferences.theme);
      }
      if (updatedUser.preferences.language) {
        setSyncedPublicLanguage(updatedUser.preferences.language);
        if (updatedUser.preferences.language !== base.preferences?.language) {
          // Keep branded auth emails in the user's language (Epic E25); best effort.
          authService.syncEmailLocale?.(updatedUser.preferences.language).catch(() => undefined);
        }
      }
    }
  }, []);

  const updateProfile = useCallback((data: ProfileUpdate): Promise<void> => {
    const run = profileQueueRef.current.catch(() => undefined).then(() => applyProfileUpdate(data));
    profileQueueRef.current = run;
    return run;
  }, [applyProfileUpdate]);

  return (
    <AuthContext.Provider value={{
      user,
      login,
      signup,
      verifySignupOtp,
      continueSignupAfterLink,
      pendingSignupCompletion,
      resumeSignup,
      cancelSignup,
      completeSignup,
      unlockLocalVault,
      selectLocalVaultProfile,
      pendingSecondFactor,
      pendingTotpFactors,
      completeSecondFactor,
      handleGoogleCallback,
      completeSecondFactorWithPasskey,
      cancelSecondFactor,
      startGoogleReauth,
      confirmGoogleStepUp,
      handleGoogleAccountDeletion,
      createGoogleRecoveryKey,
      loadUserFromRepo,
      signInWithPasskey,
      setupLocalVault,
      logout,
      lockVault,
      deleteAccount,
      updateProfile,
      isAuthenticated: !!user,
      isVaultLocked: vaultStatus === 'locked',
      isLoading
    }}>
      {children}
    </AuthContext.Provider>
  );
};
