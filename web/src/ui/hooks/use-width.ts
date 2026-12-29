import { useCallback, useState } from 'react';

/** The inner width of a box in whole CSS pixels, and the ref for that box. 0 until the browser has measured it, and while it is hidden. */
export function useWidth(): readonly [width: number, box: (element: HTMLElement | null) => (() => void) | undefined] {
  const [width, setWidth] = useState(0);
  const box = useCallback((element: HTMLElement | null) => {
    if (element === null) return undefined;
    // Rounded down, or what is as wide as the box would be a part of a pixel too wide for it.
    const observer = new ResizeObserver(([entry]) => {
      if (entry !== undefined) setWidth(Math.floor(entry.contentRect.width));
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);
  return [width, box];
}
