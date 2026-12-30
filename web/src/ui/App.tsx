import { CSPProvider } from '@base-ui/react/csp-provider';
import type { ReactElement } from 'react';
import { draftShown, type Event, type State } from '../state/page.ts';
import { BoardView } from './board/board.tsx';
import { Button } from './button.tsx';
import { CreateDialog } from './create-dialog.tsx';
import { CardPanel } from './inspector/card-panel.tsx';
import { clockText } from './time.ts';
import { WriteStatus } from './write-status.tsx';

type Props = {
  readonly state: State;
  /** Always the same function, or every card would be drawn again. */
  readonly send: (event: Event) => void;
  /** Only `main` reads the zone. */
  readonly zone: string;
};
type Part = { readonly state: State; readonly send: Props['send'] };

function Header({ state: { place }, send, zone }: Props): ReactElement {
  const board = place.at === 'showing' ? place.board : null;
  const isSample = board?.kind === 'sample' || (place.at === 'opening' && place.scope.kind === 'sample');
  return (
    <header className="flex flex-wrap items-center gap-3">
      <h1 className="text-lg font-semibold">로드맵</h1>
      {place.at === 'showing' && (
        <p className="text-dim">
          <time dateTime={place.generatedAt}>{clockText(place.generatedAt, zone)}</time> 기준
        </p>
      )}
      {isSample ? (
        <ListButton label="실제 로드맵" send={send} />
      ) : (
        <Button label="샘플" onPress={() => send({ type: 'scopeChosen', scope: { kind: 'sample' } })} />
      )}
      {board?.kind === 'live' && board.parents.length > 0 && <Button label="새 이슈" onPress={() => send({ type: 'issueFormOpened' })} />}
      <Button label="새 로드맵" onPress={() => send({ type: 'roadmapFormOpened' })} />
      <Button label="새로고침" isOff={place.at === 'opening' || place.at === 'locating'} onPress={() => send({ type: 'refreshed' })} />
    </header>
  );
}

/** To the list of roadmaps, as if somebody had opened the page without an address. The entry of this screen in the history becomes that of the list, so it stands only where nobody wants to come back to: Back leads from the list to the real board. */
const ListButton = ({ label, send }: { readonly label: string; readonly send: Props['send'] }): ReactElement => (
  <Button label={label} onPress={() => send({ type: 'navigated', to: { scope: null, card: null } })} />
);

function Body({ state, send }: Part): ReactElement {
  const { place, write } = state;
  if (place.at === 'locating') return <p>로드맵 목록을 읽는 중입니다.</p>;
  if (place.at === 'opening') return <p>보드를 읽는 중입니다.</p>;
  if (place.at === 'failed')
    return (
      <section aria-label="읽지 못함" className="grid justify-items-start gap-2">
        <p>{place.scope === null ? '로드맵 목록을' : '보드를'} 읽지 못했습니다. 답이 없거나 알아볼 수 없는 답이 왔습니다.</p>
        <p>다시 읽어도 같으면 이 페이지를 새로고침하세요.</p>
        <Button label="다시 읽기" onPress={() => send({ type: 'refreshed' })} />
        {place.scope !== null && <ListButton label="로드맵 목록" send={send} />}
      </section>
    );
  if (place.at === 'choosing')
    return place.roadmaps.length === 0 ? (
      <p>로드맵이 없습니다.</p>
    ) : (
      <ul aria-label="로드맵 목록" className="grid justify-items-start gap-2">
        {place.roadmaps.map(({ workspace, key, title }) => (
          <li key={`${workspace}/${key}`}>
            <Button
              label={`${key} ${title}`}
              onPress={() => send({ type: 'scopeChosen', scope: { kind: 'parent', id: key, workspace } })}
            />
          </li>
        ))}
      </ul>
    );
  const { board, open } = place;
  const card = board.cards.find(({ key }) => key === open);
  return (
    <div className="flex min-h-80 flex-1 gap-4">
      <BoardView board={board} open={open} send={send} />
      {card !== undefined && (
        <CardPanel card={card} draft={draftShown(state)} isSample={board.kind === 'sample'} isBusy={write.at !== 'idle'} send={send} />
      )}
    </div>
  );
}

export function App({ state, send, zone }: Props): ReactElement {
  return (
    <CSPProvider disableStyleElements>
      <main className="flex h-dvh flex-col gap-3 overflow-auto bg-page p-4 text-ink" data-place={state.place.at}>
        <Header state={state} send={send} zone={zone} />
        <div className="min-h-6">{state.form.at === 'closed' && <WriteStatus write={state.write} notice={state.notice} send={send} />}</div>
        <Body state={state} send={send} />
        <CreateDialog state={state} send={send} />
      </main>
    </CSPProvider>
  );
}
