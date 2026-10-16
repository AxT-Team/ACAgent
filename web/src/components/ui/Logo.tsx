interface LogoProps {
  size?: number;
  word?: boolean;
}

// The mark is a probe "beacon": a faint orbit, a sweep arc and a live core.
export function Logo({ size = 20, word = true }: LogoProps) {
  return (
    <span className="logo">
      <svg className="logo-mark" width={size} height={size} viewBox="0 0 24 24" aria-hidden>
        <circle className="ring" cx="12" cy="12" r="10.25" strokeWidth="1.5" strokeOpacity="0.3" />
        <path className="ring" d="M12 5.25a6.75 6.75 0 0 1 6.75 6.75" strokeWidth="1.75" strokeLinecap="round" />
        <circle className="core" cx="12" cy="12" r="3" />
      </svg>
      {word && <span>ACAgent</span>}
    </span>
  );
}
