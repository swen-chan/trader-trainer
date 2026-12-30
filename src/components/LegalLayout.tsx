import React, { useEffect } from 'react';
import { ArrowLeft, Globe } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { BrandLogo } from './BrandLogo';

export type AppStaticPage = 'pricing' | 'terms' | 'privacy';

export function navigateAppPath(path: string, e?: React.MouseEvent<HTMLAnchorElement>): void {
  if (e) {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
      return;
    }
    e.preventDefault();
  }
  if (typeof window === 'undefined') return;
  if (window.location.pathname !== path) {
    window.history.pushState(null, '', path);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }
  window.scrollTo({ top: 0, behavior: 'auto' });
}

interface LegalLayoutProps {
  activePage: AppStaticPage;
  titleZh: string;
  titleEn: string;
  subtitleZh?: string;
  subtitleEn?: string;
  updatedAtZh?: string;
  updatedAtEn?: string;
  wide?: boolean;
  children: React.ReactNode;
}

export const LegalLayout: React.FC<LegalLayoutProps> = ({
  activePage,
  titleZh,
  titleEn,
  subtitleZh,
  subtitleEn,
  updatedAtZh,
  updatedAtEn,
  wide = false,
  children,
}) => {
  const { lang, toggleLang, tr } = useI18n();

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.title = `${tr(titleZh, titleEn)} — Trader Trainer`;
    return () => {
      const curPath =
        typeof window !== 'undefined' ? window.location.pathname.toLowerCase() : '/';
      if (
        !curPath.startsWith('/terms') &&
        !curPath.startsWith('/privacy') &&
        !curPath.startsWith('/pricing')
      ) {
        document.title =
          lang === 'en'
            ? 'Trader Trainer — Historical Market Replay & Simulated Paper Trading'
            : 'Trader Trainer — 历史行情回放与模拟复盘训练终端';
      }
    };
  }, [lang, titleZh, titleEn, tr]);

  return (
    <div className="legal-page-shell">
      <header className="legal-topbar">
        <div className="legal-topbar-inner">
          <a
            href="/"
            className="legal-brand-link"
            onClick={(e) => navigateAppPath('/', e)}
            title={tr('返回 Trader Trainer 首页', 'Back to Trader Trainer Home')}
          >
            <BrandLogo size={26} showWordmark />
          </a>

          <nav className="legal-top-nav" aria-label={tr('合规与定价导航', 'Pricing & Legal navigation')}>
            <a
              href="/pricing"
              className={activePage === 'pricing' ? 'active' : ''}
              onClick={(e) => navigateAppPath('/pricing', e)}
            >
              {tr('定价', 'Pricing')}
            </a>
            <a
              href="/terms"
              className={activePage === 'terms' ? 'active' : ''}
              onClick={(e) => navigateAppPath('/terms', e)}
            >
              {tr('服务条款', 'Terms')}
            </a>
            <a
              href="/privacy"
              className={activePage === 'privacy' ? 'active' : ''}
              onClick={(e) => navigateAppPath('/privacy', e)}
            >
              {tr('隐私政策', 'Privacy')}
            </a>
          </nav>

          <div className="legal-topbar-actions">
            <button
              type="button"
              className="legal-lang-btn"
              onClick={toggleLang}
              title={tr('Switch to English', '切换为中文')}
            >
              <Globe size={13} />
              <span>{lang === 'en' ? '中文' : 'EN'}</span>
            </button>
            <a
              href="/"
              className="legal-back-btn"
              onClick={(e) => navigateAppPath('/', e)}
            >
              <ArrowLeft size={13} />
              <span>{tr('返回训练终端', 'Back to App')}</span>
            </a>
          </div>
        </div>
      </header>

      <main className={`legal-main ${wide ? 'is-wide' : ''}`}>
        <div className="legal-hero">
          <div className="legal-kicker">
            <span>TRADER TRAINER</span>
            <span>·</span>
            <span>{tr('历史行情回放与模拟训练软件', 'HISTORICAL REPLAY & PAPER TRADING')}</span>
          </div>
          <h1>{tr(titleZh, titleEn)}</h1>
          {(subtitleZh || subtitleEn) && (
            <p className="legal-subtitle">{tr(subtitleZh ?? '', subtitleEn ?? '')}</p>
          )}
          {(updatedAtZh || updatedAtEn) && (
            <div className="legal-updated-meta">{tr(updatedAtZh ?? '', updatedAtEn ?? '')}</div>
          )}
        </div>

        <div className="legal-content">{children}</div>
      </main>

      <footer className="swiss-footer">
        <div className="swiss-footer-inner">
          <span className="swiss-footer-credit">
            by Swen · Trader Trainer v{__APP_VERSION__}
          </span>
          <div className="swiss-footer-links">
            <a
              href="/pricing"
              className={activePage === 'pricing' ? 'is-current-route' : ''}
              onClick={(e) => navigateAppPath('/pricing', e)}
            >
              <span>{tr('定价', 'Pricing')}</span>
            </a>
            <a
              href="/terms"
              className={activePage === 'terms' ? 'is-current-route' : ''}
              onClick={(e) => navigateAppPath('/terms', e)}
            >
              <span>{tr('服务条款', 'Terms')}</span>
            </a>
            <a
              href="/privacy"
              className={activePage === 'privacy' ? 'is-current-route' : ''}
              onClick={(e) => navigateAppPath('/privacy', e)}
            >
              <span>{tr('隐私政策', 'Privacy')}</span>
            </a>
            <a
              href="mailto:hi@tradertrainer.app"
              title={tr('官方邮箱：hi@tradertrainer.app', 'Email: hi@tradertrainer.app')}
            >
              <span>hi@tradertrainer.app</span>
            </a>
            <a
              href="https://x.com/SwenChan"
              target="_blank"
              rel="noopener noreferrer"
            >
              <span>@SwenChan</span>
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
};
