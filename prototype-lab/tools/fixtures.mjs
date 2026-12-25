// Writes fixtures/cycle.json, rich.json and busy.json: Snapshot v1 as the lab server answers it, made with the fixture builder of
// the repository. Everything in them is invented. Run it again when Snapshot v1 grows:  node tools/fixtures.mjs

import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { buildIssueBody } from '../../harness/lib/roadmap-meta.mjs';
import { buildDemo, cycleDemo, richDemo, snapshotOf } from '../../harness/test-support/ui-fixtures.mjs';

const FOLDER = path.join(import.meta.dirname, '..', 'fixtures');

/** An issue body with these criteria, of which the first `checked` are met. */
function withCriteria(checked, texts, meta) {
  let left = checked;
  return buildIssueBody({ context: `* ${meta.summary}`, acceptanceCriteria: texts, meta })
    .replace(/^- \[ \]/gm, (box) => (left-- > 0 ? '- [x]' : box));
}

/** Sixteen issues in every state. One of them has 98 criteria, one could not be read in full although nothing is known to block it. */
function rich() {
  const demo = richDemo();
  const of = (key) => demo.issues.find((issue) => issue.identifier === key);
  const things = ['서명 키', '배포 순서', '복구 절차', '접근 기록', '비밀값 교체'];
  of('DEMO-4').description = withCriteria(
    24,
    Array.from({ length: 98 }, (_, index) => `${things[index % things.length]} 점검 ${index + 1}번이 통과한다`),
    {
      lane: '인프라', code: 'F5', phase: 'spec-review', complexity: 'medium', domain: 'backend',
      summary: '서명 키는 시작할 때 메모리로만 읽는다. 배포는 중앙에서 지휘한다.',
    },
  );
  demo.issues.push({
    ...structuredClone(of('DEMO-10')),
    id: 'issue-DEMO-17', identifier: 'DEMO-17', title: '야간 반납함 점검', url: of('DEMO-10').url.replace('DEMO-10', 'DEMO-17'),
    branchName: 'dev/demo-17', labels: [],
    description: withCriteria(0, ['반납함이 가득 차면 알린다', '비 오는 날에도 책이 젖지 않는다'], {
      lane: '검증 및 마무리', code: 'V3', phase: 'backlog', complexity: 'low', domain: 'backend',
      summary: '문을 닫은 뒤에도 책을 받을 수 있는지 확인한다.',
    }),
  });
  demo.children['DEMO-1'].push('DEMO-17');
  demo.truncatedRelations.push('DEMO-17');
  return demo;
}

/** The hardest shape for a layout: seven finished, three long titles in flight, and one that waits for two of them. */
function busy() {
  const [STAFF, HOUSE, ROOMS, EVENTS] = ['살림', '시설', '열람실', '행사'];
  const code = (key) => `H${key.split('-')[1]}`;
  const done = (key, lane, title, criteria) => (
    { key, code: code(key), lane, state: 'Done', title, ac: [criteria, criteria], summary: `${title}.` });
  const live = (key, lane, title, criteria, summary) => (
    { key, code: code(key), lane, state: 'In Progress', phase: 'implementing', title, ac: [criteria, 0], summary, who: 'haru' });
  return buildDemo({
    title: '동네 도서관 새 단장',
    lanes: [STAFF, HOUSE, ROOMS, EVENTS],
    live: ['DEMO-10', 'DEMO-11', 'DEMO-13'],
    issues: [
      { ...done('DEMO-2', STAFF, '우산/담요 대여 장부 & rent-box 열쇠함 정리', 72), ac: [72, 0] },
      done('DEMO-3', EVENTS, '동화 구연 & Bedtime Owl Storyteller 의상 수선', 26),
      done('DEMO-4', HOUSE, '겨울 난방 LPG 보일러 청소/시운전 및 점검표', 48),
      done('DEMO-5', ROOMS, '신간 진열대 목공 의뢰 아크릴판 LED 조명등/배선', 57),
      done('DEMO-6', EVENTS, '여름 독서 교실 FAQ 답변 모음 및 지난 사진 전시', 21),
      {
        key: 'DEMO-7', code: 'L1', lane: EVENTS, phase: 'proposed', tentative: true, title: 'Rooftop 보름밤 낭독회용 의자 추가', ac: [2, 0],
        soft: ['DEMO-6'], summary: '첫 낭독회에 몇 명이나 오는지 보고 정한다.',
      },
      done('DEMO-8', STAFF, '이동 도서 버스 새벽 노선 확정: 산골 학교, lighthouse-1, 어촌 장터, Harbor Town', 34),
      done('DEMO-9', STAFF, 'bus-sign 글씨 도색 의뢰 및 DEMO-8 주민 의견 답장', 14),
      live('DEMO-10', HOUSE, '엘리베이터 2호 B1층 휠체어 리프트 부품 교체 및 안전 검사관 방문 일정', 25, '휠체어로도 지하 서고까지 내려갈 수 있게 한다.'),
      live('DEMO-11', EVENTS, '옥상 천문대 10월 개관 준비 및 어린이용 플라네타륨 7대 대여 안내', 36, '밤하늘을 함께 올려다볼 자리를 옥상에 만든다.'),
      {
        key: 'DEMO-12', code: 'H12', lane: HOUSE, phase: 'backlog', title: '지하 주차 안내도에 ramp-up 경사 표시 및 DEMO-10 공사 구역 반영', ac: [2, 0],
        summary: '공사가 끝나 달라진 길을 안내도에 옮긴다.',
      },
      live('DEMO-13', ROOMS, '조용하면서 포근한 Rainy-Season 어린이실 책걸상 새 배치도 및 색상 결정', 3, '비 오는 날 오래 앉아 있고 싶은 방을 만든다.'),
    ],
    links: [
      ['DEMO-2', 'blocks', 'DEMO-3'], ['DEMO-2', 'blocks', 'DEMO-4'], ['DEMO-2', 'blocks', 'DEMO-5'],
      ['DEMO-3', 'blocks', 'DEMO-6'], ['DEMO-4', 'blocks', 'DEMO-6'], ['DEMO-5', 'blocks', 'DEMO-6'],
      ['DEMO-10', 'blocks', 'DEMO-12'], ['DEMO-11', 'blocks', 'DEMO-12'],
    ],
  });
}

export const SPECIMENS = { cycle: cycleDemo, rich, busy };

/** The answer of `/lab/specimen/<name>`. The addresses of the builder look like a real workspace, so they are replaced. */
export async function specimen(name) {
  const result = await snapshotOf(SPECIMENS[name]());
  return JSON.stringify({ ok: true, result }).replace(/https:\/\/linear\.app\/demo\/issue\//g, 'https://example.com/demo/');
}

if (import.meta.main) {
  for (const name of Object.keys(SPECIMENS)) {
    const text = await specimen(name);
    writeFileSync(path.join(FOLDER, `${name}.json`), text);
    console.log(`${name}: ${JSON.parse(text).result.issues.length} issues, ${Math.round(text.length / 1024)} kB`);
  }
}
