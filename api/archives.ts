import { NeonQueryFunction } from '@neondatabase/serverless';
import {
  ensureAuthTables,
  getAuthPostgresSql,
  resolveAuthenticatedUser,
} from './auth.js';

interface ArchivePayload {
  id: string;
  symbol?: string;
  status?: string;
  initialCapital?: number;
  walletBalance?: number;
  updatedAt?: number;
  createdAt?: number;
  [key: string]: unknown;
}

interface StoredArchiveRow {
  userId: string;
  sessionId: string;
  symbol: string;
  status: string;
  returnPct: number;
  netPnl: number;
  payload: ArchivePayload;
  updatedAt: number;
  createdAt: number;
}

const MAX_ARCHIVES_PER_USER = 200;
const MAX_BATCH_UPSERT = 50;
const MAX_PAYLOAD_BYTES = 512 * 1024; // 512 KB per session archive

// Ephemeral in-memory fallback (for local dev without DATABASE_URL & Vitest unit tests)
const memArchives = new Map<string, Map<string, StoredArchiveRow>>();
let pgArchiveTableReady = false;

export function resetArchivesMemoryStoreForTests(): void {
  memArchives.clear();
}

async function ensureArchiveTable(sql: NeonQueryFunction<false, false>): Promise<void> {
  if (pgArchiveTableReady) return;
  await ensureAuthTables(sql);
  await sql`
    CREATE TABLE IF NOT EXISTS cloud_archives (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      session_id TEXT NOT NULL,
      symbol TEXT NOT NULL DEFAULT 'BTCUSDT',
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      return_pct DOUBLE PRECISION NOT NULL DEFAULT 0,
      net_pnl DOUBLE PRECISION NOT NULL DEFAULT 0,
      payload_json JSONB NOT NULL,
      updated_at BIGINT NOT NULL,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (user_id, session_id)
    )
  `;
  await sql`
    CREATE INDEX IF NOT EXISTS idx_cloud_archives_user_updated
    ON cloud_archives (user_id, updated_at DESC)
  `;
  pgArchiveTableReady = true;
}

function isAllowedSameOrigin(req: Request): boolean {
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
  return reqHost.startsWith('localhost') || reqHost.startsWith('127.0.0.1');
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function normalizeArchiveInput(raw: unknown): StoredArchiveRow | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as ArchivePayload;
  const sessionId = typeof obj.id === 'string' ? obj.id.trim().slice(0, 80) : '';
  if (!sessionId) return null;

  const serialized = JSON.stringify(obj);
  if (serialized.length > MAX_PAYLOAD_BYTES) return null;

  const symbol =
    obj.symbol === 'XAUUSD' ||
    obj.symbol === 'US100' ||
    obj.symbol === 'US500' ||
    obj.symbol === 'CN50' ||
    obj.symbol === 'BTCUSDT'
      ? obj.symbol
      : 'BTCUSDT';
  const status = obj.status === 'COMPLETED' ? 'COMPLETED' : 'ACTIVE';
  const initialCap =
    typeof obj.initialCapital === 'number' && obj.initialCapital > 0 ? obj.initialCapital : 10000;
  const wallet =
    typeof obj.walletBalance === 'number' && Number.isFinite(obj.walletBalance)
      ? obj.walletBalance
      : initialCap;
  const netPnl = Number((wallet - initialCap).toFixed(2));
  const returnPct = Number((((wallet - initialCap) / initialCap) * 100).toFixed(2));
  const now = Date.now();
  const updatedAt =
    typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) && obj.updatedAt > 0
      ? Math.floor(obj.updatedAt)
      : now;
  const createdAt =
    typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt) && obj.createdAt > 0
      ? Math.floor(obj.createdAt)
      : updatedAt;

  return {
    userId: '',
    sessionId,
    symbol,
    status,
    returnPct,
    netPnl,
    payload: obj,
    updatedAt,
    createdAt,
  };
}

export async function listCloudArchivesForUser(userId: string): Promise<ArchivePayload[]> {
  const sql = getAuthPostgresSql();
  if (sql) {
    await ensureArchiveTable(sql);
    const rows = (await sql`
      SELECT payload_json
      FROM cloud_archives
      WHERE user_id = ${userId}
      ORDER BY updated_at DESC
      LIMIT ${MAX_ARCHIVES_PER_USER}
    `) as { payload_json: ArchivePayload }[];
    return rows.map((r) => r.payload_json);
  }
  const userMap = memArchives.get(userId);
  return userMap
    ? Array.from(userMap.values())
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .map((r) => r.payload)
    : [];
}

export async function getCloudArchiveForUser(
  userId: string,
  sessionId: string
): Promise<ArchivePayload | null> {
  const sql = getAuthPostgresSql();
  if (sql) {
    await ensureArchiveTable(sql);
    const rows = (await sql`
      SELECT payload_json
      FROM cloud_archives
      WHERE user_id = ${userId} AND session_id = ${sessionId}
      LIMIT 1
    `) as { payload_json: ArchivePayload }[];
    return rows.length > 0 ? rows[0].payload_json : null;
  }
  return memArchives.get(userId)?.get(sessionId)?.payload ?? null;
}

export async function saveCloudArchiveForUser(
  userId: string,
  rawSession: unknown
): Promise<boolean> {
  const row = normalizeArchiveInput(rawSession);
  if (!row) return false;
  row.userId = userId;
  const sql = getAuthPostgresSql();
  if (sql) {
    await ensureArchiveTable(sql);
    await sql`
      INSERT INTO cloud_archives (
        user_id, session_id, symbol, status, return_pct, net_pnl, payload_json, updated_at, created_at
      )
      VALUES (
        ${userId},
        ${row.sessionId},
        ${row.symbol},
        ${row.status},
        ${row.returnPct},
        ${row.netPnl},
        ${JSON.stringify(row.payload)}::jsonb,
        ${row.updatedAt},
        ${row.createdAt}
      )
      ON CONFLICT (user_id, session_id) DO UPDATE SET
        symbol = EXCLUDED.symbol,
        status = EXCLUDED.status,
        return_pct = EXCLUDED.return_pct,
        net_pnl = EXCLUDED.net_pnl,
        payload_json = CASE
          WHEN EXCLUDED.updated_at >= cloud_archives.updated_at THEN EXCLUDED.payload_json
          ELSE cloud_archives.payload_json
        END,
        updated_at = GREATEST(cloud_archives.updated_at, EXCLUDED.updated_at)
    `;
    return true;
  }
  let userMap = memArchives.get(userId);
  if (!userMap) {
    userMap = new Map();
    memArchives.set(userId, userMap);
  }
  const existing = userMap.get(row.sessionId);
  if (!existing || row.updatedAt >= existing.updatedAt) {
    userMap.set(row.sessionId, row);
  }
  return true;
}

export async function GET(req: Request): Promise<Response> {
  try {
    const user = await resolveAuthenticatedUser(req);
    if (!user) {
      return jsonResponse({ error: 'Unauthorized' }, 401);
    }

    const sql = getAuthPostgresSql();
    if (sql) {
      await ensureArchiveTable(sql);
      const rows = (await sql`
        SELECT payload_json
        FROM cloud_archives
        WHERE user_id = ${user.id}
        ORDER BY updated_at DESC
        LIMIT ${MAX_ARCHIVES_PER_USER}
      `) as { payload_json: ArchivePayload }[];
      const sessions = rows.map((r) => r.payload_json);
      return jsonResponse({ sessions, count: sessions.length });
    }

    const userMap = memArchives.get(user.id);
    const sessions = userMap
      ? Array.from(userMap.values())
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .map((r) => r.payload)
      : [];
    return jsonResponse({ sessions, count: sessions.length });
  } catch (err) {
    console.error('[archives] GET error:', err);
    return jsonResponse({ error: 'Failed to load cloud archives' }, 500);
  }
}

export async function POST(req: Request): Promise<Response> {
  if (!isAllowedSameOrigin(req)) {
    return jsonResponse({ error: 'Forbidden origin' }, 403);
  }

  try {
    const user = await resolveAuthenticatedUser(req);
    if (!user) {
      return jsonResponse({ error: 'Unauthorized' }, 401);
    }

    const body = (await req.json().catch(() => ({}))) as {
      session?: unknown;
      sessions?: unknown[];
    };
    const rawList = Array.isArray(body.sessions)
      ? body.sessions.slice(0, MAX_BATCH_UPSERT)
      : body.session
        ? [body.session]
        : [];

    if (rawList.length === 0) {
      return jsonResponse({ error: 'No session payload provided' }, 400);
    }

    const normalized: StoredArchiveRow[] = [];
    for (const item of rawList) {
      const row = normalizeArchiveInput(item);
      if (row) {
        row.userId = user.id;
        normalized.push(row);
      }
    }

    if (normalized.length === 0) {
      return jsonResponse({ error: 'Invalid or oversized session payload' }, 400);
    }

    const sql = getAuthPostgresSql();
    if (sql) {
      await ensureArchiveTable(sql);
      let synced = 0;
      for (const row of normalized) {
        await sql`
          INSERT INTO cloud_archives (
            user_id, session_id, symbol, status, return_pct, net_pnl, payload_json, updated_at, created_at
          )
          VALUES (
            ${user.id},
            ${row.sessionId},
            ${row.symbol},
            ${row.status},
            ${row.returnPct},
            ${row.netPnl},
            ${JSON.stringify(row.payload)}::jsonb,
            ${row.updatedAt},
            ${row.createdAt}
          )
          ON CONFLICT (user_id, session_id) DO UPDATE SET
            symbol = EXCLUDED.symbol,
            status = EXCLUDED.status,
            return_pct = EXCLUDED.return_pct,
            net_pnl = EXCLUDED.net_pnl,
            payload_json = CASE
              WHEN EXCLUDED.updated_at >= cloud_archives.updated_at THEN EXCLUDED.payload_json
              ELSE cloud_archives.payload_json
            END,
            updated_at = GREATEST(cloud_archives.updated_at, EXCLUDED.updated_at)
        `;
        synced++;
      }
      return jsonResponse({ ok: true, synced });
    }

    let userMap = memArchives.get(user.id);
    if (!userMap) {
      userMap = new Map();
      memArchives.set(user.id, userMap);
    }
    let synced = 0;
    for (const row of normalized) {
      const existing = userMap.get(row.sessionId);
      if (!existing || row.updatedAt >= existing.updatedAt) {
        userMap.set(row.sessionId, row);
      }
      synced++;
    }
    return jsonResponse({ ok: true, synced });
  } catch (err) {
    console.error('[archives] POST error:', err);
    return jsonResponse({ error: 'Failed to save cloud archive' }, 500);
  }
}

export async function DELETE(req: Request): Promise<Response> {
  if (!isAllowedSameOrigin(req)) {
    return jsonResponse({ error: 'Forbidden origin' }, 403);
  }

  try {
    const user = await resolveAuthenticatedUser(req);
    if (!user) {
      return jsonResponse({ error: 'Unauthorized' }, 401);
    }

    const url = new URL(req.url);
    const id = (url.searchParams.get('id') || '').trim();
    if (!id) {
      return jsonResponse({ error: 'Missing archive id' }, 400);
    }

    const sql = getAuthPostgresSql();
    if (sql) {
      await ensureArchiveTable(sql);
      await sql`
        DELETE FROM cloud_archives
        WHERE user_id = ${user.id} AND session_id = ${id}
      `;
      return jsonResponse({ ok: true, deletedId: id });
    }

    memArchives.get(user.id)?.delete(id);
    return jsonResponse({ ok: true, deletedId: id });
  } catch (err) {
    console.error('[archives] DELETE error:', err);
    return jsonResponse({ error: 'Failed to delete cloud archive' }, 500);
  }
}
