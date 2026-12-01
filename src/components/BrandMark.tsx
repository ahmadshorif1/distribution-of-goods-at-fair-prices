import React from 'react';

export const OFFICIAL_BRAND_LOGO_SRC =
  '/assets/aistudio/TCB_Together_for_a_Better_Tomorrow_49316c14.png';

interface BrandMarkProps {
  className?: string;
  variant?: 'shield' | 'cart';
}

export const BrandMark: React.FC<BrandMarkProps> = ({
  className = 'h-9 w-12',
}) => {
  return (
    <img
      src={OFFICIAL_BRAND_LOGO_SRC}
      alt="TCB - Together for a Better Tomorrow"
      width={120}
      height={80}
      className={`object-contain select-none ${className}`}
      draggable={false}
    />
  );
};
