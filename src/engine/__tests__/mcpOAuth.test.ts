import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GET as authGET,
  POST as authPOST,
  SESSION_COOKIE_NAME,
  resetAuthMemoryStoreForTests,
} from '../../../api/auth';
import {
  DELETE as oauthDELETE,
  GET as oauthGET,
  POST as oauthPOST,
  isValidRedirectUri,
  resetOAuthMemoryStoreForTests,
} from '../../../api/oauth';
import { GET as mcpGET, POST as mcpPOST } from '../../../api/mcp';

function getNodeEnv(): Record<string, string | undefined> {
  return (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process
    .env;
}

function extractCookieValue(resp: Response, cookieName: string): string {
  const header = resp.headers.get('set-cookie') || '';
  const re = new RegExp(`${cookieName}=([^;]+)`);
  const match = header.match(re);
  return match ? decodeURIComponent(match[1]) : '';
}

async function computeS256Challenge(verifier: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const arr = new Uint8Array(digest);
  let bin = '';
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function signInTestUser(email: string): Promise<string> {
  let sentCode = '';
  globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body || '{}')) as { subject?: string };
    const match = String(body.subject || '').match(/(\d{6})/);
    sentCode = match ? match[1] : '';
    return new Response(JSON.stringify({ id: 'email_oauth_test' }), { status: 200 });
  }) as typeof fetch;

  await authPOST(
    new Request('https://tradertrainer.app/api/auth?action=otp-request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://tradertrainer.app' },
      body: JSON.stringify({ email, lang: 'en' }),
    })
  );
  const v = await authPOST(
    new Request('https://tradertrainer.app/api/auth?action=otp-verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://tradertrainer.app' },
      body: JSON.stringify({ email, code: sentCode }),
    })
  );
  return extractCookieValue(v, SESSION_COOKIE_NAME);
}

describe('MCP OAuth 2.1 (RFC 9728 + RFC 8414 + RFC 7591 + PKCE S256)', () => {
  const origEnv = { ...getNodeEnv() };
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    resetAuthMemoryStoreForTests();
    resetOAuthMemoryStoreForTests();
    const env = getNodeEnv();
    delete env.DATABASE_URL;
    delete env.POSTGRES_URL;
    delete env.STORAGE_DATABASE_URL;
    delete env.STORAGE_POSTGRES_URL;
    env.RESEND_API_KEY = 're_test_oauth';
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
    const env = getNodeEnv();
    for (const k of Object.keys(env)) {
      if (!(k in origEnv)) delete env[k];
    }
    Object.assign(env, origEnv);
  });

  it('validates redirect_uris strictly and exposes RFC 9728 / RFC 8414 metadata + 401 WWW-Authenticate', async () => {
    expect(isValidRedirectUri('https://claude.ai/api/mcp/auth_callback')).toBe(true);
    expect(isValidRedirectUri('http://127.0.0.1:43123/callback')).toBe(true);
    expect(isValidRedirectUri('http://localhost:8080/oauth')).toBe(true);
    expect(isValidRedirectUri('cursor://anysphere.cursor-mcp/oauth/callback')).toBe(true);
    expect(isValidRedirectUri('http://evil.example.com/steal')).toBe(false);
    expect(isValidRedirectUri('javascript:alert(1)')).toBe(false);
    expect(isValidRedirectUri('data:text/html,hi')).toBe(false);

    // 401 on unauthenticated MCP POST includes RFC 9728 WWW-Authenticate resource_metadata
    const unauthPost = await mcpPOST(
      new Request('https://tradertrainer.app/api/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
      })
    );
    expect(unauthPost.status).toBe(401);
    const wwwAuth = unauthPost.headers.get('www-authenticate') || '';
    expect(wwwAuth).toContain('resource_metadata="https://tradertrainer.app/.well-known/oauth-protected-resource"');

    // Unauthenticated SSE probe on GET /api/mcp also returns 401 + WWW-Authenticate
    const unauthSse = await mcpGET(
      new Request('https://tradertrainer.app/api/mcp', {
        headers: { Accept: 'text/event-stream' },
      })
    );
    expect(unauthSse.status).toBe(401);
    expect(unauthSse.headers.get('www-authenticate')).toContain('oauth-protected-resource');

    // Protected resource metadata
    const prResp = await oauthGET(
      new Request('https://tradertrainer.app/api/oauth?action=protected-resource')
    );
    expect(prResp.status).toBe(200);
    const pr = (await prResp.json()) as { resource: string; authorization_servers: string[] };
    expect(pr.resource).toBe('https://tradertrainer.app/api/mcp');
    expect(pr.authorization_servers).toEqual(['https://tradertrainer.app']);

    // Authorization server metadata
    const asResp = await oauthGET(
      new Request('https://tradertrainer.app/api/oauth?action=server-metadata')
    );
    expect(asResp.status).toBe(200);
    const asMeta = (await asResp.json()) as {
      authorization_endpoint: string;
      token_endpoint: string;
      registration_endpoint: string;
      code_challenge_methods_supported: string[];
    };
    expect(asMeta.authorization_endpoint).toBe('https://tradertrainer.app/api/oauth/authorize');
    expect(asMeta.token_endpoint).toBe('https://tradertrainer.app/api/oauth/token');
    expect(asMeta.registration_endpoint).toBe('https://tradertrainer.app/api/oauth/register');
    expect(asMeta.code_challenge_methods_supported).toEqual(['S256']);
  });

  it('completes full DCR -> authorize -> consent approve -> PKCE S256 token -> MCP call -> refresh rotation -> revoke', async () => {
    const sessionCookie = await signInTestUser('oauth-trader@example.com');

    // 1. Dynamic Client Registration
    const redirectUri = 'http://127.0.0.1:54321/mcp/callback';
    const dcrResp = await oauthPOST(
      new Request('https://tradertrainer.app/api/oauth?action=register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_name: 'Cursor MCP Client',
          redirect_uris: [redirectUri],
        }),
      })
    );
    expect(dcrResp.status).toBe(201);
    const dcr = (await dcrResp.json()) as { client_id: string; client_name: string };
    expect(dcr.client_id.startsWith('tt_cli_')).toBe(true);
    expect(dcr.client_name).toBe('Cursor MCP Client');

    // 2. Authorization Endpoint redirects to /oauth/consent
    const codeVerifier = 'verif_0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
    const codeChallenge = await computeS256Challenge(codeVerifier);
    const state = 'csrf_state_abc123';

    const authzResp = await oauthGET(
      new Request(
        `https://tradertrainer.app/api/oauth?action=authorize&response_type=code&client_id=${encodeURIComponent(
          dcr.client_id
        )}&redirect_uri=${encodeURIComponent(
          redirectUri
        )}&code_challenge=${encodeURIComponent(
          codeChallenge
        )}&code_challenge_method=S256&state=${state}&scope=mcp:read%20mcp:trade`
      )
    );
    expect(authzResp.status).toBe(302);
    const consentLoc = authzResp.headers.get('location') || '';
    expect(consentLoc.startsWith('https://tradertrainer.app/oauth/consent?')).toBe(true);

    // 3. Consent UI verifies client info
    const infoResp = await oauthGET(
      new Request(
        `https://tradertrainer.app/api/oauth?action=client-info&client_id=${encodeURIComponent(
          dcr.client_id
        )}&redirect_uri=${encodeURIComponent(redirectUri)}`
      )
    );
    expect(infoResp.status).toBe(200);
    const info = (await infoResp.json()) as { valid: boolean; clientName: string };
    expect(info.valid).toBe(true);
    expect(info.clientName).toBe('Cursor MCP Client');

    // 4. User approves consent
    const approveResp = await oauthPOST(
      new Request('https://tradertrainer.app/api/oauth?action=approve', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://tradertrainer.app',
          Cookie: `${SESSION_COOKIE_NAME}=${sessionCookie}`,
        },
        body: JSON.stringify({
          approve: true,
          client_id: dcr.client_id,
          redirect_uri: redirectUri,
          state,
          scope: 'mcp:read mcp:trade',
          code_challenge: codeChallenge,
          code_challenge_method: 'S256',
        }),
      })
    );
    expect(approveResp.status).toBe(200);
    const approved = (await approveResp.json()) as { ok: boolean; redirectUrl: string };
    expect(approved.ok).toBe(true);
    const callbackUrl = new URL(approved.redirectUrl);
    expect(callbackUrl.origin + callbackUrl.pathname).toBe(redirectUri);
    expect(callbackUrl.searchParams.get('state')).toBe(state);
    const authCode = callbackUrl.searchParams.get('code') || '';
    expect(authCode.startsWith('tt_oc_')).toBe(true);

    // 5. Wrong PKCE code_verifier is rejected (and burns the single-use code!)
    const badVerifierResp = await oauthPOST(
      new Request('https://tradertrainer.app/api/oauth?action=token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code: authCode,
          client_id: dcr.client_id,
          redirect_uri: redirectUri,
          code_verifier: 'wrong_verifier_value_012345678901234567890123456789',
        }).toString(),
      })
    );
    expect(badVerifierResp.status).toBe(400);

    // Re-approve fresh code and exchange with valid PKCE verifier
    const approve2 = await oauthPOST(
      new Request('https://tradertrainer.app/api/oauth?action=approve', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://tradertrainer.app',
          Cookie: `${SESSION_COOKIE_NAME}=${sessionCookie}`,
        },
        body: JSON.stringify({
          approve: true,
          client_id: dcr.client_id,
          redirect_uri: redirectUri,
          state,
          scope: 'mcp:read mcp:trade',
          code_challenge: codeChallenge,
          code_challenge_method: 'S256',
        }),
      })
    );
    const authCode2 = new URL(
      ((await approve2.json()) as { redirectUrl: string }).redirectUrl
    ).searchParams.get('code')!;

    const tokenResp = await oauthPOST(
      new Request('https://tradertrainer.app/api/oauth?action=token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code: authCode2,
          client_id: dcr.client_id,
          redirect_uri: redirectUri,
          code_verifier: codeVerifier,
        }).toString(),
      })
    );
    expect(tokenResp.status).toBe(200);
    const tokens = (await tokenResp.json()) as {
      access_token: string;
      refresh_token: string;
      token_type: string;
      expires_in: number;
    };
    expect(tokens.token_type).toBe('Bearer');
    expect(tokens.access_token.startsWith('tt_oat_')).toBe(true);
    expect(tokens.refresh_token.startsWith('tt_ort_')).toBe(true);

    // 6. Call /api/mcp using the OAuth Bearer access token
    const mcpResp = await mcpPOST(
      new Request('https://tradertrainer.app/api/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokens.access_token}`,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/list', params: {} }),
      })
    );
    expect(mcpResp.status).toBe(200);
    const mcpJson = (await mcpResp.json()) as { result: { tools: unknown[] } };
    expect(mcpJson.result.tools.length).toBe(11);

    // 7. Refresh token rotation invalidates old access/refresh pair and issues a new pair
    const refreshResp = await oauthPOST(
      new Request('https://tradertrainer.app/api/oauth?action=token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: tokens.refresh_token,
          client_id: dcr.client_id,
        }).toString(),
      })
    );
    expect(refreshResp.status).toBe(200);
    const rotated = (await refreshResp.json()) as { access_token: string; refresh_token: string };
    expect(rotated.access_token).not.toBe(tokens.access_token);

    // Old access token is now rejected
    const oldTokenTry = await mcpPOST(
      new Request('https://tradertrainer.app/api/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokens.access_token}`,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 8, method: 'ping' }),
      })
    );
    expect(oldTokenTry.status).toBe(401);

    // 8. User lists connections in UI and revokes the active rotated connection
    const listResp = await oauthGET(
      new Request('https://tradertrainer.app/api/oauth?action=connections', {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${sessionCookie}` },
      })
    );
    expect(listResp.status).toBe(200);
    const listJson = (await listResp.json()) as { connections: Array<{ id: string; clientName: string }> };
    expect(listJson.connections.length).toBe(1);
    expect(listJson.connections[0].clientName).toBe('Cursor MCP Client');

    const delResp = await oauthDELETE(
      new Request(
        `https://tradertrainer.app/api/oauth?action=connections&id=${encodeURIComponent(
          listJson.connections[0].id
        )}`,
        {
          method: 'DELETE',
          headers: {
            Origin: 'https://tradertrainer.app',
            Cookie: `${SESSION_COOKIE_NAME}=${sessionCookie}`,
          },
        }
      )
    );
    expect(delResp.status).toBe(200);

    // Revoked token is immediately blocked on /api/mcp
    const revokedTry = await mcpPOST(
      new Request('https://tradertrainer.app/api/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${rotated.access_token}`,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'ping' }),
      })
    );
    expect(revokedTry.status).toBe(401);
  });

  it('preserves safe returnTo cookie on Google OAuth start and blocks external open redirects', async () => {
    const env = getNodeEnv();
    env.GOOGLE_CLIENT_ID = 'test_cid';
    env.GOOGLE_CLIENT_SECRET = 'test_csec';

    const goodResp = await authGET(
      new Request(
        'https://tradertrainer.app/api/auth?action=google-start&returnTo=%2Foauth%2Fconsent%3Fclient_id%3Dabc'
      )
    );
    expect(goodResp.status).toBe(302);
    expect(goodResp.headers.get('set-cookie')).toContain('tt_auth_return=%2Foauth%2Fconsent%3Fclient_id%3Dabc');

    const evilResp = await authGET(
      new Request(
        'https://tradertrainer.app/api/auth?action=google-start&returnTo=https%3A%2F%2Fevil.com'
      )
    );
    expect(evilResp.status).toBe(302);
    expect(evilResp.headers.get('set-cookie')).not.toContain('evil.com');
  });
});
