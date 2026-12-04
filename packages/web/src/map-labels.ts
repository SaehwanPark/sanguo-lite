import { useLayoutEffect, useRef } from "preact/hooks";

export function useMapLabels(viewBox: string) {
  const ref = useRef<SVGSVGElement>(null);
  useLayoutEffect(() => {
    const svg = ref.current;
    if (svg === null) return;
    const measure = () => {
      const scale = svg.getScreenCTM()?.a ?? 0;
      if (scale <= 0) return;
      svg.style.setProperty("--map-label-min", `${11 / scale}px`);
      svg.dataset.compactLabels = String(scale < 0.75);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(svg);
    return () => observer.disconnect();
  }, [viewBox]);
  return ref;
}
