import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GET as authGET,
  PATCH as authPATCH,
  POST as authPOST,
  SESSION_COOKIE_NAME,
  resetAuthMemoryStoreForTests,
} from '../../../api/auth';
import {
  DELETE as archivesDELETE,
  GET as archivesGET,
  POST as archivesPOST,
  resetArchivesMemoryStoreForTests,
} from '../../../api/archives';

function extractCookieValue(resp: Response, cookieName: string): string {
  const header = resp.headers.get('set-cookie') || '';
  const re = new RegExp(`${cookieName}=([^;]+)`);
  const match = header.match(re);
  return match ? decodeURIComponent(match[1]) : '';
}

function makeArchive(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    symbol: 'BTCUSDT',
    name: `Drill ${id}`,
    status: 'COMPLETED',
    initialCapital: 10000,
    walletBalance: 11250,
    createdAt: 1700000000000,
    updatedAt: 1700000100000,
    trades: [],
    ...overrides,
  };
}

function getNodeEnv(): Record<string, string | undefined> {
  return (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process
    .env;
}

describe('Cloud Auth API (Google OAuth + Email OTP) & Cloud Archives Sync', () => {
  const origEnv = { ...getNodeEnv() };
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    resetAuthMemoryStoreForTests();
    resetArchivesMemoryStoreForTests();
    const env = getNodeEnv();
    delete env.DATABASE_URL;
    delete env.POSTGRES_URL;
    delete env.STORAGE_DATABASE_URL;
    delete env.STORAGE_POSTGRES_URL;
    env.GOOGLE_CLIENT_ID = 'test-google-client-id';
    env.GOOGLE_CLIENT_SECRET = 'test-google-client-secret';
    env.RESEND_API_KEY = 're_test_key_123';
  });

  afterEach(() => {
    const env = getNodeEnv();
    for (const k of Object.keys(env)) {
      if (!(k in origEnv)) delete env[k];
    }
    Object.assign(env, origEnv);
    globalThis.fetch = origFetch;
    vi.restoreAllMocks();
  });

  it('returns guest state and configured provider flags on GET /api/auth?action=me', async () => {
    const resp = await authGET(new Request('https://tradertrainer.app/api/auth?action=me'));
    expect(resp.status).toBe(200);
    const json = (await resp.json()) as {
      authenticated: boolean;
      user: unknown;
      providers: { google: boolean; emailOtp: boolean };
    };
    expect(json.authenticated).toBe(false);
    expect(json.user).toBeNull();
    expect(json.providers).toEqual({ google: true, emailOtp: true });
  });

  it('supports full Email OTP flow: send, wrong-code protection, single-use verify, profile rename, and logout', async () => {
    let sentCode = '';
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://api.resend.com/emails');
      const body = JSON.parse(String(init?.body || '{}')) as { subject?: string; to?: string[] };
      expect(body.to).toEqual(['alice@example.com']);
      const match = String(body.subject || '').match(/(\d{6})/);
      sentCode = match ? match[1] : '';
      return new Response(JSON.stringify({ id: 'email_123' }), { status: 200 });
    }) as typeof fetch;

    // 1. Request OTP
    const reqOtp = await authPOST(
      new Request('https://tradertrainer.app/api/auth?action=otp-request', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://tradertrainer.app',
        },
        body: JSON.stringify({ email: 'Alice@Example.com', lang: 'en' }),
      })
    );
    expect(reqOtp.status).toBe(200);
    expect(sentCode).toMatch(/^\d{6}$/);

    // 2. Immediate duplicate request hits 45s cooldown
    const dupOtp = await authPOST(
      new Request('https://tradertrainer.app/api/auth?action=otp-request', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://tradertrainer.app',
        },
        body: JSON.stringify({ email: 'alice@example.com', lang: 'en' }),
      })
    );
    expect(dupOtp.status).toBe(429);

    // 3. Wrong code is rejected
    const wrongCode = sentCode === '000000' ? '111111' : '000000';
    const badVerify = await authPOST(
      new Request('https://tradertrainer.app/api/auth?action=otp-verify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://tradertrainer.app',
        },
        body: JSON.stringify({ email: 'alice@example.com', code: wrongCode }),
      })
    );
    expect(badVerify.status).toBe(400);

    // 4. Correct code verifies & sets HttpOnly tt_session cookie
    const okVerify = await authPOST(
      new Request('https://tradertrainer.app/api/auth?action=otp-verify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://tradertrainer.app',
        },
        body: JSON.stringify({ email: 'alice@example.com', code: sentCode }),
      })
    );
    expect(okVerify.status).toBe(200);
    const verifyBody = (await okVerify.json()) as {
      ok: boolean;
      user: { email: string; displayName: string; tier: string };
    };
    expect(verifyBody.ok).toBe(true);
    expect(verifyBody.user.email).toBe('alice@example.com');
    expect(verifyBody.user.tier).toBe('FREE');
    const sessionToken = extractCookieValue(okVerify, SESSION_COOKIE_NAME);
    expect(sessionToken.length).toBeGreaterThanOrEqual(32);

    // 5. Replaying same OTP fails (single-use)
    const replayVerify = await authPOST(
      new Request('https://tradertrainer.app/api/auth?action=otp-verify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://tradertrainer.app',
        },
        body: JSON.stringify({ email: 'alice@example.com', code: sentCode }),
      })
    );
    expect(replayVerify.status).toBe(400);

    // 6. Session authenticates GET me & PATCH profile
    const meResp = await authGET(
      new Request('https://tradertrainer.app/api/auth?action=me', {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` },
      })
    );
    const meJson = (await meResp.json()) as { authenticated: boolean; user: { email: string } };
    expect(meJson.authenticated).toBe(true);
    expect(meJson.user.email).toBe('alice@example.com');

    const patchResp = await authPATCH(
      new Request('https://tradertrainer.app/api/auth?action=profile', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://tradertrainer.app',
          Cookie: `${SESSION_COOKIE_NAME}=${sessionToken}`,
        },
        body: JSON.stringify({ displayName: 'SwenTrader' }),
      })
    );
    expect(patchResp.status).toBe(200);
    const patchJson = (await patchResp.json()) as { user: { displayName: string } };
    expect(patchJson.user.displayName).toBe('SwenTrader');

    // 7. Logout revokes session immediately
    const logoutResp = await authPOST(
      new Request('https://tradertrainer.app/api/auth?action=logout', {
        method: 'POST',
        headers: {
          Origin: 'https://tradertrainer.app',
          Cookie: `${SESSION_COOKIE_NAME}=${sessionToken}`,
        },
      })
    );
    expect(logoutResp.status).toBe(200);

    const meAfter = await authGET(
      new Request('https://tradertrainer.app/api/auth?action=me', {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` },
      })
    );
    const meAfterJson = (await meAfter.json()) as { authenticated: boolean };
    expect(meAfterJson.authenticated).toBe(false);
  });

  it('locks out OTP after 5 failed verification attempts', async () => {
    let sentCode = '';
    globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || '{}')) as { subject?: string };
      const match = String(body.subject || '').match(/(\d{6})/);
      sentCode = match ? match[1] : '';
      return new Response(JSON.stringify({ id: 'email_lock' }), { status: 200 });
    }) as typeof fetch;

    await authPOST(
      new Request('https://tradertrainer.app/api/auth?action=otp-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://tradertrainer.app' },
        body: JSON.stringify({ email: 'lock@example.com', lang: 'en' }),
      })
    );

    const wrongCode = sentCode === '123456' ? '654321' : '123456';
    for (let i = 0; i < 5; i++) {
      const r = await authPOST(
        new Request('https://tradertrainer.app/api/auth?action=otp-verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: 'https://tradertrainer.app' },
          body: JSON.stringify({ email: 'lock@example.com', code: wrongCode }),
        })
      );
      expect(r.status).toBe(400);
    }

    // 6th attempt even with correct code must be rejected (429 lockout)
    const locked = await authPOST(
      new Request('https://tradertrainer.app/api/auth?action=otp-verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://tradertrainer.app' },
        body: JSON.stringify({ email: 'lock@example.com', code: sentCode }),
      })
    );
    expect(locked.status).toBe(429);
  });

  it('enforces Google OAuth CSRF state and issues session cookie on valid callback', async () => {
    const startResp = await authGET(
      new Request('https://tradertrainer.app/api/auth?action=google-start')
    );
    expect(startResp.status).toBe(302);
    const location = startResp.headers.get('location') || '';
    expect(location).toContain('https://accounts.google.com/o/oauth2/v2/auth');
    expect(location).toContain(
      encodeURIComponent('https://tradertrainer.app/api/auth/google/callback')
    );
    const stateCookie = extractCookieValue(startResp, 'tt_oauth_state');
    expect(stateCookie.length).toBeGreaterThan(20);

    // Mismatched state is rejected with 400
    const badCb = await authGET(
      new Request(
        `https://tradertrainer.app/api/auth?action=google-callback&code=abc&state=tampered`,
        { headers: { Cookie: `tt_oauth_state=${stateCookie}` } }
      )
    );
    expect(badCb.status).toBe(400);

    // Valid callback exchanges code and creates session
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u.includes('oauth2.googleapis.com/token')) {
        return new Response(JSON.stringify({ access_token: 'mock_google_token' }), { status: 200 });
      }
      if (u.includes('openidconnect.googleapis.com/v1/userinfo')) {
        return new Response(
          JSON.stringify({
            sub: 'google-sub-001',
            email: 'swen@tradertrainer.app',
            email_verified: true,
            name: 'Swen Chan',
            picture: 'https://example.com/avatar.png',
          }),
          { status: 200 }
        );
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    const okCb = await authGET(
      new Request(
        `https://tradertrainer.app/api/auth?action=google-callback&code=valid_code&state=${stateCookie}`,
        { headers: { Cookie: `tt_oauth_state=${stateCookie}` } }
      )
    );
    expect(okCb.status).toBe(302);
    expect(okCb.headers.get('location')).toBe('https://tradertrainer.app/?auth=ok');
    const sessionToken = extractCookieValue(okCb, SESSION_COOKIE_NAME);
    expect(sessionToken.length).toBeGreaterThanOrEqual(32);

    const me = await authGET(
      new Request('https://tradertrainer.app/api/auth?action=me', {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` },
      })
    );
    const meJson = (await me.json()) as {
      authenticated: boolean;
      user: { email: string; displayName: string; avatarUrl: string };
    };
    expect(meJson.authenticated).toBe(true);
    expect(meJson.user.email).toBe('swen@tradertrainer.app');
    expect(meJson.user.displayName).toBe('Swen Chan');
    expect(meJson.user.avatarUrl).toBe('https://example.com/avatar.png');
  });

  it('syncs, merges newer updatedAt, deletes, and isolates cloud archives per user', async () => {
    // Unauthenticated requests are rejected with 401
    const unauthGet = await archivesGET(new Request('https://tradertrainer.app/api/archives'));
    expect(unauthGet.status).toBe(401);

    // Sign in User A and User B via OTP helper
    const signInAs = async (email: string) => {
      let sentCode = '';
      globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body || '{}')) as { subject?: string };
        const match = String(body.subject || '').match(/(\d{6})/);
        sentCode = match ? match[1] : '';
        return new Response(JSON.stringify({ id: 'ok' }), { status: 200 });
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
    };

    const tokenA = await signInAs('usera@example.com');
    const tokenB = await signInAs('userb@example.com');

    // Batch upload 2 sessions for User A
    const batchResp = await archivesPOST(
      new Request('https://tradertrainer.app/api/archives', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://tradertrainer.app',
          Cookie: `${SESSION_COOKIE_NAME}=${tokenA}`,
        },
        body: JSON.stringify({
          sessions: [
            makeArchive('sess_1', { updatedAt: 2000, name: 'v2 newer' }),
            makeArchive('sess_2', { updatedAt: 3000, symbol: 'XAUUSD' }),
          ],
        }),
      })
    );
    expect(batchResp.status).toBe(200);

    // Attempting to overwrite sess_1 with an OLDER updatedAt keeps the newer version
    await archivesPOST(
      new Request('https://tradertrainer.app/api/archives', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://tradertrainer.app',
          Cookie: `${SESSION_COOKIE_NAME}=${tokenA}`,
        },
        body: JSON.stringify({
          session: makeArchive('sess_1', { updatedAt: 1000, name: 'v1 stale' }),
        }),
      })
    );

    const listA = await archivesGET(
      new Request('https://tradertrainer.app/api/archives', {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${tokenA}` },
      })
    );
    const jsonA = (await listA.json()) as {
      sessions: Array<{ id: string; name: string; updatedAt: number }>;
    };
    expect(jsonA.sessions.map((s) => s.id)).toEqual(['sess_2', 'sess_1']);
    expect(jsonA.sessions[1].name).toBe('v2 newer');

    // User B cannot see or delete User A's archives
    const listB = await archivesGET(
      new Request('https://tradertrainer.app/api/archives', {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${tokenB}` },
      })
    );
    const jsonB = (await listB.json()) as { sessions: unknown[] };
    expect(jsonB.sessions).toHaveLength(0);

    await archivesDELETE(
      new Request('https://tradertrainer.app/api/archives?id=sess_2', {
        method: 'DELETE',
        headers: {
          Origin: 'https://tradertrainer.app',
          Cookie: `${SESSION_COOKIE_NAME}=${tokenB}`,
        },
      })
    );

    // User A still has sess_2, then User A deletes sess_2 cleanly
    const listAStill = await archivesGET(
      new Request('https://tradertrainer.app/api/archives', {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${tokenA}` },
      })
    );
    expect(((await listAStill.json()) as { sessions: unknown[] }).sessions).toHaveLength(2);

    const delA = await archivesDELETE(
      new Request('https://tradertrainer.app/api/archives?id=sess_2', {
        method: 'DELETE',
        headers: {
          Origin: 'https://tradertrainer.app',
          Cookie: `${SESSION_COOKIE_NAME}=${tokenA}`,
        },
      })
    );
    expect(delA.status).toBe(200);

    const listAAfter = await archivesGET(
      new Request('https://tradertrainer.app/api/archives', {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${tokenA}` },
      })
    );
    const afterIds = ((await listAAfter.json()) as { sessions: Array<{ id: string }> }).sessions.map(
      (s) => s.id
    );
    expect(afterIds).toEqual(['sess_1']);
  });
});
