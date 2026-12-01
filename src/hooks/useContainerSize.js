import { useState, useRef, useEffect, useLayoutEffect } from 'react';

// useLayoutEffect warns under server rendering; there is nothing to measure there anyway.
const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

/**
 * The element's content box (padding and border excluded), the size a ResizeObserver's `contentRect` reports.
 * Exported for tests.
 */
export function measureContentBox(node) {
  const style = typeof getComputedStyle === 'function' ? getComputedStyle(node) : null;
  const px = (value) => {
    const n = parseFloat(value);
    return Number.isFinite(n) ? n : 0;
  };
  const padX = style ? px(style.paddingLeft) + px(style.paddingRight) : 0;
  const padY = style ? px(style.paddingTop) + px(style.paddingBottom) : 0;
  return {
    width: Math.max(0, (node.clientWidth || 0) - padX),
    height: Math.max(0, (node.clientHeight || 0) - padY),
  };
}

const sameSize = (a, b) => a.width === b.width && a.height === b.height;

export default function useContainerSize() {
  const containerRef = useRef(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  useIsomorphicLayoutEffect(() => {
    const node = containerRef.current;
    if (!node) return undefined;

    const update = (next) => setSize((prev) => (sameSize(prev, next) ? prev : next));

    // Measure once before the first paint. The ResizeObserver below only reports on a rendering frame, and some
    // environments never give it one in time: a headless Chrome screenshot (virtual time), a print, a page that
    // starts hidden. Without this the chart would draw at width 0 until the observer fired.
    update(measureContentBox(node));

    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      update({ width, height });
    });

    observer.observe(node);

    return () => observer.disconnect();
  }, []);

  return [containerRef, size];
}
