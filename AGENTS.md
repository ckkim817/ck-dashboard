# ck-dashboard

이 레포에만 해당하는 제약만 적는다. 작업 절차, 글쓰기, commit, PR 규칙은 글로벌 스킬이 SSOT이므로 여기에 옮겨 적지 않는다.

- **스킬**: `worker-rules`를 먼저 불러오고, Linear 이슈 작업이면 `issue-worker-protocol`도 불러온다. 목록에 없으면 `harness/skills/<name>/SKILL.md`를 읽는다.
- **런타임**: Node 26+, ESM. `harness/`는 npm 의존성 0개를 유지한다. 화면 소스는 `web/`에만 두고, 의존성은 `web/bun.lock`에 고정해 `cd web && bun ci`로 설치한다. Bun 1.5.0은 `web/`의 설치, 검사, build 도구이고, 모든 코드는 Node로 실행한다(`bun run`과 `bun test`는 쓰지 않는다).
- **화면**: `web/`를 만들거나 고치기 전에 `web/AGENTS.md`를 읽는다. 게이트는 `node web/scripts/gate.mjs 0`(고칠 때마다), `1`(commit 전), `2`(제출 전), `merge`(merge 직전)
- **테스트**: `cd harness && node --test`
- **Coverage**: `cd harness && node --test --experimental-test-coverage --test-coverage-include='lib/**' --test-coverage-lines=85`
- **스킬 검사**: `harness/skills/`를 고쳤으면 `node harness/bin/skills-ctl.mjs check`도, `.agents/skills/`를 고쳤으면 `node harness/bin/skills-ctl.mjs check --dir .agents/skills`도 통과시킨다.
- **화면 확인**: 대시보드, API, `roadmap-ctl`을 고쳤으면 `verify-ck-dashboard` 스킬(`.agents/skills/verify-ck-dashboard/SKILL.md`)로 실제 화면을 확인한다.
- **계약**: Snapshot v1은 frozen contract이고, Orca CLI는 `harness/lib/orca.mjs`에서만 호출한다. 자세한 내용은 `harness/README.md`에 있다.
- **`low` 제외 파일**: 주석이 아닌 곳을 고치면 `low`로 처리하지 않는다. `harness/lib/dag.mjs`, `harness/lib/mutations.mjs`, `harness/lib/roadmap-meta.mjs`, `harness/dashboard/cache.mjs`, `harness/test/fixtures/snapshot.demo-2.json`, `.github/workflows/ci.yml`.
- **Public 레포**: 시크릿, 개인 경로, 실제 workspace/team ID, 개인 handle, 실제 이슈 내용을 커밋하지 않는다. fixture와 예시는 합성 데이터(`DEMO-*`)만 쓴다.
