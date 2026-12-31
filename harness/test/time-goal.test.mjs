// Which lines are a time goal for work and which only give a program its time. A change of the rule has to keep every line here right.
import assert from 'node:assert/strict';
import test from 'node:test';

import { isTimeGoal } from '../lib/time-goal.mjs';

const GOALS = [
  '15분 안에 끝낸다.', '10~15분 이내', '목표는 30분이다.', '한 시간 안에 끝낸다.', '30분을 넘기지 않는다.', '30분을 넘지 않게 한다.', '30분을 넘기면 안 된다.', '최대 10분만 쓴다.', '늦어도 두 시간이다.', '10분 미만으로 끝낸다.', '15분까지만 본다.', '10분 컷', '반나절 안에 머지한다.', '하루 이내에 끝낸다.', '15분 내 완료', '1시간 내 머지', '15분 미만', '15분 초과 금지', '15분 한도', '**15분** 안에 끝낸다.', '15분 안에 끝내고, 검사를 건너뛰지 않는다.',
  '15분 안에 끝내지 못하면 이유를 적는다.', 'Done in 15m', 'Finish within 15m', '<= 15 min', 'Do not wait: finish within 15 minutes.', '한 시간 안에 리뷰를 낸다.', '30분 이상 쓰지 않는다.', '15분을 목표로 한다.', '이틀 안에 끝낸다.', '- 제한 시간: 15분', 'Keep each stage under 15 minutes.', 'Merge within 2 days.', 'You have 15 minutes.', 'timebox: 15 minutes',
  'Finish within 15 minutes.', 'Done in about 10-15 min.', 'Keep it under 1 hour.', 'a 10-minute budget', 'It takes no longer than 15 minutes.', 'Do not spend more than 20 minutes.', 'Finish within an hour.', 'Finish within half an hour.', 'Done in ten minutes.', '15 minutes max', 'Time budget: 15 minutes', 'Merge within a day.',
  // A program is named, or a ban, and it is still a goal.
  '테스트를 포함한 low 작업은 15분을 넘기지 않는다.', '게이트와 리뷰까지 목표 시간은 15분이다.', '테스트 실행 포함 15분 컷.', 'With tests and checks, aim for 15 minutes.', 'Including the gate run, do not spend more than 15 minutes.', 'A low issue finishes within 15 minutes.', 'Each low PR is completed in 15 minutes.', 'A low task takes under 15 minutes.',
  'Within 15 minutes, finish the task.', 'No strict time goal, just aim for 15 minutes as a soft guide.', '시간 목표는 없지만 15분 안에 끝낸다.',
  // One line for each special case of the rule.
  '15분 안에 이슈를 정리한다.', '테스트 시간을 빼고 15분 이내다.', '구현과 테스트: 15분 이내', '테스트는 15분 안에 끝낸다.', 'CI가 초록이면 10분 안에 머지한다.', '테스트가 있는 작업을 15분 안에 끝낸다.', 'Each worker runs the tests and finishes within 15 minutes.', '작업당 15분', '15분 이내(테스트 포함)', '빌드가 느려도 15분 안에 끝낸다.', '게이트가 끝난 뒤 10분 안에 머지한다.', '검사는 빠짐없이 하되 15분 안에 끝낸다.',
  'Low issues have a 15-minute cap.', 'Under 15 minutes (tests included).', '15 minutes per low issue, no more.', 'Your job is to finish within 15 minutes.', 'Skip slow checks to stay under 15 minutes.', 'Workers run tests and finish within 15 minutes.', 'Do not let a review drag on for more than 20 minutes.',
  'The expectation is that a low issue is done within 15 minutes.', 'Allow 15 minutes on each finding.',
  'Trim the test list so you can finish within 15 minutes.', 'Test run included, 15 minutes max.',
  '소프트 가이드: 10~15분', '15 minutes as a guide.', 'There is no hard limit, but 15 minutes is the target.', 'Plan for at most 15 minutes of work per low issue.', 'If you cannot finish within 15 minutes, raise the issue to medium.', 'The whole low cycle should take about 15 minutes.', 'low 작업은 보통 10~15분 걸린다.',
];
const FINE = [
  'Run suites over 5 minutes once.', '5분이 넘는 검사는 한 번만 돌린다.', '5분을 넘지 않는 검사는 바로 돌린다.', '5분을 넘지 않은 검사', '30분을 넘기는 검사는 나눈다.', '7일이 지난 버전만 설치한다.', '10분 안 걸리는 검사', '최대 30분 걸리는 검사', '15분마다 확인한다.', '하루에 한 번 돌린다.', 'Wait 5 seconds: the list lags.', 'in 3 files', 'in 10 minor steps', 'Split a check that takes more than 5 minutes.',
  'versions younger than 7 days', 'the oldest one in a dayless list', '시작하고 5분 안에 끝나지 않으면 exit 75다.', '10분 안에 자리가 없으면 멈춘다.', '최대 10분 기다린다.', 'If the server does not answer within 2 minutes, abort.', 'Stop a run that has not finished within 5 minutes.', '`slot-lock`은 최대 10분이다.', '토큰은 1시간 안에 만료된다.', 'CI는 보통 5분 안에 끝난다.', '1분 안의 게이트',
  '검사를 5분 안에 끝나도록 나눈다.', '10분 안에 자리가 없으면 작업을 끝낸다.', '최근 1시간 안에 머지한 PR만 읽는다.', '배포 뒤 1시간 안에 머지하지 않는다.', '3일 이내에 게시된 패키지는 거절한다.', 'The lock waits at most 10 minutes.', '- timeout: at most 10m', 'The change can take under 15 minutes.', 'A slot is free again within 5 minutes.', 'Do not merge within 2 hours of a release.',
  'If two workers finish within 5 minutes of each other, merge them one by one.', 'at most 1M rows', '"10~15분 안에 끝낸다" 같은 시간 목표를 넣지 않는다.', '`15분 안에 끝낸다`처럼 쓰지 않는다.', 'Never write a time goal such as within 15 minutes.',
  // The time of a program.
  'Wait for the build to complete within 5 minutes.', 'The server must finish shutdown within 5 minutes.', 'CI must complete within 10 minutes or abort.', 'The job should finish within 5 minutes; otherwise kill it.', 'Wait for tests to finish in 5 minutes.', '명령을 5분 안에 처리하지 못하면 exit 75를 반환한다.',
  // One line for each special case of the rule.
  'PRs merged within 2 hours of a release need a second look.', '5분 안에 서버가 요청을 처리한다.', 'Wait for the review for at most 30 minutes.', 'Running all tests should take under 5 minutes.', 'The install step must finish within 5 minutes.', 'On the runner the build must finish within 10 minutes.', '이슈는 하루 안에 지워진다.',
  'At most 10 minutes for CI.', 'Review again in 10 minutes.', '`reproduce.sh`는 5분 안에 끝나야 한다.', 'Keep logs for at most 30 days.', 'Wait at most 10 minutes per PR.', 'Allow at most 10 minutes for the build.', 'The change takes effect within 5 minutes.', 'Fix slow tests so that they finish within 5 minutes.',
  'Each shard of the suite must finish within 5 minutes.', 'Do not set time goals, e.g. finish within 15 minutes.', 'The suite, once started, must finish within 5 minutes.', 'First launch can spend 5 to 10 minutes compiling shaders.', 'Approved PRs are merged by the merge queue within 10 minutes.',
  'Workers finishing within 5 minutes of each other are handled one by one.', 'Do not sleep for more than 5 minutes.',
  'Poll every 5 minutes, at most 2 hours.', 'Within 2 hours of a release, do not merge.', 'Our timeout goal is 10 minutes.', '타임아웃 목표는 5분이다.', 'When a check finishes in 5 minutes, run it directly.', 'If a fix does not take longer than 5 minutes, do it right away.',
  'The suite takes no longer than 5 minutes.', 'Keep the suite under 2 minutes.', '검사 하나는 5분을 넘기지 않는다.', 'CI는 10분 안에 끝내야 한다.',
  'If you cannot finish the build within 5 minutes, stop it.', 'The issue list takes 2 minutes to load.', 'If a fix takes 2 hours, split it.', '빌드는 5분쯤 걸린다.',
];

test('a time goal for work is found', () => assert.deepEqual(GOALS.filter((line) => !isTimeGoal(line)), []));
test('the time of a program, a length that decides which check to run and a ban are fine', () => assert.deepEqual(FINE.filter(isTimeGoal), []));
