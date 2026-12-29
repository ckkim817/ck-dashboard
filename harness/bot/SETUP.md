# 봇 설치

Linear 로드맵을 운영하는 Orca 봇을 새 컴퓨터에 설치하는 순서다. `<bot-name>`, `<owner>/<repo>`, `<PARENT-KEY>`는 자기 값으로 바꾼다. `<PARENT-KEY>`는 로드맵 부모 이슈의 키다.

## 준비물

- Node 26+와 이 레포의 `main` 체크아웃
- Orca. Linear가 연결되어 있어야 한다.
- 로그인된 `gh`(`gh auth status`로 확인)
- 봇과 워커가 쓸 에이전트 CLI. 필요한 에이전트는 [`lib/routing.mjs`](../lib/routing.mjs)의 `POLICY`에 있다.

Orca Settings의 Antigravity 추론 수준은 기본값 그대로 둔다. `worker-start`는 Neon의 `--effort xhigh`를 `invalid_argument`로 거부하지만, `--effort` 없이 `--model gemini-4-neon-xhigh`를 주면 `gemini-4-neon`을 `xhigh`로 실행한다(Orca 1.4.321에서 확인). 이 ID는 `orca agent models` 목록에 나오지 않는다. high complexity 리뷰 워커만 이 방법을 쓴다.

## CLI와 스킬 설치

레포 루트에서 실행한다.

```sh
node harness/bin/roadmap-ctl.mjs install
skills-ctl sync --dry-run
skills-ctl sync
```

`install`은 `~/.local/bin`에 `roadmap-ctl`, `skills-ctl`, `slot-lock`, `snap-ctl` symlink를 건다. `slot-lock`은 워커들이 무거운 명령의 동시 실행 수를 맞출 때, `snap-ctl`은 작업 폴더를 commit 없이 저장하고 되돌릴 때 쓴다. PATH에 없다는 경고가 나오면 PATH를 고친 뒤 `skills-ctl sync --dry-run`, `skills-ctl sync`를 실행한다. `sync`가 충돌로 멈추면 [`skills/README.md`](../skills/README.md)를 본다.

## 봇 만들기

Orca에서 봇을 만든다. 이미 쓰는 봇이 있으면 그 채팅에서 `orca bot create --offer`로 제안받아 수락해도 된다. `roadmap-ctl bot apply`는 봇을 만들지 않는다.

- 이름은 영문자나 숫자로 시작하고 영문자, 숫자, `.`, `_`, `-`만 쓴다. 64자까지다.
- 대소문자를 구분하는 디스크(대부분의 Linux)에서는 소문자 이름을 쓴다. 봇 폴더 이름이 소문자로 만들어질 수 있는데 `bot apply`는 봇 이름을 그대로 폴더 이름으로 쓴다.

## 커넥터

봇 채팅에서 실행한다. 연결 상태와 자동화에 쓸 workspace, team 정보가 나온다.

```sh
orca bot connectors
orca bot connectors --offer github    # 연결되어 있지 않을 때
orca bot connectors --offer linear
```

GitHub와 Linear는 필수, Slack은 선택이다.

## 봇 설정 적용

[`SOUL.md`](SOUL.md)를 봇 폴더에 복사하고 봇의 모델과 effort를 맞춘다.

1. 먼저 바뀔 내용만 본다.

   ```sh
   roadmap-ctl bot apply <bot-name> --dry-run --json
   ```

2. 결과의 `soulPath`와 같은 폴더에 `bot.json`이 있는지 확인한다. 없으면 봇 이름과 폴더 이름의 대소문자가 다른 것이다. 그대로 적용하면 Orca가 읽지 않는 폴더에 쓰게 되므로 멈춘다.
3. `soulChanged`가 `true`이고 기존 `SOUL.md`가 있으면 둘을 비교한다. 남길 개인 설정은 같은 폴더의 `MEMORY.md`로 옮긴다.
4. 적용하고 한 번 더 실행한다. 두 번째 결과는 `soulChanged: false`, `backupPath: null`이어야 한다.

   ```sh
   roadmap-ctl bot apply <bot-name> --json
   roadmap-ctl bot apply <bot-name> --json
   ```

| 오류 | Exit code | 할 일 |
| -- | -- | -- |
| `bot_not_found` | 3 | Orca에서 봇을 먼저 만들거나 이름을 확인한다 |
| `soul_not_found` | 3 | `--soul-path`가 가리키는 파일을 확인한다 |
| `invalid_argument` | 2 | 봇 이름 규칙을 확인한다. `--effort`는 `high`만 받는다 |

봇의 effort는 이슈의 complexity와 상관없이 `high`로 고정한다. `bot apply`가 아래 명령과 같은 설정을 하므로, 나중에 봇의 모델이나 effort가 바뀌었을 때만 따로 실행한다. `<bot-name>`은 예를 들어 `Orchestrator`다.

```sh
orca bot set --bot <bot-name> --agent antigravity --model gemini-4-neon --effort high
```

바꾼 값은 다음 채팅부터 적용된다.

`SOUL.md`는 그대로 복사되며 placeholder를 채워 주지 않는다. 다른 내용이 필요하면 파일을 따로 두고 `--soul-path <path>`로 준다.

## 자동화

두 개만 둔다. 꺼진 상태로 만들고 `orca automations run <automation-id>`로 한 번 시험한 뒤 켠다.

```sh
orca automations create --bot <bot-name> --name "PR merged" --disabled --results-to chat \
  --on "github.pr_merged in=<owner>/<repo>" \
  --prompt "Load the linear-roadmap-harness skill. A PR was merged. Find its Linear issue, do the wrap-up after the merge, then dispatch what became ready. If no issue belongs to it, say so and stop."

orca automations create --bot <bot-name> --name "Roadmap sweep" --disabled --results-to chat \
  --trigger weekdays --time 09:00 \
  --prompt "Load the linear-roadmap-harness skill. For roadmap <PARENT-KEY>, look for stalled issues and for dispatchable ones, and act on them. If nothing changed, answer in one line."

orca automations edit <automation-id> --enabled
```

- `--results-to chat`을 빼면 `PR merged`의 결과가 PR에 댓글로 달린다.
- 본인이 Linear에서 바꾼 내용은 자동화를 시작하지 않는다. 그 변경은 `Roadmap sweep`이 확인한다.
- CI가 없는 레포에서는 `github.ci_passed` 같은 CI 이벤트가 오지 않는다.

## 동작 확인

새 봇 채팅을 열고 확인한다.

1. 스킬 목록에 `linear-roadmap-harness`가 있다.
2. 지금 시작할 수 있는 이슈를 물으면 `roadmap-ctl ready --parent <PARENT-KEY> --json`의 `dispatchable`과 같은 답이 나온다.
3. high complexity 이슈의 리뷰 워커를 처음 시작할 때 `worker-start` receipt에 모델 `gemini-4-neon`, effort `xhigh`가 나온다.

## 갱신, 되돌리기, 이전

- **갱신**: `main`을 받은 뒤 `roadmap-ctl install`, `skills-ctl sync` 순서로 실행하고 `봇 설정 적용`을 다시 한다. 기존 설치에는 `skills-ctl`, `slot-lock`, `snap-ctl` 링크가 없을 수 있으므로 `install`을 먼저 한다. 봇이 직접 고친 `SOUL.md`도 교체되므로 비교 단계를 건너뛰지 않는다.
- **되돌리기**: `roadmap-ctl bot apply <bot-name> --soul-path <backupPath>`. 백업은 `SOUL.md` 옆에 `SOUL.md.bak.<시각>`으로 남아 있다.
- **이전**: 봇 폴더의 `skills/`에 직접 만든 오케스트레이션 스킬이 있으면 `linear-roadmap-harness`와 겹친다. 지우지 말고 `skills/` 밖으로 옮긴다. `MEMORY.md`에서 스킬과 겹치는 줄은 `orca bot memory forget --fact '<줄 내용>'`으로 지운다.
