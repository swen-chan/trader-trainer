import React from 'react';
import { useI18n } from '../i18n/I18nContext';
import { LegalLayout, navigateAppPath } from './LegalLayout';

export const TermsPage: React.FC = () => {
  const { tr } = useI18n();

  return (
    <LegalLayout
      activePage="terms"
      titleZh="服务条款与退款政策"
      titleEn="Terms of Service & Refund Policy"
      subtitleZh="使用 Trader Trainer（tradertrainer.app）历史行情回放与模拟复盘训练软件前，请仔细阅读本条款。"
      subtitleEn="Please read these terms carefully before using Trader Trainer (tradertrainer.app), our historical market replay and simulated paper-trading software."
      updatedAtZh="最后更新日期：2026 年 12 月 31 日 · 官方联系邮箱：hi@tradertrainer.app"
      updatedAtEn="Last updated: December 31, 2026 · Contact: hi@tradertrainer.app"
    >
      <div className="legal-notice-banner">
        <strong>{tr('核心定位声明：', 'Educational & Simulation Notice: ')}</strong>
        {tr(
          'Trader Trainer 是一款 100% 虚拟历史行情回放与交易复盘训练教学软件（Historical Market Replay & Simulated Paper Trading），不涉及任何真实资金交易、实盘撮合、券商经纪、资产托管、加密货币兑换或投资建议。',
          'Trader Trainer is 100% virtual historical market replay and simulated paper-trading training software. We do not offer real-money trading, brokerage services, asset custody, fiat/crypto exchange, or financial/investment advice.'
        )}
      </div>

      <section className="legal-section">
        <h2>{tr('1. 服务说明与适用范围', '1. Service Description & Scope')}</h2>
        <p>
          {tr(
            'Trader Trainer（以下简称“本服务”，网址 https://tradertrainer.app）为用户提供基于历史市场数据（如 BTC、现货黄金、纳斯达克 100、标普 500、富时中国 A50 等）的多周期 K 线回放、技术画线、虚拟模拟下单与复盘统计工具，仅用于交易技能训练与教育研究目的。',
            'Trader Trainer (the "Service", hosted at https://tradertrainer.app) provides multi-timeframe historical candlestick replay, technical charting tools, simulated paper order execution, and performance analytics across historical datasets (including BTC, Spot Gold, Nasdaq 100, S&P 500, and China A50) strictly for educational practice and skill development.'
          )}
        </p>
        <p>
          {tr(
            '本服务内显示的全部初始本金、保证金、盈亏金额（USD / USDT）均为纯虚拟教学数值，不具备任何法定货币价值，不可充值、提现或兑付。',
            'All starting balances, margins, and PnL figures (USD / USDT) displayed inside the Service are strictly virtual training numbers with no monetary value and cannot be deposited, withdrawn, or redeemed.'
          )}
        </p>
      </section>

      <section className="legal-section">
        <h2>{tr('2. 账号与使用资格', '2. Accounts & Eligibility')}</h2>
        <ul>
          <li>
            {tr(
              '使用资格：您须年满 18 周岁（或所在司法辖区的法定成年年龄）并具备完全民事行为能力方可使用付费服务。',
              'Eligibility: You must be at least 18 years old (or the age of majority in your jurisdiction) to purchase paid plans.'
            )}
          </li>
          <li>
            {tr(
              '游客免登录模式：您无需注册即可使用免费核心功能，训练存档与偏好默认保存在您当前浏览器的本地存储中。',
              'Guest Mode: You may use core Free features without signing up; sessions and preferences are stored locally in your browser.'
            )}
          </li>
          <li>
            {tr(
              '注册账号（云端同步、MCP 与 Pro 订阅）：您可通过 Google 登录或邮箱 6 位验证码创建云端账号，用于跨设备同步存档、连接云端 MCP AI 工具及绑定 Pro 会员权益。您须妥善保管账号凭据与个人 API Key，不得共享、转售账号或进行自动化刷榜滥用。',
              'Registered Accounts (Cloud Sync, MCP & Pro): You may sign in via Google or a 6-digit email verification code to sync archives across devices, connect cloud MCP AI tools, and manage Pro access. You are responsible for safeguarding your account credentials and API keys and must not share, resell, or abuse access.'
            )}
          </li>
        </ul>
      </section>

      <section className="legal-section">
        <h2>{tr('3. 收费方案、计费周期与支付处理', '3. Pricing Plans, Billing Cycles & Payment Processing')}</h2>
        <p>
          {tr(
            '本服务提供永久免费版与付费 Pro 方案（具体权益见 ',
            'The Service offers a permanently free tier and optional paid Pro plans (see '
          )}
          <a href="/pricing" onClick={(e) => navigateAppPath('/pricing', e)}>
            {tr('定价方案页 /pricing', 'Pricing /pricing')}
          </a>
          {tr('）：', ' for full feature details):')}
        </p>
        <ul>
          <li>
            <strong>{tr('Free 免费版（$0 / 永久免费）', 'Free ($0 / Forever)')}</strong>
            {tr(
              '：包含每日挑战（每人每日 3 次全网同题盲测机会与今日挑战榜）、多周期图表与专业画线工具、单局战绩卡与 CSV 导出、云端/本地存档以及滚动排行榜提交。',
              ': Includes the Daily Challenge (3 global blind attempts per day + Daily Leaderboard), multi-timeframe charting & drawing studio, battle cards & single-session CSV export, cloud/local archives, and rolling leaderboard submissions.'
            )}
          </li>
          <li>
            <strong>{tr('Pro 创始早鸟月付（$14.9 / 月，享 6 个月；标准价 $29.9 / 月）', 'Pro Founding Early Bird Monthly ($14.9/mo for 6 months; standard $29.9/mo)')}</strong>
            {tr(
              '：包含 5 大品种无限局自由回放与全量 30 场历史战役、云端存档与个人深度数据面板、云端托管 MCP Server（AI 复盘教练、AI 盲测与 1m 量化策略回测）及全量 Pro 权益；按月度周期自动续费，早鸟期满 6 个月后将提前邮件通知并按届时标准月费续订，您可随时在下一个计费周期开始前取消。',
              ': Includes unlimited 5-market replays and all 30 historical campaigns, cloud sync & deep personal analytics, cloud-hosted MCP Server (AI coach, blind trading & 1m quant backtester), and all Pro features. Billed monthly on a recurring cycle; after the 6-month founding early-bird period, billing transitions to the standard $29.9/mo rate with advance notice. Cancel anytime before renewal.'
            )}
          </li>
          <li>
            <strong>{tr('Pro 创始半年卡（$69 / 180 天，一次性购买）', 'Pro Founding 6-Month Pass ($69 / 180 days, one-time purchase)')}</strong>
            {tr(
              '：一次性付清 180 天完整 Pro 权益（折合 $11.5/月，不限回放次数），到期后不自动扣费。',
              ': Single one-time payment granting 180 days of unlimited Pro access (approx. $11.5/mo) with no automatic renewal.'
            )}
          </li>
          <li>
            <strong>{tr('第三方 Merchant of Record 结算：', 'Merchant of Record Billing: ')}</strong>
            {tr(
              '所有付费订单的支付收款、发票开具及适用税费（如 VAT / 销售税）均由第三方支付服务商与登记商户（Merchant of Record）Waffo 负责处理。',
              'All payment processing, billing, invoicing, and applicable sales taxes/VAT are handled by our third-party Merchant of Record, Waffo.'
            )}
          </li>
        </ul>
      </section>

      <section className="legal-section">
        <h2>{tr('4. 取消订阅与退款政策（Refund Policy）', '4. Cancellation & Refund Policy')}</h2>
        <ul>
          <li>
            <strong>{tr('随时取消订阅：', 'Cancel Anytime: ')}</strong>
            {tr(
              '月度订阅用户可随时在下一个计费周期开始前取消自动续费；取消后不会产生后续扣款，您当前已付费周期的 Pro 权益将保持有效直至该周期自然结束。',
              'Monthly subscribers may cancel auto-renewal at any time prior to the next billing date. No future charges will occur, and your Pro access remains active through the end of the current paid billing cycle.'
            )}
          </li>
          <li>
            <strong>{tr('7 天退款窗口：', '7-Day Refund Window: ')}</strong>
            {tr(
              '首次购买 Pro 订阅或 180 天一次性半年卡后 7 个自然日内，若服务存在未解决的技术故障、误购或您尚未实质性消耗核心 Pro 服务（如批量导出或大量云端复盘会话），均可发送订单邮箱与支付凭证至 ',
              'Within 7 calendar days of your initial Pro subscription or 180-day pass purchase, if you experienced an unresolved technical issue, purchased by mistake, or have not substantially consumed Pro features, you may request a full refund by emailing your account email and receipt to '
            )}
            <a href="mailto:hi@tradertrainer.app">hi@tradertrainer.app</a>
            {tr('，我们将在 3 个工作日内核实并通过原支付路径发起退款。', '. We will review and process approved refunds via the original payment method within 3 business days.')}
          </li>
          <li>
            <strong>{tr('反滥用原则：', 'Fair-Use & Anti-Abuse: ')}</strong>
            {tr(
              '为保障社区公平，对于重复购买后反复申请退款、批量抓取数据或违反服务条款被封禁的账号，我们保留拒绝退款申请的权利。',
              'To maintain fairness, we reserve the right to decline refund requests involving repeated purchase-and-refund cycles, automated scraping, or accounts terminated for violating these Terms.'
            )}
          </li>
        </ul>
      </section>

      <section className="legal-section">
        <h2>{tr('5. 风险免责声明与责任限制', '5. Disclaimers & Limitation of Liability')}</h2>
        <p>
          {tr(
            '历史行情回放与虚拟模拟交易表现仅供参考与自我训练，绝不代表真实市场执行结果，亦不构成对未来实盘收益的任何明示或暗示保证。真实金融市场存在流动性滑点、资金费率、极端跳空与本金全部亏损风险，您在真实市场中的任何交易决策均由您自行承担全部责任。',
            'Simulated performance in historical replay is strictly for educational practice and does not represent live execution or guarantee future trading results. Live financial markets carry substantial risk of loss including liquidity gaps, slippage, and loss of principal. You bear sole responsibility for any real-world trading decisions.'
          )}
        </p>
        <p>
          {tr(
            '本服务按“现状（AS IS）”提供，在适用法律允许的最大范围内，我们不对因第三方历史数据源延迟/中断、网络故障或间接/附带损失承担超出您过去 12 个月内向本服务实际支付费用总额的赔偿责任。',
            'The Service is provided "AS IS". To the maximum extent permitted by applicable law, our aggregate liability for any claim arising from the Service shall not exceed the total fees you paid to us during the twelve (12) months preceding the claim.'
          )}
        </p>
      </section>

      <section className="legal-section">
        <h2>{tr('6. 违约终止、条款变更与联系方式', '6. Termination, Changes & Contact')}</h2>
        <p>
          {tr(
            '若您利用脚本刷榜、恶意攻击接口、倒卖数据或破坏服务正常运行，我们有权暂停或终止您的访问与账号权限。本条款如有重大更新，我们将在页面顶部更新生效日期并提前通知订阅用户。',
            'We may suspend or terminate access for accounts engaged in leaderboard tampering, API abuse, unauthorized redistribution, or disruption of the Service. Material updates to these Terms will be posted with a revised effective date.'
          )}
        </p>
        <p>
          {tr(
            '本条款受适用商业与互联网法律规范管辖。如对服务条款、计费或退款有任何疑问，请联系官方支持邮箱：',
            'These Terms are governed by applicable commercial law. For any questions regarding terms, billing, or refunds, contact us at: '
          )}
          <a href="mailto:hi@tradertrainer.app">hi@tradertrainer.app</a>
        </p>
      </section>
    </LegalLayout>
  );
};
