import type { ReactElement } from 'react';
import type { Event, Notice, Write } from '../state/page.ts';
import { Button } from './button.tsx';
import { noticeText, progressText, questionText } from './words.ts';

/** How the last write went, and the question when nobody knows. Offered is only what does something: what the look has found decides. */
export function WriteStatus({
  write,
  notice,
  send,
}: {
  readonly write: Write;
  readonly notice: Notice | null;
  readonly send: (event: Event) => void;
}): ReactElement {
  return (
    <div className="grid gap-2">
      <p role="status">{notice === null ? progressText(write) : noticeText(notice)}</p>
      {write.at === 'unsure' && (
        <section aria-label="확인할 것" className="flex flex-wrap items-center gap-2 rounded border border-line p-3">
          <p>{questionText(write)}</p>
          {write.found === null || write.found === 'gone' ? (
            <Button label="다시 확인" onPress={() => send({ type: 'checkedAgain' })} />
          ) : write.found.length === 0 ? (
            <Button label="그래도 다시 만들기" onPress={() => send({ type: 'createdAnyway' })} />
          ) : (
            write.found.map((ref) => (
              <Button key={`${ref.workspace}/${ref.key}`} label={`${ref.key} 열기`} onPress={() => send({ type: 'foundOpened', ref })} />
            ))
          )}
          <Button label="닫기" onPress={() => send({ type: 'unsureDismissed' })} />
        </section>
      )}
    </div>
  );
}
