/** A lens over a page: the mark. */
export function LogoMark({ className = "size-7" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <defs>
        <linearGradient id="dl-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#7b6cf6" />
          <stop offset="1" stopColor="#4a37c2" />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="30" height="30" rx="9" fill="url(#dl-g)" />
      <rect x="8" y="8" width="11" height="2" rx="1" fill="#fff" opacity=".55" />
      <rect x="8" y="12.5" width="8" height="2" rx="1" fill="#fff" opacity=".55" />
      <circle cx="17.5" cy="18.5" r="5.25" fill="none" stroke="#fff" strokeWidth="2.2" />
      <path d="M21.4 22.4 24.5 25.5" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}

export function Logo({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <LogoMark />
      <span className="font-display text-[1.45rem] leading-none tracking-tight text-ink-950">DocLens</span>
    </span>
  );
}
