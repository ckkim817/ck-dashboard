// What the page says about a write. Only what is known: when nobody knows whether something was saved, the text says that.
import { assertNever } from '../core/ids.ts';
import type { Notice, Write } from '../state/page.ts';

const WHAT = { meta: '요약을', issue: '이슈를', roadmap: '로드맵을' } as const;
const DONE = { meta: '저장', issue: '만들기', roadmap: '만들기' } as const;

export function noticeText(notice: Notice): string {
  if (notice.say === 'parentGone') return `고른 로드맵이 없어져서 창을 닫았습니다: ${notice.parent}. 입력한 제목은 남아 있습니다.`;
  const { say, about, created, missing } = notice;
  const key = about.kind === 'meta' ? about.key : created;
  const where = key === null ? '' : `: ${key}`;
  switch (say) {
    case 'saved':
      return `${WHAT[about.kind]} 저장했습니다${where}.`;
    case 'created':
      return `${WHAT[about.kind]} 만들었습니다${where}.`;
    case 'partly':
      return `${WHAT[about.kind]} 만들었습니다${where}. 넣지 못한 관계가 있습니다: ${missing.join(', ')}.`;
    case 'refused':
      return `서버가 거절했습니다. 바뀐 것이 없습니다${where}.`;
    case 'unchanged':
      return `다시 읽어 보니 저장되지 않았습니다${where}. 입력한 글은 남아 있습니다.`;
    case 'unknown':
      return `저장됐는지 알 수 없습니다${where}. 다시 저장해도 괜찮습니다.`;
    default:
      return assertNever(say);
  }
}

/** What a write is doing now. A question is no progress, see `questionText`. */
export function progressText(write: Write): string {
  switch (write.at) {
    case 'idle':
    case 'unsure':
      return '';
    case 'sending':
      return `${DONE[write.command.kind]} 요청을 보냈습니다. 답을 기다리는 중입니다.`;
    case 'checking':
      return `${DONE[write.command.kind]} 결과를 서버에서 다시 읽는 중입니다.`;
    default:
      return assertNever(write);
  }
}

/** What the last look has found. It speaks of that moment only, because the server may still make it. */
export function questionText({ command, found }: Extract<Write, { readonly at: 'unsure' }>): string {
  const asked = `${WHAT[command.kind]} 만들었는지 알 수 없습니다: ${command.title}.`;
  if (found === null) return `${asked} 다시 읽지도 못했습니다.`;
  if (found === 'gone') return `${asked} 고른 로드맵은 지워졌습니다.`;
  if (found.length === 0) return `${asked} 지금 다시 읽어 보니 없습니다.`;
  // Without the list from before nobody can say that it is new.
  return `${asked} 제목이 같은 ${command.known === null ? '' : '새 '}항목이 있습니다.`;
}
