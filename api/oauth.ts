import { NeonQueryFunction } from '@neondatabase/serverless';
import {
  AuthUser,
  ensureAuthTables,
  findAuthUserById,
  getAuthPostgresSql,
  isAllowedSameOrigin,
  randomHex,
  resolveAuthenticatedUser,
  rowToAuthUser,
  sha256Hex,
  timingSafeHexEqual,
} from './auth.js';

export interface OAuthConnectionInfo {
  id: string;
  clientId: string;
  clientName: string;
  scope: string;
  lastUsedAt: number | null;
  createdAt: number;
}

interface StoredOAuthClient {
  clientId: string;
  clientName: string;
  redirectUris: string[];
  tokenEndpointAuthMethod: string;
  createdAt: number;
}

interface StoredOAuthCode {
  codeHash: string;
  clientId: string;
  userId: string;
  redirectUri: string;
  scope: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  resource: string | null;
  expiresAt: number;
  consumed: boolean;
  createdAt: number;
}

interface StoredOAuthToken {
  id: string;
  clientId: string;
  clientName: string;
  userId: string;
  scope: string;
  accessTokenHash: string;
  refreshTokenHash: string | null;
  accessExpiresAt: number;
  refreshExpiresAt: number;
  lastUsedAt: number | null;
  revoked: boolean;
  createdAt: number;
}

const DEFAULT_SCOPES = 'mcp:read mcp:trade mcp:backtest';
const ALLOWED_SCOPES = new Set(['mcp:read', 'mcp:trade', 'mcp:backtest']);
const AUTH_CODE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const ACCESS_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const REFRESH_TOKEN_TTL_MS = 180 * 24 * 60 * 60 * 1000; // 180 days

const OAUTH_CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Mcp-Protocol-Version, Mcp-Session-Id',
};

// In-memory fallback for local dev without DATABASE_URL & Vitest tests
const memClients = new Map<string, StoredOAuthClient>();
const memCodes = new Map<string, StoredOAuthCode>();
const memTokens = new Map<string, StoredOAuthToken>();
const dcrIpRateWindow = new Map<string, { count: number; resetAt: number }>();
const DCR_MAX_PER_HOUR = 30;
let pgOAuthReady = false;

export function resetOAuthMemoryStoreForTests(): void {
  memClients.clear();
  memCodes.clear();
  memTokens.clear();
  dcrIpRateWindow.clear();
}

function getOAuthClientIp(req: Request): string {
  const xff = req.headers.get('x-forwarded-for') || '';
  const first = xff.split(',')[0]?.trim();
  return first || req.headers.get('x-real-ip') || 'local';
}

async function ensureOAuthTables(sql: NeonQueryFunction<false, false>): Promise<void> {
  if (pgOAuthReady) return;
  await ensureAuthTables(sql);
  await sql`
    CREATE TABLE IF NOT EXISTS mcp_oauth_clients (
      client_id TEXT PRIMARY KEY,
      client_name TEXT NOT NULL,
      redirect_uris JSONB NOT NULL,
      token_endpoint_auth_method TEXT NOT NULL DEFAULT 'none',
      created_at BIGINT NOT NULL
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS mcp_oauth_codes (
      code_hash TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      redirect_uri TEXT NOT NULL,
      scope TEXT NOT NULL,
      code_challenge TEXT NOT NULL,
      code_challenge_method TEXT NOT NULL DEFAULT 'S256',
      resource TEXT,
      expires_at BIGINT NOT NULL,
      consumed BOOLEAN NOT NULL DEFAULT FALSE,
      created_at BIGINT NOT NULL
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS mcp_oauth_tokens (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      client_name TEXT NOT NULL,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      scope TEXT NOT NULL,
      access_token_hash TEXT UNIQUE NOT NULL,
      refresh_token_hash TEXT UNIQUE,
      access_expires_at BIGINT NOT NULL,
      refresh_expires_at BIGINT NOT NULL,
      last_used_at BIGINT,
      revoked BOOLEAN NOT NULL DEFAULT FALSE,
      created_at BIGINT NOT NULL
    )
  `;
  await sql`
    CREATE INDEX IF NOT EXISTS idx_mcp_oauth_tokens_user ON mcp_oauth_tokens (user_id, created_at DESC)
  `;
  pgOAuthReady = true;
}

function oauthJson(body: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...OAUTH_CORS_HEADERS,
      ...(extraHeaders || {}),
    },
  });
}

function oauthError(error: string, errorDescription: string, status = 400): Response {
  return oauthJson({ error, error_description: errorDescription }, status);
}

function sanitizeClientName(raw: unknown): string {
  const cleaned = String(raw || '')
    .replace(/[\r\n\t<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 64);
  return cleaned || 'AI MCP Client';
}

function normalizeScope(raw: unknown): string {
  const tokens = String(raw || '')
    .split(/\s+/)
    .map((s) => s.trim())
    .filter((s) => ALLOWED_SCOPES.has(s));
  if (tokens.length === 0) return DEFAULT_SCOPES;
  return Array.from(new Set(tokens)).join(' ');
}

export function isValidRedirectUri(raw: string): boolean {
  if (!raw || raw.length > 512 || /[\r\n\s]/.test(raw)) return false;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  const proto = parsed.protocol.toLowerCase();
  if (proto === 'https:') {
    return Boolean(parsed.hostname);
  }
  if (proto === 'http:') {
    const host = parsed.hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
  }
  // Allow native desktop app URI schemes (cursor://, antigravity://, vscode://, windsurf://, claude://, etc.)
  const forbidden = new Set(['javascript:', 'data:', 'vbscript:', 'file:', 'blob:', 'about:']);
  if (forbidden.has(proto)) return false;
  return /^[a-z][a-z0-9+.-]*:$/.test(proto);
}

async function computePkceS256(codeVerifier: string): Promise<string> {
  const bytes = new TextEncoder().encode(codeVerifier);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  const arr = new Uint8Array(digest);
  let binary = '';
  for (let i = 0; i < arr.length; i++) {
    binary += String.fromCharCode(arr[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function getClientById(clientId: string): Promise<StoredOAuthClient | null> {
  if (!clientId) return null;
  const sql = getAuthPostgresSql();
  if (sql) {
    await ensureOAuthTables(sql);
    const rows = (await sql`
      SELECT client_id, client_name, redirect_uris, token_endpoint_auth_method, created_at
      FROM mcp_oauth_clients
      WHERE client_id = ${clientId}
      LIMIT 1
    `) as Record<string, unknown>[];
    if (rows.length === 0) return null;
    const r = rows[0];
    const urisRaw = r.redirect_uris;
    const redirectUris = Array.isArray(urisRaw)
      ? urisRaw.map((u) => String(u))
      : typeof urisRaw === 'string'
        ? (JSON.parse(urisRaw) as string[])
        : [];
    return {
      clientId: String(r.client_id),
      clientName: String(r.client_name),
      redirectUris,
      tokenEndpointAuthMethod: String(r.token_endpoint_auth_method || 'none'),
      createdAt: Number(r.created_at || Date.now()),
    };
  }
  return memClients.get(clientId) || null;
}

async function saveClient(client: StoredOAuthClient): Promise<void> {
  const sql = getAuthPostgresSql();
  if (sql) {
    await ensureOAuthTables(sql);
    await sql`
      INSERT INTO mcp_oauth_clients (client_id, client_name, redirect_uris, token_endpoint_auth_method, created_at)
      VALUES (${client.clientId}, ${client.clientName}, ${JSON.stringify(client.redirectUris)}::jsonb, ${client.tokenEndpointAuthMethod}, ${client.createdAt})
    `;
    return;
  }
  memClients.set(client.clientId, client);
}

async function saveAuthCode(record: StoredOAuthCode): Promise<void> {
  const sql = getAuthPostgresSql();
  if (sql) {
    await ensureOAuthTables(sql);
    await sql`
      INSERT INTO mcp_oauth_codes (
        code_hash, client_id, user_id, redirect_uri, scope,
        code_challenge, code_challenge_method, resource, expires_at, consumed, created_at
      ) VALUES (
        ${record.codeHash}, ${record.clientId}, ${record.userId}, ${record.redirectUri}, ${record.scope},
        ${record.codeChallenge}, ${record.codeChallengeMethod}, ${record.resource}, ${record.expiresAt}, FALSE, ${record.createdAt}
      )
    `;
    return;
  }
  memCodes.set(record.codeHash, record);
}

async function consumeAuthCode(codeHash: string): Promise<StoredOAuthCode | null> {
  const now = Date.now();
  const sql = getAuthPostgresSql();
  if (sql) {
    await ensureOAuthTables(sql);
    const rows = (await sql`
      UPDATE mcp_oauth_codes
      SET consumed = TRUE
      WHERE code_hash = ${codeHash} AND consumed = FALSE AND expires_at > ${now}
      RETURNING *
    `) as Record<string, unknown>[];
    if (rows.length === 0) return null;
    const r = rows[0];
    return {
      codeHash: String(r.code_hash),
      clientId: String(r.client_id),
      userId: String(r.user_id),
      redirectUri: String(r.redirect_uri),
      scope: String(r.scope),
      codeChallenge: String(r.code_challenge),
      codeChallengeMethod: String(r.code_challenge_method || 'S256'),
      resource: r.resource ? String(r.resource) : null,
      expiresAt: Number(r.expires_at),
      consumed: true,
      createdAt: Number(r.created_at),
    };
  }
  const existing = memCodes.get(codeHash);
  if (!existing || existing.consumed || existing.expiresAt <= now) return null;
  existing.consumed = true;
  return existing;
}

async function issueTokenPair(params: {
  clientId: string;
  clientName: string;
  userId: string;
  scope: string;
}): Promise<{ accessToken: string; refreshToken: string; expiresInSec: number }> {
  const now = Date.now();
  const id = `tok_${randomHex(8)}`;
  const accessToken = `tt_oat_${randomHex(24)}`;
  const refreshToken = `tt_ort_${randomHex(24)}`;
  const accessTokenHash = await sha256Hex(accessToken);
  const refreshTokenHash = await sha256Hex(refreshToken);
  const accessExpiresAt = now + ACCESS_TOKEN_TTL_MS;
  const refreshExpiresAt = now + REFRESH_TOKEN_TTL_MS;

  const sql = getAuthPostgresSql();
  if (sql) {
    await ensureOAuthTables(sql);
    await sql`
      INSERT INTO mcp_oauth_tokens (
        id, client_id, client_name, user_id, scope,
        access_token_hash, refresh_token_hash,
        access_expires_at, refresh_expires_at, last_used_at, revoked, created_at
      ) VALUES (
        ${id}, ${params.clientId}, ${params.clientName}, ${params.userId}, ${params.scope},
        ${accessTokenHash}, ${refreshTokenHash},
        ${accessExpiresAt}, ${refreshExpiresAt}, ${null}, FALSE, ${now}
      )
    `;
  } else {
    memTokens.set(id, {
      id,
      clientId: params.clientId,
      clientName: params.clientName,
      userId: params.userId,
      scope: params.scope,
      accessTokenHash,
      refreshTokenHash,
      accessExpiresAt,
      refreshExpiresAt,
      lastUsedAt: null,
      revoked: false,
      createdAt: now,
    });
  }

  return {
    accessToken,
    refreshToken,
    expiresInSec: Math.floor(ACCESS_TOKEN_TTL_MS / 1000),
  };
}

/**
 * Resolves the signed-in user and OAuth client name from an OAuth 2.1 Bearer access token (`tt_oat_...`).
 */
export async function resolveOAuthContext(
  req: Request
): Promise<{ user: AuthUser; clientName: string } | null> {
  const authHeader = (req.headers.get('authorization') || '').trim();
  if (!authHeader.toLowerCase().startsWith('bearer ')) return null;
  const rawToken = authHeader.slice(7).trim();
  if (!rawToken.startsWith('tt_oat_') || rawToken.length < 32) return null;

  const tokenHash = await sha256Hex(rawToken);
  const now = Date.now();
  const sql = getAuthPostgresSql();
  if (sql) {
    await ensureOAuthTables(sql);
    const rows = (await sql`
      SELECT u.*, t.id AS oauth_token_id, t.client_name AS oauth_client_name
      FROM mcp_oauth_tokens t
      JOIN users u ON u.id = t.user_id
      WHERE t.access_token_hash = ${tokenHash}
        AND t.revoked = FALSE
        AND t.access_expires_at > ${now}
      LIMIT 1
    `) as Record<string, unknown>[];
    if (rows.length === 0) return null;
    const tokId = String(rows[0].oauth_token_id);
    const clientName = String(rows[0].oauth_client_name || 'AI MCP Client');
    void sql`UPDATE mcp_oauth_tokens SET last_used_at = ${now} WHERE id = ${tokId}`.catch(() => {});
    return { user: rowToAuthUser(rows[0]), clientName };
  }

  for (const t of memTokens.values()) {
    if (!t.revoked && t.accessExpiresAt > now && t.accessTokenHash === tokenHash) {
      t.lastUsedAt = now;
      const user = await findAuthUserById(t.userId);
      return user ? { user, clientName: t.clientName } : null;
    }
  }
  return null;
}

/**
 * Resolves the signed-in user from an OAuth 2.1 Bearer access token (`tt_oat_...`).
 */
export async function resolveUserFromOAuthToken(req: Request): Promise<AuthUser | null> {
  const ctx = await resolveOAuthContext(req);
  return ctx ? ctx.user : null;
}

async function parseRequestParams(req: Request): Promise<Record<string, string>> {
  const contentType = (req.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('application/json')) {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(body)) {
      if (v !== undefined && v !== null) out[k] = String(v);
    }
    return out;
  }
  const text = await req.text().catch(() => '');
  const sp = new URLSearchParams(text);
  const out: Record<string, string> = {};
  sp.forEach((v, k) => {
    out[k] = v;
  });
  return out;
}

function parseBasicAuthClientId(req: Request): string | null {
  const auth = (req.headers.get('authorization') || '').trim();
  if (!auth.toLowerCase().startsWith('basic ')) return null;
  try {
    const decoded = atob(auth.slice(6).trim());
    const idx = decoded.indexOf(':');
    const cid = idx >= 0 ? decoded.slice(0, idx) : decoded;
    return cid ? decodeURIComponent(cid) : null;
  } catch {
    return null;
  }
}

export async function OPTIONS(): Promise<Response> {
  return new Response(null, { status: 204, headers: OAUTH_CORS_HEADERS });
}

export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const action = (url.searchParams.get('action') || '').toLowerCase();
  const origin = url.origin;

  try {
    // 1. RFC 9728 Protected Resource Metadata
    if (action === 'protected-resource') {
      return oauthJson({
        resource: `${origin}/api/mcp`,
        authorization_servers: [origin],
        scopes_supported: Array.from(ALLOWED_SCOPES),
        bearer_methods_supported: ['header'],
        resource_name: 'Trader Trainer MCP Server',
        resource_documentation: origin,
      });
    }

    // 2. RFC 8414 Authorization Server Metadata
    if (action === 'server-metadata') {
      return oauthJson({
        issuer: origin,
        authorization_endpoint: `${origin}/api/oauth/authorize`,
        token_endpoint: `${origin}/api/oauth/token`,
        registration_endpoint: `${origin}/api/oauth/register`,
        revocation_endpoint: `${origin}/api/oauth/revoke`,
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
        scopes_supported: Array.from(ALLOWED_SCOPES),
      });
    }

    // 3. OAuth 2.1 Authorization Endpoint -> Redirect to dark-terminal consent UI
    if (action === 'authorize') {
      const responseType = url.searchParams.get('response_type') || '';
      const clientId = (url.searchParams.get('client_id') || '').trim();
      const redirectUri = (url.searchParams.get('redirect_uri') || '').trim();
      const codeChallenge = (url.searchParams.get('code_challenge') || '').trim();
      const codeChallengeMethod = (url.searchParams.get('code_challenge_method') || 'S256').trim();
      const state = url.searchParams.get('state') || '';
      const scope = normalizeScope(url.searchParams.get('scope') || '');
      const resource = (url.searchParams.get('resource') || '').trim();

      if (responseType !== 'code') {
        return oauthError('unsupported_response_type', 'Only response_type=code is supported.', 400);
      }
      const client = await getClientById(clientId);
      if (!client) {
        return oauthError('invalid_client', 'Unknown client_id. Register via /api/oauth/register first.', 400);
      }
      if (!redirectUri || !client.redirectUris.includes(redirectUri)) {
        return oauthError('invalid_request', 'redirect_uri does not match registered client redirect_uris.', 400);
      }
      if (!codeChallenge || codeChallenge.length < 43 || codeChallenge.length > 128) {
        return oauthError('invalid_request', 'PKCE code_challenge (S256) is required.', 400);
      }
      if (codeChallengeMethod !== 'S256') {
        return oauthError('invalid_request', 'Only code_challenge_method=S256 is supported.', 400);
      }

      const consentUrl = new URL(`${origin}/oauth/consent`);
      consentUrl.searchParams.set('client_id', clientId);
      consentUrl.searchParams.set('redirect_uri', redirectUri);
      consentUrl.searchParams.set('code_challenge', codeChallenge);
      consentUrl.searchParams.set('code_challenge_method', 'S256');
      consentUrl.searchParams.set('scope', scope);
      if (state) consentUrl.searchParams.set('state', state);
      if (resource) consentUrl.searchParams.set('resource', resource);

      return new Response(null, {
        status: 302,
        headers: {
          Location: consentUrl.toString(),
          'Cache-Control': 'no-store',
        },
      });
    }

    // 4. Client verification helper for the /oauth/consent React page
    if (action === 'client-info') {
      const clientId = (url.searchParams.get('client_id') || '').trim();
      const redirectUri = (url.searchParams.get('redirect_uri') || '').trim();
      const client = await getClientById(clientId);
      if (!client || !redirectUri || !client.redirectUris.includes(redirectUri)) {
        return oauthJson({ valid: false, error: 'Invalid or unregistered OAuth client request.' }, 400);
      }
      let redirectHost = redirectUri;
      try {
        const parsed = new URL(redirectUri);
        redirectHost = parsed.host || parsed.protocol.replace(/:$/, '');
      } catch {
        // fallback to raw
      }
      return oauthJson({
        valid: true,
        clientId: client.clientId,
        clientName: client.clientName,
        redirectHost,
      });
    }

    // 5. List active OAuth connections for the signed-in user (shown in McpConnectModal)
    if (action === 'connections') {
      const user = await resolveAuthenticatedUser(req);
      if (!user) return oauthJson({ error: 'Unauthorized' }, 401);

      const now = Date.now();
      const sql = getAuthPostgresSql();
      if (sql) {
        await ensureOAuthTables(sql);
        const rows = (await sql`
          SELECT id, client_id, client_name, scope, last_used_at, created_at
          FROM mcp_oauth_tokens
          WHERE user_id = ${user.id} AND revoked = FALSE AND refresh_expires_at > ${now}
          ORDER BY created_at DESC
          LIMIT 30
        `) as Record<string, unknown>[];
        const connections: OAuthConnectionInfo[] = rows.map((r) => ({
          id: String(r.id),
          clientId: String(r.client_id),
          clientName: String(r.client_name),
          scope: String(r.scope),
          lastUsedAt: r.last_used_at ? Number(r.last_used_at) : null,
          createdAt: Number(r.created_at),
        }));
        return oauthJson({ connections });
      }

      const connections: OAuthConnectionInfo[] = Array.from(memTokens.values())
        .filter((t) => t.userId === user.id && !t.revoked && t.refreshExpiresAt > now)
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((t) => ({
          id: t.id,
          clientId: t.clientId,
          clientName: t.clientName,
          scope: t.scope,
          lastUsedAt: t.lastUsedAt,
          createdAt: t.createdAt,
        }));
      return oauthJson({ connections });
    }

    return oauthError('invalid_request', 'Unknown OAuth GET action.', 400);
  } catch (err) {
    console.error('[oauth] GET error:', err);
    return oauthError('server_error', 'Internal OAuth server error.', 500);
  }
}

export async function POST(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const action = (url.searchParams.get('action') || '').toLowerCase();

  try {
    // 1. RFC 7591 Dynamic Client Registration
    if (action === 'register') {
      const ip = getOAuthClientIp(req);
      const nowRate = Date.now();
      const win = dcrIpRateWindow.get(ip);
      if (win && nowRate < win.resetAt) {
        if (win.count >= DCR_MAX_PER_HOUR) {
          return oauthError('too_many_requests', 'Too many client registrations. Please retry later.', 429);
        }
        win.count++;
      } else {
        dcrIpRateWindow.set(ip, { count: 1, resetAt: nowRate + 3600 * 1000 });
      }

      const body = (await req.json().catch(() => null)) as {
        client_name?: string;
        redirect_uris?: unknown;
        grant_types?: unknown;
        response_types?: unknown;
        token_endpoint_auth_method?: string;
      } | null;

      if (!body || !Array.isArray(body.redirect_uris) || body.redirect_uris.length === 0) {
        return oauthError('invalid_redirect_uri', 'redirect_uris must be a non-empty array.', 400);
      }
      if (body.redirect_uris.length > 10) {
        return oauthError('invalid_redirect_uri', 'Too many redirect_uris (max 10).', 400);
      }

      const redirectUris: string[] = [];
      for (const raw of body.redirect_uris) {
        const uri = String(raw || '').trim();
        if (!isValidRedirectUri(uri)) {
          return oauthError('invalid_redirect_uri', `Unsupported or unsafe redirect_uri: ${uri}`, 400);
        }
        if (!redirectUris.includes(uri)) redirectUris.push(uri);
      }

      const now = Date.now();
      const client: StoredOAuthClient = {
        clientId: `tt_cli_${randomHex(12)}`,
        clientName: sanitizeClientName(body.client_name),
        redirectUris,
        tokenEndpointAuthMethod: 'none',
        createdAt: now,
      };
      await saveClient(client);

      return oauthJson(
        {
          client_id: client.clientId,
          client_id_issued_at: Math.floor(now / 1000),
          client_name: client.clientName,
          redirect_uris: client.redirectUris,
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
          token_endpoint_auth_method: 'none',
        },
        201
      );
    }

    // 2. Consent approval / denial from the /oauth/consent React UI (same-origin + session cookie)
    if (action === 'approve') {
      if (!isAllowedSameOrigin(req)) {
        return oauthError('access_denied', 'Forbidden origin.', 403);
      }
      const user = await resolveAuthenticatedUser(req);
      if (!user) {
        return oauthError('access_denied', 'Sign in required before approving MCP access.', 401);
      }

      const body = (await req.json().catch(() => null)) as {
        approve?: boolean;
        client_id?: string;
        redirect_uri?: string;
        state?: string;
        scope?: string;
        code_challenge?: string;
        code_challenge_method?: string;
        resource?: string;
      } | null;

      if (!body) return oauthError('invalid_request', 'Invalid JSON body.', 400);
      const clientId = String(body.client_id || '').trim();
      const redirectUri = String(body.redirect_uri || '').trim();
      const state = String(body.state || '');
      const codeChallenge = String(body.code_challenge || '').trim();
      const codeChallengeMethod = String(body.code_challenge_method || 'S256').trim();
      const scope = normalizeScope(body.scope || '');
      const resource = body.resource ? String(body.resource).trim().slice(0, 256) : null;

      const client = await getClientById(clientId);
      if (!client || !redirectUri || !client.redirectUris.includes(redirectUri)) {
        return oauthError('invalid_request', 'Invalid client_id or redirect_uri.', 400);
      }
      if (!codeChallenge || codeChallenge.length < 43 || codeChallenge.length > 128 || codeChallengeMethod !== 'S256') {
        return oauthError('invalid_request', 'Invalid PKCE S256 code_challenge.', 400);
      }

      const target = new URL(redirectUri);
      if (!body.approve) {
        target.searchParams.set('error', 'access_denied');
        target.searchParams.set('error_description', 'The user declined the authorization request.');
        if (state) target.searchParams.set('state', state);
        return oauthJson({ ok: true, redirectUrl: target.toString() });
      }

      const rawCode = `tt_oc_${randomHex(24)}`;
      const codeHash = await sha256Hex(rawCode);
      const now = Date.now();
      await saveAuthCode({
        codeHash,
        clientId: client.clientId,
        userId: user.id,
        redirectUri,
        scope,
        codeChallenge,
        codeChallengeMethod: 'S256',
        resource,
        expiresAt: now + AUTH_CODE_TTL_MS,
        consumed: false,
        createdAt: now,
      });

      target.searchParams.set('code', rawCode);
      if (state) target.searchParams.set('state', state);
      return oauthJson({ ok: true, redirectUrl: target.toString() });
    }

    // 3. OAuth 2.1 Token Exchange & Refresh Endpoint
    if (action === 'token') {
      const params = await parseRequestParams(req);
      const grantType = (params.grant_type || '').trim();
      const clientId = (params.client_id || parseBasicAuthClientId(req) || '').trim();

      if (grantType === 'authorization_code') {
        const rawCode = (params.code || '').trim();
        const redirectUri = (params.redirect_uri || '').trim();
        const codeVerifier = (params.code_verifier || '').trim();

        if (!rawCode || !redirectUri || !codeVerifier) {
          return oauthError('invalid_request', 'code, redirect_uri, and code_verifier are required.', 400);
        }

        const codeHash = await sha256Hex(rawCode);
        const codeRecord = await consumeAuthCode(codeHash);
        if (!codeRecord) {
          return oauthError('invalid_grant', 'Authorization code is invalid, expired, or already used.', 400);
        }
        if (clientId && codeRecord.clientId !== clientId) {
          return oauthError('invalid_grant', 'client_id mismatch.', 400);
        }
        if (codeRecord.redirectUri !== redirectUri) {
          return oauthError('invalid_grant', 'redirect_uri mismatch.', 400);
        }

        const computedChallenge = await computePkceS256(codeVerifier);
        if (!timingSafeHexEqual(computedChallenge, codeRecord.codeChallenge)) {
          return oauthError('invalid_grant', 'PKCE code_verifier verification failed.', 400);
        }

        const client = await getClientById(codeRecord.clientId);
        const issued = await issueTokenPair({
          clientId: codeRecord.clientId,
          clientName: client?.clientName || 'AI MCP Client',
          userId: codeRecord.userId,
          scope: codeRecord.scope,
        });

        return oauthJson({
          access_token: issued.accessToken,
          token_type: 'Bearer',
          expires_in: issued.expiresInSec,
          refresh_token: issued.refreshToken,
          scope: codeRecord.scope,
        });
      }

      if (grantType === 'refresh_token') {
        const rawRefresh = (params.refresh_token || '').trim();
        if (!rawRefresh || !rawRefresh.startsWith('tt_ort_')) {
          return oauthError('invalid_grant', 'Invalid refresh_token.', 400);
        }
        const refreshHash = await sha256Hex(rawRefresh);
        const now = Date.now();
        const sql = getAuthPostgresSql();

        let existing: { id: string; clientId: string; clientName: string; userId: string; scope: string } | null = null;
        if (sql) {
          await ensureOAuthTables(sql);
          const rows = (await sql`
            UPDATE mcp_oauth_tokens
            SET revoked = TRUE
            WHERE refresh_token_hash = ${refreshHash}
              AND revoked = FALSE
              AND refresh_expires_at > ${now}
            RETURNING id, client_id, client_name, user_id, scope
          `) as Record<string, unknown>[];
          if (rows.length > 0) {
            existing = {
              id: String(rows[0].id),
              clientId: String(rows[0].client_id),
              clientName: String(rows[0].client_name),
              userId: String(rows[0].user_id),
              scope: String(rows[0].scope),
            };
          }
        } else {
          for (const t of memTokens.values()) {
            if (!t.revoked && t.refreshExpiresAt > now && t.refreshTokenHash === refreshHash) {
              t.revoked = true;
              existing = {
                id: t.id,
                clientId: t.clientId,
                clientName: t.clientName,
                userId: t.userId,
                scope: t.scope,
              };
              break;
            }
          }
        }

        if (!existing) {
          return oauthError('invalid_grant', 'Refresh token is invalid, expired, or revoked.', 400);
        }
        if (clientId && existing.clientId !== clientId) {
          return oauthError('invalid_grant', 'client_id mismatch.', 400);
        }

        const issued = await issueTokenPair({
          clientId: existing.clientId,
          clientName: existing.clientName,
          userId: existing.userId,
          scope: existing.scope,
        });

        return oauthJson({
          access_token: issued.accessToken,
          token_type: 'Bearer',
          expires_in: issued.expiresInSec,
          refresh_token: issued.refreshToken,
          scope: existing.scope,
        });
      }

      return oauthError('unsupported_grant_type', `Unsupported grant_type: ${grantType}`, 400);
    }

    // 4. RFC 7009 Token Revocation
    if (action === 'revoke') {
      const params = await parseRequestParams(req);
      const rawToken = (params.token || '').trim();
      if (rawToken) {
        const hash = await sha256Hex(rawToken);
        const sql = getAuthPostgresSql();
        if (sql) {
          await ensureOAuthTables(sql);
          await sql`
            UPDATE mcp_oauth_tokens
            SET revoked = TRUE
            WHERE access_token_hash = ${hash} OR refresh_token_hash = ${hash}
          `;
        } else {
          for (const t of memTokens.values()) {
            if (t.accessTokenHash === hash || t.refreshTokenHash === hash) {
              t.revoked = true;
            }
          }
        }
      }
      return oauthJson({ ok: true });
    }

    return oauthError('invalid_request', 'Unknown OAuth POST action.', 400);
  } catch (err) {
    console.error('[oauth] POST error:', err);
    return oauthError('server_error', 'Internal OAuth server error.', 500);
  }
}

export async function DELETE(req: Request): Promise<Response> {
  if (!isAllowedSameOrigin(req)) {
    return oauthJson({ error: 'Forbidden origin' }, 403);
  }
  const url = new URL(req.url);
  const action = (url.searchParams.get('action') || '').toLowerCase();

  try {
    if (action === 'connections') {
      const user = await resolveAuthenticatedUser(req);
      if (!user) return oauthJson({ error: 'Unauthorized' }, 401);
      const id = (url.searchParams.get('id') || '').trim();
      if (!id) return oauthJson({ error: 'Missing connection id' }, 400);

      const sql = getAuthPostgresSql();
      if (sql) {
        await ensureOAuthTables(sql);
        await sql`
          UPDATE mcp_oauth_tokens
          SET revoked = TRUE
          WHERE id = ${id} AND user_id = ${user.id}
        `;
      } else {
        const tok = memTokens.get(id);
        if (tok && tok.userId === user.id) {
          tok.revoked = true;
        }
      }
      return oauthJson({ ok: true });
    }
    return oauthJson({ error: 'Unknown OAuth DELETE action' }, 400);
  } catch (err) {
    console.error('[oauth] DELETE error:', err);
    return oauthJson({ error: 'Internal OAuth server error' }, 500);
  }
}
