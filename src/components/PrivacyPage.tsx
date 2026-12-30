import React from 'react';
import { useI18n } from '../i18n/I18nContext';
import { LegalLayout } from './LegalLayout';

export const PrivacyPage: React.FC = () => {
  const { tr } = useI18n();

  return (
    <LegalLayout
      activePage="privacy"
      titleZh="隐私政策"
      titleEn="Privacy Policy"
      subtitleZh="我们尊重并保护您的个人隐私。本政策说明 Trader Trainer 如何收集、使用、存储与保护您的数据。"
      subtitleEn="We respect your privacy. This policy explains what data Trader Trainer collects, how we use and store it, and your rights."
      updatedAtZh="最后更新日期：2026 年 12 月 31 日 · 官方联系邮箱：hi@tradertrainer.app"
      updatedAtEn="Last updated: December 31, 2026 · Contact: hi@tradertrainer.app"
    >
      <section className="legal-section">
        <h2>{tr('1. 我们收集的数据范围', '1. Information We Collect')}</h2>
        <ul>
          <li>
            <strong>{tr('浏览器本地存储数据（游客模式）：', 'Local Browser Storage (Guest Mode): ')}</strong>
            {tr(
              '您在免登录状态下创建的模拟交易存档、画线、图表指标配置、界面语言与色系偏好均保存在您本地浏览器的 LocalStorage / IndexedDB / Cache API 中，默认不会上传至我们的服务器。',
              'Simulated sessions, chart drawings, indicator preferences, language, and UI settings created in Guest Mode remain stored locally in your browser (LocalStorage, IndexedDB, and Cache API) and are not uploaded unless you choose to sync or submit.'
            )}
          </li>
          <li>
            <strong>{tr('排行榜自愿提交数据：', 'Voluntary Leaderboard Submissions: ')}</strong>
            {tr(
              '当您完成一局模拟训练并提交至全球排行榜时，我们会保存您自定义的显示昵称、模拟战绩统计（收益率、最大回撤、胜率、盈亏比）及用于公开回放观摩的模拟操作录像。请勿在昵称或复盘笔记中填写敏感个人身份信息。',
              'When you submit a completed simulation to the public leaderboard, we store your chosen display nickname, simulated metrics (return, drawdown, win rate, payoff ratio), and simulated execution replay tape. Please avoid entering sensitive personal information in nicknames or notes.'
            )}
          </li>
          <li>
            <strong>{tr('注册账号与云端存档（登录用户）：', 'Registered Account & Cloud Archives: ')}</strong>
            {tr(
              '当您通过 Google OAuth 或邮箱验证码登录账号后，我们会保存您的电子邮箱、账号标识、订阅状态以及您主动同步至云端的模拟交易日志与统计数据。',
              'When you sign in via Google OAuth or email verification code, we store your email address, account identifier, subscription status, and cloud-synced simulation archives and performance statistics.'
            )}
          </li>
          <li>
            <strong>{tr('云端 MCP 授权与第三方 AI 客户端：', 'Cloud MCP Authorization & Third-Party AI Clients: ')}</strong>
            {tr(
              '当您主动通过 OAuth 2.1 授权第三方 AI 客户端（如 ChatGPT、Claude 等）或生成个人 API Key（仅以单向哈希形式存储）接入本服务时，该受授权 AI 客户端可按您的指令读取您的云端模拟存档、发起 AI 盲测/量化回测并将结果提交至公开 AI 排行榜。您可随时在应用内「MCP 接入」窗口一键撤销任何已授权客户端或吊销密钥。',
              'When you authorize a third-party AI client (such as ChatGPT or Claude) via OAuth 2.1 or create a personal API key (stored strictly as a one-way cryptographic hash), that authorized client can read your cloud archives, run simulated AI drills/backtests, and publish AI runs to the public AI Leaderboard on your behalf. You can revoke any OAuth client or API key anytime inside the MCP settings modal.'
            )}
          </li>
          <li>
            <strong>{tr('匿名无 PII 站点遥测与接口反滥用限流：', 'Anonymous PII-Free Telemetry & Anti-Abuse Rate Limiting: ')}</strong>
            {tr(
              '为优化加载速度与产品稳定性，站点分析遥测仅记录经过脱敏的匿名访问与事件聚合数据（不存储 IP 地址或跨站广告追踪 Cookie）。此外，为防止接口刷榜与恶意攻击，排行榜提交与 OAuth 动态注册接口会短暂记录请求来源 IP 的窗口频次用于限流保护。',
              'To monitor reliability and loading speed, product analytics record anonymized, PII-free aggregates (storing zero IP addresses or third-party ad trackers). Separately, anti-abuse rate limiters on leaderboard submissions and OAuth client registration briefly track request IP window counters strictly for abuse prevention.'
            )}
          </li>
        </ul>
      </section>

      <section className="legal-section">
        <h2>{tr('2. 数据用途与 Cookie / LocalStorage 说明', '2. How We Use Data & Cookies / LocalStorage')}</h2>
        <p>
          {tr(
            '我们仅将上述数据用于以下目的：提供历史行情回放与多设备云端同步、维护全球排行榜防作弊校验、处理付费订阅与客户支持、以及排查系统性能问题。我们绝不向任何广告商或第三方数据经纪商出售您的个人数据。',
            'We use your information strictly to deliver historical replay and cross-device cloud sync, verify leaderboard integrity, fulfill paid subscriptions and support requests, and improve stability. We never sell your personal data to advertisers or data brokers.'
          )}
        </p>
        <p>
          {tr(
            'Cookie 与本地存储仅用于必要功能：保存语言偏好、深色终端设置、本地历史 K 线缓存，以及登录后的安全会话认证（HttpOnly Cookie）。',
            'Cookies and browser storage are used solely for essential functionality: language selection, terminal preferences, local historical candle caching, and secure authentication sessions (HttpOnly cookies) once signed in.'
          )}
        </p>
      </section>

      <section className="legal-section">
        <h2>{tr('3. 第三方基础设施与服务提供商', '3. Third-Party Infrastructure & Subprocessors')}</h2>
        <p>
          {tr(
            '为稳定运行本服务，我们使用以下受行业标准安全认证的第三方基础设施提供商（仅在履行对应服务所必需的最小范围内处理数据）：',
            'We rely on trusted infrastructure providers who process data strictly as required to deliver their respective services:'
          )}
        </p>
        <ul>
          <li>
            <strong>Vercel</strong> —{' '}
            {tr('网站前端托管、全球边缘 CDN 分发与无服务器 API 运行环境。', 'Web hosting, global edge CDN delivery, and serverless API execution.')}
          </li>
          <li>
            <strong>Neon Postgres</strong> —{' '}
            {tr('托管关系型数据库，用于存储排行榜记录、匿名遥测聚合、注册账号与云端存档。', 'Managed PostgreSQL database for leaderboard entries, anonymized telemetry, user accounts, and cloud archives.')}
          </li>
          <li>
            <strong>Resend</strong> —{' '}
            {tr('事务型邮件发送服务，用于发送登录一次性邮箱验证码（OTP）及重要订阅通知。', 'Transactional email delivery for sign-in verification codes (OTP) and essential billing notifications.')}
          </li>
          <li>
            <strong>Waffo</strong> —{' '}
            {tr('第三方支付处理与登记商户（Merchant of Record），负责安全处理银行卡 / Apple Pay / Google Pay / 支付宝 / 微信支付结算及税费发票；Trader Trainer 自身不收集也不存储您的完整银行卡号或支付密码。', 'Payment processor and Merchant of Record handling card, Apple Pay, Google Pay, Alipay, and WeChat Pay billing, receipts, and tax compliance. Trader Trainer never receives or stores full card numbers or payment credentials.')}
          </li>
        </ul>
      </section>

      <section className="legal-section">
        <h2>{tr('4. 数据存储安全与保留期限', '4. Data Security & Retention')}</h2>
        <p>
          {tr(
            '所有网络传输全程采用 HTTPS/TLS 加密；云端数据库采用托管加密存储与最小权限访问控制。本地浏览器数据完全由您掌控，您可随时在浏览器中清空。注册账号与云端存档将在您的账号存续期间保留；账号注销后，我们将于 30 日内永久删除关联的个人资料与云端存档（法律要求保留的财务账单记录除外）。',
            'All traffic is encrypted in transit via HTTPS/TLS, and managed cloud databases enforce encrypted storage and strict access controls. Local browser data remains under your direct control. Account and cloud archive data are retained while your account is active and permanently deleted within 30 days of an account deletion request (except billing records required by tax/accounting law).'
          )}
        </p>
      </section>

      <section className="legal-section">
        <h2>{tr('5. 您的权利与联系方式', '5. Your Rights & Contact')}</h2>
        <p>
          {tr(
            '您随时拥有以下数据权利：访问并导出您的模拟交易交割单（应用内已支持单局及批量导出 CSV 报表）、撤销已授权的 AI MCP 客户端、要求更正不准确的账号信息、申请删除排行榜中的特定记录或彻底注销云端账号与全部数据。',
            'You have the right at any time to access and export your simulated trade statements (single-session and batch CSV export are built directly into the app), revoke authorized AI MCP clients, correct inaccurate account information, request removal of specific leaderboard entries, or delete your account and associated cloud data.'
          )}
        </p>
        <p>
          {tr(
            '如需行使上述任何权利或咨询隐私相关事宜，请发送邮件至：',
            'To exercise any of these rights or ask privacy questions, email us at: '
          )}
          <a href="mailto:hi@tradertrainer.app">hi@tradertrainer.app</a>
        </p>
      </section>
    </LegalLayout>
  );
};
