// Texts that belong to a code: phases, warnings and errors. Also how times are written.
// Codes come from the server, so they are looked up in Maps and never used as property names.

export const ISSUE_KEY_RE = /^[A-Za-z][A-Za-z0-9]*-\d+$/;
export const UNASSIGNED_LANE = '미분류';
export const COMPLEXITIES = ['low', 'medium', 'high'];

/** The phases a person can choose, with the badge the server gives each of them. */
export const PHASES = new Map([
  ['proposed', '잠정'],
  ['backlog', '대기'],
  ['brainstorming', '브레인스토밍'],
  ['spec-review', 'spec 리뷰'],
  ['implementing', '구현 중'],
  ['reviewing', '리뷰/최적화'],
  ['verifying', '검증 중'],
]);

const SETTLED_BADGES = new Map([['done', '완료'], ['canceled', '취소']]); // these phases come only from the Linear state

export const defaultBadge = (phase) => PHASES.get(phase) ?? SETTLED_BADGES.get(phase) ?? phase;

export const WARNINGS = new Map([
  ['cycle_detected', '의존성이 순환합니다'],
  ['soft_cycle_ignored', '순환을 만드는 참고 의존성은 배치에서 뺐습니다'],
  ['self_dependency', '자기 자신에게 의존하는 관계는 뺐습니다'],
  ['relation_inconsistent', '관계 정보가 서로 맞지 않습니다'],
  ['relation_direction_assumed', '방향이 없는 관계를 나가는 방향으로 읽었습니다'],
  ['relations_unavailable', '의존성을 읽지 못해 착수 가능으로 보여 주지 않습니다'],
  ['relations_truncated', '관계가 너무 많아 일부만 읽었습니다'],
  ['external_dep_unresolved', '범위 밖 선행 이슈의 상태를 확인하지 못했습니다'],
  ['depends_on_tentative', '잠정 이슈를 기다리고 있습니다'],
  ['dep_canceled', '취소된 선행 이슈는 더 기다리지 않습니다'],
  ['meta_missing', 'roadmap-meta 블록이 없습니다'],
  ['meta_parse_error', 'roadmap-meta에 읽지 못한 줄이 있습니다'],
  ['meta_multiple_blocks', 'roadmap-meta 블록이 여러 개라 마지막 것만 씁니다'],
  ['invalid_soft_dep', '참고 의존성에 이슈 키가 아닌 값이 있습니다'],
  ['phase_state_mismatch', 'phase와 Linear state가 맞지 않습니다'],
  ['lane_undeclared', '로드맵에 선언되지 않은 lane입니다'],
  ['issues_truncated', '이슈가 많아 최근에 바뀐 것만 보여 줍니다'],
  ['runs_truncated', 'Orca 실행 기록이 많아 일부만 읽었습니다'],
  ['orca_unavailable', 'Orca 작업 정보를 읽지 못했습니다'],
]);

// ---------------------------------------------------------------------------------------------
// Errors. `actions` are the ways out that the page offers: retry, demo, picker.
// ---------------------------------------------------------------------------------------------

const ORCA_DOWN = {
  title: 'Orca에 연결할 수 없습니다', hint: 'Orca를 실행한 뒤 다시 시도하세요.', actions: ['retry', 'demo'],
};
const LINEAR_DOWN = {
  title: 'Orca의 Linear 연결을 확인하세요',
  hint: 'Orca 설정에서 Linear에 다시 연결할 수 있습니다.',
  actions: ['retry', 'demo'],
};
const PICK_SCOPE = { title: '볼 로드맵을 고르세요', actions: ['picker'] };
const NOT_FOUND = { title: '이슈나 로드맵을 찾을 수 없습니다', actions: ['picker'] };
const CHECK_INPUT = { title: '입력한 값을 확인하세요', actions: [] };

const ERRORS = new Map([
  ['network', {
    title: '대시보드 서버에 연결할 수 없습니다',
    hint: '터미널에서 roadmap-ctl dashboard start를 실행한 뒤 다시 시도하세요.',
    actions: ['retry'],
  }],
  ['orca_not_found', ORCA_DOWN],
  ['runtime_unavailable', ORCA_DOWN],
  ['linear_not_connected', LINEAR_DOWN],
  ['linear_auth_expired', LINEAR_DOWN],
  ['linear_off', LINEAR_DOWN],
  ['linear_rate_limited', { title: 'Linear 호출 한도를 넘었습니다', actions: [] }],
  ['scope_required', PICK_SCOPE],
  ['ambiguous_workspace', PICK_SCOPE],
  ['not_found', NOT_FOUND],
  ['linear_issue_not_found', NOT_FOUND],
  // Only writes answer with the codes below.
  ['invalid_argument', CHECK_INPUT],
  ['invalid_meta_value', CHECK_INPUT],
  ['orca_invalid_argument', CHECK_INPUT],
  ['would_create_cycle', { title: '추가하면 의존성이 순환합니다', actions: [] }],
  // The server names a command line option here, which does not exist on this page.
  ['cycle_check_incomplete', { title: '순환이 생기는지 끝까지 확인하지 못했습니다', actions: [], silent: true }],
  ['partial_failure', { title: '이슈는 만들었지만 일부 관계를 추가하지 못했습니다', actions: [] }],
  ['busy', { title: '다른 저장이 끝난 뒤에 다시 시도하세요', actions: [], silent: true }],
]);
const OTHER_ERROR = { title: '요청을 처리하지 못했습니다', actions: ['retry'] };

/** What to show for an ApiError. `detail` is the server's own text, untrusted like any other. */
export function describeError({ code, message }) {
  const { title, hint = null, actions, silent = false } = ERRORS.get(code) ?? OTHER_ERROR;
  return { title, hint, actions, detail: silent || code === 'network' ? null : `${code}: ${message}` };
}

// ---------------------------------------------------------------------------------------------
// Times and names
// ---------------------------------------------------------------------------------------------

const two = (number) => String(number).padStart(2, '0');

/** Local time of an ISO string or of milliseconds: 17:00:12. Empty for anything that is not a time. */
export function formatTime(value) {
  const date = new Date(value ?? NaN);
  return Number.isNaN(date.getTime()) ? '' : [date.getHours(), date.getMinutes(), date.getSeconds()].map(two).join(':');
}

/** Local date and time: 2026-01-19 17:00. */
export function formatDateTime(value) {
  const date = new Date(value ?? NaN);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
}

export const formatMinutes = (seconds) => `${Math.round(seconds / 60)}분`;

/** Two characters that stand for a person, because remote avatar images are not loaded. */
export function initials(name) {
  const words = String(name ?? '').trim().split(/\s+/).map((word) => [...word]);
  return (words.length > 1 ? [words[0][0], words[1][0]] : words[0].slice(0, 2)).join('').toUpperCase();
}
