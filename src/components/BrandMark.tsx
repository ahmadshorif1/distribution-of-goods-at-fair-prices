import React from 'react';

interface BrandMarkProps {
  className?: string;
  variant?: 'shield' | 'cart';
}

export const BrandMark: React.FC<BrandMarkProps> = ({
  className = 'h-9 w-9',
  variant = 'cart',
}) => {
  if (variant === 'shield') {
    return (
      <svg
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={className}
        aria-hidden="true"
      >
        <rect width="64" height="64" rx="14" fill="#047857" />
        <path
          d="M32 10L50 17.5V31.5C50 43.2 42.3 53 32 56.5C21.7 53 14 43.2 14 31.5V17.5L32 10Z"
          fill="#ECFDF5"
        />
        <rect x="22" y="21" width="8" height="8" rx="1.5" fill="#047857" />
        <rect x="34" y="21" width="8" height="8" rx="1.5" fill="#047857" />
        <rect x="22" y="33" width="8" height="8" rx="1.5" fill="#047857" />
        <rect x="34" y="33" width="4" height="4" rx="0.8" fill="#047857" />
        <rect x="38" y="37" width="4" height="4" rx="0.8" fill="#047857" />
        <circle cx="32" cy="46.5" r="2.5" fill="#D97706" />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Green Leaves rising from Cart */}
      <path
        d="M34 24C34 15 41 9 50 9C50 18 43 24 34 24Z"
        fill="#22C55E"
      />
      <path
        d="M33 24C27 17 21 15 16 17C18 23 25 26 33 24Z"
        fill="#16A34A"
      />
      {/* Crisp White/Sky Shopping Cart Frame */}
      <path
        d="M8 14H15L21 40H48L54 22H18"
        stroke="#E2E8F0"
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M21 31H50.5"
        stroke="#38BDF8"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <circle cx="24" cy="49" r="4" fill="#38BDF8" />
      <circle cx="45" cy="49" r="4" fill="#22C55E" />
    </svg>
  );
};
