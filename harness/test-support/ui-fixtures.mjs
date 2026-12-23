// Invented roadmaps for the dashboard tests and for ui-preview.mjs. `buildDemo` writes them in the
// shapes Orca returns and `snapshotOf` reads them through the real engine, so they cannot drift from
// Snapshot v1.

import { buildIssueBody, buildRoadmapBody } from '../lib/roadmap-meta.mjs';
import { fetchRoadmapSnapshot } from '../lib/sync.mjs';
import { createFakeOrca, loadDemo, now, relate, seededRandom } from './demo.mjs';

export const ROADMAP = 'DEMO-1';

const { teams, states, repos, bots } = loadDemo();
const TEAM = teams[0];
const PEOPLE = {
  haru: { id: 'person-haru', displayName: 'Haru Demo', avatarUrl: 'https://example.com/haru.png' },
  sol: { id: 'person-sol', displayName: 'Sol Sample', avatarUrl: null },
};
const LABELS = { core: { id: 'label-core', name: 'core', color: '#4ea7fc' }, ui: { id: 'label-ui', name: 'ui', color: '#bb87fc' } };

const numberOf = (key) => Number(key.split('-')[1]);
const dayOf = (day) => new Date(Date.UTC(2026, 0, day, 9)).toISOString();

function toLinearIssue({ key, title, state = 'Todo', description = '', who, labels = [], priority = 0, dueDate = null, estimate = null }) {
  const { id, name, type, color } = states.find((entry) => entry.name === state);
  return {
    id: `issue-${key}`,
    identifier: key,
    title,
    url: `https://linear.app/demo/issue/${key}`,
    description,
    state: { id, name, type, color },
    team: { id: TEAM.id, key: TEAM.key, name: TEAM.name },
    project: null,
    assignee: PEOPLE[who] ?? null,
    labels: labels.map((label) => LABELS[label]),
    priority,
    priorityLabel: ['none', 'urgent', 'high', 'medium', 'low'][priority],
    estimate,
    dueDate,
    branchName: `dev/${key.toLowerCase()}`,
    createdAt: dayOf(2),
    updatedAt: dayOf(2 + (numberOf(key) % 17)),
  };
}

/** `ac` is [number of criteria, how many are checked]. Everything else in `issue` is optional metadata. */
function describe({ ac: [total, checked] = [3, 0], soft, tentative, ...issue }) {
  const { lane, code, phase, badge, complexity = 'medium', domain = 'backend', summary } = issue;
  let left = checked;
  return buildIssueBody({
    context: `* ${summary ?? issue.title}`,
    acceptanceCriteria: Array.from({ length: total }, (_, index) => `${issue.title}의 기준 ${index + 1}`),
    meta: { lane, code, phase, badge, complexity, domain, tentative: tentative || undefined, soft_deps: soft, summary },
  }).replace(/^- \[ \]/gm, (box) => (left-- > 0 ? '- [x]' : box));
}

/** Worktree, worker and task of an issue that somebody works on right now. */
function sessionOf(key, index) {
  const name = `${key.toLowerCase()}-work`;
  const worktree = `repo-demo::/workspace/${name}`;
  return {
    worktree: {
      id: worktree, repoId: 'repo-demo', path: `/workspace/${name}`, branch: `refs/heads/dev/${name}`, displayName: name,
      linkedLinearIssue: null, isArchived: false, workspaceStatus: 'in-progress', lastActivityAt: Date.UTC(2026, 0, 20, 7, 50 + index),
    },
    worker: {
      dispatchId: `ctx_${key}`, taskId: `task_${key}`, state: 'ready', liveness: 'live', terminalState: 'active', workspace: worktree,
      outcome: 'in_progress', agent: 'claude/claude-opus-5-6',
    },
    task: { id: `task_${key}`, status: 'dispatched', title: `${key} Stage 3: implementation`, dispatchId: `ctx_${key}` },
  };
}

/**
 * Data for `createFakeOrca`: the roadmap DEMO-1 with `issues` below it.
 * `links` holds [key, 'blocks' | 'related', key], `outside` issues that are not part of the roadmap,
 * `live` the keys of issues that a worker runs on.
 */
export function buildDemo({
  title = '도서관 대출 시스템 v2', lanes = [], issues = [], links = [], outside = [], live = [], comments = {}, attachments = {},
}) {
  const sessions = live.map(sessionOf);
  const roadmap = toLinearIssue({
    key: ROADMAP, title, state: 'In Progress',
    description: buildRoadmapBody({ lanes, meta: { repo: 'demo-library', summary: '규칙 엔진, API, 화면을 단계별로 다시 만든다' } }),
  });
  const demo = {
    teams,
    states,
    projects: [],
    issues: [
      roadmap,
      ...issues.map((issue) => toLinearIssue({ ...issue, description: issue.description ?? describe(issue) })),
      ...outside.map((issue) => toLinearIssue(issue)),
    ],
    children: { [ROADMAP]: issues.map(({ key }) => key) },
    relations: {},
    comments,
    attachments,
    truncatedRelations: issues.filter((issue) => issue.unknown).map(({ key }) => key),
    worktrees: sessions.map(({ worktree }) => worktree),
    runs: [{ id: 'run_demo', objective: 'Execute the roadmap' }],
    workers: { run_demo: sessions.map(({ worker }) => worker) },
    tasks: { run_demo: sessions.map(({ task }) => task) },
    repos,
    bots,
  };
  for (const [key, kind, other] of links) relate(demo, key, kind, other);
  return structuredClone(demo); // tests change it, and people and labels are shared above
}

/** Snapshot v1 of the roadmap, read the way the server reads it. */
export const snapshotOf = (demo, options = {}) => fetchRoadmapSnapshot({ orca: createFakeOrca(demo), parent: ROADMAP, now, ...options });

// ---------------------------------------------------------------------------------------------
// Roadmaps
// ---------------------------------------------------------------------------------------------

const LANES = ['인프라', '대출 코어', 'API 서버', '웹 화면', '검증 및 마무리'];
const [INFRA, CORE, API, WEB, CHECK] = LANES;
const blocks = (from, ...followers) => followers.map((to) => [`DEMO-${from}`, 'blocks', `DEMO-${to}`]);

/** Every look a card and a line can have, apart from cycles. */
export const richDemo = () => buildDemo({
  lanes: LANES,
  live: ['DEMO-7', 'DEMO-9'],
  outside: [{ key: 'DEMO-90', title: '사내 인증 서버 교체', state: 'In Progress' }],
  issues: [
    {
      key: 'DEMO-2', code: 'I0', lane: INFRA, state: 'Done', title: '인프라 코드 정리', ac: [6, 6], who: 'haru',
      summary: '기존 리소스 9개를 코드로 옮기고 변경 0건으로 편입한다.',
    },
    {
      key: 'DEMO-3', code: 'F1', lane: INFRA, state: 'Done', title: '계정 기본 보안 적용', ac: [5, 5], who: 'sol',
      summary: '조직 추적과 정책을 확인하고 실행 스택을 준비한다. 운영 계정부터 적용한다.',
    },
    {
      key: 'DEMO-4', code: 'F5', lane: INFRA, state: 'In Progress', phase: 'spec-review', title: '배포와 비밀값 편입', ac: [8, 2], who: 'haru',
      summary: '서명 키는 시작할 때 메모리로만 읽는다. 배포는 중앙에서 지휘한다.',
    },
    {
      key: 'DEMO-5', code: 'H1', lane: CORE, state: 'Done', title: '대출 규칙 엔진', ac: [7, 7], complexity: 'high', labels: ['core'],
      summary: '흩어진 대출/연체 규칙을 순수 함수 엔진 하나로 모은다.',
    },
    {
      key: 'DEMO-6', code: 'H2', lane: CORE, state: 'In Progress', phase: 'reviewing', badge: 'PR 1 반영', title: '반납 알림 예약 작업',
      ac: [5, 4], complexity: 'low', who: 'sol', summary: '반납 예정일 알림을 보내는 예약 작업을 만든다.',
    },
    {
      key: 'DEMO-7', code: 'H3', lane: CORE, state: 'In Progress', phase: 'implementing', title: '연체료 계산과 정산 배치', ac: [9, 3],
      complexity: 'high', labels: ['core'], who: 'haru', priority: 2, estimate: 5, dueDate: '2026-02-06',
      summary: '하루 단위로 연체료를 계산하고 월말에 정산한다. 휴관일은 다음 개관일로 미룬다.',
    },
    {
      key: 'DEMO-8', code: 'H4', lane: API, phase: 'backlog', title: '대출 API 서버', ac: [6, 0],
      summary: '대출, 반납, 연장 요청을 받는 HTTP API를 만든다.',
    },
    {
      key: 'DEMO-9', code: 'H5', lane: API, state: 'In Progress', phase: 'brainstorming', title: '회원 인증 연동', ac: [3, 0],
      summary: '사내 인증 서버가 바뀌면 토큰 검증 방식을 맞춘다.',
    },
    {
      key: 'DEMO-10', code: 'H6', lane: WEB, phase: 'backlog', title: '대출 현황 화면', ac: [6, 0], domain: 'frontend', labels: ['ui'],
      summary: '회원이 대출 현황을 보고 연장하는 화면을 만든다.',
    },
    {
      key: 'DEMO-11', code: 'H7', lane: WEB, phase: 'brainstorming', ac: [12, 0], domain: 'frontend', labels: ['ui'],
      title: '사서용 관리 화면과 일괄 처리 도구 그리고 아주 긴 제목이 두 줄을 넘길 때',
      summary: '사서가 연체 목록을 보고 한 번에 처리하는 화면이다. 요약도 길어서 두 줄을 넘기면 말줄임으로 잘리고 전체는 카드를 눌러서 본다.',
    },
    {
      key: 'DEMO-12', code: 'H8', lane: CHECK, phase: 'backlog', title: '전체 흐름 통합 검증', ac: [4, 0], domain: 'fullstack',
      summary: '대출부터 반납까지 전체 흐름을 실제 화면으로 확인한다.',
    },
    {
      key: 'DEMO-13', code: 'H9', lane: CHECK, state: 'Canceled', title: '종이 대장 병행 운영', ac: [2, 0],
      summary: '병행 운영은 하지 않기로 했다.',
    },
    {
      key: 'DEMO-14', code: 'L1', lane: INFRA, phase: 'proposed', tentative: true, title: '두 번째 지역에 배포', ac: [2, 0], soft: ['DEMO-4'],
      summary: '이용자가 늘면 검토한다.',
    },
    {
      key: 'DEMO-15', code: 'L2', lane: API, phase: 'proposed', tentative: true, title: '도서 추천 실험', ac: [2, 0], soft: ['DEMO-12'],
      summary: '대출 기록으로 책을 추천하는 기능을 검토한다.',
    },
    {
      key: 'DEMO-16', code: 'L3', lane: API, phase: 'proposed', tentative: true, title: '외부 도서관과 상호 대차', ac: [2, 0], soft: ['DEMO-15'],
      summary: '다른 도서관의 책을 빌려 온다.',
    },
  ],
  links: [
    ...blocks(2, 3, 12), ...blocks(3, 4, 9), ...blocks(4, 12), ...blocks(5, 6, 7, 8, 10), ...blocks(6, 12), ...blocks(7, 11),
    ...blocks(8, 11), ...blocks(9, 8), ...blocks(10, 12), ...blocks(11, 12), ...blocks(13, 12), ...blocks(90, 9),
    ['DEMO-6', 'related', 'DEMO-10'],
  ],
  comments: {
    'DEMO-7': [
      { id: 'comment-1', body: '휴관일 규칙은 지점마다 다를 수 있어요.', createdAt: '2026-01-12T10:00:00.000Z', parentId: null, user: PEOPLE.haru },
      { id: 'comment-2', body: '지점 설정에서 읽도록 바꿨습니다.', createdAt: '2026-01-13T10:00:00.000Z', parentId: 'comment-1', user: PEOPLE.sol },
    ],
  },
  attachments: { 'DEMO-7': [{ id: 'attachment-1', title: '연체료 표', url: 'https://example.com/fees' }] },
});

/** A dependency cycle of three issues and one issue whose relations are cut off. */
export const cycleDemo = () => buildDemo({
  lanes: [CORE, API, WEB],
  issues: [
    { key: 'DEMO-2', code: 'H1', lane: CORE, state: 'Done', title: '대출 규칙 엔진', summary: '규칙을 모은다.', ac: [3, 3] },
    { key: 'DEMO-3', code: 'H2', lane: CORE, title: '정산 배치', summary: '월말에 정산한다.' },
    { key: 'DEMO-4', code: 'H3', lane: API, title: '대출 API', summary: 'API를 만든다.' },
    { key: 'DEMO-5', code: 'H4', lane: WEB, title: '현황 화면', summary: '화면을 만든다.' },
    { key: 'DEMO-6', code: 'H5', lane: WEB, title: '관리 화면', summary: '연체 목록을 관리한다.', unknown: true },
    { key: 'DEMO-7', code: 'H6', lane: API, title: '도서 검색', summary: '제목과 저자로 찾는다.' },
  ],
  links: [...blocks(2, 3, 7), ...blocks(3, 4), ...blocks(4, 5), ...blocks(5, 3, 6)],
});

/** Lanes without any issue. DEMO-4 is not part of the roadmap: the fake Orca copies it for every new issue. */
export const emptyDemo = () => buildDemo({ lanes: LANES, outside: [{ key: 'DEMO-4', title: '로드맵에 없는 작업' }] });

/** A graph that is the same for the same `seed`: mostly forward links, some backward and related ones. */
export function randomDemo({ seed, count, links: linkCount, lanes: laneCount = 5 }) {
  const random = seededRandom(seed);
  const below = (limit) => Math.floor(random() * limit);
  const lanes = Array.from({ length: laneCount }, (_, index) => `레인 ${index + 1}`);
  const keyAt = (index) => `DEMO-${index + 2}`;
  const issues = Array.from({ length: count }, (_, index) => ({
    key: keyAt(index),
    code: `H${index}`,
    lane: lanes[below(laneCount)],
    state: ['Done', 'In Progress', 'Todo', 'Todo', 'Backlog', 'Canceled'][below(6)],
    title: `작업 ${index}`,
    summary: `작업 ${index}의 요약`,
    ac: [below(6), 0],
    tentative: random() < 0.08,
    soft: index > 3 && random() < 0.1 ? [keyAt(below(index))] : undefined,
    unknown: random() < 0.03,
  }));
  const links = [];
  for (let step = 0; step < linkCount; step += 1) {
    const from = below(count);
    const to = Math.min(count - 1, from + 1 + Math.floor(random() * random() * count * 0.4));
    if (from === to) continue;
    const [a, b] = random() < 0.03 ? [to, from] : [from, to];
    links.push([keyAt(a), random() < 0.88 ? 'blocks' : 'related', keyAt(b)]);
  }
  const live = issues.filter((issue) => issue.state === 'In Progress' && random() < 0.4).map(({ key }) => key);
  return buildDemo({ title: `무작위 로드맵 ${seed}`, lanes: [...lanes, '빈 레인'], issues, links, live });
}

/** As large as a snapshot can get: 250 issues with about 600 links. */
export const bigDemo = () => randomDemo({ seed: 7, count: 250, links: 610, lanes: 6 });
