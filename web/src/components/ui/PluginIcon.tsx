import { Puzzle, type LucideIcon, type LucideProps } from "lucide-react";
import { forwardRef, lazy, Suspense } from "react";

const Dynamic = lazy(() => import("./PluginIconDynamic"));

// The icon a plugin names in plugin.json ("icon": a Lucide icon name such as
// "container"). Unknown or missing names show a puzzle.
export function PluginIcon({ name, ...props }: LucideProps & { name?: string }) {
  if (!name) return <Puzzle {...props} />;
  return (
    <Suspense fallback={<Puzzle {...props} />}>
      <Dynamic name={name} {...props} />
    </Suspense>
  );
}

const components = new Map<string, LucideIcon>();

// pluginIcon returns a stable component for name, for places that take an
// icon component (the sidebar).
export function pluginIcon(name?: string): LucideIcon {
  const key = name ?? "";
  let c = components.get(key);
  if (!c) {
    c = forwardRef<SVGSVGElement, LucideProps>((props, ref) => (
      <PluginIcon ref={ref} name={name} {...props} />
    )) as LucideIcon;
    components.set(key, c);
  }
  return c;
}
