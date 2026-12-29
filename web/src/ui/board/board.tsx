import { memo, useMemo, type ReactElement } from 'react';
import { routeEdges } from '../../core/edges.ts';
import type { IssueKey } from '../../core/ids.ts';
import { layoutBoard, METRICS, type Grid, type Layout } from '../../core/layout.ts';
import type { Board, Card, Event } from '../../state/page.ts';
import { useWidth } from '../hooks/use-width.ts';

type Send = (event: Event) => void;

/** `x` and `y` and no object with both: a board that is read again has new objects for the same places, and this card would be drawn again. */
const CardView = memo(function CardView({
  card,
  x,
  y,
  isOpen,
  send,
}: {
  readonly card: Card;
  readonly x: number;
  readonly y: number;
  readonly isOpen: boolean;
  readonly send: Send;
}): ReactElement {
  return (
    <button
      type="button"
      className="absolute flex flex-col gap-1 overflow-hidden rounded border border-line bg-card p-3 text-left aria-pressed:border-accent aria-pressed:inset-ring-2 aria-pressed:inset-ring-accent"
      style={{ left: x, top: y, width: METRICS.cardW, height: METRICS.cardH }}
      aria-pressed={isOpen}
      onClick={() => send(isOpen ? { type: 'cardClosed' } : { type: 'cardOpened', key: card.key })}
    >
      <span className="font-mono text-xs text-dim">{card.key}</span>
      <span className="line-clamp-4 wrap-anywhere">{card.title}</span>
    </button>
  );
});

const Edges = memo(function Edges({ layout, edges }: { readonly layout: Layout; readonly edges: Grid['edges'] }): ReactElement {
  return (
    <svg className="absolute inset-0 text-line" width={layout.width} height={layout.height} aria-hidden="true">
      {routeEdges(layout, edges).map(({ id, edge, d, head, dot }) => (
        <g key={id}>
          <path d={d} fill="none" stroke="currentColor" strokeDasharray={edge.kind === 'soft' ? '4 4' : undefined} />
          {head !== null && <path d={head} fill="currentColor" />}
          {dot !== null && <circle cx={dot[0]} cy={dot[1]} r="2.5" fill="currentColor" />}
        </g>
      ))}
    </svg>
  );
});

export function BoardView({
  board,
  open,
  send,
}: {
  readonly board: Board;
  readonly open: IssueKey | null;
  readonly send: Send;
}): ReactElement {
  const [width, box] = useWidth();
  const layout = useMemo(() => layoutBoard(board.grid, width), [board.grid, width]);
  return (
    <section ref={box} aria-label="보드" className="relative min-w-0 flex-1 overflow-auto">
      {board.cards.length === 0 && <p>이슈가 없습니다.</p>}
      {width > 0 && (
        <div className="relative" style={{ width: layout.width, height: layout.height }}>
          <Edges layout={layout} edges={board.grid.edges} />
          {board.cards.map((card) => {
            const at = layout.cards.get(card.key);
            return at && <CardView key={card.key} card={card} x={at.x} y={at.y} isOpen={open === card.key} send={send} />;
          })}
        </div>
      )}
    </section>
  );
}
