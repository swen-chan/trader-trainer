import { NeonQueryFunction, neon } from '@neondatabase/serverless';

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

interface StoredUser extends AuthUser {
  googleSub: string | null;
  updatedAt: number;
}

interface StoredSession {
  tokenHash: string;
  userId: string;
  expiresAt: number;
  createdAt: number;
}

interface StoredOtp {
  id: string;
  email: string;
  salt: string;
  codeHash: string;
  attempts: number;
  expiresAt: number;
  consumed: boolean;
  createdAt: number;
}

export interface ApiKeyInfo {
  id: string;
  label: string;
  keyPrefix: string;
  lastUsedAt: number | null;
  createdAt: number;
}

interface StoredApiKey extends ApiKeyInfo {
  userId: string;
  keyHash: string;
}

export const SESSION_COOKIE_NAME = 'tt_session';
const OAUTH_STATE_COOKIE_NAME = 'tt_oauth_state';
const AUTH_RETURN_COOKIE_NAME = 'tt_auth_return';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
const OTP_MAX_ATTEMPTS = 5;
const OTP_COOLDOWN_MS = 45 * 1000;
const MAX_API_KEYS_PER_USER = 5;

// Ephemeral in-memory fallback (for local dev without DATABASE_URL & Vitest unit tests)
const memUsers = new Map<string, StoredUser>();
const memSessions = new Map<string, StoredSession>();
const memOtps: StoredOtp[] = [];
const memApiKeys = new Map<string, StoredApiKey>();
const otpEmailLastSent = new Map<string, number>();
const otpIpRateWindow = new Map<string, { count: number; resetAt: number }>();

let pgAuthReady = false;

export function resetAuthMemoryStoreForTests(): void {
  memUsers.clear();
  memSessions.clear();
  memOtps.length = 0;
  memApiKeys.clear();
  otpEmailLastSent.clear();
  otpIpRateWindow.clear();
}

function getEnv(key: string): string {
  const env =
    (globalThis as unknown as { process?: { env?: Record<string, string | undefined> } }).process
      ?.env ?? {};
  return (env[key] || '').trim();
}

export function getAuthPostgresUrl(): string {
  return (
    getEnv('DATABASE_URL') ||
    getEnv('POSTGRES_URL') ||
    getEnv('STORAGE_DATABASE_URL') ||
    getEnv('STORAGE_POSTGRES_URL') ||
    ''
  );
}

export function getAuthPostgresSql(): NeonQueryFunction<false, false> | null {
  const url = getAuthPostgresUrl();
  return url ? neon(url) : null;
}

export async function ensureAuthTables(sql: NeonQueryFunction<false, false>): Promise<void> {
  if (pgAuthReady) return;
  await sql`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      google_sub TEXT UNIQUE,
      display_name TEXT NOT NULL,
      avatar_url TEXT,
      tier TEXT NOT NULL DEFAULT 'FREE',
      pro_expires_at BIGINT,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS auth_sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at BIGINT NOT NULL,
      created_at BIGINT NOT NULL
    )
  `;
  await sql`
    CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions (user_id)
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS auth_otps (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      salt TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      expires_at BIGINT NOT NULL,
      consumed BOOLEAN NOT NULL DEFAULT FALSE,
      created_at BIGINT NOT NULL
    )
  `;
  await sql`
    CREATE INDEX IF NOT EXISTS idx_auth_otps_email_created ON auth_otps (email, created_at DESC)
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS api_keys (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      key_prefix TEXT NOT NULL,
      key_hash TEXT UNIQUE NOT NULL,
      last_used_at BIGINT,
      created_at BIGINT NOT NULL
    )
  `;
  await sql`
    CREATE INDEX IF NOT EXISTS idx_api_keys_user ON api_keys (user_id, created_at DESC)
  `;
  pgAuthReady = true;
}

export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function randomHex(byteLen: number): string {
  const buf = new Uint8Array(byteLen);
  globalThis.crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
}

function randomSixDigitCode(): string {
  const arr = new Uint32Array(1);
  // Rejection sampling to avoid modulo bias
  const limit = Math.floor(0x100000000 / 900000) * 900000;
  let val = 0;
  do {
    globalThis.crypto.getRandomValues(arr);
    val = arr[0];
  } while (val >= limit);
  return String(100000 + (val % 900000));
}

export function timingSafeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.get('cookie') || '';
  const out: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

function isSecureRequest(req: Request): boolean {
  const xfProto = (req.headers.get('x-forwarded-proto') || '').toLowerCase();
  if (xfProto === 'https') return true;
  try {
    return new URL(req.url).protocol === 'https:';
  } catch {
    return true;
  }
}

function buildCookie(
  name: string,
  value: string,
  opts: { maxAgeSec: number; secure: boolean; httpOnly?: boolean }
): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(opts.maxAgeSec))}`,
  ];
  if (opts.httpOnly !== false) parts.push('HttpOnly');
  if (opts.secure) parts.push('Secure');
  return parts.join('; ');
}

export function isAllowedSameOrigin(req: Request): boolean {
  const reqHost = new URL(req.url).host.toLowerCase();
  const origin = req.headers.get('origin');
  const referer = req.headers.get('referer');
  const check = (val: string) => {
    try {
      const h = new URL(val).host.toLowerCase();
      return (
        h === reqHost ||
        h.endsWith('.tradertrainer.app') ||
        h === 'tradertrainer.app' ||
        h.endsWith('.vercel.app') ||
        h.startsWith('localhost:') ||
        h === 'localhost'
      );
    } catch {
      return false;
    }
  };
  if (origin) return check(origin);
  if (referer) return check(referer);
  // Allow localhost / unit test requests without Origin header
  return reqHost.startsWith('localhost') || reqHost.startsWith('127.0.0.1');
}

function getClientIp(req: Request): string {
  const xff = req.headers.get('x-forwarded-for') || '';
  const first = xff.split(',')[0]?.trim();
  return first || req.headers.get('x-real-ip') || 'unknown';
}

function sanitizeDisplayName(raw: string, fallbackEmail: string): string {
  const cleaned = raw.replace(/[\r\n\t<>&"'`]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 20);
  if (cleaned.length >= 2) return cleaned;
  const prefix = fallbackEmail.split('@')[0] || 'Trader';
  const fallback = prefix.replace(/[^a-zA-Z0-9_\-\u4e00-\u9fa5 ]/g, '').trim().slice(0, 20);
  return fallback.length >= 2 ? fallback : 'Trader';
}

function normalizeEmail(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  if (!email || email.length > 160) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return email;
}

export function rowToAuthUser(row: Record<string, unknown>): AuthUser {
  const proExpRaw = row.pro_expires_at !== null && row.pro_expires_at !== undefined ? Number(row.pro_expires_at) : null;
  const rawTier = String(row.tier || 'FREE').toUpperCase();
  const isProActive = rawTier === 'PRO' && (!proExpRaw || proExpRaw > Date.now());
  return {
    id: String(row.id),
    email: String(row.email),
    displayName: String(row.display_name || 'Trader'),
    avatarUrl: row.avatar_url ? String(row.avatar_url) : null,
    tier: isProActive ? 'PRO' : 'FREE',
    proExpiresAt: proExpRaw,
    createdAt: Number(row.created_at || Date.now()),
  };
}

function storedToAuthUser(u: StoredUser): AuthUser {
  const isProActive = u.tier === 'PRO' && (!u.proExpiresAt || u.proExpiresAt > Date.now());
  return {
    id: u.id,
    email: u.email,
    displayName: u.displayName,
    avatarUrl: u.avatarUrl,
    tier: isProActive ? 'PRO' : 'FREE',
    proExpiresAt: u.proExpiresAt,
    createdAt: u.createdAt,
  };
}

async function upsertUser(params: {
  email: string;
  googleSub?: string | null;
  displayName?: string | null;
  avatarUrl?: string | null;
}): Promise<AuthUser> {
  const now = Date.now();
  const email = params.email.trim().toLowerCase();
  const safeName = sanitizeDisplayName(params.displayName || '', email);
  const avatarUrl = params.avatarUrl ? params.avatarUrl.slice(0, 500) : null;
  const googleSub = params.googleSub ? params.googleSub.slice(0, 128) : null;

  const sql = getAuthPostgresSql();
  if (sql) {
    await ensureAuthTables(sql);
    let existingRows: Record<string, unknown>[] = [];
    if (googleSub) {
      existingRows = (await sql`
        SELECT * FROM users WHERE google_sub = ${googleSub} OR email = ${email} LIMIT 1
      `) as Record<string, unknown>[];
    } else {
      existingRows = (await sql`
        SELECT * FROM users WHERE email = ${email} LIMIT 1
      `) as Record<string, unknown>[];
    }

    if (existingRows.length > 0) {
      const ex = existingRows[0];
      const nextSub = googleSub || (ex.google_sub ? String(ex.google_sub) : null);
      const nextAvatar = avatarUrl || (ex.avatar_url ? String(ex.avatar_url) : null);
      const updated = (await sql`
        UPDATE users
        SET google_sub = ${nextSub},
            avatar_url = ${nextAvatar},
            updated_at = ${now}
        WHERE id = ${String(ex.id)}
        RETURNING *
      `) as Record<string, unknown>[];
      return rowToAuthUser(updated[0]);
    }

    const id = `usr_${randomHex(10)}`;
    const inserted = (await sql`
      INSERT INTO users (id, email, google_sub, display_name, avatar_url, tier, pro_expires_at, created_at, updated_at)
      VALUES (${id}, ${email}, ${googleSub}, ${safeName}, ${avatarUrl}, 'FREE', ${null}, ${now}, ${now})
      RETURNING *
    `) as Record<string, unknown>[];
    return rowToAuthUser(inserted[0]);
  }

  // Memory fallback
  let existing: StoredUser | undefined;
  for (const u of memUsers.values()) {
    if ((googleSub && u.googleSub === googleSub) || u.email === email) {
      existing = u;
      break;
    }
  }
  if (existing) {
    if (googleSub) existing.googleSub = googleSub;
    if (avatarUrl) existing.avatarUrl = avatarUrl;
    existing.updatedAt = now;
    return storedToAuthUser(existing);
  }

  const created: StoredUser = {
    id: `usr_${randomHex(10)}`,
    email,
    googleSub,
    displayName: safeName,
    avatarUrl,
    tier: 'FREE',
    proExpiresAt: null,
    createdAt: now,
    updatedAt: now,
  };
  memUsers.set(created.id, created);
  return storedToAuthUser(created);
}

async function createSessionToken(userId: string): Promise<string> {
  const rawToken = randomHex(32);
  const tokenHash = await sha256Hex(rawToken);
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;

  const sql = getAuthPostgresSql();
  if (sql) {
    await ensureAuthTables(sql);
    await sql`
      INSERT INTO auth_sessions (token_hash, user_id, expires_at, created_at)
      VALUES (${tokenHash}, ${userId}, ${expiresAt}, ${now})
    `;
    return rawToken;
  }

  memSessions.set(tokenHash, { tokenHash, userId, expiresAt, createdAt: now });
  return rawToken;
}

async function revokeSessionToken(rawToken: string): Promise<void> {
  if (!rawToken) return;
  const tokenHash = await sha256Hex(rawToken);
  const sql = getAuthPostgresSql();
  if (sql) {
    await ensureAuthTables(sql);
    await sql`DELETE FROM auth_sessions WHERE token_hash = ${tokenHash}`;
    return;
  }
  memSessions.delete(tokenHash);
}

/**
 * Shared authentication helper used by both `api/auth.ts` and `api/archives.ts`.
 * Resolves the signed-in user from the `tt_session` HttpOnly cookie, or returns null.
 */
export async function findAuthUserById(userId: string): Promise<AuthUser | null> {
  if (!userId) return null;
  const sql = getAuthPostgresSql();
  if (sql) {
    await ensureAuthTables(sql);
    const rows = (await sql`
      SELECT * FROM users WHERE id = ${userId} LIMIT 1
    `) as Record<string, unknown>[];
    if (rows.length === 0) return null;
    return rowToAuthUser(rows[0]);
  }
  const u = memUsers.get(userId);
  return u ? storedToAuthUser(u) : null;
}

function sanitizeSafeReturnTo(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return null;
  }
  if (/[\r\n]/.test(trimmed) || trimmed.length > 2048) return null;
  return trimmed;
}

export async function resolveAuthenticatedUser(req: Request): Promise<AuthUser | null> {
  const cookies = parseCookies(req);
  const rawToken = cookies[SESSION_COOKIE_NAME];
  if (!rawToken || rawToken.length < 32) return null;

  const tokenHash = await sha256Hex(rawToken);
  const now = Date.now();

  const sql = getAuthPostgresSql();
  if (sql) {
    await ensureAuthTables(sql);
    const rows = (await sql`
      SELECT u.*
      FROM auth_sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ${tokenHash} AND s.expires_at > ${now}
      LIMIT 1
    `) as Record<string, unknown>[];
    if (rows.length === 0) return null;
    return rowToAuthUser(rows[0]);
  }

  const sess = memSessions.get(tokenHash);
  if (!sess || sess.expiresAt <= now) return null;
  const user = memUsers.get(sess.userId);
  return user ? storedToAuthUser(user) : null;
}

/**
 * Resolves the signed-in user from an `Authorization: Bearer tt_live_...` header
 * (or `?apiKey=tt_live_...` fallback for clients that cannot send custom headers).
 */
export async function resolveUserFromApiKey(req: Request): Promise<AuthUser | null> {
  const authHeader = (req.headers.get('authorization') || '').trim();
  let rawKey = '';
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    rawKey = authHeader.slice(7).trim();
  } else {
    const xKey = (req.headers.get('x-api-key') || '').trim();
    if (xKey) {
      rawKey = xKey;
    } else {
      try {
        const u = new URL(req.url);
        rawKey = (u.searchParams.get('apiKey') || '').trim();
      } catch {
        rawKey = '';
      }
    }
  }
  if (!rawKey || !rawKey.startsWith('tt_live_') || rawKey.length < 32) return null;

  const keyHash = await sha256Hex(rawKey);
  const now = Date.now();
  const sql = getAuthPostgresSql();
  if (sql) {
    await ensureAuthTables(sql);
    const rows = (await sql`
      SELECT u.*, k.id AS api_key_id
      FROM api_keys k
      JOIN users u ON u.id = k.user_id
      WHERE k.key_hash = ${keyHash}
      LIMIT 1
    `) as Record<string, unknown>[];
    if (rows.length === 0) return null;
    const keyId = String(rows[0].api_key_id);
    // Fire-and-forget last_used_at update
    void sql`UPDATE api_keys SET last_used_at = ${now} WHERE id = ${keyId}`.catch(() => {});
    return rowToAuthUser(rows[0]);
  }

  for (const k of memApiKeys.values()) {
    if (k.keyHash === keyHash) {
      k.lastUsedAt = now;
      const u = memUsers.get(k.userId);
      return u ? storedToAuthUser(u) : null;
    }
  }
  return null;
}

function sanitizeKeyLabel(raw: string): string {
  const cleaned = raw.replace(/[\r\n\t<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 32);
  return cleaned || 'MCP Client';
}

function jsonResponse(body: unknown, status = 200, extraHeaders?: Headers): Response {
  const headers = extraHeaders ? new Headers(extraHeaders) : new Headers();
  headers.set('Content-Type', 'application/json; charset=utf-8');
  headers.set('Cache-Control', 'no-store');
  headers.set('X-Content-Type-Options', 'nosniff');
  return new Response(JSON.stringify(body), { status, headers });
}

function getProvidersStatus(): { google: boolean; emailOtp: boolean } {
  return {
    google: Boolean(getEnv('GOOGLE_CLIENT_ID') && getEnv('GOOGLE_CLIENT_SECRET')),
    emailOtp: Boolean(getEnv('RESEND_API_KEY')),
  };
}

export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const action = (url.searchParams.get('action') || 'me').toLowerCase();

  try {
    if (action === 'me') {
      const user = await resolveAuthenticatedUser(req);
      const wantDiag = url.searchParams.get('diag') === '1';
      return jsonResponse({
        authenticated: Boolean(user),
        user,
        providers: getProvidersStatus(),
        ...(wantDiag
          ? {
              diag: {
                hasGoogleClientId: Boolean(getEnv('GOOGLE_CLIENT_ID')),
                hasGoogleClientSecret: Boolean(getEnv('GOOGLE_CLIENT_SECRET')),
                hasResendApiKey: Boolean(getEnv('RESEND_API_KEY')),
                hasDatabaseUrl: Boolean(getAuthPostgresUrl()),
                vercelEnv: getEnv('VERCEL_ENV') || null,
                gitBranch: getEnv('VERCEL_GIT_COMMIT_REF') || null,
              },
            }
          : {}),
      });
    }

    if (action === 'api-keys') {
      const user = await resolveAuthenticatedUser(req);
      if (!user) return jsonResponse({ error: 'Unauthorized' }, 401);
      const sql = getAuthPostgresSql();
      if (sql) {
        await ensureAuthTables(sql);
        const rows = (await sql`
          SELECT id, label, key_prefix, last_used_at, created_at
          FROM api_keys
          WHERE user_id = ${user.id}
          ORDER BY created_at DESC
        `) as Record<string, unknown>[];
        const keys: ApiKeyInfo[] = rows.map((r) => ({
          id: String(r.id),
          label: String(r.label),
          keyPrefix: String(r.key_prefix),
          lastUsedAt: r.last_used_at ? Number(r.last_used_at) : null,
          createdAt: Number(r.created_at),
        }));
        return jsonResponse({ ok: true, keys });
      }
      const keys: ApiKeyInfo[] = Array.from(memApiKeys.values())
        .filter((k) => k.userId === user.id)
        .sort((a, b) => b.createdAt - a.createdAt)
        .map(({ id, label, keyPrefix, lastUsedAt, createdAt }) => ({
          id,
          label,
          keyPrefix,
          lastUsedAt,
          createdAt,
        }));
      return jsonResponse({ ok: true, keys });
    }

    if (action === 'google-start') {
      const clientId = getEnv('GOOGLE_CLIENT_ID');
      const clientSecret = getEnv('GOOGLE_CLIENT_SECRET');
      if (!clientId || !clientSecret) {
        return Response.redirect(`${url.origin}/?auth_error=google_not_configured`, 302);
      }

      const state = randomHex(24);
      const returnTo = sanitizeSafeReturnTo(url.searchParams.get('returnTo'));
      const redirectUri = `${url.origin}/api/auth/google/callback`;
      const googleUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      googleUrl.searchParams.set('client_id', clientId);
      googleUrl.searchParams.set('redirect_uri', redirectUri);
      googleUrl.searchParams.set('response_type', 'code');
      googleUrl.searchParams.set('scope', 'openid email profile');
      googleUrl.searchParams.set('state', state);
      googleUrl.searchParams.set('prompt', 'select_account');

      const secure = isSecureRequest(req);
      const headers = new Headers();
      headers.set('Location', googleUrl.toString());
      headers.set('Cache-Control', 'no-store');
      headers.append(
        'Set-Cookie',
        buildCookie(OAUTH_STATE_COOKIE_NAME, state, {
          maxAgeSec: 600,
          secure,
        })
      );
      if (returnTo) {
        headers.append(
          'Set-Cookie',
          buildCookie(AUTH_RETURN_COOKIE_NAME, returnTo, {
            maxAgeSec: 600,
            secure,
          })
        );
      } else {
        headers.append(
          'Set-Cookie',
          buildCookie(AUTH_RETURN_COOKIE_NAME, '', { maxAgeSec: 0, secure })
        );
      }
      return new Response(null, { status: 302, headers });
    }

    if (action === 'google-callback') {
      const clientId = getEnv('GOOGLE_CLIENT_ID');
      const clientSecret = getEnv('GOOGLE_CLIENT_SECRET');
      const code = url.searchParams.get('code') || '';
      const state = url.searchParams.get('state') || '';
      const oauthErr = url.searchParams.get('error');

      if (oauthErr) {
        return Response.redirect(`${url.origin}/?auth_error=google_cancelled`, 302);
      }
      if (!clientId || !clientSecret) {
        return Response.redirect(`${url.origin}/?auth_error=google_not_configured`, 302);
      }

      const cookies = parseCookies(req);
      const expectedState = cookies[OAUTH_STATE_COOKIE_NAME] || '';
      if (!code || !state || !expectedState || !timingSafeHexEqual(state, expectedState)) {
        return jsonResponse({ error: 'Invalid OAuth state' }, 400);
      }

      const redirectUri = `${url.origin}/api/auth/google/callback`;
      const tokenResp = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
        }).toString(),
      });
      if (!tokenResp.ok) {
        console.warn('[auth] google token exchange failed:', tokenResp.status);
        return Response.redirect(`${url.origin}/?auth_error=google_token_failed`, 302);
      }
      const tokenJson = (await tokenResp.json()) as { access_token?: string };
      if (!tokenJson.access_token) {
        return Response.redirect(`${url.origin}/?auth_error=google_token_missing`, 302);
      }

      const userinfoResp = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
        headers: { Authorization: `Bearer ${tokenJson.access_token}` },
      });
      if (!userinfoResp.ok) {
        return Response.redirect(`${url.origin}/?auth_error=google_profile_failed`, 302);
      }
      const profile = (await userinfoResp.json()) as {
        sub?: string;
        email?: string;
        email_verified?: boolean;
        name?: string;
        picture?: string;
      };
      if (!profile.email || profile.email_verified === false) {
        return Response.redirect(`${url.origin}/?auth_error=google_email_unverified`, 302);
      }

      const user = await upsertUser({
        email: profile.email,
        googleSub: profile.sub || null,
        displayName: profile.name || null,
        avatarUrl: profile.picture || null,
      });
      const sessionToken = await createSessionToken(user.id);

      const secure = isSecureRequest(req);
      const safeReturnTo = sanitizeSafeReturnTo(cookies[AUTH_RETURN_COOKIE_NAME] || null);
      const targetLocation = safeReturnTo ? `${url.origin}${safeReturnTo}` : `${url.origin}/?auth=ok`;
      const headers = new Headers();
      headers.set('Location', targetLocation);
      headers.set('Cache-Control', 'no-store');
      headers.append(
        'Set-Cookie',
        buildCookie(SESSION_COOKIE_NAME, sessionToken, {
          maxAgeSec: Math.floor(SESSION_TTL_MS / 1000),
          secure,
        })
      );
      headers.append(
        'Set-Cookie',
        buildCookie(OAUTH_STATE_COOKIE_NAME, '', { maxAgeSec: 0, secure })
      );
      headers.append(
        'Set-Cookie',
        buildCookie(AUTH_RETURN_COOKIE_NAME, '', { maxAgeSec: 0, secure })
      );
      return new Response(null, { status: 302, headers });
    }

    return jsonResponse({ error: 'Unknown auth action' }, 400);
  } catch (err) {
    console.error('[auth] GET error:', err);
    return jsonResponse({ error: 'Internal auth error' }, 500);
  }
}

export async function POST(req: Request): Promise<Response> {
  if (!isAllowedSameOrigin(req)) {
    return jsonResponse({ error: 'Forbidden origin' }, 403);
  }

  const url = new URL(req.url);
  const action = (url.searchParams.get('action') || '').toLowerCase();

  try {
    if (action === 'api-keys') {
      const user = await resolveAuthenticatedUser(req);
      if (!user) return jsonResponse({ error: 'Unauthorized' }, 401);
      const body = (await req.json().catch(() => ({}))) as { label?: string };
      const label = sanitizeKeyLabel(String(body.label || ''));
      const rawKey = `tt_live_${randomHex(24)}`;
      const keyPrefix = `${rawKey.slice(0, 14)}…`;
      const keyHash = await sha256Hex(rawKey);
      const id = `key_${randomHex(8)}`;
      const now = Date.now();

      const sql = getAuthPostgresSql();
      if (sql) {
        await ensureAuthTables(sql);
        const countRows = (await sql`
          SELECT COUNT(*)::int AS cnt FROM api_keys WHERE user_id = ${user.id}
        `) as Record<string, unknown>[];
        if (Number(countRows[0]?.cnt ?? 0) >= MAX_API_KEYS_PER_USER) {
          return jsonResponse(
            { error: `Maximum ${MAX_API_KEYS_PER_USER} active API keys per account. Revoke an old key first.` },
            400
          );
        }
        await sql`
          INSERT INTO api_keys (id, user_id, label, key_prefix, key_hash, last_used_at, created_at)
          VALUES (${id}, ${user.id}, ${label}, ${keyPrefix}, ${keyHash}, ${null}, ${now})
        `;
      } else {
        const existingCount = Array.from(memApiKeys.values()).filter(
          (k) => k.userId === user.id
        ).length;
        if (existingCount >= MAX_API_KEYS_PER_USER) {
          return jsonResponse(
            { error: `Maximum ${MAX_API_KEYS_PER_USER} active API keys per account. Revoke an old key first.` },
            400
          );
        }
        memApiKeys.set(id, {
          id,
          userId: user.id,
          label,
          keyPrefix,
          keyHash,
          lastUsedAt: null,
          createdAt: now,
        });
      }

      return jsonResponse({
        ok: true,
        apiKey: rawKey,
        key: { id, label, keyPrefix, lastUsedAt: null, createdAt: now },
      });
    }

    if (action === 'logout') {
      const cookies = parseCookies(req);
      await revokeSessionToken(cookies[SESSION_COOKIE_NAME] || '');
      const headers = new Headers();
      headers.append(
        'Set-Cookie',
        buildCookie(SESSION_COOKIE_NAME, '', {
          maxAgeSec: 0,
          secure: isSecureRequest(req),
        })
      );
      return jsonResponse({ ok: true }, 200, headers);
    }

    if (action === 'otp-request') {
      const resendKey = getEnv('RESEND_API_KEY');
      if (!resendKey) {
        return jsonResponse({ error: 'Email OTP is not configured yet' }, 503);
      }

      const body = (await req.json().catch(() => ({}))) as { email?: string; lang?: string };
      const email = normalizeEmail(String(body.email || ''));
      if (!email) {
        return jsonResponse({ error: 'Invalid email address' }, 400);
      }

      const now = Date.now();
      const lastSent = otpEmailLastSent.get(email) || 0;
      if (now - lastSent < OTP_COOLDOWN_MS) {
        const waitSec = Math.ceil((OTP_COOLDOWN_MS - (now - lastSent)) / 1000);
        return jsonResponse({ error: `Please wait ${waitSec}s before requesting another code`, retryAfterSec: waitSec }, 429);
      }

      const ip = getClientIp(req);
      const ipWin = otpIpRateWindow.get(ip);
      if (ipWin && now < ipWin.resetAt) {
        if (ipWin.count >= 8) {
          return jsonResponse({ error: 'Too many verification requests. Try again later.' }, 429);
        }
        ipWin.count++;
      } else {
        otpIpRateWindow.set(ip, { count: 1, resetAt: now + 3600 * 1000 });
      }

      const code = randomSixDigitCode();
      const salt = randomHex(12);
      const codeHash = await sha256Hex(`${email}:${code}:${salt}`);
      const otpId = `otp_${randomHex(8)}`;
      const expiresAt = now + OTP_TTL_MS;

      const sql = getAuthPostgresSql();
      if (sql) {
        await ensureAuthTables(sql);
        await sql`
          INSERT INTO auth_otps (id, email, salt, code_hash, attempts, expires_at, consumed, created_at)
          VALUES (${otpId}, ${email}, ${salt}, ${codeHash}, 0, ${expiresAt}, FALSE, ${now})
        `;
      } else {
        memOtps.push({
          id: otpId,
          email,
          salt,
          codeHash,
          attempts: 0,
          expiresAt,
          consumed: false,
          createdAt: now,
        });
      }

      const isEn = body.lang === 'en';
      const fromEmail = getEnv('RESEND_FROM_EMAIL') || 'Trader Trainer <noreply@tradertrainer.app>';
      const subject = isEn
        ? `${code} is your Trader Trainer login code`
        : `【Trader Trainer】你的登录验证码：${code}`;
      const html = isEn
        ? `<div style="font-family:Inter,system-ui,sans-serif;background:#0b0e11;color:#eaecef;padding:28px;border-radius:8px;max-width:460px;">
             <div style="font-size:12px;letter-spacing:0.08em;color:#00d084;font-weight:600;margin-bottom:10px;">TRADER TRAINER</div>
             <h2 style="margin:0 0 12px;font-size:18px;color:#ffffff;">Your sign-in verification code</h2>
             <div style="font-family:monospace;font-size:30px;font-weight:700;letter-spacing:6px;color:#f0b90b;background:#161a20;padding:14px 18px;border-radius:6px;display:inline-block;margin:8px 0 16px;">${code}</div>
             <p style="margin:0 0 8px;font-size:13px;color:#9aa4b2;">This code expires in 10 minutes. If you did not request it, you can safely ignore this email.</p>
           </div>`
        : `<div style="font-family:Inter,system-ui,sans-serif;background:#0b0e11;color:#eaecef;padding:28px;border-radius:8px;max-width:460px;">
             <div style="font-size:12px;letter-spacing:0.08em;color:#00d084;font-weight:600;margin-bottom:10px;">TRADER TRAINER</div>
             <h2 style="margin:0 0 12px;font-size:18px;color:#ffffff;">你的登录验证码</h2>
             <div style="font-family:monospace;font-size:30px;font-weight:700;letter-spacing:6px;color:#f0b90b;background:#161a20;padding:14px 18px;border-radius:6px;display:inline-block;margin:8px 0 16px;">${code}</div>
             <p style="margin:0 0 8px;font-size:13px;color:#9aa4b2;">验证码 10 分钟内有效，单次使用。如非本人操作请忽略此邮件。</p>
           </div>`;

      const mailResp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromEmail,
          to: [email],
          subject,
          html,
        }),
      });

      if (!mailResp.ok) {
        const errText = await mailResp.text().catch(() => '');
        console.warn('[auth] resend error:', mailResp.status, errText.slice(0, 200));
        return jsonResponse({ error: 'Failed to send verification email. Please try again.' }, 502);
      }

      otpEmailLastSent.set(email, now);
      return jsonResponse({ ok: true, cooldownSec: Math.floor(OTP_COOLDOWN_MS / 1000) });
    }

    if (action === 'otp-verify') {
      const body = (await req.json().catch(() => ({}))) as { email?: string; code?: string };
      const email = normalizeEmail(String(body.email || ''));
      const code = String(body.code || '').replace(/\s+/g, '');
      if (!email || !/^\d{6}$/.test(code)) {
        return jsonResponse({ error: 'Invalid email or 6-digit code' }, 400);
      }

      const now = Date.now();
      const sql = getAuthPostgresSql();
      if (sql) {
        await ensureAuthTables(sql);
        const rows = (await sql`
          SELECT * FROM auth_otps
          WHERE email = ${email} AND consumed = FALSE AND expires_at > ${now}
          ORDER BY created_at DESC
          LIMIT 1
        `) as Record<string, unknown>[];
        if (rows.length === 0) {
          return jsonResponse({ error: 'Verification code expired or invalid' }, 400);
        }
        const row = rows[0];
        const attempts = Number(row.attempts || 0);
        if (attempts >= OTP_MAX_ATTEMPTS) {
          await sql`UPDATE auth_otps SET consumed = TRUE WHERE id = ${String(row.id)}`;
          return jsonResponse({ error: 'Too many failed attempts. Please request a new code.' }, 429);
        }

        const expectedHash = await sha256Hex(`${email}:${code}:${String(row.salt)}`);
        if (!timingSafeHexEqual(expectedHash, String(row.code_hash))) {
          await sql`UPDATE auth_otps SET attempts = attempts + 1 WHERE id = ${String(row.id)}`;
          return jsonResponse({ error: 'Incorrect verification code' }, 400);
        }

        await sql`UPDATE auth_otps SET consumed = TRUE WHERE id = ${String(row.id)}`;
      } else {
        const latest = [...memOtps]
          .reverse()
          .find((o) => o.email === email && !o.consumed && o.expiresAt > now);
        if (!latest) {
          return jsonResponse({ error: 'Verification code expired or invalid' }, 400);
        }
        if (latest.attempts >= OTP_MAX_ATTEMPTS) {
          latest.consumed = true;
          return jsonResponse({ error: 'Too many failed attempts. Please request a new code.' }, 429);
        }
        const expectedHash = await sha256Hex(`${email}:${code}:${latest.salt}`);
        if (!timingSafeHexEqual(expectedHash, latest.codeHash)) {
          latest.attempts++;
          return jsonResponse({ error: 'Incorrect verification code' }, 400);
        }
        latest.consumed = true;
      }

      const user = await upsertUser({ email });
      const sessionToken = await createSessionToken(user.id);
      const headers = new Headers();
      headers.append(
        'Set-Cookie',
        buildCookie(SESSION_COOKIE_NAME, sessionToken, {
          maxAgeSec: Math.floor(SESSION_TTL_MS / 1000),
          secure: isSecureRequest(req),
        })
      );
      return jsonResponse({ ok: true, user }, 200, headers);
    }

    return jsonResponse({ error: 'Unknown auth action' }, 400);
  } catch (err) {
    console.error('[auth] POST error:', err);
    return jsonResponse({ error: 'Internal auth error' }, 500);
  }
}

export async function PATCH(req: Request): Promise<Response> {
  if (!isAllowedSameOrigin(req)) {
    return jsonResponse({ error: 'Forbidden origin' }, 403);
  }

  const url = new URL(req.url);
  const action = (url.searchParams.get('action') || 'profile').toLowerCase();
  if (action !== 'profile') {
    return jsonResponse({ error: 'Unknown action' }, 400);
  }

  try {
    const user = await resolveAuthenticatedUser(req);
    if (!user) {
      return jsonResponse({ error: 'Unauthorized' }, 401);
    }
    const body = (await req.json().catch(() => ({}))) as { displayName?: string };
    const nextName = sanitizeDisplayName(String(body.displayName || ''), user.email);
    const now = Date.now();

    const sql = getAuthPostgresSql();
    if (sql) {
      await ensureAuthTables(sql);
      const updated = (await sql`
        UPDATE users SET display_name = ${nextName}, updated_at = ${now}
        WHERE id = ${user.id}
        RETURNING *
      `) as Record<string, unknown>[];
      return jsonResponse({ ok: true, user: rowToAuthUser(updated[0]) });
    }

    const mem = memUsers.get(user.id);
    if (mem) {
      mem.displayName = nextName;
      mem.updatedAt = now;
      return jsonResponse({ ok: true, user: storedToAuthUser(mem) });
    }
    return jsonResponse({ error: 'User not found' }, 404);
  } catch (err) {
    console.error('[auth] PATCH error:', err);
    return jsonResponse({ error: 'Internal auth error' }, 500);
  }
}

export async function DELETE(req: Request): Promise<Response> {
  if (!isAllowedSameOrigin(req)) {
    return jsonResponse({ error: 'Forbidden origin' }, 403);
  }

  const url = new URL(req.url);
  const action = (url.searchParams.get('action') || '').toLowerCase();
  if (action !== 'api-keys') {
    return jsonResponse({ error: 'Unknown action' }, 400);
  }

  try {
    const user = await resolveAuthenticatedUser(req);
    if (!user) return jsonResponse({ error: 'Unauthorized' }, 401);
    const id = (url.searchParams.get('id') || '').trim();
    if (!id) return jsonResponse({ error: 'Missing key id' }, 400);

    const sql = getAuthPostgresSql();
    if (sql) {
      await ensureAuthTables(sql);
      await sql`DELETE FROM api_keys WHERE id = ${id} AND user_id = ${user.id}`;
      return jsonResponse({ ok: true, deletedId: id });
    }

    const found = memApiKeys.get(id);
    if (found && found.userId === user.id) {
      memApiKeys.delete(id);
    }
    return jsonResponse({ ok: true, deletedId: id });
  } catch (err) {
    console.error('[auth] DELETE error:', err);
    return jsonResponse({ error: 'Internal auth error' }, 500);
  }
}
