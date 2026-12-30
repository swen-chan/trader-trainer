import { ReplaySession } from '../types/trading';

export type UserTier = 'FREE' | 'PRO';

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
  tier: UserTier;
  proExpiresAt: number | null;
  createdAt: number;
}

export interface AuthProvidersStatus {
  google: boolean;
  emailOtp: boolean;
}

export interface AuthMeResponse {
  authenticated: boolean;
  user: AuthUser | null;
  providers: AuthProvidersStatus;
}

export async function fetchAuthMe(): Promise<AuthMeResponse> {
  try {
    const resp = await fetch('/api/auth?action=me', {
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (!resp.ok) {
      return { authenticated: false, user: null, providers: { google: false, emailOtp: false } };
    }
    const ct = resp.headers.get('content-type') || '';
    if (!ct.includes('application/json')) {
      return { authenticated: false, user: null, providers: { google: false, emailOtp: false } };
    }
    const json = (await resp.json()) as Partial<AuthMeResponse>;
    return {
      authenticated: Boolean(json.authenticated && json.user),
      user: json.user ?? null,
      providers: json.providers ?? { google: false, emailOtp: false },
    };
  } catch {
    return { authenticated: false, user: null, providers: { google: false, emailOtp: false } };
  }
}

export async function requestEmailOtp(
  email: string,
  lang: 'zh' | 'en'
): Promise<{ ok: boolean; cooldownSec?: number; error?: string }> {
  try {
    const resp = await fetch('/api/auth?action=otp-request', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, lang }),
    });
    const json = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      cooldownSec?: number;
      error?: string;
    };
    if (!resp.ok || !json.ok) {
      return { ok: false, error: json.error || `HTTP ${resp.status}` };
    }
    return { ok: true, cooldownSec: json.cooldownSec ?? 45 };
  } catch {
    return { ok: false, error: 'Network error' };
  }
}

export async function verifyEmailOtp(
  email: string,
  code: string
): Promise<{ ok: boolean; user?: AuthUser; error?: string }> {
  try {
    const resp = await fetch('/api/auth?action=otp-verify', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, code }),
    });
    const json = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      user?: AuthUser;
      error?: string;
    };
    if (!resp.ok || !json.ok || !json.user) {
      return { ok: false, error: json.error || `HTTP ${resp.status}` };
    }
    return { ok: true, user: json.user };
  } catch {
    return { ok: false, error: 'Network error' };
  }
}

export async function updateProfileDisplayName(
  displayName: string
): Promise<{ ok: boolean; user?: AuthUser; error?: string }> {
  try {
    const resp = await fetch('/api/auth?action=profile', {
      method: 'PATCH',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName }),
    });
    const json = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      user?: AuthUser;
      error?: string;
    };
    if (!resp.ok || !json.ok || !json.user) {
      return { ok: false, error: json.error || `HTTP ${resp.status}` };
    }
    return { ok: true, user: json.user };
  } catch {
    return { ok: false, error: 'Network error' };
  }
}

export async function logoutAuth(): Promise<void> {
  try {
    await fetch('/api/auth?action=logout', {
      method: 'POST',
      credentials: 'same-origin',
    });
  } catch {
    // ignore
  }
}

export async function fetchCloudArchives(): Promise<ReplaySession[] | null> {
  try {
    const resp = await fetch('/api/archives', {
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (!resp.ok) return null;
    const ct = resp.headers.get('content-type') || '';
    if (!ct.includes('application/json')) return null;
    const json = (await resp.json()) as { sessions?: ReplaySession[] };
    return Array.isArray(json.sessions) ? json.sessions : [];
  } catch {
    return null;
  }
}

export async function pushCloudArchive(session: ReplaySession): Promise<boolean> {
  try {
    const resp = await fetch('/api/archives', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session }),
    });
    return resp.ok;
  } catch {
    return false;
  }
}

export async function pushCloudArchivesBatch(sessions: ReplaySession[]): Promise<number> {
  if (sessions.length === 0) return 0;
  try {
    const resp = await fetch('/api/archives', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessions }),
    });
    if (!resp.ok) return 0;
    const json = (await resp.json().catch(() => ({}))) as { synced?: number };
    return typeof json.synced === 'number' ? json.synced : 0;
  } catch {
    return 0;
  }
}

export async function deleteCloudArchive(id: string): Promise<boolean> {
  try {
    const resp = await fetch(`/api/archives?id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
      credentials: 'same-origin',
    });
    return resp.ok;
  } catch {
    return false;
  }
}

export interface ApiKeyInfo {
  id: string;
  label: string;
  keyPrefix: string;
  lastUsedAt: number | null;
  createdAt: number;
}

export async function fetchApiKeys(): Promise<ApiKeyInfo[]> {
  try {
    const resp = await fetch('/api/auth?action=api-keys', {
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (!resp.ok) return [];
    const ct = resp.headers.get('content-type') || '';
    if (!ct.includes('application/json')) return [];
    const json = (await resp.json()) as { keys?: ApiKeyInfo[] };
    return Array.isArray(json.keys) ? json.keys : [];
  } catch {
    return [];
  }
}

export async function createApiKey(
  label: string
): Promise<{ ok: boolean; apiKey?: string; key?: ApiKeyInfo; error?: string }> {
  try {
    const resp = await fetch('/api/auth?action=api-keys', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label }),
    });
    const json = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      apiKey?: string;
      key?: ApiKeyInfo;
      error?: string;
    };
    if (!resp.ok || !json.ok || !json.apiKey) {
      return { ok: false, error: json.error || `HTTP ${resp.status}` };
    }
    return { ok: true, apiKey: json.apiKey, key: json.key };
  } catch {
    return { ok: false, error: 'Network error' };
  }
}

export async function revokeApiKey(id: string): Promise<boolean> {
  try {
    const resp = await fetch(`/api/auth?action=api-keys&id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
      credentials: 'same-origin',
    });
    return resp.ok;
  } catch {
    return false;
  }
}
