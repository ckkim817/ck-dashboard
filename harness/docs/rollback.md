# 에이전트 작업 되돌리기

Claude Code의 `/rewind`는 Edit이나 Write로 고친 파일만 되돌리고, Bash 명령이 바꾼 파일은 그대로 둔다. 이 문서는 commit을 남기지 않고 작업 폴더를 저장하고 되돌리는 방법을 다룬다. 명령은 `roadmap-ctl install`로 설치한다.

## 언제 무엇을 쓰나

| 상황 | 방법 |
| -- | -- |
| 방금 한 작업을 취소한다. 코드, untracked 파일, `.env`, 로컬 SQLite DB가 대상이다 | `snap-ctl` |
| 에이전트와 나눈 대화도 함께 되돌린다 | `snap-ctl` 다음에 `/rewind` |
| 의존성 업그레이드나 로컬 DB migration 전이라 `node_modules`까지 되돌려야 한다 | APFS 폴더 복제 (macOS) |
| Orca 워커가 혼자 쓰는 worktree에서 위험한 단계가 잘못됐다 | 워커가 그 단계 직전에 저장한 `snap-ctl` snapshot으로 되돌린다. 작업 전체를 버릴 때는 worktree를 버리거나 base로 되돌린다 |

`snap-ctl`은 편의 기능이며 백업이 아니다. 저장한 내용은 며칠 뒤 지워진다.

## snap-ctl

```sh
snap-ctl save --label before-refactor
snap-ctl list
snap-ctl restore <id> --dry-run
snap-ctl restore <id>
```

- **저장하는 것**: 추적 파일, untracked 파일, 그리고 ignored 파일 중 `.env`, `.env.*`, `.envrc`, `*.local.json`, SQLite DB(`.sqlite`, `.sqlite3`, `.db`와 각각의 `-wal`, `-journal`). 권한과 symlink도 그대로 돌아온다.
- **저장하지 않는 것**: `node_modules`와 빌드 결과, 중첩 git 저장소, 20 MiB가 넘는 untracked 파일(`SNAP_MAX_FILE_MIB`로 바꾼다). 건너뛴 경로는 `save`가 이유와 함께 알린다.
- **복원 전에 멈출 것**: DB를 연 프로세스와 dev server를 먼저 멈춘다. 되돌릴 DB가 열려 있으면 `db_in_use`로 거부한다. `--ignore-open-db`는 이 검사를 건너뛰므로 열린 DB가 깨질 수 있다.
- **복원 취소**: `restore`는 먼저 지금 상태를 `before-restore`로 저장한다. 출력에 나온 `snap-ctl restore <id> --worktree-only`를 실행하면 복원 전으로 돌아간다.
- **남는 파일**: 새로 생긴 ignored 파일과 중첩 저장소는 누가 만들었는지 알 수 없으므로 지우지 않고 알리기만 한다.
- **`git_state_changed`**: 저장한 뒤 branch, commit, staging이 바뀌면 아무것도 하지 않고 순서대로 실행할 명령을 보여 준다. `snap-ctl`은 프로젝트의 `.git`을 고치지 않는다. 파일만 되돌리려면 `--worktree-only`를 준다.
- **`path_blocked`**: 저장할 수 없는 파일이 되돌릴 자리를 막고 있다. 알려 준 경로를 직접 옮긴 뒤 다시 실행한다.

## Claude Code 연결

사람이 대화하며 쓰는 작업 폴더의 `.claude/settings.local.json`에 넣으면 prompt를 보낼 때마다 직전 상태가 `turn`이라는 label로 저장된다.

```json
{
  "hooks": {
    "UserPromptSubmit": [
      { "hooks": [ {
        "type": "command",
        "command": "\"$HOME/.local/bin/snap-ctl\" save --hook --skip-worktrees >/dev/null",
        "timeout": 20,
        "onFailure": "continue"
      } ] }
    ]
  }
}
```

- **처음 한 번은 직접 실행**: macOS에서는 첫 `snap-ctl save`가 저장 위치를 Time Machine에서 제외하느라 10초쯤 걸린다. hook을 연결하기 전에 터미널에서 한 번 실행해 둔다.
- **실패하면**: 저장에 실패해도 대화는 계속된다. 화면에 hook 실패 알림이 나오면 그 turn은 되돌릴 수 없다. 저장 없이는 진행하지 않으려는 사람만 `"onFailure": "block"`으로 바꾼다.
- **git worktree**: main 체크아웃에 둔 hook은 연결된 worktree의 세션에서도 실행된다. `--skip-worktrees`는 그때 아무것도 하지 않는다. worktree에서 직접 대화하며 작업하면 이 옵션을 뺀다.
- **Orca 워커의 worktree**: hook은 연결하지 않는다. 대신 워커가 `worker-rules` 스킬의 규칙 13에 따라 위험한 단계 직전에만 `snap-ctl save --label`을 직접 실행하고, 실패하면 `snap-ctl restore <id>`로 되돌린다. `--skip-worktrees`는 hook에만 적용되므로 직접 실행한 저장을 막지 않는다.
- **`PreToolUse(Bash)`에 `"onFailure": "block"`으로 연결하지 않는다**: 모든 Bash 호출이 저장을 기다리고, 락이나 디스크 문제 한 번이 정상적인 명령을 막는다.

## /rewind와 함께 쓰기

파일은 `snap-ctl`이, 대화는 `/rewind`가 되돌린다. 모델을 부르지 않으므로 실패한 시도가 context에도 남지 않는다.

1. `Esc`로 Claude를 멈추고 dev server와 DB를 멈춘다.
2. 다른 터미널에서 `snap-ctl list`로 되돌릴 prompt를 보낸 시각의 `turn`을 찾는다. 시각은 UTC다. `snap-ctl restore <id> --dry-run`으로 바뀔 파일을 확인한다.
3. `snap-ctl restore <id>`를 실행한다.
4. Claude Code에서 `/rewind`로 같은 prompt를 고르고 "Restore conversation"을 선택한다. 코드까지 되돌리는 항목은 고르지 않는다.

## APFS 폴더 복제

`node_modules`까지 되돌려야 하는 의존성 업그레이드나 로컬 DB migration 전에 쓴다. macOS의 APFS 디스크에서만 된다.

`cp -cRp`는 파일마다 `clonefile(2)`을 불러 내용을 복사하지 않고 공유한다. 권한, 시각, ACL, symlink가 유지된다. 파일 83,795개(1.1 GB)인 폴더에서 11.8초가 걸렸고 용량은 36 MB만 늘었다. 폴더 하나에 `clonefile(2)`을 직접 부르면 0.98초지만, Apple이 폴더에는 권하지 않고 명령줄 도구도 없어 쓰지 않는다.

```sh
P="$HOME/work/my-app"; B="$P.before-upgrade"
# 1. dev server, DB, watcher를 멈춘다.
# 2. 복제하고 HEAD를 적어 둔다.
test ! -e "$B" && cp -cRp "$P" "$B" && {
  git -C "$P" symbolic-ref -q HEAD || echo detached; git -C "$P" rev-parse HEAD
} > "$B.head"
# 3. 문제가 생기면 다시 모두 멈추고 폴더를 바꿔 끼운다.
mv "$P" "$P.broken" && mv "$B" "$P"
# 4. 아래에서 자기 경우에 맞는 git 복구를 한다.
# 5. 확인이 끝난 뒤에만 "$P.broken"과 "$B.head"를 지운다.
```

- **같은 상위 폴더에 만든다**: 다른 volume이나 APFS가 아닌 디스크에서 `cp -c`는 알림 없이 전체 복사로 바뀐다.
- **대상 폴더가 이미 있으면** 그 안에 복사되므로 `test ! -e`로 먼저 확인한다.
- **바꿔 끼우기 전에** dev server, DB, watcher를 멈추고 터미널, 편집기, Claude Code 세션을 닫는다. 열려 있던 프로세스는 이름이 바뀐 옛 폴더를 계속 쓴다.

### git 복구

`$B.head`의 첫 줄은 branch ref(detached면 `detached`), 둘째 줄은 commit SHA다. 자기 경우를 골라 실행한다.

**다른 worktree가 없는 일반 저장소**: `.git`도 함께 돌아오므로 `HEAD` 복구 블록이 필요 없다. 복제한 뒤 만든 commit은 `$P.broken`에만 있으므로, 남기려면 지우기 전에 가져온다.

```sh
git -C "$P" fetch "$P.broken" 'refs/heads/*:refs/heads/snap-rescue-broken/*'
```

**연결된 worktree**: `.git`은 원래 저장소를 가리키는 파일이라 `HEAD`와 index는 함께 돌아오지 않는다. 바꿔 끼운 뒤 아래 `HEAD` 복구 블록을 실행한다. 복제본 안에서는 git 명령을 실행하지 않는다. 원본 worktree의 branch가 함께 바뀐다.

**다른 worktree가 연결된 main 체크아웃**: `.git`까지 옛것으로 바뀌면 복제한 뒤 만든 worktree가 `not a git repository`로 깨진다. 바꿔 끼운 직후 지금의 `.git`을 되가져오고, 이어서 `HEAD` 복구 블록을 실행한다. `git reset`만 실행하면 그 사이 옮겨 간 엉뚱한 branch가 옛 commit으로 덮어써진다.

```sh
mv "$P/.git" "$P.broken/.git.at-backup" && mv "$P.broken/.git" "$P/.git"
```

**`HEAD` 복구 블록**: 작업 파일은 바꾸지 않고, 지금까지의 commit을 `snap-rescue-<시각>` branch에 남긴다. 중간에 하나라도 실패하면 거기서 멈춘다.

```sh
(
  set -e; cd "$P"
  REF=$(sed -n 1p "$B.head"); SHA=$(sed -n 2p "$B.head"); R="snap-rescue-$(date +%Y%m%d%H%M%S)"
  for f in MERGE_HEAD CHERRY_PICK_HEAD REVERT_HEAD BISECT_LOG rebase-merge rebase-apply; do
    if test -e "$(git rev-parse --git-path "$f")"; then echo "중단: 진행 중인 $f 작업을 먼저 끝내세요"; exit 1; fi
  done
  if test "$REF" != detached && test "$(git symbolic-ref -q HEAD)" != "$REF" &&
    git worktree list --porcelain | grep -qFx "branch $REF"; then echo "중단: 다른 worktree가 $REF 사용 중"; exit 1; fi
  git branch "$R" HEAD
  if test "$REF" = detached; then git update-ref --no-deref HEAD "$SHA"
  else
    if git rev-parse -q --verify "$REF" >/dev/null; then git branch "$R-base" "$REF"; fi
    git symbolic-ref HEAD "$REF"
  fi
  git reset -q --mixed "$SHA"
)
```

## 되돌릴 수 없는 것

- `git push`, 외부 API 호출, DB 서버 안의 데이터, 작업 폴더 밖의 파일
- `node_modules`와 빌드 결과(`snap-ctl`은 저장하지 않는다)
- 빈 폴더, `git add`로 고른 staging 선택

## 비밀 값

- **위치**: `.env`와 DB의 내용이 `~/.agent-snapshots`에 암호화되지 않은 채 저장된다. 폴더 권한은 `0700`이고, macOS에서는 Time Machine에서 제외한다. 동기화 폴더로 옮기지 않는다.
- **보관 기간**: 비밀 값이나 DB가 든 snapshot은 72시간, 나머지는 7일이며 폴더마다 최근 50개까지 둔다. 정리는 `save`가 하루에 한 번 하므로 하루쯤 늦을 수 있고, `snap-ctl`을 전혀 실행하지 않으면 지워지지 않는다. `snap-ctl gc`로 바로 정리한다.
- **비밀 값을 바꾼 뒤**: `snap-ctl gc --purge --dir <dir>`로 그 폴더의 snapshot을 모두 지운다.
- **APFS 복제본**: `$P.broken`과 복제본에도 `.env`가 그대로 있으므로 확인이 끝나면 지운다.
