/**
 * Calm violet mountain-lake SVG illustration echoing the EchoStep overview banner.
 * Pure declarative SVG, zero external asset dependency, decorative aria-hidden.
 */
export function HeroIllustration({ className = '' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 420 260"
      className={className}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      preserveAspectRatio="xMaxYMax slice"
    >
      <defs>
        <linearGradient id="esSky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ECE9FB" />
          <stop offset="60%" stopColor="#F6F3FD" />
          <stop offset="100%" stopColor="#FDF9F3" />
        </linearGradient>
        <radialGradient id="esMoon" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FFFDF2" />
          <stop offset="70%" stopColor="#FDF2C9" />
          <stop offset="100%" stopColor="#FDF2C9" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="esLake" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#CFC6F5" />
          <stop offset="100%" stopColor="#8475CF" />
        </linearGradient>
      </defs>

      <rect width="420" height="260" fill="url(#esSky)" />
      <circle cx="242" cy="96" r="64" fill="url(#esMoon)" />
      <circle cx="242" cy="96" r="36" fill="#FFF9DE" />

      {/* Soft clouds */}
      <path
        d="M52 72c10-10 28-10 38 0 12-4 25 2 28 13H34c3-8 10-13 18-13Z"
        fill="#FFFFFF"
        fillOpacity="0.6"
      />
      <path
        d="M324 62c9-9 24-9 33 0 10-3 21 2 24 11h-74c3-7 9-11 17-11Z"
        fill="#FFFFFF"
        fillOpacity="0.55"
      />

      {/* Minimalist birds */}
      <path d="M168 62c4-5 9-5 13 0 4-5 9-5 13 0" stroke="#4D4282" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M192 78c3-4 7-4 10 0 3-4 7-4 10 0" stroke="#4D4282" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M148 86c2.5-3.5 6-3.5 8.5 0 2.5-3.5 6-3.5 8.5 0" stroke="#62559B" strokeWidth="1.3" strokeLinecap="round" />

      {/* Distant mountains */}
      <path d="M0 170L95 104L168 154L246 118L332 162L420 126V190H0V170Z" fill="#B9B0E6" fillOpacity="0.68" />
      <path d="M44 180L158 112L252 172L346 106L420 148V192H44V180Z" fill="#8B7DC8" fillOpacity="0.82" />
      <path d="M270 186L354 118L420 154V192H270V186Z" fill="#6454AC" fillOpacity="0.92" />

      {/* Calm lake */}
      <rect x="0" y="182" width="420" height="78" fill="url(#esLake)" />
      {/* Sunlight shimmer */}
      <rect x="206" y="187" width="72" height="3.5" rx="2" fill="#FFF7D6" fillOpacity="0.85" />
      <rect x="218" y="196" width="52" height="3" rx="1.5" fill="#FFF7D6" fillOpacity="0.65" />
      <rect x="196" y="205" width="84" height="2.5" rx="1.25" fill="#FFF7D6" fillOpacity="0.5" />
      <rect x="224" y="214" width="38" height="2.5" rx="1.25" fill="#FFF7D6" fillOpacity="0.35" />

      {/* Sailboat */}
      <path d="M276 206L294 172L294 206Z" fill="#FFFFFF" />
      <path d="M297 206L297 179L312 206Z" fill="#EFEBFD" />
      <path d="M270 208H318L310 216H278Z" fill="#3B3170" />
      <path d="M278 218H310L302 224H284Z" fill="#3B3170" fillOpacity="0.22" />

      {/* Foreground right shore & pine silhouettes */}
      <path d="M286 260C320 226 362 206 420 202V260H286Z" fill="#352B66" />
      <path d="M356 218L364 186L372 218Z" fill="#2A2154" />
      <path d="M372 214L382 172L392 214Z" fill="#241C49" />
      <path d="M392 212L403 166L414 212Z" fill="#1E173F" />
      <path d="M338 228L344 204L350 228Z" fill="#2F255D" />
    </svg>
  );
}
