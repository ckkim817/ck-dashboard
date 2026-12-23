// The sample roadmap behind GET /api/demo. Everything here is invented. It goes through the same
// assembleSnapshot() as live data, so its shape cannot drift from Snapshot v1.

import { buildIssueBody, buildRoadmapBody } from '../lib/roadmap-meta.mjs';
import { assembleSnapshot } from '../lib/sync.mjs';

const uuid = (number) => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;

const STATES = {
  backlog: { id: uuid(910), name: 'Backlog', type: 'backlog', color: '#bec2c8', position: 0 },
  todo: { id: uuid(911), name: 'Todo', type: 'unstarted', color: '#e2e2e2', position: 1 },
  progress: { id: uuid(912), name: 'In Progress', type: 'started', color: '#f2c94c', position: 2 },
  done: { id: uuid(913), name: 'Done', type: 'completed', color: '#5e6ad2', position: 3 },
  canceled: { id: uuid(914), name: 'Canceled', type: 'canceled', color: '#95a2b3', position: 4 },
};
const PEOPLE = {
  haru: { id: uuid(950), displayName: 'Haru Demo', avatarUrl: null },
  sol: { id: uuid(951), displayName: 'Sol Sample', avatarUrl: null },
};
const TEAM = { id: uuid(901), key: 'DEMO', name: 'Demo Team' };
const LANES = ['대출 코어', 'API 서버', '웹 화면', '검증/마무리'];
const [CORE, API, WEB, CHECK] = LANES;

const ROADMAP = {
  key: 'DEMO-1',
  title: '동네 도서관 대출 서비스',
  state: STATES.progress,
  description: buildRoadmapBody({
    overview: '종이 장부로 하던 대출, 반납, 예약을 작은 웹 서비스로 옮긴다.',
    lanes: LANES,
    meta: { repo: 'demo-library', summary: '대출 규칙, API, 화면을 나눠 만들고 마지막에 전체 흐름을 검증한다' },
  }),
};

// `checked` is the number of acceptance criteria that are already met.
const ISSUES = [
  {
    key: 'DEMO-2', title: '대출 규칙 엔진', state: STATES.done, assignee: PEOPLE.haru, checked: 3,
    meta: { lane: CORE, code: 'H1', complexity: 'high', domain: 'backend', summary: '대출 기간과 권수 제한을 순수 함수로 계산한다' },
    criteria: ['회원 등급마다 대출 권수가 다르다', '휴관일이 반납일이면 다음 개관일로 미룬다', '예약된 책은 연장할 수 없다'],
  },
  {
    key: 'DEMO-3', title: '회원 등급 모델', state: STATES.done, assignee: PEOPLE.sol, checked: 2,
    meta: { lane: CORE, code: 'H2', complexity: 'medium', domain: 'backend', summary: '일반, 어린이, 단체 회원의 권한을 정의한다' },
    criteria: ['등급은 세 가지다', '등급 변경 이력이 남는다'],
  },
  {
    key: 'DEMO-4', title: '연체료 계산', state: STATES.progress, assignee: PEOPLE.haru, checked: 1, blockedBy: ['DEMO-2'],
    meta: { lane: CORE, code: 'H3', phase: 'implementing', complexity: 'high', domain: 'backend', summary: '하루 단위 연체료와 상한을 계산한다' },
    criteria: ['연체 하루마다 정해진 금액이 늘어난다', '연체료는 상한을 넘지 않는다', '어린이 회원은 연체료가 없다'],
  },
  {
    key: 'DEMO-5', title: '대출/반납 API', state: STATES.progress, assignee: PEOPLE.sol, checked: 2, blockedBy: ['DEMO-2', 'DEMO-3'],
    meta: { lane: API, code: 'A1', phase: 'reviewing', complexity: 'medium', domain: 'backend', summary: '대출과 반납을 기록하는 HTTP endpoint' },
    criteria: ['권수 제한을 넘으면 거절한다', '같은 책을 두 번 빌려줄 수 없다', '반납하면 다음 예약자를 알려 준다'],
  },
  {
    key: 'DEMO-6', title: '예약 API', state: STATES.todo, blockedBy: ['DEMO-2'],
    meta: { lane: API, code: 'A2', complexity: 'medium', domain: 'backend', summary: '대출 중인 책에 순서대로 예약을 받는다' },
    criteria: ['먼저 예약한 사람이 먼저 받는다', '예약은 사흘 뒤에 풀린다'],
  },
  {
    key: 'DEMO-7', title: '반납 알림 발송', state: STATES.backlog, blockedBy: ['DEMO-5'],
    meta: { lane: API, code: 'A3', complexity: 'low', domain: 'backend', summary: '반납일 하루 전에 알림을 보낸다' },
    criteria: ['하루에 한 번만 보낸다', '수신을 거부한 회원은 제외한다'],
  },
  {
    key: 'DEMO-8', title: '도서 검색 화면', state: STATES.todo, blockedBy: ['DEMO-3'],
    meta: { lane: WEB, code: 'W1', complexity: 'low', domain: 'frontend', summary: '제목과 저자로 책을 찾는다' },
    criteria: ['검색어가 없으면 새로 들어온 책을 보여 준다', '키보드만으로 결과를 고를 수 있다'],
  },
  {
    key: 'DEMO-9', title: '내 대출 현황 화면', state: STATES.backlog, blockedBy: ['DEMO-5'],
    meta: {
      lane: WEB, code: 'W2', complexity: 'medium', domain: 'frontend', soft_deps: ['DEMO-8'],
      summary: '빌린 책과 반납일, 연체료를 한 화면에 보여 준다',
    },
    criteria: ['반납일이 가까운 책이 위에 온다', '연체된 책은 색과 글자로 함께 표시한다'],
  },
  {
    key: 'DEMO-10', title: '예약 화면', state: STATES.backlog, blockedBy: ['DEMO-6'],
    meta: { lane: WEB, code: 'W3', complexity: 'high', domain: 'frontend', summary: '예약 순서를 보고 취소할 수 있다' },
    criteria: ['내 순서가 보인다', '취소하면 다음 사람의 순서가 당겨진다'],
  },
  {
    key: 'DEMO-11', title: '전체 대출 흐름 E2E 검증', state: STATES.backlog, blockedBy: ['DEMO-7', 'DEMO-9', 'DEMO-10'],
    meta: { lane: CHECK, code: 'V1', complexity: 'medium', domain: 'fullstack', summary: '가입부터 반납까지 한 번에 확인한다' },
    criteria: ['가입, 대출, 예약, 반납이 이어서 동작한다', '실패한 단계가 보고서에 남는다'],
  },
  {
    key: 'DEMO-12', title: '접근성 점검', state: STATES.backlog, blockedBy: ['DEMO-9'], related: ['DEMO-8'],
    meta: { lane: CHECK, code: 'V2', complexity: 'low', domain: 'frontend', summary: '화면 낭독기와 키보드 사용을 점검한다' },
    criteria: ['모든 버튼에 이름이 있다', '색 대비가 기준을 넘는다'],
  },
  {
    key: 'DEMO-13', title: '모바일 앱 검토', state: STATES.backlog,
    meta: {
      lane: CHECK, code: 'L1', phase: 'proposed', complexity: 'high', domain: 'frontend', tentative: true, soft_deps: ['DEMO-11'],
      summary: '웹이 안정된 뒤 앱이 필요한지 판단한다',
    },
    criteria: ['이용 통계로 필요성을 판단한다'],
  },
];

const numberOf = (key) => Number(key.split('-')[1]);
const urlOf = (key) => `https://example.com/demo/${key}`;
const dayOf = (day) => new Date(Date.UTC(2026, 0, day, 9)).toISOString();

const toLinearIssue = ({ key, title, state, assignee = null, description }) => ({
  id: uuid(numberOf(key)),
  identifier: key,
  title,
  url: urlOf(key),
  description,
  state,
  team: TEAM,
  assignee,
  labels: [],
  project: null,
  priority: 0,
  priorityLabel: 'none',
  estimate: null,
  dueDate: null,
  branchName: `demo/${key.toLowerCase()}`,
  createdAt: dayOf(2),
  updatedAt: dayOf(2 + numberOf(key)),
});

function describe({ meta, criteria, checked = 0 }) {
  let left = checked;
  return buildIssueBody({ context: `* ${meta.summary}`, acceptanceCriteria: criteria, meta })
    .replace(/^- \[ \]/gm, (box) => (left-- > 0 ? '- [x]' : box));
}

/** Relations of one issue the way Linear shows them: both ends list the same relation. */
function relationsOf(key) {
  const links = ISSUES.flatMap((issue) => [
    ...(issue.blockedBy ?? []).map((blocker) => ({ type: 'blocks', from: blocker, to: issue.key, names: ['blocks', 'blockedBy'] })),
    ...(issue.related ?? []).map((other) => ({ type: 'related', from: issue.key, to: other, names: ['relatedTo', 'relatedTo'] })),
  ]);
  return links.filter(({ from, to }) => from === key || to === key).map(({ type, from, to, names }) => {
    const outbound = from === key;
    const other = ISSUES.find((issue) => issue.key === (outbound ? to : from));
    return {
      id: `relation-${from}-${to}`,
      type,
      direction: outbound ? 'outbound' : 'inbound',
      relationship: names[outbound ? 0 : 1],
      relatedIssue: { id: uuid(numberOf(other.key)), identifier: other.key, title: other.title, url: urlOf(other.key) },
    };
  });
}

/** Snapshot v1 with `source: "sample"`. The result is the same on every call. */
export function demoSnapshot() {
  const worktree = 'repo-demo::/workspace/demo-4-late-fees';
  return assembleSnapshot({
    source: 'sample',
    generatedAt: '2026-01-20T08:00:00.000Z',
    scope: { kind: 'parent', workspace: { id: uuid(900), name: 'demo-workspace' }, team: TEAM, parent: ROADMAP.key, project: null },
    roadmapIssue: toLinearIssue(ROADMAP),
    issues: ISSUES.map((issue) => ({ ...toLinearIssue({ ...issue, description: describe(issue) }), relations: relationsOf(issue.key) })),
    states: Object.values(STATES),
    worktrees: [{
      id: worktree, path: '/workspace/demo-4-late-fees', branch: 'refs/heads/demo/demo-4-late-fees', displayName: 'demo-4-late-fees',
      linkedLinearIssue: 'DEMO-4', isArchived: false, workspaceStatus: 'in-progress', lastActivityAt: Date.UTC(2026, 0, 20, 7, 55),
    }],
    workers: [{
      dispatchId: 'ctx_demo_1', taskId: 'task_demo_1', runId: 'run_demo', agent: 'claude/claude-opus-5-6', workspace: worktree,
      state: 'ready', outcome: 'in_progress', liveness: 'live', terminalState: 'active',
    }],
    tasks: [{ id: 'task_demo_1', title: 'DEMO-4 Stage 3: late fees', status: 'dispatched' }],
  });
}
