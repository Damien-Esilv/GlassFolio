import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import type { FiscalProfile, User } from '../types';
import { AuthContext, type AuthContextType, type ProfileUpdate } from './AuthContext';
import { useDisplayPreferences } from '../hooks/useDisplayPreferences';
import { userRepository } from '../services/repositories';
import { vaultService } from '../services/security/vaultService';
import { authService } from '../services/security/authService';
import type { AuthResult, SecondFactorMethod, TotpChallengeFactor } from '../services/security/authTypes';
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

const NO_GOOGLE = 'Google authentication is not supported in this deployment mode.';

/** What the session can do; the rest of its value says who is signed in and what is pending */
type SessionActions = Omit<AuthContextType, 'user' | 'isAuthenticated' | 'isVaultLocked' | 'isLoading' | 'pendingSignupCompletion' | 'pendingSecondFactor' | 'pendingTotpFactors'>;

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
  const applyAuthResult = useCallback((res: AuthResult): AuthResult => {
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
  }, []);

  const loadUserFromRepo = useCallback(async (): Promise<void> => {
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
  }, []);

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
  }, [loadUserFromRepo]);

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
  }, [applyAuthResult, loadUserFromRepo]);

  useDisplayPreferences(user?.preferences);

  // Profile writes run one after another: two quick changes must not both start from the same copy.
  const profileQueueRef = useRef<Promise<void>>(Promise.resolve());

  const applyProfileUpdate = useCallback(async (data: ProfileUpdate): Promise<void> => {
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

  const actions = useMemo<SessionActions>(() => {
    const logout = (): void => {
      setUser(null);
      authService.signOut().catch(err => console.error('Error locking vault on logout', err));
      // Apply synced public base theme
      applyDomTheme(getSyncedPublicTheme());
    };

    return {
      loadUserFromRepo,
      logout,
      login: async (email, password, options) => applyAuthResult(await authService.signIn(email, password, options)),
      unlockLocalVault: async (password, vaultId) => {
        if (!authService.unlockLocalVault) throw new Error('Local vault unlock is unavailable.');
        return applyAuthResult(await authService.unlockLocalVault(password, vaultId));
      },
      selectLocalVaultProfile: async vaultId => {
        setPendingSecondFactor(null);
        setPendingTotpFactors([]);
        await authService.selectLocalVaultProfile?.(vaultId);
      },
      completeSecondFactor: async (code, factorId) => {
        if (!authService.verifySecondFactor) throw new Error('Second factor verification is unavailable.');
        return applyAuthResult(
          factorId
            ? await authService.verifySecondFactor(code, factorId)
            : await authService.verifySecondFactor(code)
        );
      },
      completeSecondFactorWithPasskey: async () => {
        if (!authService.verifySecondFactorWithPasskey) throw new Error('Passkey verification is unavailable.');
        return applyAuthResult(await authService.verifySecondFactorWithPasskey());
      },
      handleGoogleCallback: async params => {
        if (!authService.handleGoogleOidcCallback) throw new Error(NO_GOOGLE);
        return applyAuthResult(await authService.handleGoogleOidcCallback(params));
      },
      startGoogleReauth: async (intent, options) => {
        if (!authService.startGoogleReauth) throw new Error(NO_GOOGLE);
        await authService.startGoogleReauth(intent, options);
      },
      confirmGoogleStepUp: async params => {
        if (!authService.confirmGoogleStepUp) throw new Error(NO_GOOGLE);
        await authService.confirmGoogleStepUp(params);
      },
      handleGoogleAccountDeletion: async params => {
        if (!authService.completeGoogleAccountDeletion) throw new Error(NO_GOOGLE);
        await authService.completeGoogleAccountDeletion(params);
        setUser(null);
      },
      createGoogleRecoveryKey: async params => {
        if (!authService.createGoogleRecoveryKey) throw new Error(NO_GOOGLE);
        return authService.createGoogleRecoveryKey(params);
      },
      signInWithPasskey: async vaultId => {
        if (!authService.signInWithPasskey) throw new Error('Passkey sign-in is unavailable.');
        return applyAuthResult(await authService.signInWithPasskey(vaultId));
      },
      cancelSecondFactor: async () => {
        setPendingSecondFactor(null);
        setPendingTotpFactors([]);
        await authService.cancelSecondFactor?.();
      },
      setupLocalVault: async (name, password, options) => {
        if (!authService.setupLocalVault) throw new Error('Local vault setup is unavailable.');
        const res = await authService.setupLocalVault(name, password, options);
        // Signed in only once the recovery key is confirmed (completeSignup).
        pendingLocalUserRef.current = res.user;
        return res.recoveryKey;
      },
      signup: async (email, password, name, options) => {
        if (authService.beginSignupVerification) {
          await authService.beginSignupVerification(email, password, name, options);
          return;
        }
        await authService.signUp(email, password, name, options);
      },
      verifySignupOtp: async (email, token) => {
        if (!authService.verifyEmailOtp || !authService.preparePendingSignup) throw new Error('Email verification is unavailable.');
        await authService.verifyEmailOtp(email, token);
        return authService.preparePendingSignup();
      },
      continueSignupAfterLink: async () => {
        if (!authService.continueSignupAfterLinkVerification) throw new Error('Email verification is unavailable.');
        return authService.continueSignupAfterLinkVerification();
      },
      resumeSignup: async () => {
        if (!authService.preparePendingSignup) throw new Error('Account completion is unavailable.');
        return authService.preparePendingSignup();
      },
      cancelSignup: async () => {
        setPendingSignupCompletion(false);
        await authService.cancelPendingSignup?.();
      },
      completeSignup: async () => {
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
      },
      lockVault: async () => {
        if (userRef.current?.authProvider === 'google') {
          logout();
          return;
        }
        await vaultService.lock();
      },
      deleteAccount: async options => {
        if (typeof authService.deleteAccountPermanently === 'function') {
          await authService.deleteAccountPermanently(options);
        } else {
          await authService.signOut();
        }
        setUser(null);
      },
      updateProfile: data => {
        const run = profileQueueRef.current.catch(() => undefined).then(() => applyProfileUpdate(data));
        profileQueueRef.current = run;
        return run;
      },
    };
  }, [applyAuthResult, loadUserFromRepo, applyProfileUpdate]);

  const isVaultLocked = vaultStatus === 'locked';
  const session = useMemo<AuthContextType>(() => ({
    ...actions,
    user,
    pendingSignupCompletion,
    pendingSecondFactor,
    pendingTotpFactors,
    isAuthenticated: !!user,
    isVaultLocked,
    isLoading,
  }), [actions, user, pendingSignupCompletion, pendingSecondFactor, pendingTotpFactors, isVaultLocked, isLoading]);

  return <AuthContext.Provider value={session}>{children}</AuthContext.Provider>;
};
