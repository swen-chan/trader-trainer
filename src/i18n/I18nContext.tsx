import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';

export type Lang = 'zh' | 'en';

const STORAGE_KEY = 'trader_trainer_lang';

export const STATIC_APP_ROUTES = ['/admin', '/terms', '/privacy', '/pricing', '/oauth'] as const;

export function isStaticAppRoute(pathname: string): boolean {
  const lower = pathname.toLowerCase();
  return STATIC_APP_ROUTES.some((prefix) => lower === prefix || lower.startsWith(`${prefix}/`));
}

export function detectLangFromHost(hostname: string): Lang | null {
  const host = hostname.toLowerCase();
  if (/^(en|us|global)[.-]|-(en|us)\./.test(host)) return 'en';
  if (/^(zh|cn)[.-]|-(zh|cn)\./.test(host)) return 'zh';
  return null;
}

export function detectLangFromLocation(): Lang | null {
  if (typeof window === 'undefined') return null;

  // 1. Explicit URL path (/en or /zh or /cn)
  const path = window.location.pathname.toLowerCase();
  if (path === '/en' || path.startsWith('/en/')) return 'en';
  if (path === '/zh' || path.startsWith('/zh/') || path === '/cn' || path.startsWith('/cn/')) {
    return 'zh';
  }

  // 2. Explicit query parameter (?lang=en or ?lang=zh)
  const params = new URLSearchParams(window.location.search);
  const q = params.get('lang')?.toLowerCase();
  if (q === 'en') return 'en';
  if (q === 'zh' || q === 'cn') return 'zh';

  // 3. Dedicated domain / subdomain (e.g. en.tradertrainer.app, zh.tradertrainer.app)
  return detectLangFromHost(window.location.hostname);
}

function detectInitialLang(): Lang {
  if (typeof window === 'undefined') return 'zh';

  // Explicit URL/domain always wins so promotional links open directly in the intended language
  const fromUrl = detectLangFromLocation();
  if (fromUrl) {
    try {
      localStorage.setItem(STORAGE_KEY, fromUrl);
    } catch {
      // ignore
    }
    return fromUrl;
  }

  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'zh' || saved === 'en') return saved;
  } catch {
    // ignore
  }

  const browserLang = (navigator.language || '').toLowerCase();
  return browserLang.startsWith('zh') ? 'zh' : 'en';
}

interface I18nContextValue {
  lang: Lang;
  setLang: (next: Lang) => void;
  toggleLang: () => void;
  tr: (zh: string, en: string) => string;
}

const I18nContext = createContext<I18nContextValue>({
  lang: 'zh',
  setLang: () => {},
  toggleLang: () => {},
  tr: (zh) => zh,
});

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<Lang>(detectInitialLang);

  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore
    }
    if (typeof window !== 'undefined') {
      const hostLang = detectLangFromHost(window.location.hostname);
      const curPath = window.location.pathname.toLowerCase();
      if (isStaticAppRoute(curPath)) {
        return;
      }
      // Sync URL path (/zh or /en) so copying the address bar preserves the exact language
      if (
        !hostLang ||
        hostLang !== next ||
        curPath === '/en' ||
        curPath === '/zh' ||
        curPath === '/cn'
      ) {
        const targetPath = next === 'en' ? '/en' : '/zh';
        if (window.location.pathname !== targetPath) {
          try {
            window.history.replaceState(null, '', targetPath);
          } catch {
            // ignore
          }
        }
      }
    }
  }, []);

  const toggleLang = useCallback(() => {
    setLang(lang === 'zh' ? 'en' : 'zh');
  }, [lang, setLang]);

  const tr = useCallback((zh: string, en: string) => (lang === 'en' ? en : zh), [lang]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = () => {
      const fromUrl = detectLangFromLocation();
      if (fromUrl) setLangState(fromUrl);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
    const curPath =
      typeof window !== 'undefined' ? window.location.pathname.toLowerCase() : '/';
    if (curPath === '/terms' || curPath.startsWith('/terms/')) {
      document.title =
        lang === 'en'
          ? 'Terms of Service — Trader Trainer'
          : '服务条款 — Trader Trainer';
    } else if (curPath === '/privacy' || curPath.startsWith('/privacy/')) {
      document.title =
        lang === 'en'
          ? 'Privacy Policy — Trader Trainer'
          : '隐私政策 — Trader Trainer';
    } else if (curPath === '/pricing' || curPath.startsWith('/pricing/')) {
      document.title =
        lang === 'en'
          ? 'Pricing — Trader Trainer'
          : '定价方案 — Trader Trainer';
    } else {
      document.title =
        lang === 'en'
          ? 'Trader Trainer — Historical Market Replay & Simulated Paper Trading'
          : 'Trader Trainer — 历史行情回放与模拟复盘训练终端';
    }
  }, [lang]);

  return (
    <I18nContext.Provider value={{ lang, setLang, toggleLang, tr }}>
      {children}
    </I18nContext.Provider>
  );
};

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
