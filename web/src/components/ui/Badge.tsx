import type { ReactNode } from "react";

export type Tone = "green" | "red" | "amber" | "blue" | "accent" | "gray";

interface BadgeProps {
  tone?: Tone;
  dot?: boolean;
  pulse?: boolean;
  children: ReactNode;
}

export function Badge({ tone = "gray", dot, pulse, children }: BadgeProps) {
  return (
    <span className={`badge tone-${tone}`}>
      {dot && <span className={`dot ${pulse ? "pulse" : ""}`} />}
      {children}
    </span>
  );
}
