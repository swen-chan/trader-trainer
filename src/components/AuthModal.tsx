import React, { useEffect, useState } from 'react';
import { Cloud, Mail, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { requestEmailOtp, verifyEmailOtp } from '../data/authService';
import { useI18n } from '../i18n/I18nContext';
import { navigateAppPath } from './LegalLayout';

export const AuthModal: React.FC = () => {
  const { authModalOpen, closeAuthModal, providers, completeClientSignIn } = useAuth();
  const { lang, tr } = useI18n();

  const [email, setEmail] = useState('');
  const [step, setStep] = useState<'EMAIL' | 'CODE'>('EMAIL');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  useEffect(() => {
    if (!authModalOpen) {
      setError(null);
      setInfo(null);
      setStep('EMAIL');
      setCode('');
    }
  }, [authModalOpen]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = window.setInterval(() => {
      setCooldown((c) => (c > 1 ? c - 1 : 0));
    }, 1000);
    return () => window.clearInterval(t);
  }, [cooldown]);

  if (!authModalOpen) return null;

  const handleSendCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    const trimmed = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setError(tr('请输入有效的电子邮箱地址', 'Please enter a valid email address'));
      return;
    }
    setBusy(true);
    const res = await requestEmailOtp(trimmed, lang);
    setBusy(false);
    if (!res.ok) {
      setError(res.error || tr('验证码发送失败，请稍后重试', 'Failed to send code. Please try again.'));
      return;
    }
    setStep('CODE');
    setCooldown(res.cooldownSec ?? 45);
    setInfo(
      tr(
        `6 位登录验证码已发送至 ${trimmed}（10 分钟内有效）`,
        `A 6-digit login code has been sent to ${trimmed} (valid for 10 min)`
      )
    );
  };

  const handleVerifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleaned = code.replace(/\s+/g, '');
    if (!/^\d{6}$/.test(cleaned)) {
      setError(tr('请输入 6 位数字验证码', 'Please enter the 6-digit verification code'));
      return;
    }
    setBusy(true);
    const res = await verifyEmailOtp(email.trim(), cleaned);
    setBusy(false);
    if (!res.ok || !res.user) {
      setError(res.error || tr('验证码无效或已过期', 'Invalid or expired verification code'));
      return;
    }
    completeClientSignIn(res.user);
  };

  const handleGoogleLogin = () => {
    const path = typeof window !== 'undefined' ? window.location.pathname : '/';
    const search = typeof window !== 'undefined' ? window.location.search : '';
    if (path.toLowerCase().startsWith('/oauth/')) {
      const returnTo = `${path}${search}`;
      window.location.href = `/api/auth?action=google-start&returnTo=${encodeURIComponent(returnTo)}`;
      return;
    }
    window.location.href = '/api/auth?action=google-start';
  };

  return (
    <div
      className="auth-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={tr('登录 Trader Trainer 云端账户', 'Sign in to Trader Trainer')}
      onClick={closeAuthModal}
    >
      <div className="auth-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="auth-modal-header">
          <div className="auth-modal-title-group">
            <span className="auth-modal-kicker">
              <Cloud size={12} /> {tr('云端账户与多端同步', 'CLOUD ACCOUNT & SYNC')}
            </span>
            <h2>{tr('登录 Trader Trainer', 'Sign in to Trader Trainer')}</h2>
          </div>
          <button
            type="button"
            className="auth-modal-close"
            onClick={closeAuthModal}
            aria-label={tr('关闭登录弹窗', 'Close sign-in dialog')}
          >
            <X size={16} />
          </button>
        </div>

        <p className="auth-modal-sub">
          {tr(
            '登录后自动合并本地复盘存档到云端，跨设备无缝同步并绑定你的排行榜身份。',
            'Automatically sync local replay archives to the cloud across devices and bind your leaderboard identity.'
          )}
        </p>

        {/* Primary: Google OAuth */}
        {providers.google && (
          <button
            type="button"
            className="auth-google-btn"
            onClick={handleGoogleLogin}
            disabled={busy}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.08 3.56-5.15 3.56-8.65z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.24 0 5.95-1.07 7.93-2.9l-3.87-3a7.17 7.17 0 0 1-10.67-3.77H1.4v3.09A12 12 0 0 0 12 24z"
              />
              <path
                fill="#FBBC05"
                d="M5.39 14.33a7.21 7.21 0 0 1 0-4.66V6.58H1.4a12 12 0 0 0 0 10.84l3.99-3.09z"
              />
              <path
                fill="#EA4335"
                d="M12 4.75c1.76 0 3.34.61 4.58 1.79l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.4 6.58l3.99 3.09A7.16 7.16 0 0 1 12 4.75z"
              />
            </svg>
            <span>{tr('使用 Google 账号继续', 'Continue with Google')}</span>
          </button>
        )}

        {providers.google && providers.emailOtp && (
          <div className="auth-divider">
            <span>{tr('或使用邮箱验证码', 'or with email code')}</span>
          </div>
        )}

        {/* Secondary: Email OTP via Resend */}
        {providers.emailOtp ? (
          step === 'EMAIL' ? (
            <form className="auth-otp-form" onSubmit={handleSendCode}>
              <label htmlFor="auth-email-input">{tr('电子邮箱', 'Email Address')}</label>
              <div className="auth-input-row">
                <Mail size={14} className="auth-input-icon" />
                <input
                  id="auth-email-input"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setError(null);
                  }}
                  placeholder="you@example.com"
                  disabled={busy}
                />
              </div>
              <button type="submit" className="auth-submit-btn" disabled={busy}>
                {busy
                  ? tr('正在发送验证码...', 'Sending code...')
                  : tr('发送 6 位登录验证码', 'Send 6-Digit Login Code')}
              </button>
            </form>
          ) : (
            <form className="auth-otp-form" onSubmit={handleVerifyCode}>
              <label htmlFor="auth-code-input">
                {tr('输入 6 位邮箱验证码', 'Enter 6-Digit Code')}
              </label>
              <input
                id="auth-code-input"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                className="auth-code-input"
                value={code}
                onChange={(e) => {
                  setCode(e.target.value.replace(/\D/g, '').slice(0, 6));
                  setError(null);
                }}
                placeholder="000000"
                disabled={busy}
              />
              <button type="submit" className="auth-submit-btn" disabled={busy}>
                {busy ? tr('正在验证...', 'Verifying...') : tr('验证并登录', 'Verify & Sign In')}
              </button>
              <div className="auth-otp-aux">
                <button
                  type="button"
                  className="link-mini-btn"
                  onClick={() => {
                    setStep('EMAIL');
                    setCode('');
                    setError(null);
                    setInfo(null);
                  }}
                >
                  {tr('更换邮箱', 'Change email')}
                </button>
                <button
                  type="button"
                  className="link-mini-btn"
                  disabled={cooldown > 0 || busy}
                  onClick={handleSendCode}
                >
                  {cooldown > 0
                    ? tr(`${cooldown}s 后可重发`, `Resend in ${cooldown}s`)
                    : tr('重新发送', 'Resend code')}
                </button>
              </div>
            </form>
          )
        ) : !providers.google ? (
          <div className="auth-unconfigured-note">
            {tr(
              '云端登录环境变量尚未在当前环境配置，您仍可免登录使用本地免费复盘功能。',
              'Cloud sign-in is not yet configured in this environment. You can continue using Free local replay.'
            )}
          </div>
        ) : null}

        {info && <div className="auth-info-msg">{info}</div>}
        {error && <div className="auth-error-msg">{error}</div>}

        <div className="auth-modal-footer">
          <span>
            {tr('免登录仍可本地免费练习 · 登录即同意 ', 'Guest local mode stays free · By signing in you agree to our ')}
            <a
              href="/terms"
              onClick={(e) => {
                closeAuthModal();
                navigateAppPath('/terms', e);
              }}
            >
              {tr('服务条款', 'Terms')}
            </a>
            {tr(' 与 ', ' & ')}
            <a
              href="/privacy"
              onClick={(e) => {
                closeAuthModal();
                navigateAppPath('/privacy', e);
              }}
            >
              {tr('隐私政策', 'Privacy')}
            </a>
          </span>
        </div>
      </div>
    </div>
  );
};
