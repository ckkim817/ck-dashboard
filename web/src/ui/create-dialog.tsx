import { Dialog } from '@base-ui/react/dialog';
import type { ReactElement } from 'react';
import { cleanTitle } from '../core/ids.ts';
import type { Event, State } from '../state/page.ts';
import { Button } from './button.tsx';
import { Field } from './field.tsx';
import { WriteStatus } from './write-status.tsx';

const WORDS = {
  issue: { title: '새 이슈', submit: '이슈 만들기' },
  roadmap: { title: '새 로드맵', submit: '로드맵 만들기' },
} as const;

/** The form for a new issue or a new roadmap. It covers the page, so what happens to its write is said in here. */
export function CreateDialog({ state, send }: { readonly state: State; readonly send: (event: Event) => void }): ReactElement {
  const { form, inputs, write, notice } = state;
  return (
    <Dialog.Root
      open={form.at !== 'closed'}
      onOpenChange={(isOpen) => {
        if (!isOpen) send({ type: 'formClosed' });
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 bg-black/40" />
        <Dialog.Popup className="fixed top-24 left-1/2 w-96 max-w-full -translate-x-1/2 rounded border border-line bg-card p-4 text-ink">
          {form.at !== 'closed' && (
            <form
              className="grid gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                send({ type: 'formSubmitted' });
              }}
            >
              <Dialog.Title className="font-semibold">{WORDS[form.at].title}</Dialog.Title>
              {form.at === 'issue' && <p>만들 곳: {form.parent}</p>}
              <Field label="제목" value={inputs[form.at]} onText={(title) => send({ type: 'titleTyped', title })} />
              <div className="flex gap-2">
                <Button look="main" label={WORDS[form.at].submit} isOff={write.at !== 'idle' || cleanTitle(inputs[form.at]) === ''} />
                <Button label="취소" onPress={() => send({ type: 'formClosed' })} />
              </div>
              <WriteStatus write={write} notice={notice} send={send} />
            </form>
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
