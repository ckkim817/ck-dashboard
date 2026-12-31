# 에이전트 스킬

Orca 워커가 함께 쓰는 스킬이다. Claude와 Antigravity가 같은 파일을 읽는다. 한 폴더가 스킬 하나이고, 이 폴더가 원본이다.

| 스킬 | 쓰는 때 |
| -- | -- |
| [`worker-rules`](worker-rules/SKILL.md) | 모든 워커가 작업을 시작할 때 |
| [`evidence-review`](evidence-review/SKILL.md) | 스펙이나 코드 변경을 리뷰할 때 |
| [`stacked-pr`](stacked-pr/SKILL.md) | 아직 머지되지 않은 PR 위에 PR을 쌓을 때 |
| [`author-verify-skill`](author-verify-skill/SKILL.md) | 앱을 실제로 돌려 확인하는 `verify-<app>` 스킬을 만들 때 |
| [`issue-worker-protocol`](issue-worker-protocol/SKILL.md) | 워커가 Linear 이슈의 스펙을 쓰거나 구현하거나 수정할 때 |
| [`linear-roadmap-harness`](linear-roadmap-harness/SKILL.md) | Orchestrator가 로드맵을 계획, 배정, 리뷰, 마무리할 때 |
| [`low-triage`](low-triage/SKILL.md) | 이슈를 `low`로 둘지 판정하고, `low` 이슈를 단계마다 다시 확인할 때 |

## Dispatch 첫 줄

워커에게 일을 맡길 때 첫 줄에 넣는다.

```text
Load the worker-rules skill before anything else. If it is not listed, read ~/.agents/skills/worker-rules/SKILL.md. If neither exists, say so in your final report and continue.
```

## 검사와 설치

먼저 `roadmap-ctl install`로 `skills-ctl`을 PATH에 연결한다. 처음 설치하는 순서는 [`bot/SETUP.md`](../bot/SETUP.md)에 있다.

```sh
node harness/bin/skills-ctl.mjs check   # 형식, 길이, 링크, 공개하면 안 되는 내용 검사
skills-ctl sync --dry-run               # 바뀔 내용만 보기
skills-ctl sync                         # 설치 또는 갱신
```

- PATH의 `skills-ctl`은 링크된 체크아웃의 스킬을 읽는다. 다른 worktree에서 고친 스킬은 그 worktree에서 위의 `check` 명령으로 검사한다.
- `sync`는 `~/.agents/skills/`에 복사하고 각 에이전트의 `skills` 폴더에 symlink를 건다. 여러 번 실행해도 결과는 같다.
- 복사본이므로 브랜치를 바꿔도 설치된 스킬은 그대로다. `main`에 머지된 뒤에 설치한다.
- 설치된 스킬을 직접 고쳤거나 같은 이름의 다른 파일이 있으면 아무것도 바꾸지 않고 멈춘다(exit code 3). `--force`는 기존 내용을 `~/.agents/.skills-ctl-backups/`로 옮기고 바꾼다.
- `--prune`은 원본에서 사라진 스킬을 지운다. `--dir`로 다른 폴더를 주면 여기서 설치한 스킬도 사라진 것으로 보이므로, 둘을 함께 쓸 때는 반드시 `--dry-run`을 먼저 한다.

## 에이전트가 읽는 글을 고칠 때

`AGENTS.md`, `bot/SOUL.md`, 스킬을 고친 PR은 고치기 전과 후의 글을 같은 사례로 비교한 기록을 함께 넣는다. 기록이 없으면 `node --test`가 실패하고 실행할 명령을 출력한다.

- 사례는 [`evals/cases/`](../evals/cases/)에 글마다 16건 이상 둔다. 검사가 가릴 수 있는 것은 사례가 아니라 검사로 만든다. 새 문장마다 그 문장이 없으면 틀릴 사례를 넣고, 정답의 근거는 새 문장 밖에서 찾는다.
- 명령은 구독으로 로그인한 `claude`로 모델을 부르고, 기본 상한은 호출 120회와 2달러(API 가격으로 환산한 추정액)다. API key로는 돌지 않고 도구도 쓰지 못한다. 멈춰도 끝난 답은 남으므로 같은 명령으로 이어서 실행한다.
- exit 0이면 출력된 한 줄을 [`evals/records.json`](../evals/records.json)에 더한다. `better`, `fixed`, `shorter`, `owner`의 조건은 [`evals/verdict.mjs`](../evals/verdict.mjs)에 있다. exit 1이면 그 글을 넣지 않는다.
- PR 하나는 글마다 실행 기록을 하나만 더하고, 그 기록은 `origin/main`의 글과 비교한 것이다. 글을 또 고쳤으면 기록을 이어 쌓지 않고 다시 실행해서 바꿔 넣는다. `origin/main`에 있는 기록은 고치지 않고, PR을 되돌릴 때는 글과 기록을 함께 되돌린다. 사례 파일만 고쳤을 때는 마지막 실행을 다시 해서 그 기록을 바꾼다.
- 어느 기록이 새것인지는 `origin/main`과 비교해서 안다. `--depth 1` clone처럼 `origin/main`의 이력이 없으면 테스트가 실패하고 받는 명령을 알려 준다. CI의 얕은 checkout과 압축을 푼 사본에서는 이 비교만 건너뛰고, checkout에 `fetch-depth: 0`을 주면 CI에서도 비교한다.
- 오타나 바뀐 경로만 고쳤으면 실행하지 않고 직접 적는다: `{ "file", "text", "against", "bytes": { "old", "new" }, "result": "facts", "reason": "이유", "changed": [["전", "후"]] }`. PR 하나에 글마다 하나이고, 전과 후를 합쳐 200바이트, 늘거나 준 낱말 2개까지다. 문장은 더하거나 빼거나 합치지 못한다. 한 낱말로도 규칙이 뒤집히므로 리뷰어가 `changed`를 읽는다. 새 글과 앞 글의 digest, byte 수는 실패한 테스트가 알려 준다.

## 스킬 추가

- 이 폴더에 `<name>/SKILL.md`만 추가한다. 설치 코드는 고치지 않는다.
- frontmatter는 `name`과 한 줄짜리 `description`뿐이다. 본문은 영어로 쓰고 100줄, 6,000바이트를 넘지 않는다.
- 다른 스킬에 있는 규칙은 다시 적지 않고 "the `worker-rules` skill"처럼 이름으로 부른다. 표의 위쪽 네 스킬은 어디서나 쓰는 기본 스킬이므로 아래쪽 스킬을 부르지 않는다.
- 모델 이름과 effort는 적지 않는다. [`lib/routing.mjs`](../lib/routing.mjs)가 정하고 `roadmap-ctl ready --json`이 flag로 준다. 사람이 보는 표는 [`bot/SOUL.md`](../bot/SOUL.md)에만 있고, 테스트가 `lib/routing.mjs`와 같은지 확인한다.

일부는 pstack에서 영향을 받았다. 출처는 [`THIRD_PARTY_NOTICES.md`](../../THIRD_PARTY_NOTICES.md)에 있다. pstack 플러그인과는 이름이 겹치지 않아 함께 설치해도 된다.
