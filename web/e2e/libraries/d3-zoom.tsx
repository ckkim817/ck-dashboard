// A board that a person moves by hand: the camera of d3-zoom moves one layer, and a button moves the camera with d3-transition.
import { select } from 'd3-selection';
import 'd3-transition';
import { zoom, zoomIdentity, zoomTransform, type D3ZoomEvent } from 'd3-zoom';
import { useEffect, useRef, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';

const CARDS = Array.from({ length: 24 }, (_, i) => ({ key: `DEMO-${i + 1}`, x: (i % 6) * 280, y: Math.floor(i / 6) * 160 }));

function Page(): ReactElement {
  const board = useRef<HTMLElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const home = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const element = board.current;
    if (element === null) return;
    const camera = zoom<HTMLElement, unknown>()
      .scaleExtent([0.5, 2])
      .on('zoom', ({ transform }: D3ZoomEvent<HTMLElement, unknown>) => {
        if (layer.current !== null) layer.current.style.transform = `translate(${transform.x}px, ${transform.y}px) scale(${transform.k})`;
      });
    const target = select(element).call(camera).call(camera.transform, zoomIdentity);
    home.current?.addEventListener('click', () => {
      target.transition().duration(200).call(camera.transform, zoomIdentity);
    });
    // The keyboard also gets to cards that the camera does not show. The board does not scroll, so the camera has to go there.
    element.addEventListener('focusin', ({ target: card }) => {
      if (!(card instanceof Element)) return;
      const [frame, box] = [element.getBoundingClientRect(), card.getBoundingClientRect()];
      const [left, top] = [box.left - frame.left - 8, box.top - frame.top - 8];
      const [right, bottom] = [frame.right - box.right - 8, frame.bottom - box.bottom - 8];
      const { k } = zoomTransform(element);
      const x = left < 0 ? -left : Math.min(right, 0);
      const y = top < 0 ? -top : Math.min(bottom, 0);
      if (x !== 0 || y !== 0) target.call(camera.translateBy, x / k, y / k);
    });
  }, []);
  return (
    <main className="flex h-dvh flex-col gap-3 bg-page p-4 text-ink">
      <header>
        <button ref={home} type="button" className="rounded border border-line bg-card px-3 py-1">
          처음 위치
        </button>
      </header>
      <section ref={board} aria-label="보드" className="relative flex-1 touch-none overflow-clip">
        <div ref={layer} className="absolute top-0 left-0 origin-top-left">
          {CARDS.map(({ key, x, y }) => (
            <button
              key={key}
              type="button"
              className="absolute h-28 w-56 rounded border border-line bg-card p-3 text-left"
              style={{ left: x, top: y }}
            >
              {key} 카드
            </button>
          ))}
        </div>
      </section>
    </main>
  );
}
const element = document.getElementById('app');
if (element !== null) createRoot(element).render(<Page />);
