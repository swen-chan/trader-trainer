import React, { useEffect, useState } from 'react';
import { Cloud, LogIn, User } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { getOrCreateDefaultUsername } from '../data/leaderboardService';
import { useI18n } from '../i18n/I18nContext';

const HANDLE_SYNC_EVENT = 'tt:trader-handle-changed';

interface TraderHandlePillProps {
  value?: string;
  onSave?: (newHandle: string) => void;
  variant?: 'header' | 'modal';
}

/**
 * Unified read-only trader identity badge.
 * - Signed-in users: displays their authoritative cloud account `displayName` (editable solely in the top-right Account menu).
 * - Guest users: displays their auto-assigned handle and offers a 1-click Sign In shortcut to claim a persistent cloud name.
 */
export const TraderHandlePill: React.FC<TraderHandlePillProps> = ({
  value,
  variant = 'modal',
}) => {
  const { tr } = useI18n();
  const { user, openAuthModal } = useAuth();
  const [guestHandle, setGuestHandle] = useState<string>(
    () => value || getOrCreateDefaultUsername()
  );

  useEffect(() => {
    if (value && value !== guestHandle) {
      setGuestHandle(value);
    }
  }, [value, guestHandle]);

  useEffect(() => {
    const onExternalSync = (e: Event) => {
      const next = (e as CustomEvent<string>).detail;
      if (typeof next === 'string' && next.trim().length >= 2) {
        setGuestHandle(next.trim());
      }
    };
    window.addEventListener(HANDLE_SYNC_EVENT, onExternalSync);
    return () => window.removeEventListener(HANDLE_SYNC_EVENT, onExternalSync);
  }, []);

  if (user) {
    return (
      <div
        className={`trader-handle-pill is-account variant-${variant}`}
        title={tr(
          '已统一绑定当前云端账号昵称 · 如需修改请前往首页右上角个人菜单',
          'Unified with your cloud account · Edit your display name in the top-right Account menu'
        )}
      >
        {user.avatarUrl ? (
          <img
            src={user.avatarUrl}
            alt=""
            className="th-avatar"
            referrerPolicy="no-referrer"
          />
        ) : (
          <User size={12} className="th-icon" />
        )}
        <span className="th-name">{user.displayName}</span>
        <Cloud size={11} className="th-cloud-icon" />
      </div>
    );
  }

  return (
    <button
      type="button"
      className={`trader-handle-pill is-guest-cta variant-${variant}`}
      onClick={(e) => {
        e.stopPropagation();
        openAuthModal();
      }}
      title={tr(
        '当前为游客临时编号 · 点击登录绑定统一云端昵称并同步战绩',
        'Temporary guest handle · Sign in to bind your cloud display name & sync archives'
      )}
    >
      <User size={12} className="th-icon" />
      <span className="th-name">{guestHandle}</span>
      <span className="th-signin-tag">
        <LogIn size={10} />
        <span>{tr('登录改名', 'Sign in')}</span>
      </span>
    </button>
  );
};
