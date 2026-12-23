function escHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const { searchParams, origin } = url;

  const symRaw = (searchParams.get('sym') || 'BTCUSDT').toUpperCase();
  const sym = ['BTCUSDT', 'XAUUSD', 'US100', 'US500', 'CN50'].includes(symRaw)
    ? symRaw
    : 'BTCUSDT';
  const lang = searchParams.get('l') === 'en' ? 'en' : 'zh';
  const retNum = Number(searchParams.get('ret') || '0');
  const retFormatted = Number.isFinite(retNum)
    ? `${retNum >= 0 ? '+' : ''}${retNum.toFixed(2)}%`
    : '0.00%';
  const ddNum = Math.abs(Number(searchParams.get('dd') || '0'));
  const ddFormatted = Number.isFinite(ddNum) ? `-${ddNum.toFixed(2)}%` : '0.00%';
  const wrNum = Number(searchParams.get('wr') || '0');
  const wrFormatted = Number.isFinite(wrNum) ? `${wrNum.toFixed(1)}%` : '0.0%';
  const titleText = (searchParams.get('t') || `${sym} Replay`).trim().slice(0, 64);

  const metaTitle =
    lang === 'en'
      ? `Trader Trainer · ${sym} ${retFormatted} — ${titleText}`
      : `Trader Trainer · ${sym} ${retFormatted} — ${titleText}`;
  const metaDesc =
    lang === 'en'
      ? `Return ${retFormatted} | Max DD ${ddFormatted} | Win Rate ${wrFormatted}. Train on zero-lookahead historical market replay at tradertrainer.app`
      : `总收益率 ${retFormatted} | 最大回撤 ${ddFormatted} | 胜率 ${wrFormatted}。前往 tradertrainer.app 免费体验真实历史行情复盘训练`;

  const ogImageUrl = `${origin}/api/og-card?${searchParams.toString()}`;
  const canonicalShareUrl = `${origin}/share?${searchParams.toString()}`;
  const appDestUrl = `${origin}/${lang}`;

  const html = `<!doctype html>
<html lang="${lang === 'en' ? 'en' : 'zh-CN'}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escHtml(metaTitle)}</title>
  <meta name="description" content="${escHtml(metaDesc)}" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="Trader Trainer" />
  <meta property="og:title" content="${escHtml(metaTitle)}" />
  <meta property="og:description" content="${escHtml(metaDesc)}" />
  <meta property="og:url" content="${escHtml(canonicalShareUrl)}" />
  <meta property="og:image" content="${escHtml(ogImageUrl)}" />
  <meta property="og:image:type" content="image/png" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:site" content="@SwenChan" />
  <meta name="twitter:title" content="${escHtml(metaTitle)}" />
  <meta name="twitter:description" content="${escHtml(metaDesc)}" />
  <meta name="twitter:image" content="${escHtml(ogImageUrl)}" />
  <style>
    body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#090a0c;color:#f2f4f7;font-family:-apple-system,BlinkMacSystemFont,"Inter",sans-serif;padding:24px;}
    .box{max-width:560px;width:100%;text-align:center;border:1px solid #222730;border-radius:6px;padding:24px;background:#0e1015;}
    img{width:100%;border-radius:4px;border:1px solid #1f242d;margin-bottom:16px;}
    a{display:inline-block;padding:10px 22px;border-radius:3px;background:#00d084;color:#04160e;font-weight:700;text-decoration:none;}
  </style>
  <script>window.location.replace(${JSON.stringify(appDestUrl)});</script>
</head>
<body>
  <div class="box">
    <img src="${escHtml(ogImageUrl)}" alt="Trader Trainer Battle Card" />
    <p style="color:#8a93a2;font-size:14px;margin:0 0 16px;">${escHtml(metaDesc)}</p>
    <a href="${escHtml(appDestUrl)}">${lang === 'en' ? 'Open Trader Trainer →' : '进入 Trader Trainer 开始实战 →'}</a>
  </div>
</body>
</html>`;

  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  });
}
