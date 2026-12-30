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

interface TossParticle {
  /** Local X coordinate along the ledge (0..width) */
  x: number;
  /** Height ABOVE the ledge top border (0 = resting on border, >0 = airborne) */
  y: number;
  vx: number;
  /** Upward velocity (positive = rising into the air, gravity subtracts from vy) */
  vy: number;
  r: number;
  alpha: number;
  /** Mass returned to ledge.heights when this particle lands back down */
  mass: number;
  life: number;
  maxLife: number;
}

interface LedgeState {
  id: string;
  el: HTMLElement;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D | null;
  maxDepth: number;
  cellPx: number;
  heights: Float32Array;
  width: number;
  canvasPixelWidth: number;
  canvasDpr: number;
  leftLimit: number;
  rightLimit: number;
  leftCooldown: number;
  rightCooldown: number;
  /** Vertical elastic deformation of snowpack (1 = rest, <1 = compressed on rebound, >1 = fluffed upward during pull) */
  squashY: number;
  squashVel: number;
  /** Subtle transient lift offset (px) while pulling downward */
  liftPx: number;
  /** Airborne particles tossed from this ledge that arc & land back onto it */
  tossParticles: TossParticle[];
}

const LEDGE_CANVAS_HEIGHT = 78;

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

function attachLedgeCanvas(el: HTMLElement): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D | null;
} {
  // Reuse if already attached, otherwise create a lightweight child canvas glued to the ledge's top border
  let canvas = el.querySelector<HTMLCanvasElement>(':scope > canvas.xmas-ledge-snow-canvas');
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.className = 'xmas-ledge-snow-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    el.appendChild(canvas);
  }
  return { canvas, ctx: canvas.getContext('2d') };
}

function triggerOverscrollToss(
  ledge: LedgeState,
  width: number,
  strength: number,
  isGentleLift = false
): void {
  const h = ledge.heights;
  const n = h.length;
  if (n < 4 || width < 24) return;

  let totalMass = 0;
  let peak = 0;
  for (let i = 0; i < n; i++) {
    totalMass += h[i];
    if (h[i] > peak) peak = h[i];
  }
  if (peak < 0.45) return;

  if (!isGentleLift) {
    // Rebound impact briefly compresses snowpack before springing back
    ledge.squashVel -= 2.4 + strength * 3.4;
    ledge.liftPx = Math.max(0, ledge.liftPx * 0.35);
  }

  const maxActive = 96;
  const room = Math.max(0, maxActive - ledge.tossParticles.length);
  if (room === 0) return;

  const rawCount = isGentleLift
    ? Math.round(1 + strength * 3)
    : Math.round(6 + strength * 22 * Math.min(1.15, peak / 4.2));
  const count = Math.min(room, Math.max(1, rawCount));

  for (let k = 0; k < count; k++) {
    // Pick a column weighted toward where snow actually sits
    let pickCol = Math.floor(Math.random() * n);
    let target = Math.random() * totalMass;
    for (let i = 0; i < n; i++) {
      target -= h[i];
      if (target <= 0) {
        pickCol = i;
        break;
      }
    }

    const colH = h[pickCol];
    if (colH < 0.3) continue;

    const x = (pickCol / Math.max(1, n - 1)) * width + randRange(-3, 3);
    const edgeFactor =
      pickCol < n * 0.16 ? -1 : pickCol > n * 0.84 ? 1 : 0;

    const carveShare = isGentleLift
      ? Math.min(colH * 0.18, 0.25 + strength * 0.25)
      : Math.min(colH * 0.46, (0.35 + strength * 0.95) * randRange(0.55, 1.25));
    h[pickCol] = Math.max(0, h[pickCol] - carveShare);
    if (pickCol > 0) h[pickCol - 1] = Math.max(0, h[pickCol - 1] - carveShare * 0.25);
    if (pickCol < n - 1) h[pickCol + 1] = Math.max(0, h[pickCol + 1] - carveShare * 0.25);

    const isClump = !isGentleLift && k < Math.ceil(count * 0.35) && colH > 1.8;
    const baseUp = isGentleLift
      ? 26 + strength * 36
      : 68 + strength * 112;
    const vy = Math.min(198, baseUp * randRange(0.55, 1.25));
    const vx =
      edgeFactor * randRange(12, 34) * (0.6 + strength * 0.4) +
      randRange(-22, 22) * (0.55 + strength * 0.45);

    ledge.tossParticles.push({
      x: Math.max(1, Math.min(width - 1, x)),
      y: Math.max(1.2, colH * randRange(0.55, 1.05)),
      vx,
      vy,
      r: isClump ? randRange(2.1, 3.6) : randRange(1.1, 2.3),
      alpha: isClump ? randRange(0.78, 0.96) : randRange(0.62, 0.92),
      mass: carveShare * 0.94,
      life: 0,
      maxLife: randRange(1.4, 2.6),
    });
  }
}

function drawLedgeSnowLocal(ledge: LedgeState, width: number, dpr: number): void {
  const ctx = ledge.ctx;
  if (!ctx || width < 24) return;

  const pixelW = Math.max(1, Math.round(width * dpr));
  const pixelH = Math.round(LEDGE_CANVAS_HEIGHT * dpr);
  if (ledge.canvasPixelWidth !== pixelW || ledge.canvasDpr !== dpr) {
    ledge.canvas.width = pixelW;
    ledge.canvas.height = pixelH;
    ledge.canvasPixelWidth = pixelW;
    ledge.canvasDpr = dpr;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, LEDGE_CANVAS_HEIGHT);

  const h = ledge.heights;
  const n = h.length;
  const baseY = LEDGE_CANVAS_HEIGHT - 0.5;

  // 1. Snowpack mound with subtle elastic squash/fluff & pull lift
  if (n >= 3) {
    let peak = 0;
    for (let i = 0; i < n; i++) {
      if (h[i] > peak) peak = h[i];
    }
    if (peak >= 0.35) {
      const squash = Math.max(0.68, Math.min(1.32, ledge.squashY));
      const lift = Math.max(0, Math.min(5.5, ledge.liftPx));
      const effectiveBaseY = baseY - lift;
      const cell = width / Math.max(1, n - 1);

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(1, effectiveBaseY);

      // Smooth quadratic spline across the snow crest
      for (let i = 0; i < n; i++) {
        const x = i * cell;
        const y = effectiveBaseY - h[i] * squash;
        if (i === 0) {
          ctx.lineTo(x, y);
        } else {
          const prevX = (i - 1) * cell;
          const prevY = effectiveBaseY - h[i - 1] * squash;
          const midX = (prevX + x) * 0.5;
          const midY = (prevY + y) * 0.5;
          ctx.quadraticCurveTo(prevX, prevY, midX, midY);
        }
      }
      ctx.lineTo(width - 1, effectiveBaseY - h[n - 1] * squash);
      ctx.lineTo(width - 1, effectiveBaseY);
      ctx.closePath();

      const grad = ctx.createLinearGradient(
        0,
        effectiveBaseY - peak * squash - 1,
        0,
        baseY + 1
      );
      grad.addColorStop(0, 'rgba(250, 253, 255, 0.94)');
      grad.addColorStop(0.62, 'rgba(232, 241, 252, 0.86)');
      grad.addColorStop(1, 'rgba(198, 216, 236, 0.72)');
      ctx.fillStyle = grad;
      ctx.fill();

      // Delicate frost highlight along top crest
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const x = i * cell;
        const y = effectiveBaseY - h[i] * squash;
        if (i === 0) ctx.moveTo(x, y);
        else {
          const prevX = (i - 1) * cell;
          const prevY = effectiveBaseY - h[i - 1] * squash;
          ctx.quadraticCurveTo(prevX, prevY, (prevX + x) * 0.5, (prevY + y) * 0.5);
        }
      }
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
      ctx.lineWidth = 0.9;
      ctx.stroke();
      ctx.restore();
    }
  }

  // 2. Airborne tossed snow grains arcing above the ledge & landing back down
  for (let i = 0; i < ledge.tossParticles.length; i++) {
    const p = ledge.tossParticles[i];
    const py = baseY - p.y;
    if (py < -6 || py > LEDGE_CANVAS_HEIGHT + 4) continue;
    const fade = Math.max(0, 1 - p.life / p.maxLife);
    const a = p.alpha * Math.min(1, fade * 1.4);
    const g = ctx.createRadialGradient(p.x, py, 0, p.x, py, p.r);
    g.addColorStop(0, `rgba(252, 254, 255, ${a.toFixed(2)})`);
    g.addColorStop(0.6, `rgba(226, 238, 252, ${(a * 0.58).toFixed(2)})`);
    g.addColorStop(1, 'rgba(226, 238, 252, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(p.x, py, p.r, 0, Math.PI * 2);
    ctx.fill();
  }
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
        const maxDepth = 11.5;
        const cellPx = 4;
        const targetCols = Math.max(14, Math.round(rect.width / cellPx));
        const existing = ledgeMap.get(id);
        if (!existing) {
          const { canvas: ledgeCanvas, ctx: ledgeCtx } = attachLedgeCanvas(el);
          // Seed a delicate initial frosting (1.2-2.4px) so pulling down immediately feels tactile
          const initHeights = new Float32Array(targetCols);
          const phaseA = Math.random() * Math.PI * 2;
          const phaseB = Math.random() * Math.PI * 2;
          for (let i = 0; i < targetCols; i++) {
            const t = i / Math.max(1, targetCols - 1);
            const edgeTaper = Math.sin(Math.min(1, t * 7) * (Math.PI / 2)) *
              Math.sin(Math.min(1, (1 - t) * 7) * (Math.PI / 2));
            const wave =
              1.5 +
              0.55 * Math.sin(t * Math.PI * 3.2 + phaseA) +
              0.3 * Math.cos(t * Math.PI * 7.5 + phaseB);
            initHeights[i] = Math.max(0.2, wave * edgeTaper);
          }
          ledgeMap.set(id, {
            id,
            el,
            canvas: ledgeCanvas,
            ctx: ledgeCtx,
            maxDepth,
            cellPx,
            heights: initHeights,
            width: rect.width,
            canvasPixelWidth: 0,
            canvasDpr: 0,
            leftLimit: randRange(4.8, maxDepth * 0.92),
            rightLimit: randRange(4.8, maxDepth * 0.92),
            leftCooldown: randRange(1.5, 4.5),
            rightCooldown: randRange(2.5, 6.0),
            squashY: 1,
            squashVel: 0,
            liftPx: 0,
            tossParticles: [],
          });
        } else {
          if (existing.el !== el) {
            existing.canvas.remove();
            const { canvas: ledgeCanvas, ctx: ledgeCtx } = attachLedgeCanvas(el);
            existing.el = el;
            existing.canvas = ledgeCanvas;
            existing.ctx = ledgeCtx;
            existing.canvasPixelWidth = 0;
          }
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
      for (const [k, ledge] of Array.from(ledgeMap.entries())) {
        if (!activeIds.has(k)) {
          ledge.canvas.remove();
          ledgeMap.delete(k);
        }
      }
    };

    syncLedges();

    window.addEventListener('resize', resizeCanvas);

    // Overscroll top-pull physics state (passive wheel + touch detection at scrollY <= 0)
    let pullActive = false;
    let pullDepth = 0;
    let peakPullDepth = 0;
    let peakPullSpeed = 0;
    let lastPullTs = 0;
    let lastTouchY: number | null = null;
    let lastBounceTs = 0;

    const fireReboundToss = (now: number) => {
      if (!pullActive) return;
      pullActive = false;
      const depth = peakPullDepth;
      const speed = peakPullSpeed;
      pullDepth = 0;
      peakPullDepth = 0;
      peakPullSpeed = 0;

      if (depth < 6 && speed < 90) return;
      if (now - lastBounceTs < 140) return;
      lastBounceTs = now;

      const strength = Math.max(
        0.18,
        Math.min(1.35, (depth / 68) * 0.58 + (speed / 780) * 0.42)
      );
      for (const ledge of ledgeMap.values()) {
        if (!ledge.el.isConnected) continue;
        triggerOverscrollToss(ledge, ledge.el.offsetWidth || ledge.width, strength, false);
      }
    };

    const applyPullStep = (stepPx: number, now: number) => {
      const dtSec = Math.max(0.012, Math.min(0.25, (now - lastPullTs) / 1000));
      const instSpeed = stepPx / dtSec;
      pullDepth = Math.min(150, pullDepth + stepPx * 0.9);
      peakPullDepth = Math.max(peakPullDepth, pullDepth);
      peakPullSpeed = Math.max(peakPullSpeed, instSpeed);
      pullActive = true;
      lastPullTs = now;

      const normPull = Math.min(1.2, pullDepth / 70);
      const normSpeed = Math.min(1.2, instSpeed / 650);
      for (const ledge of ledgeMap.values()) {
        if (!ledge.el.isConnected) continue;
        // Downward pull gives snow upward inertia (fluffing + subtle lift)
        ledge.liftPx = Math.min(4.8, ledge.liftPx + Math.min(1.6, stepPx * 0.065));
        ledge.squashVel += Math.min(2.2, normSpeed * 1.45);
        // Very brisk downward yank wisps a few fine flakes upward immediately
        if (instSpeed > 260 && Math.random() < 0.38) {
          triggerOverscrollToss(
            ledge,
            ledge.el.offsetWidth || ledge.width,
            Math.max(0.2, normPull * 0.5 + normSpeed * 0.5),
            true
          );
        }
      }
    };

    const onWheel = (e: WheelEvent) => {
      const now = performance.now();
      const scrollTop = window.scrollY || document.documentElement.scrollTop || 0;
      const deltaPx =
        e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * vh : e.deltaY;

      if (scrollTop <= 1 && deltaPx < -0.5) {
        applyPullStep(Math.min(44, Math.abs(deltaPx) * 0.72), now);
      } else if (pullActive && deltaPx > 2) {
        fireReboundToss(now);
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 1) {
        lastTouchY = e.touches[0].clientY;
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 1 || lastTouchY === null) return;
      const curY = e.touches[0].clientY;
      const dy = curY - lastTouchY;
      lastTouchY = curY;
      const scrollTop = window.scrollY || document.documentElement.scrollTop || 0;
      const now = performance.now();
      if (scrollTop <= 1 && dy > 1) {
        applyPullStep(Math.min(42, dy * 0.85), now);
      } else if (pullActive && dy < -2) {
        fireReboundToss(now);
      }
    };

    const onTouchEnd = () => {
      lastTouchY = null;
      if (pullActive) {
        fireReboundToss(performance.now());
      }
    };

    window.addEventListener('wheel', onWheel, { passive: true });
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('touchend', onTouchEnd, { passive: true });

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

      // Detect release of top overscroll pull -> fire rebound snow toss as page snaps back
      if (pullActive && ts - lastPullTs > 105) {
        fireReboundToss(ts);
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
              depositSnow(ledge, localX, f.r * 0.62);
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

      // 2. Update elastic snowpack spring + airborne tossed particles landing back onto each ledge
      for (const ledge of ledgeMap.values()) {
        if (!ledge.el.isConnected) continue;
        const ledgeW = ledge.el.offsetWidth || ledge.width;
        const ledgeRect = ledge.el.getBoundingClientRect();

        // Damped harmonic spring for snowpack squash/fluff
        const springK = 54;
        const damping = 9.5;
        const acc = (1 - ledge.squashY) * springK - ledge.squashVel * damping;
        ledge.squashVel += acc * dt;
        ledge.squashY = Math.max(0.68, Math.min(1.32, ledge.squashY + ledge.squashVel * dt));
        // Smooth decay of inertia lift
        ledge.liftPx = Math.max(0, ledge.liftPx * Math.exp(-dt * 11));

        // Update tossed airborne snow particles under gravity -> re-deposit upon landing!
        const h = ledge.heights;
        const n = h.length;
        for (let i = ledge.tossParticles.length - 1; i >= 0; i--) {
          const p = ledge.tossParticles[i];
          p.life += dt;
          p.vy -= 360 * dt; // gravity pulling airborne snow back onto the ledge
          p.vx += globalWind * 0.45 * dt;
          p.vx *= 1 - Math.min(0.25, dt * 1.1);
          p.x += p.vx * dt;
          p.y += p.vy * dt;

          // If particle drifts off left/right side of the card, hand off to falling viewport clumps
          if (p.x < -3 || p.x > ledgeW + 3) {
            slideParticles.push({
              x: ledgeRect.left + p.x,
              y: ledgeRect.top - p.y,
              vx: p.vx,
              vy: -p.vy * 0.65,
              r: p.r,
              alpha: p.alpha,
              life: 0,
              maxLife: randRange(0.7, 1.4),
            });
            ledge.tossParticles.splice(i, 1);
            continue;
          }

          // Check landing back onto snow surface while descending
          if (p.vy <= 0 && n > 0) {
            const col = Math.min(n - 1, Math.max(0, Math.floor((p.x / Math.max(1, ledgeW)) * n)));
            const surfaceH = h[col] * ledge.squashY;
            if (p.y <= surfaceH + 0.8) {
              depositSnow(ledge, p.x, p.mass);
              // Tiny landing cushion micro-ripple
              ledge.squashVel -= Math.min(0.35, p.mass * 0.14);
              ledge.tossParticles.splice(i, 1);
              continue;
            }
          }

          if (p.life >= p.maxLife || p.y < -4) {
            ledge.tossParticles.splice(i, 1);
          }
        }

        drawLedgeSnowLocal(ledge, ledgeW, dpr);
      }

      // 3. Sliding edge clumps on viewport canvas (clipped below sticky header)
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, clipTop, vw, Math.max(0, vh - clipTop));
      ctx.clip();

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
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      for (const ledge of ledgeMap.values()) {
        ledge.canvas.remove();
      }
      ledgeMap.clear();
    };
  }, []);

  return <canvas ref={canvasRef} className="xmas-snow-canvas" aria-hidden="true" />;
};
