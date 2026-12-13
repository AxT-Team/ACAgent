import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

const GAP = 8;
const PAD = 6;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, hi));

const tipOf = (n: EventTarget | null) =>
  n instanceof Element ? (n.closest("[data-tip]") as HTMLElement | null) : null;

// One floating tooltip for every [data-tip] element. It is fixed in <body>, so
// scroll containers and overflow: hidden never clip it, and it stays inside
// the viewport. data-tip-side="right" | "bottom" picks the preferred side.
export function TipLayer() {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const [text, setText] = useState("");
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cur: HTMLElement | null = null;
    const show = (el: HTMLElement | null) => {
      if (el === cur) return;
      cur = el;
      setTarget(el);
      setText(el?.dataset.tip ?? "");
    };
    const hide = () => show(null);
    // a tap on a touch screen should not leave a tip behind
    const over = (e: PointerEvent) => show(e.pointerType === "touch" ? null : tipOf(e.target));
    const focus = (e: FocusEvent) => {
      const el = tipOf(e.target);
      if (el && el.matches(":focus-visible")) show(el);
    };
    // the hovered element can change its tip or leave the page
    const watch = new MutationObserver(() => {
      if (!cur) return;
      if (!cur.isConnected || !cur.dataset.tip) hide();
      else setText(cur.dataset.tip);
    });
    watch.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-tip"] });
    document.addEventListener("pointerover", over);
    document.addEventListener("focusin", focus);
    document.addEventListener("focusout", hide);
    document.addEventListener("pointerdown", hide);
    document.documentElement.addEventListener("pointerleave", hide);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("blur", hide);
    return () => {
      watch.disconnect();
      document.removeEventListener("pointerover", over);
      document.removeEventListener("focusin", focus);
      document.removeEventListener("focusout", hide);
      document.removeEventListener("pointerdown", hide);
      document.documentElement.removeEventListener("pointerleave", hide);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("blur", hide);
    };
  }, []);

  useLayoutEffect(() => {
    const tip = ref.current;
    if (!target || !tip) return;
    const r = target.getBoundingClientRect();
    const w = tip.offsetWidth;
    const h = tip.offsetHeight;
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    let side = target.dataset.tipSide ?? "top";
    if (side === "right" && r.right + GAP + w > vw - PAD) side = "top";
    if (side === "top" && r.top - GAP - h < PAD) side = "bottom";
    if (side === "bottom" && r.bottom + GAP + h > vh - PAD && r.top - GAP - h >= PAD) side = "top";
    let x = r.left + r.width / 2 - w / 2;
    let y = side === "top" ? r.top - GAP - h : r.bottom + GAP;
    if (side === "right") {
      x = r.right + GAP + 2;
      y = r.top + r.height / 2 - h / 2;
    }
    x = clamp(x, PAD, vw - PAD - w);
    y = clamp(y, PAD, vh - PAD - h);
    tip.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }, [target, text]);

  if (!target || !text) return null;
  return createPortal(
    <div ref={ref} className="tip-layer" role="tooltip">
      {text}
    </div>,
    document.body,
  );
}
