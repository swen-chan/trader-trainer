import React from 'react';
import { CHRISTMAS_EDITION } from '../config/seasonalTheme';

interface BrandLogoProps {
  size?: number;
  showWordmark?: boolean;
  subtitle?: string;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({
  size = 28,
  showWordmark = true,
  subtitle,
}) => {
  return (
    <div className="brand-logo-lockup">
      <svg
        width={size}
        height={size}
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={`brand-logo-svg${CHRISTMAS_EDITION ? ' is-xmas' : ''}`}
        aria-hidden="true"
      >
        <path
          d="M 11 32 A 21 21 0 1 0 32 11"
          stroke="#F2F4F7"
          strokeWidth="3.8"
          strokeLinecap="square"
        />
        <path
          d="M 38.2 5.2 L 30.8 11 L 38.2 16.8"
          stroke="#F2F4F7"
          strokeWidth="3.8"
          strokeLinecap="square"
          strokeLinejoin="miter"
        />
        <line x1="25.5" y1="22.5" x2="25.5" y2="43.5" stroke="#F2F4F7" strokeWidth="2.2" />
        <rect x="22" y="27.5" width="7" height="11.5" fill="#F2F4F7" />
        <line x1="37.5" y1="19.5" x2="37.5" y2="40.5" stroke="#00D084" strokeWidth="2.2" />
        <rect x="34" y="23.5" width="7" height="12.5" fill="#00D084" />
        {CHRISTMAS_EDITION && (
          <g className="brand-santa-hat">
            {/* Minimalist geometric Santa hat perched on top-left rim */}
            <path
              d="M 8 22 L 15 -2 L 30 14 Z"
              fill="#E5484D"
            />
            <rect
              x="6"
              y="18.5"
              width="25"
              height="5.2"
              rx="2.6"
              transform="rotate(-17 18 21)"
              fill="#F2F4F7"
            />
            <circle cx="14.5" cy="-2.5" r="3.8" fill="#F2F4F7" />
          </g>
        )}
      </svg>

      {showWordmark && (
        <div className="brand-wordmark-col">
          <span className="brand-wordmark-row">
            <span className="brand-wordmark-text">TRADER TRAINER</span>
            {CHRISTMAS_EDITION && <span className="xmas-logo-badge">XMAS &apos;26</span>}
          </span>
          {subtitle && <span className="brand-wordmark-sub">{subtitle}</span>}
        </div>
      )}
    </div>
  );
};
