import React from 'react';

interface IllustrationProps {
  className?: string;
}

export const Hero3DGlobeIllustration: React.FC<IllustrationProps> = ({
  className = 'h-20 w-44 lg:h-24 lg:w-52',
}) => {
  return (
    <svg
      viewBox="0 0 300 155"
      className={`${className} shrink-0 select-none`}
      aria-hidden="true"
    >
      <defs>
        <radialGradient id="globeAura" cx="50%" cy="46%" r="54%">
          <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.95" />
          <stop offset="42%" stopColor="#2563EB" stopOpacity="0.62" />
          <stop offset="76%" stopColor="#10B981" stopOpacity="0.28" />
          <stop offset="100%" stopColor="#0EA5E9" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="globeSphere" cx="32%" cy="26%" r="74%">
          <stop offset="0%" stopColor="#F0F9FF" />
          <stop offset="22%" stopColor="#38BDF8" />
          <stop offset="58%" stopColor="#1D4ED8" />
          <stop offset="100%" stopColor="#1E1B4B" />
        </radialGradient>
        <linearGradient id="beamCone" x1="0%" y1="100%" x2="0%" y2="0%">
          <stop offset="0%" stopColor="#22D3EE" stopOpacity="0.48" />
          <stop offset="60%" stopColor="#38BDF8" stopOpacity="0.18" />
          <stop offset="100%" stopColor="#A5F3FC" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="boxTop" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FDE68A" />
          <stop offset="100%" stopColor="#F59E0B" />
        </linearGradient>
        <linearGradient id="boxFront" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#F59E0B" />
          <stop offset="100%" stopColor="#B45309" />
        </linearGradient>
        <linearGradient id="boxSide" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#D97706" />
          <stop offset="100%" stopColor="#78350F" />
        </linearGradient>
        <linearGradient id="platformGlow" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.25" />
          <stop offset="50%" stopColor="#67E8F9" stopOpacity="1" />
          <stop offset="100%" stopColor="#34D399" stopOpacity="0.35" />
        </linearGradient>
        <filter id="softGlow" x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="5.5" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      {/* Ambient Holographic Aura & Volumetric Beam */}
      <circle cx="150" cy="64" r="70" fill="url(#globeAura)" />
      <polygon points="84,122 110,22 190,22 216,122" fill="url(#beamCone)" />

      {/* Futuristic Pedestal Cradle */}
      <ellipse cx="150" cy="126" rx="108" ry="18" fill="#0EA5E9" fillOpacity="0.16" stroke="url(#platformGlow)" strokeWidth="2.4" />
      <ellipse cx="150" cy="123" rx="70" ry="11" fill="#22D3EE" fillOpacity="0.26" stroke="#A5F3FC" strokeWidth="1.4" />
      <path d="M98 124 Q150 142 202 124" fill="none" stroke="#67E8F9" strokeWidth="2.5" strokeLinecap="round" opacity="0.8" />

      {/* 3D Stacked Cardboard Supply Crates (Left) */}
      <g transform="translate(18, 72)">
        <polygon points="22,0 44,11 22,22 0,11" fill="url(#boxTop)" />
        <polygon points="0,11 22,22 22,48 0,37" fill="url(#boxFront)" />
        <polygon points="22,22 44,11 44,37 22,48" fill="url(#boxSide)" />
        <line x1="11" y1="5.5" x2="33" y2="16.5" stroke="#FEF9C3" strokeWidth="2" />
        <rect x="27" y="25" width="11" height="6" rx="1" fill="#FDE68A" opacity="0.65" transform="skewY(-26)" />
      </g>
      <g transform="translate(52, 92)">
        <polygon points="15,0 30,7.5 15,15 0,7.5" fill="#FDE047" />
        <polygon points="0,7.5 15,15 15,33 0,25.5" fill="#EA580C" />
        <polygon points="15,15 30,7.5 30,25.5 15,33" fill="#9A3412" />
      </g>
      <g transform="translate(36, 46)">
        <polygon points="12,0 24,6 12,12 0,6" fill="#67E8F9" />
        <polygon points="0,6 12,12 12,25 0,19" fill="#0284C7" />
        <polygon points="12,12 24,6 24,19 12,25" fill="#075985" />
      </g>

      {/* 3D Emerald & Amber Supply Crates (Right) */}
      <g transform="translate(230, 74)">
        <polygon points="20,0 40,10 20,20 0,10" fill="url(#boxTop)" />
        <polygon points="0,10 20,20 20,44 0,34" fill="url(#boxFront)" />
        <polygon points="20,20 40,10 40,34 20,44" fill="url(#boxSide)" />
        <line x1="10" y1="5" x2="30" y2="15" stroke="#FEF9C3" strokeWidth="1.8" />
      </g>
      <g transform="translate(202, 93)">
        <polygon points="14,0 28,7 14,14 0,7" fill="#6EE7B7" />
        <polygon points="0,7 14,14 14,31 0,24" fill="#10B981" />
        <polygon points="14,14 28,7 28,24 14,31" fill="#047857" />
      </g>
      <g transform="translate(238, 44)">
        <polygon points="11,0 22,5.5 11,11 0,5.5" fill="#C4B5FD" />
        <polygon points="0,5.5 11,11 11,23 0,17.5" fill="#7C3AED" />
        <polygon points="11,11 22,5.5 22,17.5 11,23" fill="#4C1D95" />
      </g>

      {/* Dual Diagonal Glowing Orbital Rings */}
      <ellipse
        cx="150"
        cy="63"
        rx="68"
        ry="17"
        transform="rotate(-14 150 63)"
        fill="none"
        stroke="#67E8F9"
        strokeOpacity="0.82"
        strokeWidth="1.8"
      />
      <ellipse
        cx="150"
        cy="63"
        rx="62"
        ry="15"
        transform="rotate(14 150 63)"
        fill="none"
        stroke="#34D399"
        strokeOpacity="0.7"
        strokeWidth="1.5"
        strokeDasharray="5 3"
      />

      {/* 3D Holographic Earth Sphere */}
      <g filter="url(#softGlow)">
        <circle cx="150" cy="63" r="44" fill="url(#globeSphere)" stroke="#BAE6FD" strokeWidth="1.8" />
      </g>

      {/* Luminous Continents & Grid */}
      <path d="M126 42 C135 36, 146 39, 147 48 C148 56, 139 63, 131 59 C123 56, 121 47, 126 42 Z" fill="#34D399" fillOpacity="0.62" />
      <path d="M156 49 C167 44, 178 51, 175 63 C172 73, 158 76, 153 67 C149 60, 150 53, 156 49 Z" fill="#6EE7B7" fillOpacity="0.58" />
      <path d="M134 72 C142 68, 152 72, 151 81 C148 88, 136 89, 132 82 Z" fill="#22D3EE" fillOpacity="0.48" />

      <ellipse cx="150" cy="63" rx="21" ry="44" fill="none" stroke="#BAE6FD" strokeOpacity="0.58" strokeWidth="1.15" />
      <ellipse cx="150" cy="63" rx="36" ry="44" fill="none" stroke="#7DD3FC" strokeOpacity="0.4" strokeWidth="1" />
      <ellipse cx="150" cy="63" rx="44" ry="14" fill="none" stroke="#BAE6FD" strokeOpacity="0.58" strokeWidth="1.15" />
      <line x1="106" y1="63" x2="194" y2="63" stroke="#E0F2FE" strokeOpacity="0.4" strokeWidth="1" />

      {/* Specular Gloss Highlight */}
      <ellipse cx="133" cy="40" rx="15" ry="9" transform="rotate(-24 133 40)" fill="#FFFFFF" fillOpacity="0.42" />

      {/* Floating Glowing Nodes */}
      <circle cx="82" cy="34" r="3.4" fill="#67E8F9" />
      <circle cx="218" cy="30" r="3.6" fill="#34D399" />
      <circle cx="212" cy="100" r="2.8" fill="#FDE047" />
      <circle cx="90" cy="96" r="2.8" fill="#F472B6" />
      <circle cx="150" cy="12" r="2.6" fill="#FFFFFF" opacity="0.85" />
    </svg>
  );
};

export const Calendar3DIllustration: React.FC<IllustrationProps> = ({
  className = 'h-16 w-16 lg:h-[76px] lg:w-[76px]',
}) => {
  return (
    <svg viewBox="0 0 116 116" className={`${className} shrink-0 select-none`} aria-hidden="true">
      <defs>
        <linearGradient id="calBody" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="65%" stopColor="#EFF6FF" />
          <stop offset="100%" stopColor="#BFDBFE" />
        </linearGradient>
        <linearGradient id="calTop" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#1D4ED8" />
          <stop offset="50%" stopColor="#0EA5E9" />
          <stop offset="100%" stopColor="#10B981" />
        </linearGradient>
        <linearGradient id="clockBezel" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#A855F7" />
          <stop offset="55%" stopColor="#4F46E5" />
          <stop offset="100%" stopColor="#06B6D4" />
        </linearGradient>
        <radialGradient id="clockFace" cx="35%" cy="30%" r="72%">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="72%" stopColor="#E0F2FE" />
          <stop offset="100%" stopColor="#93C5FD" />
        </radialGradient>
        <filter id="calShadow" x="-25%" y="-25%" width="150%" height="150%">
          <feDropShadow dx="0" dy="6" stdDeviation="5" floodColor="#020617" floodOpacity="0.6" />
        </filter>
      </defs>

      <g transform="rotate(-7 54 56)" filter="url(#calShadow)">
        <rect x="12" y="16" width="76" height="76" rx="15" fill="url(#calBody)" stroke="#BAE6FD" strokeWidth="1.5" />
        <path d="M12 31C12 22.7 18.7 16 27 16H73C81.3 16 88 22.7 88 31V37H12V31Z" fill="url(#calTop)" />
        <rect x="28" y="9" width="7" height="14" rx="3.5" fill="#FDE047" stroke="#F59E0B" strokeWidth="1" />
        <rect x="65" y="9" width="7" height="14" rx="3.5" fill="#FDE047" stroke="#F59E0B" strokeWidth="1" />

        {/* Colorful 3D Calendar Grid */}
        <rect x="21" y="45" width="12" height="11" rx="3" fill="#60A5FA" />
        <rect x="37" y="45" width="12" height="11" rx="3" fill="#F59E0B" />
        <rect x="53" y="45" width="12" height="11" rx="3" fill="#A78BFA" />
        <rect x="69" y="45" width="12" height="11" rx="3" fill="#10B981" />

        <rect x="21" y="60" width="12" height="11" rx="3" fill="#CBD5E1" />
        <rect x="37" y="60" width="12" height="11" rx="3" fill="#2563EB" />
        <rect x="53" y="60" width="12" height="11" rx="3" fill="#F472B6" />
        <rect x="69" y="60" width="12" height="11" rx="3" fill="#CBD5E1" />

        <rect x="21" y="75" width="12" height="11" rx="3" fill="#34D399" />
        <rect x="37" y="75" width="12" height="11" rx="3" fill="#CBD5E1" />
      </g>

      <g filter="url(#calShadow)">
        <circle cx="81" cy="80" r="24" fill="url(#clockBezel)" stroke="#BAE6FD" strokeWidth="1.5" />
        <circle cx="81" cy="80" r="19" fill="url(#clockFace)" />
        <line x1="81" y1="80" x2="81" y2="67" stroke="#1E3A8A" strokeWidth="2.8" strokeLinecap="round" />
        <line x1="81" y1="80" x2="90" y2="85" stroke="#059669" strokeWidth="2.8" strokeLinecap="round" />
        <circle cx="81" cy="80" r="2.6" fill="#EC4899" />
      </g>
    </svg>
  );
};
