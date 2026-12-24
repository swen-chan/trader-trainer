import { ImageResponse } from '@vercel/og';
import React from 'react';

// Sync with `CHRISTMAS_EDITION` in `src/config/seasonalTheme.ts`
const CHRISTMAS_EDITION = true;

const CJK_REGEX = /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/g;

async function loadCjkSubsetFont(text: string): Promise<ArrayBuffer | null> {
  const matched = text.match(CJK_REGEX);
  if (!matched || matched.length === 0) return null;
  const uniqueChars = Array.from(new Set(matched)).join('').slice(0, 80);
  if (!uniqueChars) return null;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 2800);
  try {
    const cssUrl = `https://fonts.googleapis.com/css2?family=Noto+Sans+SC:wght@700&text=${encodeURIComponent(uniqueChars)}`;
    // Use legacy desktop UA so Google Fonts returns TTF/OTF directly (required by Satori)
    const cssResp = await fetch(cssUrl, {
      signal: ctrl.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; U; Intel Mac OS X 10_6_8; de-at) AppleWebKit/533.21.1 (KHTML, like Gecko) Version/5.0.5 Safari/533.21.1',
      },
    });
    if (!cssResp.ok) return null;
    const cssText = await cssResp.text();
    const fontUrlMatch = cssText.match(/src:\s*url\(([^)]+)\)\s*format\(['"](?:truetype|opentype)['"]\)/);
    const fontUrl = fontUrlMatch?.[1]?.replace(/^['"]|['"]$/g, '');
    if (!fontUrl) return null;
    const fontResp = await fetch(fontUrl, { signal: ctrl.signal });
    if (!fontResp.ok) return null;
    return await fontResp.arrayBuffer();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function clampNum(raw: string | null, fallback: number, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function fmtSigned(val: number, decimals = 2): string {
  const sign = val >= 0 ? '+' : '-';
  return `${sign}${Math.abs(val).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

function parseEquityCurve(raw: string | null): number[] {
  if (!raw) return [];
  const pts = raw
    .split(',')
    .map((s) => Number(s))
    .filter((n) => Number.isFinite(n))
    .slice(0, 40)
    .map((n) => Math.max(0, Math.min(100, n)));
  return pts.length >= 2 ? pts : [];
}

export async function GET(request: Request): Promise<Response> {
  const { searchParams } = new URL(request.url);
  const h = React.createElement;

  // Brand homepage OG card (?mode=home) so sharing https://tradertrainer.app shows a crisp logo card
  if (searchParams.get('mode') === 'home') {
    const homeTree = h(
      'div',
      {
        style: {
          width: '1200px',
          height: '630px',
          display: 'flex',
          background: '#090A0C',
          color: '#F2F4F7',
          padding: '32px 44px',
          fontFamily: 'sans-serif',
        },
      },
      h(
        'div',
        {
          style: {
            width: '100%',
            height: '100%',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            border: '1px solid #222730',
            borderTop: CHRISTMAS_EDITION ? '3px solid #E5484D' : '1px solid #222730',
            padding: '44px 52px',
            background:
              'radial-gradient(circle at 18% 24%, rgba(0,208,132,0.12), #090A0C 56%)',
          },
        },
        h(
          'div',
          { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } },
          h(
            'div',
            { style: { display: 'flex', alignItems: 'center', gap: '18px' } },
            h(
              'svg',
              { width: 58, height: 58, viewBox: '0 0 64 64' },
              h('path', {
                d: 'M 11 32 A 21 21 0 1 0 32 11',
                fill: 'none',
                stroke: '#F2F4F7',
                strokeWidth: '4',
                strokeLinecap: 'square',
              }),
              h('polyline', {
                points: '38,5 31,11 38,17',
                fill: 'none',
                stroke: '#F2F4F7',
                strokeWidth: '4',
                strokeLinecap: 'square',
              }),
              h('rect', { x: 22, y: 27, width: 7, height: 12, fill: '#F2F4F7' }),
              h('rect', { x: 34, y: 23, width: 7, height: 13, fill: '#00D084' }),
              CHRISTMAS_EDITION
                ? h('polygon', { points: '8,22 15,0 30,14', fill: '#E5484D' })
                : null,
              CHRISTMAS_EDITION
                ? h('circle', { cx: 15, cy: 2, r: 3.5, fill: '#F2F4F7' })
                : null
            ),
            h(
              'div',
              { style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
              h('div', { style: { fontSize: '30px', fontWeight: 700, letterSpacing: '0.03em' } }, 'TRADER TRAINER'),
              h('div', { style: { fontSize: '14px', color: '#00D084', letterSpacing: '0.1em', fontWeight: 700 } }, 'MARKET REPLAY WORKBENCH · 2019 — 2026')
            )
          ),
          h(
            'div',
            { style: { display: 'flex', alignItems: 'center', gap: '10px' } },
            CHRISTMAS_EDITION
              ? h(
                  'div',
                  {
                    style: {
                      padding: '7px 14px',
                      borderRadius: '3px',
                      border: '1px solid rgba(229,72,77,0.55)',
                      background: 'rgba(229,72,77,0.16)',
                      color: '#FCA5A5',
                      fontSize: '14px',
                      fontWeight: 700,
                    },
                  },
                  "XMAS '26"
                )
              : null,
            h(
              'div',
              {
                style: {
                  padding: '7px 14px',
                  borderRadius: '3px',
                  border: '1px solid #2A303B',
                  background: '#12151B',
                  color: '#D5DCE6',
                  fontSize: '14px',
                  fontWeight: 700,
                },
              },
              '1M ENGINE · ZERO LOOKAHEAD'
            )
          )
        ),
        h(
          'div',
          { style: { display: 'flex', flexDirection: 'column', gap: '18px' } },
          h(
            'div',
            { style: { fontSize: '56px', fontWeight: 700, lineHeight: 1.12, letterSpacing: '-0.02em' } },
            'Step back into real historical markets. Forge steel discipline.'
          ),
          h(
            'div',
            { style: { fontSize: '22px', color: '#8A93A2', lineHeight: 1.45 } },
            'Multi-timeframe bar replay from 1-minute historical feeds · 30 iconic market campaigns · Hedge & One-Way margin execution'
          )
        ),
        h(
          'div',
          {
            style: {
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              paddingTop: '20px',
              borderTop: '1px solid #1C2028',
            },
          },
          h(
            'div',
            { style: { display: 'flex', gap: '10px' } },
            ...['BTCUSDT', 'XAUUSD', 'US100', 'US500', 'CN50'].map((s) =>
              h(
                'div',
                {
                  key: s,
                  style: {
                    padding: '6px 12px',
                    borderRadius: '3px',
                    background: '#11151D',
                    border: '1px solid #242B37',
                    fontSize: '14px',
                    fontWeight: 700,
                    color: '#D5DCE6',
                  },
                },
                s
              )
            )
          ),
          h('div', { style: { fontSize: '22px', fontWeight: 700, color: '#00D084' } }, 'tradertrainer.app')
        )
      )
    );

    const homeResp = new ImageResponse(homeTree, { width: 1200, height: 630 });
    homeResp.headers.set('Cache-Control', 'public, max-age=86400');
    return homeResp;
  }

  const symRaw = (searchParams.get('sym') || 'BTCUSDT').toUpperCase();
  const sym = ['BTCUSDT', 'XAUUSD', 'US100', 'US500', 'CN50'].includes(symRaw)
    ? symRaw
    : 'BTCUSDT';
  const quoteUnit = sym === 'BTCUSDT' ? 'USDT' : 'USD';
  const retPct = clampNum(searchParams.get('ret'), 0, -100, 99999);
  const pnl = clampNum(searchParams.get('pnl'), 0, -1000000, 99999999);
  const initCap = clampNum(searchParams.get('init'), 10000, 100, 10000000);
  const finalEq = Math.max(0, initCap + pnl);
  const dd = clampNum(searchParams.get('dd'), 0, 0, 100);
  const wr = clampNum(searchParams.get('wr'), 0, 0, 100);
  const pf = (searchParams.get('pf') || '--').slice(0, 10);
  const trades = Math.round(clampNum(searchParams.get('tr'), 0, 0, 99999));
  const days = Math.round(clampNum(searchParams.get('d'), 7, 1, 90));
  const rank = Math.round(clampNum(searchParams.get('rk'), 0, 0, 99999));
  const totalRanked = Math.round(clampNum(searchParams.get('tot'), 0, 0, 99999));
  const mode = searchParams.get('m') === 'R' ? 'RANDOM' : searchParams.get('m') === 'B' ? 'REVEAL' : 'CAMPAIGN';
  const lang = searchParams.get('l') === 'en' ? 'en' : 'zh';
  const handle = (searchParams.get('u') || '').replace(/[<>&"'`]/g, '').trim().slice(0, 20);
  const rawTitle = (searchParams.get('t') || `${sym} Replay`).trim().slice(0, 64);
  const fallbackEnTitle = (searchParams.get('te') || `${sym} Historical Replay`).trim().slice(0, 64);
  const eqPoints = parseEquityCurve(searchParams.get('eq'));
  const baseNorm = clampNum(searchParams.get('bn'), 50, 0, 100);

  const isPositive = retPct >= 0;
  const accent = isPositive ? '#00D084' : '#FF4D5E';
  const accentSoft = isPositive ? 'rgba(0, 208, 132, 0.14)' : 'rgba(255, 77, 94, 0.14)';

  const rawHookBadge =
    mode === 'REVEAL'
      ? lang === 'en'
        ? 'REVEALED EVENT'
        : '实战揭晓'
      : mode === 'CAMPAIGN'
        ? lang === 'en'
          ? 'HISTORIC EVENT'
          : '历史战役'
        : lang === 'en'
          ? 'REPLAY SESSION'
          : '随机实战';

  const cjkSource = `${rawTitle}${rawHookBadge}`;
  const cjkFontData = await loadCjkSubsetFont(cjkSource);
  const hasCjk = CJK_REGEX.test(cjkSource);
  const canRenderCjk = Boolean(cjkFontData);

  const displayTitle = hasCjk && !canRenderCjk ? fallbackEnTitle : rawTitle;
  const hookBadge =
    hasCjk && !canRenderCjk
      ? mode === 'REVEAL'
        ? 'REVEALED EVENT'
        : mode === 'CAMPAIGN'
          ? 'HISTORIC EVENT'
          : 'REPLAY SESSION'
      : rawHookBadge;

  const fontFamily = canRenderCjk
    ? '"Noto Sans SC", sans-serif'
    : 'sans-serif';

  // Build inline SVG polyline for equity curve (480x160 viewport)
  const svgW = 472;
  const svgH = 160;
  const padX = 12;
  const padY = 14;
  const toX = (i: number, len: number) =>
    len > 1 ? padX + (i / (len - 1)) * (svgW - padX * 2) : padX;
  const toY = (norm: number) => padY + (1 - norm / 100) * (svgH - padY * 2);
  const baselineY = toY(baseNorm);

  const pathPoints = eqPoints
    .map((v, i) => `${toX(i, eqPoints.length).toFixed(1)},${toY(v).toFixed(1)}`)
    .join(' ');
  const lastX = eqPoints.length >= 2 ? toX(eqPoints.length - 1, eqPoints.length) : padX;
  const lastY = eqPoints.length >= 2 ? toY(eqPoints[eqPoints.length - 1]) : baselineY;

  const modePillText =
    mode === 'REVEAL'
      ? `QUICK PLAY · ${days}D`
      : mode === 'CAMPAIGN'
        ? `CAMPAIGN · ${days}D`
        : `RANDOM · ${days}D`;

  const kpis = [
    { label: 'MAX DRAWDOWN', value: `-${dd.toFixed(2)}%`, color: '#FF4D5E' },
    { label: 'WIN RATE', value: `${wr.toFixed(1)}%`, color: '#F2F4F7' },
    { label: 'PAYOFF RATIO', value: pf, color: '#F2F4F7' },
    { label: 'EXECUTIONS', value: `${trades} TRADES`, color: '#F2F4F7' },
  ];

  const cardTree = h(
    'div',
    {
      style: {
        width: '1200px',
        height: '630px',
        display: 'flex',
        flexDirection: 'column',
        background: '#090A0C',
        color: '#F2F4F7',
        padding: '28px 40px',
        fontFamily,
        position: 'relative',
      },
    },
    // Outer Swiss hairline container
    h(
      'div',
      {
        style: {
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          border: '1px solid #222730',
          borderTop: CHRISTMAS_EDITION ? '3px solid #E5484D' : '1px solid #222730',
          padding: '24px 32px 20px',
          background: isPositive
            ? 'radial-gradient(circle at 18% 28%, rgba(0,208,132,0.10), #090A0C 52%)'
            : 'radial-gradient(circle at 18% 28%, rgba(255,77,94,0.10), #090A0C 52%)',
        },
      },
      // 1. Header
      h(
        'div',
        {
          style: {
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            paddingBottom: '14px',
            borderBottom: '1px solid #1C2028',
          },
        },
        h(
          'div',
          { style: { display: 'flex', alignItems: 'center', gap: '14px' } },
          // Crisp Brand SVG Mark
          h(
            'svg',
            { width: 38, height: 38, viewBox: '0 0 64 64' },
            h('path', {
              d: 'M 11 32 A 21 21 0 1 0 32 11',
              fill: 'none',
              stroke: '#F2F4F7',
              strokeWidth: '4',
              strokeLinecap: 'square',
            }),
            h('polyline', {
              points: '38,5 31,11 38,17',
              fill: 'none',
              stroke: '#F2F4F7',
              strokeWidth: '4',
              strokeLinecap: 'square',
            }),
            h('rect', { x: 22, y: 27, width: 7, height: 12, fill: '#F2F4F7' }),
            h('rect', { x: 34, y: 23, width: 7, height: 13, fill: '#00D084' }),
            CHRISTMAS_EDITION
              ? h('polygon', { points: '8,22 15,0 30,14', fill: '#E5484D' })
              : null,
            CHRISTMAS_EDITION
              ? h('circle', { cx: 15, cy: 2, r: 3.5, fill: '#F2F4F7' })
              : null
          ),
          h(
            'div',
            { style: { display: 'flex', flexDirection: 'column', gap: '2px' } },
            h('div', { style: { fontSize: '21px', fontWeight: 700, letterSpacing: '0.02em' } }, 'TRADER TRAINER'),
            h(
              'div',
              { style: { fontSize: '12px', color: '#7F8896', letterSpacing: '0.06em' } },
              `${sym} · HISTORICAL MARKET REPLAY TERMINAL`
            )
          )
        ),
        h(
          'div',
          { style: { display: 'flex', alignItems: 'center', gap: '10px' } },
          handle
            ? h(
                'div',
                {
                  style: {
                    padding: '5px 12px',
                    background: '#F2F4F7',
                    color: '#090A0C',
                    fontSize: '13px',
                    fontWeight: 700,
                    borderRadius: '3px',
                  },
                },
                `@${handle}`
              )
            : null,
          h(
            'div',
            {
              style: {
                padding: '5px 12px',
                background: '#12151B',
                border: '1px solid #2A303B',
                color: '#D5DCE6',
                fontSize: '13px',
                fontWeight: 700,
                borderRadius: '3px',
              },
            },
            modePillText
          ),
          CHRISTMAS_EDITION
            ? h(
                'div',
                {
                  style: {
                    padding: '5px 12px',
                    background: 'rgba(229,72,77,0.16)',
                    border: '1px solid rgba(229,72,77,0.52)',
                    color: '#FCA5A5',
                    fontSize: '13px',
                    fontWeight: 700,
                    borderRadius: '3px',
                  },
                },
                "XMAS '26"
              )
            : null
        )
      ),

      // 2. Prominent Event Hook Banner
      h(
        'div',
        {
          style: {
            display: 'flex',
            alignItems: 'center',
            gap: '14px',
            padding: '10px 16px',
            background: '#0E1117',
            border: '1px solid #222834',
            borderLeft: `4px solid ${accent}`,
            borderRadius: '3px',
          },
        },
        h(
          'div',
          {
            style: {
              padding: '3px 9px',
              background: accentSoft,
              color: accent,
              fontSize: '12px',
              fontWeight: 700,
              borderRadius: '2px',
              flexShrink: 0,
            },
          },
          hookBadge
        ),
        h(
          'div',
          {
            style: {
              fontSize: '20px',
              fontWeight: 700,
              color: '#F2F4F7',
              overflow: 'hidden',
              whiteSpace: 'nowrap',
            },
          },
          displayTitle
        )
      ),

      // 3. Hero Row: Return % Left + Equity Curve Right
      h(
        'div',
        {
          style: {
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '24px',
          },
        },
        // Left Hero KPI
        h(
          'div',
          { style: { display: 'flex', flexDirection: 'column', gap: '8px', flex: 1 } },
          h(
            'div',
            { style: { display: 'flex', alignItems: 'center', gap: '12px' } },
            h(
              'div',
              { style: { fontSize: '13px', fontWeight: 700, color: '#7F8896', letterSpacing: '0.08em' } },
              'TOTAL RETURN'
            ),
            rank > 0 && totalRanked > 0
              ? h(
                  'div',
                  {
                    style: {
                      padding: '2px 10px',
                      background: '#F2F4F7',
                      color: '#090A0C',
                      fontSize: '12px',
                      fontWeight: 700,
                      borderRadius: '2px',
                    },
                  },
                  `RANK #${rank} / ${totalRanked}`
                )
              : null
          ),
          h(
            'div',
            {
              style: {
                fontSize: '78px',
                fontWeight: 700,
                lineHeight: 1.02,
                color: accent,
                letterSpacing: '-0.02em',
              },
            },
            `${fmtSigned(retPct, 2)}%`
          ),
          h(
            'div',
            { style: { fontSize: '19px', fontWeight: 700, color: '#E5E9F0', marginTop: '4px' } },
            `NET PNL ${fmtSigned(pnl, 2)} ${quoteUnit}`
          ),
          h(
            'div',
            { style: { fontSize: '14px', color: '#8A93A2' } },
            `FINAL EQUITY ${finalEq.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${quoteUnit}  ·  INIT ${initCap.toLocaleString('en-US')}`
          )
        ),

        // Right Equity Curve Box
        h(
          'div',
          {
            style: {
              width: '500px',
              height: '206px',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              background: '#0E1015',
              border: '1px solid #1F242D',
              borderRadius: '3px',
              padding: '12px 14px',
            },
          },
          h(
            'div',
            {
              style: {
                display: 'flex',
                justifyContent: 'space-between',
                fontSize: '11px',
                fontWeight: 700,
                color: '#7F8896',
                letterSpacing: '0.06em',
              },
            },
            h('span', {}, `EQUITY CURVE (${quoteUnit})`),
            h('span', {}, `${sym}`)
          ),
          eqPoints.length >= 2
            ? h(
                'svg',
                { width: svgW, height: svgH, viewBox: `0 0 ${svgW} ${svgH}` },
                h('line', {
                  x1: padX,
                  y1: baselineY,
                  x2: svgW - padX,
                  y2: baselineY,
                  stroke: '#3A414E',
                  strokeDasharray: '5 5',
                  strokeWidth: 1.2,
                }),
                h('polyline', {
                  points: pathPoints,
                  fill: 'none',
                  stroke: accent,
                  strokeWidth: 3.2,
                  strokeLinejoin: 'round',
                  strokeLinecap: 'round',
                }),
                h('circle', { cx: lastX, cy: lastY, r: 5, fill: accent })
              )
            : h(
                'div',
                {
                  style: {
                    display: 'flex',
                    flex: 1,
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#5B6372',
                    fontSize: '13px',
                  },
                },
                'EQUITY CURVE READY AFTER EXECUTIONS'
              )
        )
      ),

      // 4. 4-Column Discipline KPI Strip
      h(
        'div',
        { style: { display: 'flex', gap: '14px' } },
        ...kpis.map((k) =>
          h(
            'div',
            {
              key: k.label,
              style: {
                flex: 1,
                display: 'flex',
                flexDirection: 'column',
                gap: '6px',
                padding: '12px 16px',
                background: '#0E1015',
                border: '1px solid #1F242D',
                borderRadius: '3px',
              },
            },
            h(
              'div',
              { style: { fontSize: '11px', fontWeight: 700, color: '#7F8896', letterSpacing: '0.05em' } },
              k.label
            ),
            h('div', { style: { fontSize: '26px', fontWeight: 700, color: k.color } }, k.value)
          )
        )
      ),

      // 5. Footer Band
      h(
        'div',
        {
          style: {
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            paddingTop: '12px',
            borderTop: '1px solid #1C2028',
            fontSize: '13px',
          },
        },
        h(
          'div',
          { style: { color: '#7F8896', letterSpacing: '0.05em' } },
          'ZERO-LOOKAHEAD HISTORICAL REPLAY · RISK DISCIPLINE'
        ),
        h(
          'div',
          { style: { color: '#F2F4F7', fontWeight: 700, fontSize: '15px' } },
          'tradertrainer.app'
        )
      )
    )
  );

  const response = new ImageResponse(cardTree, {
    width: 1200,
    height: 630,
    ...(cjkFontData
      ? {
          fonts: [
            {
              name: 'Noto Sans SC',
              data: cjkFontData,
              weight: 700,
              style: 'normal',
            },
          ],
        }
      : {}),
  });

  response.headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  return response;
}
