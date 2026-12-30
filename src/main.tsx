import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { AdminDashboard } from './components/AdminDashboard';
import { AuthModal } from './components/AuthModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OAuthConsentPage } from './components/OAuthConsentPage';
import { PricingPage } from './components/PricingPage';
import { PrivacyPage } from './components/PrivacyPage';
import { TermsPage } from './components/TermsPage';
import { AuthProvider } from './context/AuthContext';
import { I18nProvider } from './i18n/I18nContext';
import './styles.css';

function resolveRoute(pathname: string): 'admin' | 'terms' | 'privacy' | 'pricing' | 'oauth' | 'app' {
  const lower = pathname.toLowerCase();
  if (lower === '/admin' || lower.startsWith('/admin/')) return 'admin';
  if (lower === '/terms' || lower.startsWith('/terms/')) return 'terms';
  if (lower === '/privacy' || lower.startsWith('/privacy/')) return 'privacy';
  if (lower === '/pricing' || lower.startsWith('/pricing/')) return 'pricing';
  if (lower === '/oauth/consent' || lower.startsWith('/oauth/consent/')) return 'oauth';
  return 'app';
}

const RootRouter: React.FC = () => {
  const [pathname, setPathname] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.pathname : '/'
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlePop = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', handlePop);
    return () => window.removeEventListener('popstate', handlePop);
  }, []);

  const route = resolveRoute(pathname);
  if (route === 'admin') return <AdminDashboard />;
  if (route === 'terms') return <TermsPage />;
  if (route === 'privacy') return <PrivacyPage />;
  if (route === 'pricing') return <PricingPage />;
  if (route === 'oauth') return <OAuthConsentPage />;
  return <App />;
};

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <I18nProvider>
        <AuthProvider>
          <RootRouter />
          <AuthModal />
        </AuthProvider>
      </I18nProvider>
    </ErrorBoundary>
  </React.StrictMode>
);
