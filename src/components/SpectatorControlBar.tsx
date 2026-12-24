import React, { useRef } from 'react';
import {
  Eye,
  EyeOff,
  HelpCircle,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Zap,
} from 'lucide-react';
import { TradeRecord } from '../types/trading';
import { ReplayTape } from '../utils/replayTape';
import { formatUTC, formatUSDT, tradeActionLabel } from '../utils/format';
import { useI18n } from '../i18n/I18nContext';

interface SpectatorControlBarProps {
  tape: ReplayTape;
  allTrades: TradeRecord[];
  clock: number;
  isPlaying: boolean;
  smartSpeed: boolean;
  effectiveSpeedMps: number;
  manualSpeedMps: number;
  showDrawings: boolean;
  hasDrawings: boolean;
  onTogglePlay: () => void;
  onScrub: (nextClock: number) => void;
  onJumpPrevTrade: () => void;
  onJumpNextTrade: () => void;
  onToggleSmartSpeed: () => void;
  onChangeManualSpeed: (mps: number) => void;
  onToggleShowDrawings: () => void;
  onJumpOverview: () => void;
  onRestartVideo: () => void;
}

const SPEED_OPTIONS = [1, 5, 15, 30, 60];

export const SpectatorControlBar: React.FC<SpectatorControlBarProps> = ({
  tape,
  allTrades,
  clock,
  isPlaying,
  smartSpeed,
  effectiveSpeedMps,
  manualSpeedMps,
  showDrawings,
  hasDrawings,
  onTogglePlay,
  onScrub,
  onJumpPrevTrade,
  onJumpNextTrade,
  onToggleSmartSpeed,
  onChangeManualSpeed,
  onToggleShowDrawings,
  onJumpOverview,
  onRestartVideo,
}) => {
  const { lang, tr } = useI18n();
  const trackRef = useRef<HTMLDivElement | null>(null);

  const spanSec = Math.max(60, tape.settledAt - tape.startTime);
  const progressPct = Math.max(0, Math.min(100, ((clock - tape.startTime) / spanSec) * 100));
  const isAtEnd = clock >= tape.settledAt - 60;

  const scrubFromClientX = (clientX: number) => {
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const nextClock = Math.round((tape.startTime + ratio * spanSec) / 60) * 60;
    onScrub(Math.max(tape.startTime, Math.min(tape.settledAt, nextClock)));
  };

  const handleTrackMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    scrubFromClientX(e.clientX);
    const onMove = (ev: MouseEvent) => scrubFromClientX(ev.clientX);
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  return (
    <div className="spectator-cinema-bar">
      {/* YouTube / Bilibili-style Scrubber Timeline with Color-Coded Trade Dots */}
      <div className="scb-timeline-row">
        <span className="scb-time-label">{formatUTC(clock)}</span>
        <div
          ref={trackRef}
          className="scb-track"
          role="slider"
          aria-label={tr('回放进度条', 'Replay timeline')}
          aria-valuemin={tape.startTime}
          aria-valuemax={tape.settledAt}
          aria-valuenow={clock}
          onMouseDown={handleTrackMouseDown}
        >
          <div className="scb-track-bg" />
          <div className="scb-track-fill" style={{ width: `${progressPct}%` }} />

          {/* Trade Decision Markers */}
          {allTrades.map((t) => {
            const pct = Math.max(0, Math.min(100, ((t.time - tape.startTime) / spanSec) * 100));
            const isClose =
              t.action === 'CLOSE' ||
              t.action === 'PARTIAL_CLOSE' ||
              t.action === 'TP' ||
              t.action === 'SL' ||
              t.action === 'LIQUIDATION';
            const toneClass = !isClose
              ? 'dot-open'
              : t.realizedPnl >= 0
                ? 'dot-win'
                : 'dot-loss';
            const pnlNote = isClose ? ` (${formatUSDT(t.realizedPnl, true)})` : '';
            return (
              <button
                key={t.id}
                type="button"
                className={`scb-marker-dot ${toneClass} ${t.time <= clock ? 'reached' : ''}`}
                style={{ left: `${pct}%` }}
                title={`${formatUTC(t.time)} · ${tradeActionLabel(t.action, t.side, lang)}${pnlNote}`}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  // Jump 4 minutes ahead of execution so viewer sees the candle context
                  onScrub(Math.max(tape.startTime, t.time - 240));
                }}
              />
            );
          })}

          <div className="scb-playhead" style={{ left: `${progressPct}%` }} />
        </div>
        <span className="scb-time-label muted">{formatUTC(tape.settledAt)}</span>
      </div>

      {/* Playback Controls & Smart Highlight Mode */}
      <div className="scb-controls-row">
        <div className="scb-controls-left">
          <button
            type="button"
            className="scb-icon-btn"
            onClick={onJumpPrevTrade}
            title={tr('跳至上一笔关键成交', 'Previous trade')}
          >
            <SkipBack size={14} />
          </button>

          <button
            type="button"
            className={`scb-play-btn ${isPlaying ? 'is-playing' : ''}`}
            onClick={isAtEnd ? onRestartVideo : onTogglePlay}
          >
            {isPlaying ? <Pause size={14} /> : <Play size={14} />}
            <span>
              {isPlaying
                ? tr('暂停回放', 'Pause')
                : isAtEnd
                  ? tr('重头播放', 'Replay')
                  : tr('视频播放', 'Play')}
            </span>
          </button>

          <button
            type="button"
            className="scb-icon-btn"
            onClick={onJumpNextTrade}
            title={tr('跳至下一笔关键成交', 'Next trade')}
          >
            <SkipForward size={14} />
          </button>

          <div className="scb-smart-wrap">
            <button
              type="button"
              className={`scb-smart-btn ${smartSpeed ? 'active' : ''}`}
              onClick={(e) => {
                onToggleSmartSpeed();
                e.currentTarget.blur();
              }}
            >
              <Zap size={13} />
              <span>{smartSpeed ? tr('智能变速', 'Smart Speed') : tr('手动变速', 'Manual Speed')}</span>
              {smartSpeed && <small>{effectiveSpeedMps === 60 ? '1h/s' : `${effectiveSpeedMps}m/s`}</small>}
            </button>

            <span
              className="scb-smart-help"
              tabIndex={0}
              aria-label={tr('智能变速规则说明', 'How Smart Speed works')}
              onClick={(e) => e.stopPropagation()}
            >
              <HelpCircle size={12} />
              <div className="scb-smart-tooltip" role="tooltip">
                <div className="scb-tip-title">{tr('智能变速节奏规则', 'Smart Speed Pacing')}</div>
                <div className="scb-tip-row">
                  <span className="scb-tip-tag fast">1h/s</span>
                  <span>
                    {tr(
                      '空仓观望 / 长时间无操作时自动快进，跳过垃圾时间',
                      'Fast-forwards flat periods with no open position or upcoming fills'
                    )}
                  </span>
                </div>
                <div className="scb-tip-row">
                  <span className="scb-tip-tag mid">12m/s</span>
                  <span>
                    {tr(
                      '持仓期间保持适中倍速，便于观察浮盈浮亏变化',
                      'Steady pace while holding an active position'
                    )}
                  </span>
                </div>
                <div className="scb-tip-row">
                  <span className="scb-tip-tag slow">2m/s</span>
                  <span>
                    {tr(
                      '临近开仓、加仓、平仓/止损前后自动慢放，看清关键出手点',
                      'Slows down right before and after every entry, add, or exit'
                    )}
                  </span>
                </div>
                <div className="scb-tip-foot">
                  {tr('点击按钮可随时切换「手动变速」自由选档', 'Click the button to switch to Manual Speed anytime')}
                </div>
              </div>
            </span>
          </div>

          {!smartSpeed && (
            <div className="scb-speed-pills" aria-label={tr('手动倍速', 'Manual playback speed')}>
              {SPEED_OPTIONS.map((sp) => (
                <button
                  key={sp}
                  type="button"
                  className={manualSpeedMps === sp ? 'active' : ''}
                  onClick={(e) => {
                    onChangeManualSpeed(sp);
                    e.currentTarget.blur();
                  }}
                >
                  {sp === 60 ? '1h/s' : `${sp}m/s`}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="scb-controls-right">
          {hasDrawings && (
            <button
              type="button"
              className={`scb-util-btn ${showDrawings ? 'active' : ''}`}
              onClick={onToggleShowDrawings}
            >
              {showDrawings ? <Eye size={13} /> : <EyeOff size={13} />}
              <span>{tr('高手画线', 'Drawings')}</span>
            </button>
          )}
          <button
            type="button"
            className={`scb-util-btn ${isAtEnd && !isPlaying ? 'active' : ''}`}
            onClick={onJumpOverview}
            title={tr('直接跳至结算全景，一次性查看全部买卖点', 'Jump to final overview with all trades visible')}
          >
            <span>{tr('全景复盘', 'Full Overview')}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
