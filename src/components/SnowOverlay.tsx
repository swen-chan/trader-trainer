import React, { useEffect, useRef } from 'react';

interface Flake {
  x: number;
  y: number;
  r: number;
  vy: number;
  vxBase: number;
  phase: number;
  swayAmp: number;
  swayFreq: number;
  alpha: number;
}

interface SlideParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  alpha: number;
  life: number;
  maxLife: number;
}

interface LedgeState {
  id: string;
  el: HTMLElement;
  maxDepth: number;
  cellPx: number;
  heights: Float32Array;
  width: number;
  leftLimit: number;
  rightLimit: number;
  leftCooldown: number;
  rightCooldown: number;
  hoverCooldown: number;
}

function randRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function createFlake(w: number, h: number, startAnywhere: boolean): Flake {
  const r = randRange(1.5, 4.1);
  return {
    x: Math.random() * w,
    y: startAnywhere ? Math.random() * h : -randRange(4, 32),
    r,
    vy: randRange(24, 56) * (0.72 + r * 0.14),
    vxBase: randRange(-6, 8),
    phase: Math.random() * Math.PI * 2,
    swayAmp: randRange(6, 20),
    swayFreq: randRange(0.45, 1.25),
    alpha: randRange(0.42, 0.9),
  };
}

function depositSnow(ledge: LedgeState, localX: number, amount: number): void {
  const cols = ledge.heights.length;
  if (cols === 0) return;
  const center = Math.floor(localX / ledge.cellPx);
  const spread = 4;
  for (let offset = -spread; offset <= spread; offset++) {
    const idx = center + offset;
    if (idx < 0 || idx >= cols) continue;
    const weight = Math.exp(-(offset * offset) / 4.8);
    const next = ledge.heights[idx] + amount * weight;
    ledge.heights[idx] = Math.min(ledge.maxDepth * 1.25, next);
  }
}

function relaxSnow(ledge: LedgeState, dt: number): void {
  const h = ledge.heights;
  const n = h.length;
  if (n < 3) return;
  const maxSlope = 0.55;
  const rate = Math.min(0.45, dt * 6);
  for (let i = 0; i < n - 1; i++) {
    const diff = h[i] - h[i + 1];
    if (diff > maxSlope) {
      const flow = (diff - maxSlope) * rate;
      h[i] -= flow;
      h[i + 1] += flow;
    } else if (-diff > maxSlope) {
      const flow = (-diff - maxSlope) * rate;
      h[i + 1] -= flow;
      h[i] += flow;
    }
  }
  // Taper extreme end tips slightly so mounds curve organically into corners
  h[0] = Math.min(h[0], h[1] * 0.92 + 0.4);
  h[n - 1] = Math.min(h[n - 1], h[n - 2] * 0.92 + 0.4);
}

function triggerEdgeSlide(
  ledge: LedgeState,
  rect: DOMRect,
  side: 'left' | 'right',
  particles: SlideParticle[],
  intensity = 1
): void {
  const h = ledge.heights;
  const n = h.length;
  if (n < 6) return;

  const spanCols = Math.max(4, Math.floor(n * randRange(0.14, 0.28)));
  const carveRatio = randRange(0.28, 0.58) * intensity;
  let totalCarved = 0;

  if (side === 'left') {
    for (let i = 0; i < spanCols; i++) {
      const edgeBias = 1 - i / spanCols;
      const take = h[i] * carveRatio * (0.45 + 0.55 * edgeBias);
      h[i] = Math.max(0, h[i] - take);
      totalCarved += take;
    }
  } else {
    for (let i = n - 1; i >= n - spanCols; i--) {
      const edgeBias = 1 - (n - 1 - i) / spanCols;
      const take = h[i] * carveRatio * (0.45 + 0.55 * edgeBias);
      h[i] = Math.max(0, h[i] - take);
      totalCarved += take;
    }
  }

  if (totalCarved < 1.2) return;

  const count = Math.min(14, Math.max(4, Math.round(totalCarved * 0.42)));
  const dir = side === 'left' ? -1 : 1;
  const cornerX = side === 'left' ? rect.left + 2 : rect.right - 2;

  for (let k = 0; k < count; k++) {
    const isClump = k < Math.ceil(count * 0.45);
    const maxLife = randRange(0.95, 2.05);
    particles.push({
      x: cornerX + dir * randRange(-10, 4),
      y: rect.top - randRange(0, Math.min(ledge.maxDepth, 7)),
      vx: dir * randRange(16, 62) + randRange(-8, 8),
      vy: randRange(-10, 26),
      r: isClump ? randRange(2.4, 4.4) : randRange(1.2, 2.5),
      alpha: randRange(0.68, 0.96),
      life: 0,
      maxLife,
    });
  }
}

function drawLedgeSnow(ctx: CanvasRenderingContext2D, ledge: LedgeState, rect: DOMRect): void {
  const h = ledge.heights;
  const n = h.length;
  if (n < 3) return;

  // Quick bailout if virtually no snow yet
  let peak = 0;
  for (let i = 0; i < n; i++) {
    if (h[i] > peak) peak = h[i];
  }
  if (peak < 0.35) return;

  const baseY = rect.top + 1.2; // nestle 1px onto the top border for seamless contact
  const cell = rect.width / Math.max(1, n - 1);

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(rect.left + 1, baseY);

  // Smooth quadratic spline across the snow crest
  for (let i = 0; i < n; i++) {
    const x = rect.left + i * cell;
    const y = baseY - h[i];
    if (i === 0) {
      ctx.lineTo(x, y);
    } else {
      const prevX = rect.left + (i - 1) * cell;
      const prevY = baseY - h[i - 1];
      const midX = (prevX + x) * 0.5;
      const midY = (prevY + y) * 0.5;
      ctx.quadraticCurveTo(prevX, prevY, midX, midY);
    }
  }
  ctx.lineTo(rect.right - 1, baseY - h[n - 1]);
  ctx.lineTo(rect.right - 1, baseY);
  ctx.closePath();

  const grad = ctx.createLinearGradient(0, baseY - peak - 1, 0, baseY + 1);
  grad.addColorStop(0, 'rgba(250, 253, 255, 0.94)');
  grad.addColorStop(0.62, 'rgba(232, 241, 252, 0.86)');
  grad.addColorStop(1, 'rgba(198, 216, 236, 0.72)');
  ctx.fillStyle = grad;
  ctx.fill();

  // Delicate frost highlight along top crest
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const x = rect.left + i * cell;
    const y = baseY - h[i];
    if (i === 0) ctx.moveTo(x, y);
    else {
      const prevX = rect.left + (i - 1) * cell;
      const prevY = baseY - h[i - 1];
      ctx.quadraticCurveTo(prevX, prevY, (prevX + x) * 0.5, (prevY + y) * 0.5);
    }
  }
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
  ctx.lineWidth = 0.9;
  ctx.stroke();
  ctx.restore();
}

export const SnowOverlay: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let vw = window.innerWidth;
    let vh = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resizeCanvas = () => {
      vw = window.innerWidth;
      vh = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(vw * dpr);
      canvas.height = Math.round(vh * dpr);
      canvas.style.width = `${vw}px`;
      canvas.style.height = `${vh}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resizeCanvas();

    const flakeCount = vw <= 720 ? 44 : 74;
    const flakes: Flake[] = Array.from({ length: flakeCount }, () => createFlake(vw, vh, true));
    const slideParticles: SlideParticle[] = [];
    const ledgeMap = new Map<string, LedgeState>();

    const syncLedges = () => {
      const els = document.querySelectorAll<HTMLElement>('[data-snow-ledge]');
      const activeIds = new Set<string>();
      els.forEach((el) => {
        const id = el.dataset.snowLedge || '';
        if (!id) return;
        activeIds.add(id);
        const rect = el.getBoundingClientRect();
        if (rect.width < 24) return;
        const maxDepth = id === 'cta' ? 9.5 : 11.5;
        const cellPx = 4;
        const targetCols = Math.max(14, Math.round(rect.width / cellPx));
        const existing = ledgeMap.get(id);
        if (!existing) {
          ledgeMap.set(id, {
            id,
            el,
            maxDepth,
            cellPx,
            heights: new Float32Array(targetCols),
            width: rect.width,
            leftLimit: randRange(4.8, maxDepth * 0.92),
            rightLimit: randRange(4.8, maxDepth * 0.92),
            leftCooldown: randRange(1.5, 4.5),
            rightCooldown: randRange(2.5, 6.0),
            hoverCooldown: 0,
          });
        } else {
          existing.el = el;
          if (Math.abs(existing.width - rect.width) > 12) {
            // Resample existing snow smoothly when viewport/language resizes the ledge
            const nextH = new Float32Array(targetCols);
            const oldH = existing.heights;
            for (let i = 0; i < targetCols; i++) {
              const src = Math.min(oldH.length - 1, Math.floor((i / targetCols) * oldH.length));
              nextH[i] = oldH[src];
            }
            existing.heights = nextH;
            existing.width = rect.width;
          }
        }
      });
      for (const k of Array.from(ledgeMap.keys())) {
        if (!activeIds.has(k)) ledgeMap.delete(k);
      }
    };

    syncLedges();

    // Gentle tactile surprise: hovering over the Quick Play CTA sheds a soft puff of edge snow
    const onPointerMove = (e: PointerEvent) => {
      const cta = ledgeMap.get('cta');
      if (!cta || cta.hoverCooldown > 0) return;
      const rect = cta.el.getBoundingClientRect();
      if (
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top - 8 &&
        e.clientY <= rect.bottom
      ) {
        const side: 'left' | 'right' =
          e.clientX < rect.left + rect.width * 0.5 ? 'left' : 'right';
        triggerEdgeSlide(cta, rect, side, slideParticles, 0.72);
        cta.hoverCooldown = randRange(2.6, 5.2);
      }
    };

    window.addEventListener('resize', resizeCanvas);
    window.addEventListener('pointermove', onPointerMove, { passive: true });

    let rafId = 0;
    let lastTs = performance.now();
    let elapsed = 0;
    let syncTimer = 0;

    const step = (ts: number) => {
      rafId = window.requestAnimationFrame(step);
      if (document.visibilityState === 'hidden') {
        lastTs = ts;
        return;
      }

      const dt = Math.min(0.05, Math.max(0.004, (ts - lastTs) / 1000));
      lastTs = ts;
      elapsed += dt;
      syncTimer += dt;
      if (syncTimer >= 0.45) {
        syncTimer = 0;
        syncLedges();
      }

      // Measure header bottom so falling snow on ledges clips cleanly beneath the sticky topbar
      const headerEl = document.querySelector<HTMLElement>('.swiss-header');
      const clipTop = headerEl ? Math.max(0, headerEl.getBoundingClientRect().bottom) : 0;

      // Measure current ledge rects in viewport coordinates
      const visibleLedges: Array<{ ledge: LedgeState; rect: DOMRect }> = [];
      for (const ledge of ledgeMap.values()) {
        if (!ledge.el.isConnected) continue;
        const rect = ledge.el.getBoundingClientRect();
        if (rect.width < 24 || rect.height < 12) continue;
        if (rect.top > clipTop - 16 && rect.top < vh + 24) {
          visibleLedges.push({ ledge, rect });
        }
      }

      // Non-periodic ambient breeze
      const globalWind = Math.sin(elapsed * 0.37) * 9 + Math.sin(elapsed * 0.89 + 1.7) * 5;

      // Update falling snowflakes & check ledge landings
      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i];
        const prevY = f.y;
        const sway = Math.sin(elapsed * f.swayFreq + f.phase) * f.swayAmp;
        f.x += (f.vxBase + globalWind + sway * 0.35) * dt;
        f.y += f.vy * dt;

        // Horizontal wrap
        if (f.x < -12) f.x = vw + 10;
        else if (f.x > vw + 12) f.x = -10;

        let landed = false;
        if (f.y > clipTop + 2) {
          for (let j = 0; j < visibleLedges.length; j++) {
            const { ledge, rect } = visibleLedges[j];
            if (f.x < rect.left + 2 || f.x > rect.right - 2) continue;
            const localX = f.x - rect.left;
            const col = Math.min(
              ledge.heights.length - 1,
              Math.max(0, Math.floor(localX / ledge.cellPx))
            );
            const surfaceY = rect.top - ledge.heights[col];
            if (prevY <= surfaceY + 4 && f.y >= surfaceY) {
              // Add organic snow mass (slightly heavier on CTA so the button catches snow visibly too)
              const boost = ledge.id === 'cta' ? 1.55 : 1.05;
              depositSnow(ledge, localX, f.r * 0.56 * boost);
              landed = true;
              break;
            }
          }
        }

        if (landed || f.y > vh + 14) {
          flakes[i] = createFlake(vw, vh, false);
        }
      }

      // Relax snowdrifts & check irregular organic edge shedding on both sides
      for (let j = 0; j < visibleLedges.length; j++) {
        const { ledge, rect } = visibleLedges[j];
        relaxSnow(ledge, dt);
        ledge.leftCooldown = Math.max(0, ledge.leftCooldown - dt);
        ledge.rightCooldown = Math.max(0, ledge.rightCooldown - dt);
        ledge.hoverCooldown = Math.max(0, ledge.hoverCooldown - dt);

        const h = ledge.heights;
        const n = h.length;
        const edgeBand = Math.max(4, Math.floor(n * 0.24));

        let leftPeak = 0;
        for (let i = 0; i < edgeBand; i++) {
          if (h[i] > leftPeak) leftPeak = h[i];
        }
        let rightPeak = 0;
        for (let i = n - edgeBand; i < n; i++) {
          if (h[i] > rightPeak) rightPeak = h[i];
        }

        // Irregular shedding on left side
        if (ledge.leftCooldown <= 0 && leftPeak >= ledge.leftLimit) {
          if (Math.random() < dt * 1.45) {
            triggerEdgeSlide(ledge, rect, 'left', slideParticles);
            ledge.leftLimit = randRange(ledge.maxDepth * 0.48, ledge.maxDepth * 0.96);
            ledge.leftCooldown = randRange(2.4, 8.8);
          }
        }

        // Irregular shedding on right side (independent random budget & cadence)
        if (ledge.rightCooldown <= 0 && rightPeak >= ledge.rightLimit) {
          if (Math.random() < dt * 1.45) {
            triggerEdgeSlide(ledge, rect, 'right', slideParticles);
            ledge.rightLimit = randRange(ledge.maxDepth * 0.48, ledge.maxDepth * 0.96);
            ledge.rightCooldown = randRange(2.4, 8.8);
          }
        }

        // Overflow safety: if center mound grows tall, gently shed whichever side is heavier
        let centerPeak = 0;
        for (let i = edgeBand; i < n - edgeBand; i++) {
          if (h[i] > centerPeak) centerPeak = h[i];
        }
        if (centerPeak >= ledge.maxDepth * 1.04 && Math.random() < dt * 1.1) {
          const preferSide: 'left' | 'right' =
            leftPeak > rightPeak + 0.4
              ? 'left'
              : rightPeak > leftPeak + 0.4
                ? 'right'
                : Math.random() < 0.5
                  ? 'left'
                  : 'right';
          triggerEdgeSlide(ledge, rect, preferSide, slideParticles, 0.9);
          // Also settle central ridge slightly so it shifts sideways over time
          for (let i = edgeBand; i < n - edgeBand; i++) {
            h[i] *= 0.92;
          }
        }
      }

      // Update sliding snow clumps
      for (let i = slideParticles.length - 1; i >= 0; i--) {
        const p = slideParticles[i];
        p.life += dt;
        p.vy += 155 * dt; // gravity
        p.vx *= 1 - Math.min(0.18, dt * 0.8);
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        if (p.life >= p.maxLife || p.y > vh + 16) {
          slideParticles.splice(i, 1);
        }
      }

      // Render frame
      ctx.clearRect(0, 0, vw, vh);

      // 1. Falling snowflakes (full viewport)
      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i];
        const g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.r);
        g.addColorStop(0, `rgba(248, 251, 255, ${f.alpha.toFixed(2)})`);
        g.addColorStop(0.55, `rgba(235, 244, 255, ${(f.alpha * 0.45).toFixed(2)})`);
        g.addColorStop(1, 'rgba(235, 244, 255, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
      }

      // 2. Accumulated ledge snow & sliding edge clumps (clipped below sticky header)
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, clipTop, vw, Math.max(0, vh - clipTop));
      ctx.clip();

      for (let j = 0; j < visibleLedges.length; j++) {
        drawLedgeSnow(ctx, visibleLedges[j].ledge, visibleLedges[j].rect);
      }

      for (let i = 0; i < slideParticles.length; i++) {
        const p = slideParticles[i];
        const fade = Math.max(0, 1 - p.life / p.maxLife);
        const a = p.alpha * fade;
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r);
        g.addColorStop(0, `rgba(250, 253, 255, ${a.toFixed(2)})`);
        g.addColorStop(0.65, `rgba(222, 236, 252, ${(a * 0.55).toFixed(2)})`);
        g.addColorStop(1, 'rgba(222, 236, 252, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    };

    rafId = window.requestAnimationFrame(step);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resizeCanvas);
      window.removeEventListener('pointermove', onPointerMove);
    };
  }, []);

  return <canvas ref={canvasRef} className="xmas-snow-canvas" aria-hidden="true" />;
};
