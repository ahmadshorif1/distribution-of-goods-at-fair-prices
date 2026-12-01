import React from 'react';

interface SvgProps {
  className?: string;
}

export const SubAdminAvatarIllustration: React.FC<SvgProps> = ({
  className = 'h-20 w-20',
}) => (
  <svg viewBox="0 0 110 110" className={`${className} shrink-0 select-none`} aria-hidden="true">
    <defs>
      <radialGradient id="saHalo" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="#22D3EE" stopOpacity="0.9" />
        <stop offset="65%" stopColor="#2563EB" stopOpacity="0.35" />
        <stop offset="100%" stopColor="#0EA5E9" stopOpacity="0" />
      </radialGradient>
      <linearGradient id="saShirt" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#38BDF8" />
        <stop offset="100%" stopColor="#1D4ED8" />
      </linearGradient>
      <linearGradient id="saSkin" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stopColor="#FDE68A" />
        <stop offset="100%" stopColor="#F59E0B" />
      </linearGradient>
    </defs>
    <circle cx="55" cy="55" r="52" fill="url(#saHalo)" />
    <circle cx="55" cy="55" r="42" fill="#0A1B46" stroke="#38BDF8" strokeWidth="3" />
    <clipPath id="saClip">
      <circle cx="55" cy="55" r="40" />
    </clipPath>
    <g clipPath="url(#saClip)">
      <path d="M22 98 C24 76, 38 68, 55 68 C72 68, 86 76, 88 98 Z" fill="url(#saShirt)" />
      <rect x="49" y="58" width="12" height="14" rx="5" fill="#FBBF24" />
      <circle cx="55" cy="43" r="16" fill="url(#saSkin)" />
      <path d="M39 40 C39 27, 71 27, 71 40 C66 34, 44 34, 39 40 Z" fill="#0F172A" />
      <circle cx="49" cy="43" r="2" fill="#0F172A" />
      <circle cx="61" cy="43" r="2" fill="#0F172A" />
      <path d="M49 50 Q55 55 61 50" fill="none" stroke="#92400E" strokeWidth="2" strokeLinecap="round" />
    </g>
    {/* Verified Emerald Badge */}
    <circle cx="84" cy="84" r="12" fill="#10B981" stroke="#042F2E" strokeWidth="2.5" />
    <path d="M78.5 84 L82.5 88 L90 80" fill="none" stroke="#FFFFFF" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const CitizenAvatarIllustration: React.FC<{
  className?: string;
  status?: 'approved' | 'pending' | 'rejected' | 'unregistered';
}> = ({ className = 'h-24 w-24', status = 'approved' }) => {
  const badgeColor =
    status === 'approved'
      ? '#10B981'
      : status === 'pending'
        ? '#F59E0B'
        : status === 'rejected'
          ? '#F43F5E'
          : '#06B6D4';

  return (
    <svg viewBox="0 0 110 110" className={`${className} shrink-0 select-none`} aria-hidden="true">
      <defs>
        <radialGradient id="citHalo" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#22D3EE" stopOpacity="0.95" />
          <stop offset="65%" stopColor="#2563EB" stopOpacity="0.4" />
          <stop offset="100%" stopColor="#0EA5E9" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="citShirt" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#2563EB" />
          <stop offset="100%" stopColor="#0EA5E9" />
        </linearGradient>
        <linearGradient id="citSkin" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#FDE68A" />
          <stop offset="100%" stopColor="#F59E0B" />
        </linearGradient>
      </defs>
      <circle cx="55" cy="55" r="52" fill="url(#citHalo)" />
      <circle cx="55" cy="55" r="42" fill="#0B2458" stroke="#38BDF8" strokeWidth="3.2" />
      <clipPath id="citClip">
        <circle cx="55" cy="55" r="40" />
      </clipPath>
      <g clipPath="url(#citClip)">
        <path d="M22 98 C24 75, 38 68, 55 68 C72 68, 86 75, 88 98 Z" fill="url(#citShirt)" />
        <path d="M44 69 L55 81 L66 69" fill="none" stroke="#BAE6FD" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        <rect x="49" y="57" width="12" height="14" rx="5" fill="#FBBF24" />
        <circle cx="55" cy="43" r="16" fill="url(#citSkin)" />
        <path d="M39 40 C38 25, 72 25, 71 40 C66 33, 44 33, 39 40 Z" fill="#0F172A" />
        <circle cx="49" cy="43" r="2" fill="#0F172A" />
        <circle cx="61" cy="43" r="2" fill="#0F172A" />
        <path d="M49 50 Q55 55 61 50" fill="none" stroke="#92400E" strokeWidth="2" strokeLinecap="round" />
      </g>
      <circle cx="84" cy="84" r="12" fill={badgeColor} stroke="#042F2E" strokeWidth="2.5" />
      {status === 'approved' ? (
        <path d="M78.5 84 L82.5 88 L90 80" fill="none" stroke="#FFFFFF" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      ) : status === 'pending' ? (
        <path d="M84 79 V84.5 L87.5 87" fill="none" stroke="#FFFFFF" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" />
      ) : status === 'rejected' ? (
        <path d="M80 80 L88 88 M88 80 L80 88" fill="none" stroke="#FFFFFF" strokeWidth="2.3" strokeLinecap="round" />
      ) : (
        <path d="M84 79 V89 M79 84 H89" fill="none" stroke="#FFFFFF" strokeWidth="2.3" strokeLinecap="round" />
      )}
    </svg>
  );
};

export const DistributionBoothIllustration: React.FC<SvgProps> = ({
  className = 'h-28 w-44',
}) => (
  <svg viewBox="0 0 220 125" className={`${className} shrink-0 select-none`} aria-hidden="true">
    <defs>
      <linearGradient id="skyCity" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#1E3A8A" stopOpacity="0.65" />
        <stop offset="100%" stopColor="#0F766E" stopOpacity="0.4" />
      </linearGradient>
      <linearGradient id="tentRoof" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stopColor="#06B6D4" />
        <stop offset="50%" stopColor="#2563EB" />
        <stop offset="100%" stopColor="#10B981" />
      </linearGradient>
    </defs>
    <rect x="6" y="8" width="208" height="108" rx="16" fill="url(#skyCity)" stroke="#38BDF8" strokeOpacity="0.3" />
    {/* City Skyline */}
    <rect x="20" y="28" width="18" height="72" rx="2" fill="#1E40AF" fillOpacity="0.55" />
    <rect x="42" y="40" width="14" height="60" rx="2" fill="#2563EB" fillOpacity="0.45" />
    <rect x="166" y="24" width="20" height="76" rx="2" fill="#0D9488" fillOpacity="0.5" />
    <rect x="190" y="46" width="14" height="54" rx="2" fill="#0284C7" fillOpacity="0.45" />
    {/* Ground */}
    <ellipse cx="110" cy="103" rx="88" ry="10" fill="#22D3EE" fillOpacity="0.24" />
    {/* Distribution Tent */}
    <polygon points="62,48 116,24 170,48" fill="url(#tentRoof)" stroke="#BAE6FD" strokeWidth="1.5" />
    <rect x="72" y="48" width="4" height="52" fill="#E2E8F0" />
    <rect x="156" y="48" width="4" height="52" fill="#E2E8F0" />
    <rect x="76" y="72" width="80" height="24" rx="4" fill="#0EA5E9" stroke="#7DD3FC" strokeWidth="1" />
    <text x="116" y="87" textAnchor="middle" fill="#FFFFFF" fontSize="9.5" fontWeight="bold">
      FairPrice Center
    </text>
    {/* Supply Packs on Counter */}
    <rect x="85" y="61" width="13" height="11" rx="2" fill="#FDE047" />
    <rect x="103" y="58" width="10" height="14" rx="2" fill="#34D399" />
    <rect x="118" y="61" width="12" height="11" rx="2" fill="#F472B6" />
    {/* Queue Citizens */}
    <circle cx="38" cy="68" r="6" fill="#FBBF24" />
    <rect x="32" y="75" width="12" height="24" rx="5" fill="#F97316" />
    <circle cx="56" cy="69" r="6" fill="#FDE68A" />
    <rect x="50" y="76" width="12" height="24" rx="5" fill="#10B981" />
  </svg>
);

export const FairPriceBasketIllustration: React.FC<SvgProps> = ({
  className = 'h-16 w-28',
}) => (
  <svg viewBox="0 0 140 80" className={`${className} shrink-0 select-none`} aria-hidden="true">
    <defs>
      <linearGradient id="basketBody" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#94A3B8" />
        <stop offset="100%" stopColor="#334155" />
      </linearGradient>
    </defs>
    <ellipse cx="70" cy="68" rx="52" ry="8" fill="#10B981" fillOpacity="0.28" />
    {/* Rice Sack */}
    <rect x="30" y="14" width="34" height="40" rx="8" fill="#F8FAFC" stroke="#CBD5E1" strokeWidth="1.5" />
    <rect x="37" y="24" width="20" height="10" rx="2" fill="#0EA5E9" />
    {/* Oil Bottle */}
    <rect x="70" y="10" width="18" height="44" rx="5" fill="#FACC15" stroke="#CA8A04" strokeWidth="1.2" />
    <rect x="75" y="4" width="8" height="7" rx="2" fill="#EF4444" />
    {/* Lentils Pack */}
    <rect x="92" y="22" width="22" height="32" rx="6" fill="#FB923C" stroke="#EA580C" strokeWidth="1.2" />
    {/* Basket Front */}
    <polygon points="22,42 118,42 106,68 34,68" fill="url(#basketBody)" fillOpacity="0.88" stroke="#E2E8F0" strokeWidth="1.5" />
    <line x1="40" y1="44" x2="45" y2="66" stroke="#CBD5E1" strokeWidth="1.5" />
    <line x1="70" y1="44" x2="70" y2="66" stroke="#CBD5E1" strokeWidth="1.5" />
    <line x1="100" y1="44" x2="95" y2="66" stroke="#CBD5E1" strokeWidth="1.5" />
  </svg>
);

export const Product3DPackIllustration: React.FC<{ name: string; index: number; className?: string }> = ({
  name,
  index,
  className = 'h-12 w-12',
}) => {
  const lower = name.toLowerCase();
  const isOil = lower.includes('তেল') || lower.includes('oil') || lower.includes('সয়াবিন');
  const isSugar = lower.includes('চিনি') || lower.includes('sugar');
  const isLentil = lower.includes('ডাল') || lower.includes('lentil') || lower.includes('মসুর');

  if (isOil) {
    return (
      <svg viewBox="0 0 64 64" className={`${className} shrink-0 select-none`} aria-hidden="true">
        <defs>
          <linearGradient id={`oilGrad-${index}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#FEF08A" />
            <stop offset="100%" stopColor="#EAB308" />
          </linearGradient>
        </defs>
        <rect x="26" y="7" width="12" height="7" rx="2" fill="#EF4444" />
        <path d="M24 14 L40 14 L45 24 L45 54 C45 57 42 58 32 58 C22 58 19 57 19 54 L19 24 Z" fill={`url(#oilGrad-${index})`} stroke="#FEF9C3" strokeWidth="1.4" />
        <rect x="23" y="30" width="18" height="14" rx="3" fill="#0284C7" />
        <circle cx="32" cy="37" r="4" fill="#34D399" />
      </svg>
    );
  }

  if (isLentil) {
    return (
      <svg viewBox="0 0 64 64" className={`${className} shrink-0 select-none`} aria-hidden="true">
        <rect x="14" y="10" width="36" height="46" rx="8" fill="#FB923C" stroke="#FED7AA" strokeWidth="1.5" />
        <rect x="18" y="16" width="28" height="10" rx="3" fill="#9A3412" />
        <circle cx="26" cy="37" r="3" fill="#FDE68A" />
        <circle cx="36" cy="35" r="3" fill="#FDE68A" />
        <circle cx="31" cy="45" r="3" fill="#FDE68A" />
        <circle cx="39" cy="44" r="2.8" fill="#FDE68A" />
      </svg>
    );
  }

  if (isSugar) {
    return (
      <svg viewBox="0 0 64 64" className={`${className} shrink-0 select-none`} aria-hidden="true">
        <rect x="14" y="10" width="36" height="46" rx="7" fill="#E0F2FE" stroke="#7DD3FC" strokeWidth="1.5" />
        <rect x="18" y="22" width="28" height="18" rx="4" fill="#2563EB" />
        <path d="M24 31 L40 31" stroke="#FFFFFF" strokeWidth="3" strokeLinecap="round" />
        <rect x="22" y="10" width="20" height="5" rx="2" fill="#38BDF8" />
      </svg>
    );
  }

  // Default Rice / Essential Sack
  const colors = ['#10B981', '#0EA5E9', '#8B5CF6', '#F59E0B'];
  const accent = colors[index % colors.length];
  return (
    <svg viewBox="0 0 64 64" className={`${className} shrink-0 select-none`} aria-hidden="true">
      <rect x="13" y="12" width="38" height="44" rx="9" fill="#F8FAFC" stroke="#CBD5E1" strokeWidth="1.5" />
      <path d="M22 12 L25 6 L39 6 L42 12 Z" fill={accent} />
      <rect x="19" y="24" width="26" height="16" rx="4" fill={accent} />
      <circle cx="32" cy="32" r="4.5" fill="#FFFFFF" fillOpacity="0.9" />
    </svg>
  );
};

export const SupportOfficerIllustration: React.FC<SvgProps> = ({
  className = 'h-24 w-24',
}) => (
  <svg viewBox="0 0 110 110" className={`${className} shrink-0 select-none`} aria-hidden="true">
    <defs>
      <radialGradient id="supGlow" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="#22D3EE" stopOpacity="0.85" />
        <stop offset="100%" stopColor="#1D4ED8" stopOpacity="0" />
      </radialGradient>
    </defs>
    <circle cx="55" cy="55" r="50" fill="url(#supGlow)" />
    <circle cx="55" cy="55" r="38" fill="#0A1B46" stroke="#38BDF8" strokeWidth="2.5" />
    <path d="M27 88 C30 70, 42 63, 55 63 C68 63, 80 70, 83 88 Z" fill="#0EA5E9" />
    <circle cx="55" cy="43" r="14" fill="#FDE68A" />
    <path d="M40 42 C40 28, 70 28, 70 42 C66 36, 44 36, 40 42 Z" fill="#0F172A" />
    {/* Headset */}
    <path d="M38 44 C38 26, 72 26, 72 44" fill="none" stroke="#38BDF8" strokeWidth="3.5" strokeLinecap="round" />
    <rect x="35" y="40" width="6" height="12" rx="3" fill="#22D3EE" />
    <rect x="69" y="40" width="6" height="12" rx="3" fill="#22D3EE" />
    <path d="M71 50 Q66 56 59 55" fill="none" stroke="#38BDF8" strokeWidth="2.2" strokeLinecap="round" />
  </svg>
);

export const TruckDistributionBannerIllustration: React.FC<SvgProps> = ({
  className = 'h-16 w-56',
}) => (
  <svg viewBox="0 0 320 100" className={`${className} shrink-0 select-none`} aria-hidden="true">
    <defs>
      <linearGradient id="truckSky" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#0EA5E9" stopOpacity="0.22" />
        <stop offset="50%" stopColor="#1D4ED8" stopOpacity="0.28" />
        <stop offset="100%" stopColor="#10B981" stopOpacity="0.18" />
      </linearGradient>
      <linearGradient id="truckCab" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#67E8F9" />
        <stop offset="45%" stopColor="#0284C7" />
        <stop offset="100%" stopColor="#1E3A8A" />
      </linearGradient>
      <linearGradient id="truckBox" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#FFFFFF" />
        <stop offset="70%" stopColor="#E0F2FE" />
        <stop offset="100%" stopColor="#7DD3FC" />
      </linearGradient>
      <radialGradient id="headlight" cx="0%" cy="50%" r="100%">
        <stop offset="0%" stopColor="#FEF08A" stopOpacity="0.9" />
        <stop offset="100%" stopColor="#22D3EE" stopOpacity="0" />
      </radialGradient>
    </defs>

    {/* Ambient Cityscape Glow */}
    <rect x="8" y="6" width="304" height="86" rx="14" fill="url(#truckSky)" />
    <rect x="20" y="24" width="16" height="60" rx="2" fill="#1E40AF" fillOpacity="0.45" />
    <rect x="40" y="14" width="20" height="70" rx="2" fill="#0369A1" fillOpacity="0.45" />
    <rect x="248" y="16" width="22" height="68" rx="2" fill="#0F766E" fillOpacity="0.45" />
    <rect x="276" y="28" width="18" height="56" rx="2" fill="#1D4ED8" fillOpacity="0.42" />

    {/* Neon Road Reflection */}
    <ellipse cx="160" cy="86" rx="142" ry="8" fill="#22D3EE" fillOpacity="0.32" />
    <line x1="20" y1="84" x2="300" y2="84" stroke="#67E8F9" strokeOpacity="0.55" strokeWidth="1.4" />

    {/* Headlight Beam */}
    <polygon points="24,62 2,54 2,78 24,70" fill="url(#headlight)" />

    {/* 3D FairPrice Delivery Van */}
    <rect x="74" y="16" width="102" height="54" rx="7" fill="url(#truckBox)" stroke="#BAE6FD" strokeWidth="1.6" />
    <rect x="84" y="27" width="82" height="20" rx="4" fill="#0284C7" />
    <text x="125" y="40" textAnchor="middle" fill="#FFFFFF" fontSize="9.5" fontWeight="bold">
      FairPrice Van
    </text>
    <path d="M32 34 L74 34 L74 70 L24 70 L24 50 Z" fill="url(#truckCab)" stroke="#BAE6FD" strokeWidth="1.4" />
    <path d="M36 39 L64 39 L64 53 L30 53 Z" fill="#E0F2FE" />
    <rect x="22" y="59" width="5" height="6" rx="1.5" fill="#FEF08A" />
    <circle cx="44" cy="72" r="9.5" fill="#0F172A" stroke="#38BDF8" strokeWidth="2.8" />
    <circle cx="44" cy="72" r="3.5" fill="#94A3B8" />
    <circle cx="152" cy="72" r="9.5" fill="#0F172A" stroke="#38BDF8" strokeWidth="2.8" />
    <circle cx="152" cy="72" r="3.5" fill="#94A3B8" />

    {/* Stacked Distribution Boxes */}
    <rect x="184" y="54" width="18" height="18" rx="3" fill="#FBBF24" stroke="#FEF08A" strokeWidth="1.2" />
    <rect x="184" y="38" width="14" height="14" rx="2.5" fill="#34D399" stroke="#A7F3D0" strokeWidth="1" />
    <rect x="204" y="58" width="16" height="14" rx="3" fill="#38BDF8" stroke="#BAE6FD" strokeWidth="1" />

    {/* Citizen Queue */}
    {[
      { x: 230, shirt: '#10B981', head: '#FDE68A' },
      { x: 247, shirt: '#38BDF8', head: '#FBBF24' },
      { x: 264, shirt: '#F59E0B', head: '#FDE68A' },
      { x: 281, shirt: '#A855F7', head: '#FBBF24' },
      { x: 298, shirt: '#EC4899', head: '#FDE68A' },
    ].map((p) => (
      <g key={p.x}>
        <circle cx={p.x} cy="43" r="5.5" fill={p.head} />
        <rect x={p.x - 5.5} y="50" width="11" height="24" rx="4.5" fill={p.shirt} />
      </g>
    ))}
  </svg>
);
