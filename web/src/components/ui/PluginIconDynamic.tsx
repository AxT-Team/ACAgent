import { Puzzle, type LucideProps } from "lucide-react";
import { DynamicIcon, iconNames, type IconName } from "lucide-react/dynamic";

const known = new Set<string>(iconNames);

// Kept out of the main bundle: the table of every Lucide icon is only loaded
// once a plugin icon is shown, and each icon is its own small chunk.
export default function PluginIconDynamic({ name, ...props }: LucideProps & { name: string }) {
  if (!known.has(name)) return <Puzzle {...props} />;
  return <DynamicIcon name={name as IconName} fallback={() => <Puzzle {...props} />} {...props} />;
}
