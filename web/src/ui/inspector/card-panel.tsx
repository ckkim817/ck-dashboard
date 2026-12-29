import type { ReactElement } from 'react';
import type { Card, Event } from '../../state/page.ts';
import { Button } from '../button.tsx';
import { Field } from '../field.tsx';

/** The open card, beside the board and never on top of it. `draft` is the text that is not saved yet. */
export function CardPanel({
  card,
  draft,
  isSample,
  isBusy,
  send,
}: {
  readonly card: Card;
  readonly draft: string | null;
  readonly isSample: boolean;
  readonly isBusy: boolean;
  readonly send: (event: Event) => void;
}): ReactElement {
  return (
    <aside
      aria-label="카드"
      className="grid w-80 max-w-1/2 shrink-0 content-start gap-3 overflow-auto rounded border border-line bg-card p-4"
    >
      <p className="font-mono text-xs text-dim">{card.key}</p>
      <h2 className="font-semibold wrap-anywhere">{card.title}</h2>
      {isSample ? (
        <p className="wrap-anywhere">{card.meta}</p>
      ) : (
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            send({ type: 'metaSaved' });
          }}
        >
          <Field label="요약" value={draft ?? card.meta} onText={(text) => send({ type: 'metaTyped', text })} />
          <Button look="main" label="저장" isOff={draft === null || isBusy} />
        </form>
      )}
      <Button label="카드 닫기" onPress={() => send({ type: 'cardClosed' })} />
    </aside>
  );
}
