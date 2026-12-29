# prototype-lab

로드맵 하나를 전혀 다른 다섯 세계로 보여 주는 랩이다. 이상하고 강한 부분을 골라 캐낸 뒤 버릴 코드이며, 제품 화면은 `harness/dashboard/`에 있다. 랩은 그 서버를 읽기만 하고 이슈를 고치지 않는다.

```sh
cd prototype-lab
npm ci
ROADMAP_PARENT=DEMO-1 npm run dev   # http://127.0.0.1:4322/
```

* `ROADMAP_PARENT`는 Live에 띄울 로드맵의 부모 이슈 키다. 없으면 대시보드의 scope를 쓰고, 그것도 없으면 Demo만 열린다.
* 4321에 대시보드가 떠 있으면 거기서 읽고, 없으면 같은 서버를 빈 포트에 대신 띄운다. 다른 주소는 `ROADMAP_API`로 준다.
* Live는 Linear까지 다녀오느라 몇 초 걸릴 수 있다. 그동안 스위처가 읽는 중이라고 알리고, 세계는 먼저 바뀐다.
* 4322가 이미 쓰이고 있으면 옮겨 가지 않고 끝난다. 다른 포트는 `LAB_PORT`로 준다.

## 쓰는 법

| 입력 | 하는 일 |
| -- | -- |
| `1`부터 `5`, `[`, `]` | 세계를 바꾼다: 문장, 눌림, 합, 물꼬, 볕 |
| `D` | Demo와 Live를 오간다 |
| 제목에 손을 얹기, `Tab` | 앞뒤로 이어진 이슈만 남긴다 |
| 끌기, `Space`를 누르고 있기 | 이 이슈가 끝났다면 무엇이 풀리는지 미리 본다 |
| 누르기, `Enter`, `Esc` | 이슈를 열고 닫는다 |
| 왼쪽과 오른쪽 화살표 | 조건이 많은 이슈의 장을 넘긴다 |
| `B`, `N`, `H` | 금지 10개, 캐낼 것 메모, 스위처 숨기기 |

장면은 주소에 모두 남는다. `/?w=4&data=rich&inspect=DEMO-4`처럼 쓰고, `data`는 `demo`, `live`와 표본 `cycle`, `rich`, `busy`다. 메모는 브라우저의 `localStorage`에만 있다.

## 코드

```text
server/lab.mjs     Vite plugin: 요청 검사, GET 셋만 전달, /lab/config
src/model/         Snapshot v1을 세계가 그리는 모델로 바꾼다. 상태, 대표, 미리 보기 계산은 여기에만 있다
src/solve/         눌림과 물꼬가 함께 쓰는 맞닿는 배치
src/shell/         스위처, 단축키, 주소, 패널, 키보드용 읽기 순서
src/worlds/<이름>/ 세계 하나. index.mjs의 mount()가 shell이 아는 전부다
src/content/       금지 10개와 반대 선택, 마지막 audit 결과
fixtures/          DEMO-* 합성 표본. node tools/fixtures.mjs로 다시 만든다
```

세계는 `mount(root, { model, reduced, emit, meant, open, from })`로 태어나 `trace`, `rehearse`, `inspect`, `update`, `resize`, `tick`, `describe`, `destroy`에 답한다. `src/worlds/press/index.mjs`가 가장 짧은 예다.

## 검사

도구는 저마다 빈 포트에 랩을 따로 띄우고 창 없는 Chrome을 쓴다. `ROADMAP_PARENT`를 주면 Live도 함께 본다. 뒤에 세계 이름을 붙이면 그것만 본다(`npm run geometry -- sun`).

| 명령 | 보는 것 |
| -- | -- |
| `npm test` | 모델, 배치, 요청 검사, 공개 레포 위생 |
| `npm run guard` | 다른 출처의 접근, 포트, 종료, 부모 키의 우선순위 |
| `npm run audit` | 금지 10개, 의존성의 참, 서체. `harness/dashboard/` 화면을 대조군으로 잰다 |
| `npm run drive` | 마우스와 키보드로 쓴다: 앞뒤 찾기, 미리 보기, 열기, 갱신, 누수 |
| `npm run geometry` | 네 크기에서 잘림, 겹침, 글자 크기, 대비 |
| `npm run bench` | 1440x900, DPR 2에서 frame 비용 |
| `npm run shoot` | 눈으로 볼 정지 화면을 `shots/`에 모은다. 커밋하지 않는다 |

## 라이선스

GSAP은 "Standard 'no charge' license"라서 소스를 옮겨 적지 않고 패키지로만 쓴다. motion, three, vite는 MIT, d3-shape는 ISC, 글꼴은 OFL-1.1이다.
