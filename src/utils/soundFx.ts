/**
 * Zero-dependency WebAudio trading sound synthesizer.
 * Produces crisp, subtle institutional audio feedback for order placements,
 * fills, profitable closes, stop/liquidation alerts, and price alerts.
 */

export type SoundCueKind =
  | 'ORDER_PLACED'
  | 'ORDER_FILLED'
  | 'PROFIT_CLOSE'
  | 'LOSS_CLOSE'
  | 'ALERT_WARN';

let sharedCtx: AudioContext | null = null;

function getAudioCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtor) return null;
  if (!sharedCtx) {
    try {
      sharedCtx = new AudioCtor();
    } catch {
      return null;
    }
  }
  if (sharedCtx.state === 'suspended') {
    sharedCtx.resume().catch(() => {
      // ignore autoplay restriction if not in user gesture
    });
  }
  return sharedCtx;
}

function scheduleTone(
  ctx: AudioContext,
  freq: number,
  startOffsetSec: number,
  durationSec: number,
  gainPeak: number,
  type: OscillatorType = 'sine',
  endFreq?: number
): void {
  const now = ctx.currentTime + startOffsetSec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  if (endFreq && endFreq !== freq) {
    osc.frequency.exponentialRampToValueAtTime(endFreq, now + durationSec);
  }
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(Math.max(0.0002, gainPeak), now + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + durationSec + 0.01);
}

export function playSoundCue(kind: SoundCueKind, enabled: boolean, volume = 0.45): void {
  if (!enabled || volume <= 0.01) return;
  const ctx = getAudioCtx();
  if (!ctx) return;
  const v = Math.max(0.02, Math.min(1, volume)) * 0.22;

  try {
    switch (kind) {
      case 'ORDER_PLACED':
        // Subtle crisp mechanical tick
        scheduleTone(ctx, 720, 0, 0.045, v * 0.75, 'triangle', 540);
        break;
      case 'ORDER_FILLED':
        // Clean two-note droplet fill
        scheduleTone(ctx, 587.33, 0, 0.06, v * 0.85, 'sine');
        scheduleTone(ctx, 880, 0.045, 0.09, v * 0.9, 'sine');
        break;
      case 'PROFIT_CLOSE':
        // Bright ascending C-major triad chime
        scheduleTone(ctx, 523.25, 0, 0.09, v * 0.85, 'sine');
        scheduleTone(ctx, 659.25, 0.055, 0.11, v * 0.9, 'sine');
        scheduleTone(ctx, 783.99, 0.11, 0.18, v * 1.0, 'triangle');
        break;
      case 'LOSS_CLOSE':
        // Soft muted descending tone
        scheduleTone(ctx, 290, 0, 0.09, v * 0.8, 'sine', 210);
        scheduleTone(ctx, 196, 0.07, 0.12, v * 0.65, 'sine', 165);
        break;
      case 'ALERT_WARN':
        // Crisp double-ping warning
        scheduleTone(ctx, 920, 0, 0.07, v * 0.85, 'sine');
        scheduleTone(ctx, 920, 0.1, 0.09, v * 0.85, 'sine');
        break;
    }
  } catch {
    // ignore WebAudio scheduling errors
  }
}
