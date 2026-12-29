# web

루트 `AGENTS.md`를 먼저 따른다. 여기에는 `web/`에만 해당하는 것만 적는다.

- **v1은 참고만**: `harness/dashboard/public/`은 API와 기능의 동작을 볼 때만 읽는다. 손으로 DOM을 만드는 방식이나 `fake-dom` 같은 구현은 가져오지 않는다. `web/src/`에서 import하면 lint가 막는다.
- **상태**: 서버 값, 선택, 입력, 쓰기는 `State`에 둔다. `useState`는 `src/ui/hooks/`에서만 쓰고, 다시 mount하면 사라져도 되는 것(크기, 움직이는 카메라)만 담는다.
- **낙관적 갱신 금지**: 화면은 서버가 말한 것만 보여 준다. 예외는 의존성 입력 중의 순환 경고다.
- **lint 규칙은 늘리기만 한다**: 새 유형의 실수를 찾으면 규칙 1줄과 `rules/samples/`의 재현 sample 1개를 같은 PR에 넣는다. 오탐은 주석으로 끄지 않고 규칙을 고친다.
- **override는 합쳐지지 않는다**: `[[lint.overrides]]`의 목록은 앞의 목록을 통째로 대신한다. 금지는 공통 `[lint.rules]`에 적고, 다른 폴더만 전체 목록을 따로 적는다.
- **이름 바꾸기**: `tsc --lsp`의 rename 뒤에 `tsc -b --force`와 `git grep -nw --untracked <옛 이름> -- web`으로 남은 곳을 본다. 서버 응답의 key는 바꾸지 않는다.
- **게이트**: 루트 `AGENTS.md`의 네 단계. 마지막 줄의 원인부터 고치고, 모자라면 `log:` 파일을 연다. 건너뛴 검사는 이유가 한 줄씩 나온다. `2`는 background로 실행하고, `slot-lock`으로 감싸지 않는다. Exit 75는 실패가 아니니 그 부분만 다시 돌린다.
