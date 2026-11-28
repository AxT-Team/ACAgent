interface MarkProps {
  size?: number; // height in pixels; the mark is wider than it is tall
  className?: string;
}

// LogoMark is the ACAgent mark, drawn in the current text colour.
export function LogoMark({ size = 20, className = "" }: MarkProps) {
  return (
    <svg
      className={`logo-mark ${className}`}
      width={Math.round((size * 281) / 200)}
      height={size}
      viewBox="20 51 281 200"
      fill="currentColor"
      aria-hidden
    >
      <path d="M26 181.5 97.5 72.5 C104 62.5 114.5 57 127 57 H236 L216.5 86.5 C212 93.2 206.5 96.5 198 96.5 H145 C135.5 96.5 129 100.5 123.5 109 L82 172 C78 178.2 72.3 181.5 64.5 181.5 Z" />
      <path d="M98 168.5 106 157 H136.5 L141.5 165 166.2 114.5 184.5 157 H216 L208 168.5 H176.5 L165 141.8 141.5 189 129 168.5 Z" />
      <path d="M74 245 93.5 215.7 C98 209 104.5 206.5 112 206.5 H181 C190.1 206.5 196.4 202.7 202.2 194 L242.4 132.2 C247.5 124.4 254.5 120.7 263 120.7 H285 C292.8 120.7 297.4 127.3 293.2 134 L230 229.5 C222.8 240.5 214 245 201.5 245 Z" />
    </svg>
  );
}

export function Logo({ size = 18, word = true }: { size?: number; word?: boolean }) {
  return (
    <span className="logo">
      <LogoMark size={size} />
      {word && <span>ACAgent</span>}
    </span>
  );
}
