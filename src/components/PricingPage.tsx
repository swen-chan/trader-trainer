import React from 'react';
import { Check, CreditCard, ShieldCheck, Sparkles } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { LegalLayout, navigateAppPath } from './LegalLayout';

export const PricingPage: React.FC = () => {
  const { tr } = useI18n();

  const freeFeatures = [
    tr(
      '每日挑战全网同题盲测：每人每日免费 3 次机会（统一公平规则 + 今日挑战榜，免登录即练）',
      'Global Daily Challenge: 3 free blind attempts per day (locked fair rules + Daily Leaderboard, no signup)'
    ),
    tr('1 分钟级多周期零未来函数图表、专业画线工作室与风险算仓/一键保本', '1m multi-timeframe zero-lookahead charts, drawing studio, risk sizing & breakeven SL'),
    tr('单局复盘结算战绩卡、X 一键分享与单局 CSV 交割单导出', 'Session battle card, 1-click X sharing & single-session CSV statement export'),
    tr('免费云端账号（Google / 邮箱验证码）与浏览器本地存档', 'Free cloud account (Google / Email OTP) & local browser archive saving'),
    tr('全球滚动排行榜（今日 / 近 7 天 / 30 天 / 6 个月，人类与 AI 同台）', 'Rolling Global Leaderboard (Daily / 7D / 30D / 6M, Humans vs. AI)'),
  ];

  const proFeatures = [
    tr('全量 5 大品种无限局自由回放（BTC / 黄金 / 纳指 / 标普 / A50，不限每日次数）', 'Unlimited free-play replays across all 5 markets (BTC / Gold / US100 / US500 / A50)'),
    tr(
      '云端托管 MCP Server（OAuth 2.1 一键接入）：直连 ChatGPT / Claude 等所有主流 AI 自动盲测、量化回测与复盘教练',
      'Cloud-hosted MCP Server (1-click OAuth 2.1): connect ChatGPT, Claude & any MCP AI for blind trading, 1m quant backtesting & AI coaching'
    ),
    tr('跨设备云端存档同步（单账号最高 200 局云端存档，随时续练）', 'Cross-device cloud archive sync (up to 200 synced sessions per account)'),
    tr('个人历史战绩深度数据面板（累计净值曲线、多空胜率、持仓时长与分品种归因）', 'Personal Performance Analytics Dashboard (cumulative PnL, Long/Short, holding duration & per-market breakdown)'),
    tr('全量 30 场经典历史高波动战役 + 自由年份（2019–2026）与 3D–30D 跨度盲测', 'All 30 curated historical volatility campaigns + custom year (2019–2026) & 3D–30D span drills'),
    tr('无限次排行榜高手与 AI 录像回放观摩 + 同场对决', 'Unlimited top-trader & AI Replay Cinema spectating + head-to-head duels'),
    tr('一键批量导出全历史 CSV 交割单与纯净无推广工作区', 'One-click batch CSV trade statement export & clean ad-free workspace'),
  ];

  return (
    <LegalLayout
      activePage="pricing"
      wide
      titleZh="简单透明的定价方案"
      titleEn="Simple, Transparent Pricing"
      subtitleZh="核心历史复盘永久免费；升级 Pro 解锁云端同步、深度数据统计与全量专业训练工作流。"
      subtitleEn="Core historical replay is free forever. Upgrade to Pro for cloud sync, deep performance analytics, and the complete training workflow."
    >
      <div className="pricing-compliance-strip">
        <ShieldCheck size={15} />
        <span>
          {tr(
            '100% 纯虚拟历史行情模拟训练软件 — 不涉及真实资金交易、券商经纪或投资建议。',
            '100% virtual historical market replay & simulated paper-trading software — no real-money trading or brokerage.'
          )}
        </span>
      </div>

      <div className="pricing-grid">
        {/* FREE CARD */}
        <article className="pricing-card">
          <div className="pricing-card-head">
            <div className="pricing-tier-row">
              <span className="pricing-tier-name">Free</span>
              <span className="pricing-tier-badge">{tr('永久免费', 'Forever Free')}</span>
            </div>
            <div className="pricing-price-line">
              <span className="pricing-currency">$</span>
              <span className="pricing-amount">0</span>
              <span className="pricing-period">{tr('/ 永久免费', '/ forever')}</span>
            </div>
            <p className="pricing-desc">
              {tr(
                '零门槛免登录，打开浏览器即可投入真实历史 K 线盲测训练。',
                'Jump straight into real historical candlestick blind drills with zero signup friction.'
              )}
            </p>
          </div>

          <ul className="pricing-feature-list">
            {freeFeatures.map((item) => (
              <li key={item}>
                <Check size={14} className="pricing-check" />
                <span>{item}</span>
              </li>
            ))}
          </ul>

          <div className="pricing-card-actions">
            <a
              href="/"
              className="pricing-btn pricing-btn-secondary"
              onClick={(e) => navigateAppPath('/', e)}
            >
              {tr('免费开始复盘训练 →', 'Start Free Replay →')}
            </a>
          </div>
        </article>

        {/* PRO CARD */}
        <article className="pricing-card is-pro">
          <div className="pricing-card-head">
            <div className="pricing-tier-row">
              <span className="pricing-tier-name">
                <Sparkles size={15} /> Pro
              </span>
              <span className="pricing-tier-badge is-gold">
                {tr('创始早鸟 · 即将开放', 'Founding Early Bird · Coming Soon')}
              </span>
            </div>

            <div className="pricing-pro-options">
              <div className="pricing-pro-option is-primary">
                <div className="pricing-opt-top">
                  <span className="pricing-opt-label">
                    {tr('创始早鸟月付', 'Founding Early Bird Monthly')}
                  </span>
                  <span className="pricing-strike">$29.9</span>
                </div>
                <div className="pricing-price-line">
                  <span className="pricing-currency">$</span>
                  <span className="pricing-amount">14.9</span>
                  <span className="pricing-period">{tr('/ 月 · 享 6 个月', '/ mo · for 6 months')}</span>
                </div>
                <div className="pricing-opt-sub">
                  {tr('原价 $29.9/月 · 随时可取消续费', 'Standard $29.9/mo · Cancel anytime')}
                </div>
              </div>

              <div className="pricing-pro-option">
                <div className="pricing-opt-top">
                  <span className="pricing-opt-label">
                    {tr('创始半年卡（推荐）', 'Founding 6-Month Pass')}
                  </span>
                  <span className="pricing-save-pill">{tr('折合 $11.5/月', '~$11.5/mo')}</span>
                </div>
                <div className="pricing-price-line">
                  <span className="pricing-currency">$</span>
                  <span className="pricing-amount">69</span>
                  <span className="pricing-period">{tr('/ 180 天', '/ 180 days')}</span>
                </div>
                <div className="pricing-opt-sub">
                  {tr('一次性付清 · 到期不自动续费', 'One-time payment · No auto-renewal')}
                </div>
              </div>
            </div>
          </div>

          <ul className="pricing-feature-list">
            {proFeatures.map((item) => (
              <li key={item}>
                <Check size={14} className="pricing-check is-gold" />
                <span>{item}</span>
              </li>
            ))}
          </ul>

          <div className="pricing-card-actions">
            <a
              href="mailto:hi@tradertrainer.app?subject=Trader%20Trainer%20Pro%20Early%20Bird"
              className="pricing-btn pricing-btn-primary"
            >
              {tr('即将开放 · 联系 hi@tradertrainer.app 锁定早鸟', 'Coming Soon · Email hi@tradertrainer.app for Early Bird')}
            </a>
            <a
              href="/"
              className="pricing-btn-text"
              onClick={(e) => navigateAppPath('/', e)}
            >
              {tr('先免费进入终端体验 →', 'Or try the Free terminal now →')}
            </a>
          </div>
        </article>
      </div>

      {/* Payment methods strip */}
      <section className="pricing-payments-bar">
        <div className="pricing-payments-label">
          <CreditCard size={14} />
          <span>{tr('支持全球主流支付方式（由 Merchant of Record Waffo 安全结算）', 'Global payment methods supported (securely processed by Waffo, Merchant of Record)')}</span>
        </div>
        <div className="pricing-payment-pills">
          <span>Visa</span>
          <span>Mastercard</span>
          <span>Apple Pay</span>
          <span>Google Pay</span>
          <span>Alipay</span>
          <span>WeChat Pay</span>
        </div>
      </section>

      {/* Concise FAQ */}
      <section className="pricing-faq">
        <h2>{tr('常见问题 FAQ', 'Frequently Asked Questions')}</h2>
        <div className="pricing-faq-grid">
          <div className="pricing-faq-item">
            <h3>{tr('订阅后可以随时取消吗？', 'Can I cancel my subscription anytime?')}</h3>
            <p>
              {tr(
                '可以。月度订阅随时可在下一个计费周期开始前一键取消，取消后不会再扣费，已付费周期内的 Pro 权益会完整保留至周期结束。半年卡为一次性购买，默认不自动续费。',
                'Yes. Monthly plans can be canceled anytime before your next billing date with zero penalty, and your Pro access stays active through the end of the paid period. The 6-Month Pass is a single one-time payment with no auto-renewal.'
              )}
            </p>
          </div>
          <div className="pricing-faq-item">
            <h3>{tr('之前在本地保存的复盘存档，升级后能同步吗？', 'Will my existing local archives sync when I upgrade?')}</h3>
              <p>
                {tr(
                  '可以。只要使用 Google 或邮箱验证码登录云端账号，您此前保存在当前浏览器的历史训练存档与复盘记录将自动双向同步到云端（单账号最高 200 局），多设备无缝延续，不会丢失。',
                  'Yes. Sign in with Google or an email verification code and your browser-stored sessions and review notes automatically sync two-way to the cloud (up to 200 archives per account) across all devices.'
                )}
              </p>
          </div>
          <div className="pricing-faq-item">
            <h3>{tr('支持退款吗？怎么申请？', 'What is your refund policy?')}</h3>
            <p>
              {tr(
                '首次购买 7 天内如遇未解决的技术问题、误购或尚未实质性使用 Pro 核心功能，均可邮件联系 hi@tradertrainer.app 申请退款（详见服务条款中的退款政策）。',
                'Within 7 calendar days of your initial purchase, if you hit an unresolved technical issue, bought by mistake, or have not substantially used Pro features, email hi@tradertrainer.app for a refund (see our Terms of Service for full details).'
              )}
            </p>
          </div>
        </div>
      </section>
    </LegalLayout>
  );
};
