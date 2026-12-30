import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  AuthProvidersStatus,
  AuthUser,
  fetchAuthMe,
  logoutAuth,
  updateProfileDisplayName,
} from '../data/authService';
import { resetGuestUsername, saveUsername } from '../data/leaderboardService';

const HANDLE_SYNC_EVENT = 'tt:trader-handle-changed';

export type CloudSyncStatus = 'idle' | 'syncing' | 'synced' | 'error';

interface AuthContextValue {
  user: AuthUser | null;
  providers: AuthProvidersStatus;
  loading: boolean;
  authModalOpen: boolean;
  authBannerMsg: { text: string; tone: 'success' | 'warn' } | null;
  syncStatus: CloudSyncStatus;
  openAuthModal: () => void;
  closeAuthModal: () => void;
  clearAuthBanner: () => void;
  setSyncStatus: (status: CloudSyncStatus) => void;
  completeClientSignIn: (user: AuthUser) => void;
  refreshAuth: () => Promise<void>;
  updateDisplayName: (nextName: string) => Promise<string | undefined>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  providers: { google: false, emailOtp: false },
  loading: false,
  authModalOpen: false,
  authBannerMsg: null,
  syncStatus: 'idle',
  openAuthModal: () => {},
  closeAuthModal: () => {},
  clearAuthBanner: () => {},
  setSyncStatus: () => {},
  completeClientSignIn: () => {},
  refreshAuth: async () => {},
  updateDisplayName: async () => undefined,
  logout: async () => {},
});

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [providers, setProviders] = useState<AuthProvidersStatus>({
    google: false,
    emailOtp: false,
  });
  const [loading, setLoading] = useState<boolean>(true);
  const [authModalOpen, setAuthModalOpen] = useState<boolean>(false);
  const [authBannerMsg, setAuthBannerMsg] = useState<{
    text: string;
    tone: 'success' | 'warn';
  } | null>(null);
  const [syncStatus, setSyncStatus] = useState<CloudSyncStatus>('idle');

  const syncTraderNickname = useCallback((u: AuthUser | null) => {
    if (!u || !u.displayName) return;
    saveUsername(u.displayName);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent<string>(HANDLE_SYNC_EVENT, { detail: u.displayName }));
    }
  }, []);

  const refreshAuth = useCallback(async () => {
    const res = await fetchAuthMe();
    setUser(res.authenticated ? res.user : null);
    setProviders(res.providers);
    setLoading(false);
    if (res.authenticated && res.user) {
      syncTraderNickname(res.user);
    }
  }, [syncTraderNickname]);

  useEffect(() => {
    let active = true;
    (async () => {
      const res = await fetchAuthMe();
      if (!active) return;
      setUser(res.authenticated ? res.user : null);
      setProviders(res.providers);
      setLoading(false);
      if (res.authenticated && res.user) {
        syncTraderNickname(res.user);
      }

      // Inspect OAuth callback query parameter once & clean URL
      if (typeof window !== 'undefined') {
        const url = new URL(window.location.href);
        const authOk = url.searchParams.get('auth');
        const authErr = url.searchParams.get('auth_error');
        if (authOk === 'ok' || authErr) {
          const isEn = document.documentElement.lang === 'en';
          if (authOk === 'ok' && res.authenticated && res.user) {
            setAuthBannerMsg({
              text: isEn
                ? `Signed in as ${res.user.displayName}`
                : `已登录账号：${res.user.displayName}`,
              tone: 'success',
            });
          } else if (authErr && authErr !== 'google_cancelled') {
            setAuthBannerMsg({
              text: isEn
                ? 'Google sign-in failed. Please try again.'
                : 'Google 登录未能完成，请重试。',
              tone: 'warn',
            });
          }
          url.searchParams.delete('auth');
          url.searchParams.delete('auth_error');
          try {
            window.history.replaceState(null, '', url.pathname + (url.search || '') + url.hash);
          } catch {
            // ignore
          }
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [syncTraderNickname]);

  const completeClientSignIn = useCallback(
    (u: AuthUser) => {
      setUser(u);
      setAuthModalOpen(false);
      syncTraderNickname(u);
    },
    [syncTraderNickname]
  );

  const updateDisplayName = useCallback(async (nextName: string): Promise<string | undefined> => {
    const res = await updateProfileDisplayName(nextName);
    if (!res.ok || !res.user) {
      return res.error || 'Failed to update display name';
    }
    setUser(res.user);
    saveUsername(res.user.displayName);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent<string>(HANDLE_SYNC_EVENT, { detail: res.user.displayName })
      );
    }
    return undefined;
  }, []);

  const logout = useCallback(async () => {
    await logoutAuth();
    setUser(null);
    setSyncStatus('idle');
    const freshGuest = resetGuestUsername();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent<string>(HANDLE_SYNC_EVENT, { detail: freshGuest }));
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        providers,
        loading,
        authModalOpen,
        authBannerMsg,
        syncStatus,
        openAuthModal: () => setAuthModalOpen(true),
        closeAuthModal: () => setAuthModalOpen(false),
        clearAuthBanner: () => setAuthBannerMsg(null),
        setSyncStatus,
        completeClientSignIn,
        refreshAuth,
        updateDisplayName,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  return useContext(AuthContext);
}
