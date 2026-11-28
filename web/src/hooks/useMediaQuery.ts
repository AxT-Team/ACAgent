import { useEffect, useSyncExternalStore } from "react";

// Breakpoints shared with the stylesheets.
export const NARROW = "(max-width: 900px)"; // sidebar becomes a drawer
export const PHONE = "(max-width: 640px)";

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(query);
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () => window.matchMedia(query).matches,
  );
}

let locks = 0;

// useScrollLock stops the page behind an overlay from scrolling. On narrow
// screens the document itself scrolls, so a drawer or sheet would otherwise
// drag the page along with it.
export function useScrollLock(active: boolean) {
  useEffect(() => {
    if (!active) {
      return;
    }
    locks++;
    document.documentElement.classList.add("scroll-locked");
    return () => {
      locks--;
      if (locks === 0) {
        document.documentElement.classList.remove("scroll-locked");
      }
    };
  }, [active]);
}
