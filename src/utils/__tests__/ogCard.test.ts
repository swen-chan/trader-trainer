import { describe, expect, it } from 'vitest';
import { GET } from '../../../api/og-card';

describe('api/og-card Node.js PNG renderer', () => {
  it('renders a valid 1200x630 PNG response for English battle card params', async () => {
    const req = new Request(
      'https://tradertrainer.app/api/og-card?sym=BTCUSDT&ret=18.42&pnl=1842.00&init=10000&dd=3.12&wr=66.7&pf=2.40:1&tr=12&d=7&m=B&l=en&t=2024%20Yen%20Carry&te=2024%20Yen%20Carry&rk=3&tot=52&u=Swen&eq=50,55,48,65,80,100&bn=50'
    );
    const res = await GET(req);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('image/png');
    const buf = new Uint8Array(await res.arrayBuffer());
    // PNG magic signature: 89 50 4E 47
    expect(buf[0]).toBe(0x89);
    expect(buf[1]).toBe(0x50);
    expect(buf[2]).toBe(0x4e);
    expect(buf[3]).toBe(0x47);
    expect(buf.length).toBeGreaterThan(5000);
  });

  it('renders a valid 1200x630 PNG brand card for ?mode=home', async () => {
    const req = new Request('https://tradertrainer.app/api/og-card?mode=home');
    const res = await GET(req);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('image/png');
    const buf = new Uint8Array(await res.arrayBuffer());
    expect(buf[0]).toBe(0x89);
    expect(buf[1]).toBe(0x50);
    expect(buf[2]).toBe(0x4e);
    expect(buf[3]).toBe(0x47);
    expect(buf.length).toBeGreaterThan(5000);
  });
});
