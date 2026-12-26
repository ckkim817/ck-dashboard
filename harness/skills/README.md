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
| [`low-fast-track`](low-fast-track/SKILL.md) | 작은 `low` 이슈를 스펙 단계 없이 판정, 구현, 리뷰할 때 |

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

## 스킬 추가

- 이 폴더에 `<name>/SKILL.md`만 추가한다. 설치 코드는 고치지 않는다.
- frontmatter는 `name`과 한 줄짜리 `description`뿐이다. 본문은 영어로 쓰고 100줄, 6,000바이트를 넘지 않는다.
- 다른 스킬에 있는 규칙은 다시 적지 않고 "the `worker-rules` skill"처럼 이름으로 부른다. 표의 위쪽 네 스킬은 어디서나 쓰는 기본 스킬이므로 아래쪽 스킬을 부르지 않는다.
- 모델 이름과 effort는 적지 않는다. [`lib/routing.mjs`](../lib/routing.mjs)가 정한다. `linear-roadmap-harness`의 모델 표만 예외이고, 테스트가 `lib/routing.mjs`와 같은지 확인한다.

일부는 pstack에서 영향을 받았다. 출처는 [`THIRD_PARTY_NOTICES.md`](../../THIRD_PARTY_NOTICES.md)에 있다. pstack 플러그인과는 이름이 겹치지 않아 함께 설치해도 된다.
