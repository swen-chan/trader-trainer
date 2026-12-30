import React from 'react';
import { Activity, ArrowRight, EyeOff, Layers, Scale, ShieldCheck, Zap } from 'lucide-react';
import { getDailyChallengeForDate } from '../data/dailyChallenge';
import { getAssetSpec } from '../data/assets';
import { useI18n } from '../i18n/I18nContext';
import { ReplaySession } from '../types/trading';

interface DailyChallengeBriefingModalProps {
  session: ReplaySession;
  onStart: () => void;
}

export const DailyChallengeBriefingModal: React.FC<DailyChallengeBriefingModalProps> = ({
  session,
  onStart,
}) => {
  const { lang, tr } = useI18n();
  const dateKey = session.dailyChallengeDate ?? '';
  const info = getDailyChallengeForDate(dateKey || undefined);
  const spec = getAssetSpec(session.symbol);

  return (
    <div className="modal-backdrop">
      <div className="daily-briefing-modal" onClick={(e) => e.stopPropagation()}>
        <div className="daily-briefing-head">
          <div className="daily-briefing-eyebrow">
            <Zap size={13} />
            <span>
              {tr(
                `每日挑战 #${info.issueNumber} · ${info.dateKey}`,
                `DAILY CHALLENGE #${info.issueNumber} · ${info.dateKey}`
              )}
            </span>
            <span className="daily-attempt-pill">
              {tr('每日 1 局 · 一局定胜负', '1 RUN / DAY · ONE SHOT')}
            </span>
          </div>
          <h3>
            {tr(
              `${spec.symbol} · ${info.durationDays} 天全网同题盲测`,
              `${spec.symbol} · ${info.durationDays}D Global Blind Challenge`
            )}
          </h3>
          <p>
            {tr(
              '为保证今日挑战榜绝对公平，所有参赛交易员与 AI 均在以下统一锁定规则下同台竞技：',
              'To keep today’s Daily Leaderboard strictly fair, every human trader and AI agent trades under identical locked rules:'
            )}
          </p>
        </div>

        <div className="daily-rules-grid">
          <div className="daily-rule-card">
            <div className="daily-rule-icon is-amber">
              <Activity size={15} />
            </div>
            <div>
              <strong>{tr('动态点差与波动滑点 · 已开启', 'Volatility Spread & Slippage · ON')}</strong>
              <span>
                {tr(
                  '真实模拟高波动插针点差与市价/止损滑点成本',
                  'Simulates realistic spread widening & slippage during volatile spikes'
                )}
              </span>
            </div>
          </div>

          <div className="daily-rule-card">
            <div className="daily-rule-icon is-cyan">
              <Scale size={15} />
            </div>
            <div>
              <strong>{tr('等比价格 (Base 100) · 已开启', 'Indexed Price (Base 100) · ON')}</strong>
              <span>
                {tr(
                  '开盘价归一化为 100.00，屏蔽历史点位记忆，纯拼结构与风控',
                  'Normalizes start price to 100.00 so no one can trade from historical price memory'
                )}
              </span>
            </div>
          </div>

          <div className="daily-rule-card">
            <div className="daily-rule-icon is-emerald">
              <Layers size={15} />
            </div>
            <div>
              <strong>{tr('双向持仓模式 · 默认锁定', 'Hedge Mode · Default Locked')}</strong>
              <span>
                {tr(
                  `10,000 ${spec.quoteUnit} 初始资金，支持同时持有独立多仓与空仓`,
                  `10,000 ${spec.quoteUnit} starting capital with simultaneous Long & Short slots`
                )}
              </span>
            </div>
          </div>

          <div className="daily-rule-card">
            <div className="daily-rule-icon is-violet">
              <EyeOff size={15} />
            </div>
            <div>
              <strong>{tr('盲测隐藏日期 · 结算揭晓', 'Blind Reveal · Hidden Dates')}</strong>
              <span>
                {tr(
                  `${lang === 'en' ? spec.nameEn : spec.nameZh} 真实历史大行情，完赛后揭晓剧本并上今日榜`,
                  `Real historical ${spec.nameEn} event revealed at settlement and ranked on Today’s Board`
                )}
              </span>
            </div>
          </div>
        </div>

        <div className="daily-briefing-foot">
          <div className="daily-briefing-note">
            <ShieldCheck size={14} />
            <span>
              {tr(
                '每人每日仅 1 次免费机会（全网公平同题），完赛即上今日榜并解锁观摩全部高手录像。',
                'One free shot per day for everyone — finish to rank on Today’s Board and unlock all replays.'
              )}
            </span>
          </div>
          <button type="button" className="daily-briefing-cta" onClick={onStart}>
            <span>
              {tr('知晓公平规则，开始今日挑战', 'Got It — Start Today’s Challenge')}
            </span>
            <ArrowRight size={15} />
          </button>
        </div>
      </div>
    </div>
  );
};
