// The ten habits of dashboards that no world may fall back into, what every world does instead, and what is worth mining.

/** `usual`: how common the habit is among 5,019 dashboard references. `fails`: what the audit looks for. */
export const BANS = [
  {
    no: 1, title: '이슈 하나를 카드나 bento tile 하나에 담기', usual: 'card-grid 41.9%',
    fails: '테두리, 배경, 그림자, blur 중 하나를 가진 사각형이 제목 하나만 감싼다',
    instead: {
      sentence: '이슈는 문장 속 명사', press: '글자가 곧 덩어리, 배경 없음', dial: '갈라진 글자', paddy: '이웃과 둑을 나눠 쓰는 땅', sun: '바닥에 칠한 이름',
    },
  },
  {
    no: 2, title: '왼쪽 sidebar, 3분할 shell', usual: 'sidebar-nav 78.6%',
    fails: '가장자리에 붙은 좁고 긴 띠나 nav, aside가 있다',
    instead: {
      sentence: '문단 하나가 화면 전체', press: '벽 하나가 화면 전체', dial: '중심이 화면 아래에 있는 원', paddy: '화면 밖으로 이어지는 지형',
      sun: '두 마당, 이름과 사람이 경계를 넘는다',
    },
  },
  {
    no: 3, title: '맨 위 KPI 숫자 줄과 toolbar', usual: 'stat-card 56.5%, search-bar 48.5%, tabs 44.4%',
    fails: '위쪽 30%에 숫자 묶음 셋이 한 줄로 서거나 header, input, select, tab이 있다',
    instead: {
      sentence: '"열한 가지 일"이라는 말', press: '맨 위는 납작한 과거', dial: '맨 위는 가장 먼 고리', paddy: '맨 위는 하늘 비친 과거', sun: '맨 위는 지금 하는 일',
    },
  },
  {
    no: 4, title: '같은 칸의 반복: 표, Kanban, swimlane, Gantt', usual: 'data-table 43.8%',
    fails: '크기가 같은 제목 자리가 셋 이상이고 행이나 열을 맞춘 이슈가 절반 이상이다',
    instead: {
      sentence: '조판이 줄을 정한다', press: '폭과 키가 모두 데이터다', dial: '극좌표', paddy: '배미마다 다른 곡면', sun: '빛과 비용이 자리를 정한다',
    },
  },
  {
    no: 5, title: '겹쳐 뜨는 상세: drawer, modal, popover, tooltip, toast', usual: 'overlay-panel 15.1%, modal 9.8%',
    fails: '세계 안에 dialog, popover, tooltip이 있거나 배경을 가진 새 요소가 다른 이슈를 덮는다',
    instead: {
      sentence: '문장이 한 쪽을 차지한다', press: '벽을 차지한다', dial: '이음매가 벌어진다', paddy: '땅으로 내려간다', sun: '벽이 갈라진다',
    },
  },
  {
    no: 6, title: '상태 스티커: badge, 알약, 점, avatar, progress bar, 범례', usual: 'badge 71.9%, progress 30.8%',
    fails: '상태 낱말만 든 요소, 낮고 둥근 상자, progress, meter, 범례 중 하나가 있다',
    instead: {
      sentence: '서술어와 잉크 농도', press: '두 잉크와 글자의 키', dial: '지퍼와 손잡이', paddy: '물의 높이와 앞머리', sun: '그늘, 사람, 빈 의자',
    },
  },
  {
    no: 7, title: '노드와 선, 기성 차트', usual: 'chart 46.5%',
    fails: '화살촉이나 축 있는 차트가 있거나 hard 간선의 20% 이상이 두 제목을 잇는 선을 가진다',
    instead: { sentence: '"끝나면"', press: '접촉', dial: '어긋남', paddy: '물 높이와 수문', sun: '그늘' },
  },
  {
    no: 8, title: '안전한 shell: 흑백, 1px 선, 파랑이나 보라 accent, gradient, glass', usual: 'minimal 63.3%, light-mode 73.7%',
    fails: '채도 없는 pixel이 절반 이상이거나 바탕 채도가 0.07 미만이거나 backdrop-filter를 쓴다',
    instead: {
      sentence: '초록에 분홍 명조', press: '빨강 전면', dial: '군청 전면', paddy: '황록, 흙, 하늘', sun: '모래, 물빛, 산호',
    },
  },
  {
    no: 9, title: '소심한 글자: 12에서 14px, system-ui나 Inter', usual: 'typography-focused 3.5%뿐',
    fails: '가장 큰 제목이 48px 미만이거나 최대와 최소의 비가 2 미만이거나 기본 서체를 쓴다',
    instead: {
      sentence: '본문의 다섯 배인 표제', press: '벽의 절반을 차지하는 목활자', dial: '화면 폭을 가로지르는 호', paddy: '논 한 배미를 채운 이름', sun: '도로에 칠한 글자',
    },
  },
  {
    no: 10, title: '죽은 표면', usual: 'micro-interaction 10.8%, animation 5.5%',
    fails: '일하는 사람이 있는데 3초 동안 그대로거나, 끌어도 딸린 이슈가 같은 frame에 반응하지 않거나, 전환이 모두 짧은 fade다',
    instead: {
      sentence: '시제를 넘긴다, 잉크 끝이 움직인다', press: '누르면 솟는다, 숨 쉰다', dial: '지퍼를 당긴다, 손잡이가 떤다', paddy: '수문을 든다, 물이 드나든다',
      sun: '벽을 민다, 사람이 걷는다',
    },
  },
];

/** What each world has that could be cut out and used elsewhere. The notes start with these lines. */
export const FINDS = {
  sentence: ['시제 끌기', '할주 AC', '굵기로 말하는 상태'],
  press: ['글자의 키가 남은 일', '〓'],
  dial: ['지퍼 AC', '끝나야 읽히는 글자'],
  paddy: ['물 앞머리', '합류 수문'],
  sun: ['최전선', '틈으로 새는 빛', '벽 없는 구름'],
};
