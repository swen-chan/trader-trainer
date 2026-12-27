import React from 'react';

interface PercentSliderProps {
  /** Current percentage value (0..100) */
  value: number;
  /** Minimum selectable percentage (0 for order sizing, 1 for TP/SL partial close) */
  min?: number;
  /** Optional tone accent ('default' | 'tp' | 'sl') */
  tone?: 'default' | 'tp' | 'sl';
  /** Compact layout for inline TP/SL or modal fields */
  compact?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  onChange: (pct: number) => void;
}

const RAIL_STOPS = [0, 25, 50, 75, 100];
const QUICK_TICKS = [25, 50, 75, 100];

/**
 * Binance-style continuous percentage slider (0..100%) with 4 quick-click stops
 * (25%, 50%, 75%, 100%) and diamond track nodes. Auto-blurs after pointer release
 * so global Spacebar playback never gets trapped.
 */
export const PercentSlider: React.FC<PercentSliderProps> = ({
  value,
  min = 0,
  tone = 'default',
  compact = false,
  disabled = false,
  ariaLabel = 'Percentage slider',
  onChange,
}) => {
  const clamped = Math.max(min, Math.min(100, Math.round(value)));
  const fillPct = Math.max(0, Math.min(100, clamped));

  const commit = (next: number) => {
    if (disabled) return;
    onChange(Math.max(min, Math.min(100, Math.round(next))));
  };

  return (
    <div
      className={`bn-pct-slider tone-${tone}${compact ? ' is-compact' : ''}${
        disabled ? ' is-disabled' : ''
      }`}
    >
      <div className="bn-pct-rail-area">
        <div className="bn-pct-track-bg">
          <div className="bn-pct-track-fill" style={{ width: `${fillPct}%` }} />
        </div>
        {RAIL_STOPS.map((stop) => (
          <span
            key={stop}
            className={`bn-pct-node${fillPct >= stop && stop > 0 ? ' passed' : ''}${
              fillPct === stop ? ' current' : ''
            }`}
            style={{ left: `${stop}%` }}
            aria-hidden="true"
          />
        ))}
        <div
          className="bn-pct-thumb"
          style={{ left: `${fillPct}%` }}
          aria-hidden="true"
        />
        <input
          type="range"
          min={min}
          max={100}
          step={1}
          disabled={disabled}
          value={clamped}
          aria-label={ariaLabel}
          className="bn-pct-range-input"
          onChange={(e) => commit(Number(e.target.value))}
          onMouseUp={(e) => e.currentTarget.blur()}
          onTouchEnd={(e) => e.currentTarget.blur()}
        />
      </div>

      <div className="bn-pct-ticks-row">
        <span className="bn-pct-live-val">{clamped}%</span>
        <div className="bn-pct-quick-stops">
          {QUICK_TICKS.map((tk) => (
            <button
              key={tk}
              type="button"
              disabled={disabled}
              className={`bn-pct-tick-btn${clamped === tk ? ' active' : ''}`}
              onClick={(e) => {
                commit(tk);
                e.currentTarget.blur();
              }}
            >
              {tk}%
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
