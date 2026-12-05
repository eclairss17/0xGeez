import { useEffect, useRef, useState } from "react";

/** Animate a number from 0 to `target` once the element is on screen. Respects reduced-motion. */
export function useCountUp(target: number, durationMs = 1400, start = true): [number, (el: HTMLElement | null) => void] {
  const [value, setValue] = useState(0);
  const [seen, setSeen] = useState(false);
  const raf = useRef(0);

  const ref = (el: HTMLElement | null) => {
    if (!el || seen) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setSeen(true);
          io.disconnect();
        }
      },
      { threshold: 0.3 },
    );
    io.observe(el);
  };

  useEffect(() => {
    if (!start || !seen) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      setValue(target);
      return;
    }
    const t0 = performance.now();
    const tick = (t: number) => {
      const p = Math.min(1, (t - t0) / durationMs);
      const eased = 1 - Math.pow(1 - p, 3);
      setValue(target * eased);
      if (p < 1) raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf.current);
  }, [target, durationMs, start, seen]);

  return [value, ref];
}
