import React, { useMemo, useState } from 'react';
import { ArrowRight, Pause, Play } from 'lucide-react';
import { MarketSymbol } from '../types/trading';
import { NewsFlashItem, buildLiveNewsFeed } from '../data/newsWire';
import { formatRelativeDayClock } from '../data/scenarios';
import { useI18n } from '../i18n/I18nContext';

interface NewsTickerBarProps {
  currentClock: number;
  symbol?: MarketSymbol;
  maskDates?: boolean;
  sessionStartTime?: number;
  onOpenAllNews: () => void;
}

function formatHmUTC(ts: number): string {
  const d = new Date(ts * 1000);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm} UTC`;
}

export const NewsTickerBar: React.FC<NewsTickerBarProps> = ({
  currentClock,
  symbol,
  maskDates = false,
  sessionStartTime = 0,
  onOpenAllNews,
}) => {
  const { lang, tr } = useI18n();
  const [paused, setPaused] = useState<boolean>(false);

  // Calm 15-minute bucket so marquee animation doesn't jitter every 1m tick
  const clockBucket = Math.floor(currentClock / 900) * 900 || currentClock;

  const newsItems: NewsFlashItem[] = useMemo(
    () => buildLiveNewsFeed(clockBucket, 12, lang, symbol),
    [clockBucket, lang, symbol]
  );

  const tickerItems = useMemo(() => newsItems.slice(0, 8), [newsItems]);
  const marqueeDurationSec = Math.max(36, tickerItems.length * 14);

  const fmtItemTime = (ts: number) =>
    maskDates && sessionStartTime > 0
      ? formatRelativeDayClock(ts, sessionStartTime, true)
      : formatHmUTC(ts);

  return (
    <div
      className={`desktop-news-ticker ${paused ? 'is-paused' : ''}`}
      role="region"
      aria-label={tr('事件快讯流', 'Market News Wire')}
    >
      <div className="dnt-left">
        <span className="live-pulse-dot" />
        <span className="dnt-label">{tr('事件快讯', 'Market News')}</span>
        <button
          type="button"
          className="dnt-pause-btn"
          onClick={() => setPaused((p) => !p)}
          title={paused ? tr('继续滚动快讯', 'Resume ticker') : tr('暂停滚动快讯', 'Pause ticker')}
          aria-label={paused ? tr('继续滚动快讯', 'Resume ticker') : tr('暂停滚动快讯', 'Pause ticker')}
        >
          {paused ? <Play size={11} /> : <Pause size={11} />}
        </button>
      </div>

      <div className="dnt-viewport">
        {tickerItems.length === 0 ? (
          <span className="dnt-empty">
            {tr('等待最新市场重磅消息...', 'Waiting for market headlines...')}
          </span>
        ) : (
          <div
            className="dnt-track"
            style={{ animationDuration: `${marqueeDurationSec}s` }}
          >
            {[0, 1].map((dup) => (
              <div key={dup} className="dnt-group" aria-hidden={dup === 1}>
                {tickerItems.map((nw) => (
                  <React.Fragment key={`${dup}_${nw.id}`}>
                    <button
                      type="button"
                      className={`dnt-item ${nw.urgent ? 'is-urgent' : ''}`}
                      onClick={onOpenAllNews}
                      title={`${nw.title} — ${nw.text}`}
                    >
                      <span className={`dnt-tag tag-${nw.tagKey}`}>{nw.tag}</span>
                      <span className="dnt-headline">{nw.title}</span>
                      <span className="dnt-meta">{fmtItemTime(nw.time)}</span>
                    </button>
                    <span className="dnt-divider" aria-hidden="true" />
                  </React.Fragment>
                ))}
              </div>
            ))}
          </div>
        )}
      </div>

      <button
        type="button"
        className="dnt-all-btn"
        onClick={onOpenAllNews}
        title={tr('查看全部事件快讯', 'View all market news')}
      >
        <span>{tr('查看全部', 'View all')}</span>
        <ArrowRight size={12} />
      </button>
    </div>
  );
};
