import React from 'react';
import { Check, CreditCard, ShieldCheck, Sparkles } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { LegalLayout, navigateAppPath } from './LegalLayout';

export const PricingPage: React.FC = () => {
  const { tr } = useI18n();

  const freeFeatures = [
    tr(
      '每个品种每日 1 次历史随机盲测回放（BTC / 黄金 / 纳指 / 标普 / A50，免登录即练）',
      '1 historical blind replay per market per day (BTC / Gold / US100 / US500 / A50, no signup)'
    ),
    tr('多周期零未来函数图表与专业画线工作室', 'Multi-timeframe zero-lookahead charts & drawing studio'),
    tr('单局复盘结算战绩卡与一键分享', 'Session settlement battle card & 1-click sharing'),
    tr('浏览器本地存档保存与继续复盘', 'Local browser archive saving & session resume'),
    tr('全球排行榜成绩提交与排名', 'Global leaderboard score submission & ranking'),
  ];

  const proFeatures = [
    tr('全品种无限次历史回放（BTC / 黄金 / 纳指 / 标普 / A50，不限每日次数）', 'Unlimited historical replays across all markets (no daily cap)'),
    tr(
      '云端托管 MCP / AI 量化接口：直连 AI Agent 自动盲测交易、量化策略回测与 AI 交易教练复盘（下版本上线）',
      'Cloud-hosted MCP & AI Quant API: connect AI agents for automated blind trading, quant backtesting & AI coach reviews (coming next release)'
    ),
    tr('无限云端存档与跨设备实时同步', 'Unlimited cloud archives & real-time cross-device sync'),
    tr('历史战绩深度统计面板与策略/情绪标签归因', 'Deep performance analytics dashboard & strategy tag attribution'),
    tr('全量历史高波动事件剧本与自由自定义时间区间复盘', 'Full curated historical campaign library & custom date-range replay'),
    tr('无限次排行榜高手交易录像回放观摩', 'Unlimited leaderboard top-trader cinema replay spectating'),
    tr('完整交割单批量导出（CSV / HTML）与纯净无推广界面', 'Batch trade statement export (CSV / HTML) & clean ad-free workspace'),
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
                '可以。云端账号上线后，您此前保存在当前浏览器的历史训练存档与复盘记录将支持一键同步到云端，多设备无缝延续，不会丢失。',
                'Yes. Once cloud accounts launch, your existing browser-stored sessions and review logs can be synced to the cloud in one click so nothing is lost across devices.'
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
