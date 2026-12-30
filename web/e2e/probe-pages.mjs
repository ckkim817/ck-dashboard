// The pages for the four probes: name -> [body, css, what axe says] for the good ones, and [body, css, the kind of fault, what axe says] for the bad ones.
const BASE =
  'body{margin:0;background:#fff;color:#111;font:16px/1.5 "Apple SD Gothic Neo",sans-serif}button,a,input,textarea{font:inherit}button{height:32px;padding:0 12px;border:1px solid #777;background:#fff;color:#111;border-radius:6px}:focus{outline:none}:focus-visible{outline:2px solid #0b62d6;outline-offset:1px}';
const DARK =
  'body{background:#0e1013;color:#e8eaed}button{background:#16181d;color:#e8eaed;border-color:#8a8a8a}:focus-visible{outline-color:#5ba2ff}';
export const html = (body, css = '') =>
  `<!doctype html><html lang="ko"><head><title>t</title><style>${BASE}${css}</style></head><body><main><h1>제목</h1>${body}</main></body></html>`;
const small = (label) =>
  `<button aria-label="${label}" style="width:14px;height:14px;padding:0;border:0;background:#333;border-radius:0"></button>`;
export const GOOD = {
  'buttons, a link in a sentence, a checkbox with a label': [
    '<button>저장</button> <p>자세한 내용은 <a href="#x" style="color:#0b62d6">설명서</a>에 있습니다.</p><label style="display:inline-flex;gap:8px;align-items:center;height:28px"><input type="checkbox">잠정</label> <button disabled style="color:#ccc">못 누름</button>',
    '',
  ],
  dark: ['<button>저장</button><p>어두운 화면</p>', DARK],
  'a field that changes its border, one that has only a caret': [
    '<input aria-label="이름" class="line" value="글"><textarea aria-label="요약" class="caret"></textarea>',
    'input,textarea{height:32px;border:1px solid #777}.line:focus{outline:none;border-color:#0b62d6;box-shadow:0 0 0 1px #0b62d6}.caret{border:0}.caret:focus{outline:none}',
  ],
  'a sticky header, and a control below the fold': [
    '<header style="position:sticky;top:0;height:48px;background:#fff"><button>위</button></header><div style="height:1500px"></div><button>아래</button><div style="height:900px"></div>',
    'html{scroll-padding-top:60px}',
  ],
  'a skip link that appears with the focus': [
    '<a href="#m" class="skip">본문으로</a><button>다음</button>',
    '.skip{position:absolute;left:-9999px;padding:6px;color:#0b62d6}.skip:focus{left:8px;top:8px;background:#fff;z-index:9}',
  ],
  'a small icon with a larger hit area': [
    '<button aria-label="닫기" class="x"></button>',
    '.x{position:relative;margin:10px;width:16px;height:16px;padding:0;border:0;background:#333}.x::after{content:"";position:absolute;inset:-6px}',
  ],
  'an open dialog': [
    '<button>뒤</button><dialog id="d" aria-label="창"><p>창 안의 글자</p><button>확인</button><button>취소</button></dialog><script>document.getElementById("d").showModal()</script>',
    '',
  ],
  'white text on a dark gradient (axe leaves it open, the pixels settle it)': [
    '<p style="background:linear-gradient(90deg,#000,#444);color:#fff;padding:8px">그라데이션 위의 글자가 끝까지 잘 보입니다</p>',
    '',
    'color-contrast?',
  ],
  'a filter on a text without a background: the page behind the text is not filtered, so 5:1 is left': [
    '<div style="filter:contrast(0.15)"><p>필터로 안 보이는 글자</p></div>',
    '',
  ],
};
Object.assign(GOOD, {
  'small text under a bar with large gray text: the pixels belong to the bar': [
    '<p style="margin:0;padding:10px 0">막대 아래에 있는 작은 글자</p><div style="position:fixed;top:0;left:0;width:100%;height:120px;background:#fff;color:#8a8a8a;font:700 28px/1 sans-serif"><span style="position:absolute;top:48px;left:0">큰 회색 글자는 삼 대 일이면 됩니다</span></div>',
    'h1{margin:0;font-size:24px}',
  ],
  'a click-through label over a link': [
    '<div style="position:relative;height:40px"><a href="#x" aria-label="카드 열기" style="position:absolute;inset:0;border:1px solid #777"></a><span style="position:relative;pointer-events:none;padding:8px">글자는 눌러도 카드가 열립니다</span></div>',
    '',
  ],
});
export const BAD = {
  // name: [body, css, kind, what axe says]
  '1 one lonely 14 px button': [`<div style="padding:40px">${small('하나')}</div>`, '', 'target', ''],
  '2 two 14 px buttons side by side': [
    `<div style="padding:40px;font-size:0">${small('하나')}${small('둘')}</div>`,
    '',
    'target',
    'target-size',
  ],
  '3 the focus behind a fixed header': [
    '<button style="position:absolute;top:10px;left:10px">가려진 버튼</button><div style="position:fixed;top:0;left:0;width:100%;height:60px;background:#fff;z-index:9">머리글</div>',
    '',
    'hidden',
    '',
  ],
  '4 behind a cover that lets clicks through': [
    '<div style="position:relative;width:max-content;margin:8px"><button>가려진 버튼</button><div style="position:absolute;inset:-8px;background:#fff;pointer-events:none"></div></div>',
    '',
    'ring',
    'color-contrast?',
  ],
  '5 the focus outside the window': ['<button style="position:fixed;left:-500px">밖</button><button>안</button>', '', 'hidden', ''],
  '6 a button that keeps Tab': [
    '<button id="t">못 나감</button><button>다음</button><script>t.onkeydown=(e)=>{if(e.key==="Tab")e.preventDefault()}</script>',
    '',
    'trap',
    '',
  ],
  '7 two buttons that send the focus to each other': [
    '<button id="a">하나</button><button id="b">둘</button><button>셋</button><script>b.onkeydown=(e)=>{if(e.key==="Tab"&&!e.shiftKey){e.preventDefault();a.focus()}}</script>',
    '',
    'trap',
    '',
  ],
  '8 only Shift+Tab is kept': [
    '<button>하나</button><button id="t">둘</button><script>t.onkeydown=(e)=>{if(e.key==="Tab"&&e.shiftKey)e.preventDefault()}</script>',
    '',
    'trap',
    '',
  ],
  '9 the focus is thrown away': [
    '<button id="t">사라짐</button><button>다음</button><script>t.onfocus=()=>t.blur()</script>',
    '',
    'trap',
    '',
  ],
  '10 no focus ring': ['<button>버튼</button>', ':focus-visible{outline:none}', 'ring', ''],
  '11 a ring as pale as the page': ['<button>버튼</button>', ':focus-visible{outline-color:#ddd}', 'ring', ''],
  '12 a ring that its box cuts off': [
    '<div style="overflow:hidden;width:max-content;height:32px"><button style="border:0">버튼</button></div>',
    '',
    'ring',
    '',
  ],
  '13 a field with neither border nor caret': [
    '<input aria-label="이름" style="caret-color:transparent;height:32px">',
    ':focus-visible{outline:none}',
    'ring',
    '',
  ],
  '14 filter: contrast(0.15) on a panel with its background': [
    '<div style="filter:contrast(.15);background:#fff"><p>필터로 안 보이는 글자</p></div>',
    '',
    'contrast',
    '',
  ],
  '15 a gradient that is too light at one end': [
    '<p style="background:linear-gradient(90deg,#000,#ddd);color:#fff;padding:8px;width:500px">그라데이션 위의 글자가 끝에서 보이지 않습니다 끝까지 읽어 보세요</p>',
    '',
    'contrast',
    'color-contrast?',
  ],
  '16 opacity .4 on an ancestor': ['<div style="opacity:.4"><p>흐린 글자</p></div>', '', 'contrast', 'color-contrast'],
  '17 text in the color of the page': [
    '<p style="background:url(data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22/%3E);color:#fff">흰 글자</p>',
    '',
    'contrast',
    'color-contrast?',
  ],
  '18 a pale placeholder': ['<input aria-label="이름" placeholder="여기에 입력" class="p">', '.p::placeholder{color:#bbb}', 'contrast', ''],
  '20 a veil over the whole page that lets clicks through': [
    '<p>베일 아래의 글자</p><div style="position:fixed;inset:0;background:#fff;opacity:.8;pointer-events:none"></div>',
    '',
    'contrast',
    '',
  ],
  '19 wider than the window at 200%': ['<div style="width:900px;background:#eee">넓은 상자</div>', '', 'overflow', ''],
};
const add = ({ good, bad }) => {
  Object.assign(GOOD, good);
  Object.assign(BAD, bad);
};
// ---- icons, labels for a screen reader, and boxes that are drawn beside their control ----
const SR =
  '.sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border-width:0}';
const ICON =
  '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M2 2 14 14M14 2 2 14"/></svg>';
Object.assign(GOOD, {
  'an icon button with a label for screen readers': [
    `<button style="position:relative;width:32px;padding:0;display:inline-flex;align-items:center;justify-content:center">${ICON}<span class="sr">닫기 버튼</span></button><button><span class="sr">지우기</span>×</button>`,
    SR,
  ],
  'the same with a gray icon, which needs 3:1 and not 4.5:1': [
    `<button style="width:32px;padding:0;color:#8a8a8a">${ICON}<span class="sr">닫기 버튼</span></button><p style="font-size:28px;color:#8a8a8a"><span class="sr">큰 글자의 이름표</span>큰 회색 글자</p>`,
    SR,
  ],
  'headings for screen readers, hidden in three ways': [
    '<h2 class="sr">보드 목록</h2><h2 style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)">표</h2><h2 style="position:absolute;transform:scale(0)">상세</h2><p>내용이 있습니다</p>',
    SR,
    'color-contrast?',
  ],
  'a hint that shows only under the pointer': ['<p>카드 <span style="opacity:0">끌어서 옮깁니다</span></p>', ''],
  'a list that scrolls in its box, above an empty part of the page': [
    `<div style="height:90px;width:300px;overflow-y:auto" tabindex="0" role="region" aria-label="목록">${Array.from({ length: 12 }, (_, i) => `<p style="margin:0">줄 ${i + 1}</p>`).join('')}</div><div style="height:400px"></div>`,
    '',
  ],
  'a long name with an ellipsis, and a text of two lines': [
    '<p style="width:300px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">아주 긴 이름이 여기에서 끝나지 않고 계속 이어져서 줄어듭니다</p><p style="width:300px;overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2">두 줄만 보이는 긴 설명입니다 두 줄만 보이는 긴 설명입니다 두 줄만 보이는 긴 설명입니다 두 줄만 보이는 긴 설명입니다</p>',
    '',
  ],
  'a board in a fixed frame that a person moves by hand': [
    '<div style="position:fixed;inset:60px 0 0;overflow:hidden"><div style="position:absolute;inset:0;overflow:hidden;touch-action:none"><div style="position:absolute;transform:translate(20px,20px) scale(1);transform-origin:0 0;width:3000px;height:900px"><button style="position:absolute;left:0;top:0">카드 1</button><button style="position:absolute;left:660px;top:0">카드 2</button><button style="position:absolute;left:300px;top:0">카드 3</button></div></div></div>',
    '',
  ],
  'a wide table that scrolls in its box, in a fixed frame': [
    '<div style="position:fixed;inset:60px 0 0;overflow:hidden"><div style="height:100%;overflow:auto;outline-offset:-2px" tabindex="0" role="region" aria-label="표"><table style="width:1100px"><tr><td>첫 칸</td><td style="text-align:right">마지막 칸</td></tr></table></div></div>',
    '',
    'color-contrast?',
  ],
  'a panel that is closed, and a wide decoration': [
    '<div style="width:0;height:200px;overflow:hidden"><p style="width:300px">닫힌 패널의 글</p></div><div style="overflow:hidden;height:30px"><div style="width:2000px;height:30px;background:#eee"></div></div>',
    '',
  ],
  'letters that are cut out of a dark gradient': [
    '<p style="font-size:20px;background:linear-gradient(90deg,#111,#0b3d91);-webkit-background-clip:text;background-clip:text;color:transparent">그라데이션 글자</p>',
    '',
    'color-contrast?',
  ],
  'the same class on white and on blue, with a ring of two colors': [
    '<div style="padding:20px"><button>흰 바탕</button></div><div style="padding:20px;background:#1d4ed8"><button>파란 바탕</button></div>',
    ':focus-visible{outline:2px solid #0b2a6b;outline-offset:0;box-shadow:0 0 0 4px #fff}',
  ],
  'one letter, a dot and a line that can be seen': [
    `<button>?</button> <button>+</button> <button>-</button><p>1 ${String.fromCodePoint(0xb7)} 2 | 3 . 4 ' 5</p>`,
    '',
  ],
  'a card under its own link': [
    '<div style="position:relative;padding:12px;border:1px solid #777"><p>카드의 글자</p><a href="#x" aria-label="카드 열기" class="over"></a></div>',
    '.over::after{content:"";position:absolute;inset:0}.over:focus-visible{outline:none}.over:focus-visible::after{outline:2px solid #0b62d6}',
  ],
  'a checkbox, a switch and cards whose input is only for screen readers': [
    '<label class="row"><input type="checkbox" class="sr"><i class="box"></i>알림 받기</label><div class="row"><input type="checkbox" id="x" class="sr"><label for="x" class="tag">자동 저장</label></div><label class="row"><input type="checkbox" role="switch" class="sr" aria-label="어두운 화면"><i class="track"></i></label><fieldset style="border:0;padding:0"><legend>보기</legend><label class="tag has"><input type="radio" name="v" checked class="sr">보드</label> <label class="tag has"><input type="radio" name="v" class="sr">표</label></fieldset>',
    `${SR}.row{position:relative;display:flex;gap:8px;align-items:center;min-height:32px;margin:8px 0}.box{width:20px;height:20px;border:2px solid #333}.track{width:44px;height:24px;border-radius:12px;background:#666}.tag{position:relative;padding:6px 12px;border:1px solid #333}:focus-visible~i,:focus-visible~.tag,.has:has(:focus-visible){outline:3px solid #0b62d6;outline-offset:2px}`,
  ],
  'links that cover their card, without any padding': [
    '<div class="card"><a href="#x" aria-label="첫 카드 열기" class="over"></a><p style="margin:0">첫 카드</p></div><div class="card"><a href="#y" class="over" style="display:block;font-size:12px;line-height:14px;color:#0b3d91">둘째 카드</a><p>설명 글입니다</p></div>',
    '.card{position:relative;margin:20px;border:1px solid #777}.over::after{content:"";position:absolute;inset:0}.over:focus-visible{outline:none}.over:focus-visible::after{outline:3px solid #0b62d6}',
  ],
  'labels that their own button or heading hides completely': [
    `<h2 class="logo">로드맵</h2><button class="ico">닫기 버튼</button><nav style="width:48px" aria-label="메뉴"><button class="nav">${ICON}<span>로드맵 보기</span></button></nav>`,
    '.logo{width:120px;height:32px;text-indent:100%;white-space:nowrap;overflow:hidden;background:#0b3d91}.ico{width:32px;padding:0;text-indent:100%;white-space:nowrap;overflow:hidden;text-align:left;background:linear-gradient(#111,#111) center/12px 2px no-repeat #fff}.nav{display:flex;gap:16px;width:48px;padding:0 16px;overflow:hidden;white-space:nowrap;border:0;align-items:center}.nav *{flex:none}',
    'color-contrast?',
  ],
});
Object.assign(BAD, {
  '21 a ring in the color behind the second button of the same class': [
    '<div style="padding:20px"><button class="btn">첫 버튼</button></div><div style="padding:20px;background:#1d4ed8"><button class="btn">둘째 버튼</button></div>',
    '.btn:focus-visible{outline:2px solid #1d4ed8;outline-offset:2px}',
    'ring',
    '',
  ],
  '22 a box that cuts off the ring of the second button of the same class': [
    '<div style="padding:20px"><button class="btn">첫 버튼</button></div><div style="overflow:hidden;width:80px;height:32px;margin:20px"><button class="btn">잘린 링</button></div>',
    '.btn{width:80px;border:0;background:#eee}.btn:focus-visible{outline:2px solid #1d4ed8;outline-offset:2px}',
    'ring',
    '',
  ],
  '23 one letter in the color of its button': [
    '<button style="width:32px;padding:0;color:#fff">?</button><button style="width:32px;padding:0;color:#fff">+</button>',
    '',
    'contrast',
    '',
  ],
  '24 a fixed frame that cuts off its header at 720 px': [
    '<div style="position:fixed;inset:0;overflow:hidden;background:#fff"><header style="display:flex;width:1000px;height:48px"><button>첫 버튼</button><span style="margin-left:auto">잘린 글</span></header></div>',
    '',
    'overflow',
    '',
  ],
  '25 a small button in a line of text that is no link': [
    '<div>상태: <span role="button" tabindex="0" style="font-size:12px;line-height:1">x</span></div>',
    '',
    'target',
    '',
  ],
  '26 white text that runs out of its dark bar': [
    '<div style="position:relative;width:400px;background:#fff"><div style="position:absolute;inset:0 50% 0 0;background:#0b3d91"></div><p style="position:relative;margin:0;color:#fff">절반만 채운 막대 위에 있는 흰 글자는 끝까지 보이지 않습니다</p></div>',
    '',
    'contrast',
    'color-contrast?',
  ],
  '27 text in the color of the page, under a link that covers its card': [
    '<div style="position:relative;padding:12px;border:1px solid #777"><p style="color:#fff">안 보이는 글자</p><a href="#x" aria-label="카드 열기" class="over"></a></div>',
    '.over::after{content:"";position:absolute;inset:0}.over:focus-visible{outline:none}.over:focus-visible::after{outline:2px solid #0b62d6}',
    'contrast',
    'color-contrast?',
  ],
  '28 a fixed bar that is wider than the window at 200%': [
    '<div style="position:fixed;top:100px;left:0;width:900px;display:flex;justify-content:space-between"><button>처음</button><button>끝</button></div>',
    '',
    'overflow',
    '',
  ],
  '29 a dialog in the middle that is wider than the window at 200%': [
    '<div style="position:fixed;left:50%;top:80px;width:900px;transform:translateX(-50%);display:flex;justify-content:space-between;border:1px solid #777"><p>제목</p><button>닫기</button></div>',
    '',
    'overflow',
    'color-contrast?',
  ],
  '30 a drawn checkbox that does not show the focus': [
    '<label style="position:relative;display:flex;gap:8px;align-items:center;min-height:32px"><input type="checkbox" class="sr"><i style="width:20px;height:20px;border:2px solid #333"></i>알림 받기</label>',
    SR,
    'ring',
    '',
  ],
  '31 a button that cuts its own label in the middle': [
    '<button style="width:90px;overflow:hidden;white-space:nowrap;text-align:left">아주 긴 이름의 버튼입니다</button>',
    '',
    'overflow',
    '',
  ],
});
// A popup and a dialog as @base-ui/react 1.10.0 makes them: the focus is in it when the page opens, the page behind is only hidden from a screen reader, and a popup closes when the focus leaves it.
const POPUP = (body, { modal = false, keeps = modal } = {}) =>
  `<div id="app"${modal ? ' aria-hidden="true"' : ''}><button>앞 버튼</button><p style="color:#767676">뒤에 있는 회색 글자</p><label>찾기 <input placeholder="예: DEMO-1" class="gray"></label><button>뒤 버튼</button></div>${modal ? '<div style="position:fixed;inset:0;background:#0006"></div>' : ''}<div id="box" role="dialog" aria-label="창" tabindex="-1" style="position:fixed;left:400px;top:120px;width:300px;padding:16px;background:#fff;border:1px solid #777">${body}</div><script>{const all=[...box.querySelectorAll('button,a')];all[0].focus();box.onkeydown=(e)=>{if(e.key!=='Tab'||!${keeps})return;e.preventDefault();all.at((all.indexOf(document.activeElement)+(e.shiftKey?-1:1))%all.length).focus()};box.addEventListener('focusout',(e)=>{if(!${modal}&&!${keeps}&&e.relatedTarget&&!box.contains(e.relatedTarget))box.remove()})}</script>`;
const GRAY = '.gray{height:32px;border:1px solid #777}.gray::placeholder{color:#767676}';
const LINKS = (n) => Array.from({ length: n }, (_, i) => `<a href="#${i}" class="line">링크 ${i + 1}</a>`).join('');
const LINE = '.line{display:block;height:24px;color:#0b3d91}.line:focus-visible{outline-offset:-2px}';
Object.assign(GOOD, {
  'a modal dialog that only hides the page behind from a screen reader': [
    POPUP('<p>창 안의 글자</p><button>만들기</button> <button>닫기</button>', { modal: true }),
    GRAY,
    'aria-hidden-focus?',
  ],
  'a popup that closes when the focus leaves it': [POPUP('<p>보기 설정</p><button>표로 보기</button> <button>닫기</button>'), GRAY],
  'links that the edge of a box that scrolls cuts in the middle': [
    `<div style="height:58px;width:200px;overflow:auto">${LINKS(8)}</div>`,
    LINE,
    'color-contrast?',
  ],
  'icons whose hit areas of 24 px touch at a fraction of a pixel': [
    `<div style="display:flex;gap:8px;padding:8px 8.375px">${['위', '아래', '닫기'].map((label) => `<button aria-label="${label}" class="i"></button>`).join('')}</div>`,
    '.i{position:relative;width:16px;height:16px;padding:0;border:0;background:#333;border-radius:0}.i::after{content:"";position:absolute;inset:-4px}',
  ],
  'small buttons on a board that is moved by hand: at its edge, under a bar beside it and under a panel in it': [
    '<div style="position:relative;width:400px;height:200px"><div style="position:absolute;inset:0;overflow:hidden;touch-action:none"><div style="position:absolute;transform:translate(0px,0px)"><button class="s" aria-label="가장자리" style="left:-10px;top:60px"></button><button class="s" aria-label="막대 아래" style="left:100px;top:30px"></button><button class="s" aria-label="패널 아래" style="left:290px;top:100px"></button></div><div style="position:absolute;left:304px;top:60px;width:90px;height:120px;background:#fff;border:1px solid #777">패널</div></div><div style="position:absolute;left:0;top:0;width:400px;height:40px;background:#fff;border-bottom:1px solid #777">떠 있는 막대</div></div>',
    '.s{position:absolute;width:24px;height:24px;padding:0}',
  ],
  'a slider whose input lies in the knob that it draws': [
    '<div style="position:relative;width:200px;height:32px"><div class="knob"><input type="range" aria-label="크기" style="position:absolute;inset:0;width:100%;height:100%;margin:0;clip-path:inset(50%)"></div></div>',
    '.knob{position:absolute;left:80px;width:24px;height:24px;border-radius:50%;background:#0b62d6}.knob:has(:focus-visible){outline:2px solid #0b2a6b;outline-offset:2px}',
  ],
  'a date and a time, where the focus stops at every part': [
    '<label>기한 <input type="date" value="2026-12-27"></label> <label>때 <input type="datetime-local"></label> <button>저장</button>',
    'input{height:32px}',
  ],
  'a layout that a script changes one frame after the window, and a board that moves only after the first look': [
    '<div id="wide" style="width:1000px;border:1px solid #777"><button>첫 버튼</button></div><div style="position:fixed;inset:200px 0 0;overflow:hidden;touch-action:none"><div id="board" style="position:absolute;transform:translate(0px,0px)"><button id="near" style="position:absolute;left:1410px;top:20px;width:120px">걸친 카드</button><button id="far" style="position:absolute;left:1800px;top:20px;width:120px">먼 카드</button></div></div><script>{const later=(f)=>requestAnimationFrame(f);addEventListener("resize",()=>later(()=>{wide.style.width=innerWidth<800?"600px":"1000px"}));const slow=(el,to)=>{const box=el.getBoundingClientRect;el.getBoundingClientRect=()=>{if(document.activeElement===el)later(()=>{board.style.transform=to});return box.call(el)}};slow(near,"translate(-600px,0px)");slow(far,"translate(-1500px,0px)")}</script>',
    '',
  ],
  'a sticky header with room above the focus': [
    `<header style="position:sticky;top:0;height:60px;background:#fff;border-bottom:1px solid #777">머리말</header>${LINKS(60)}`,
    `html{scroll-padding-top:70px}${LINE}`,
  ],
});
Object.assign(BAD, {
  '40 a button on a board that its neighbour half covers': [
    '<div style="position:relative;width:400px;height:200px;overflow:hidden;touch-action:none"><div style="position:absolute;transform:translate(0px,0px)"><button aria-label="카드의 버튼" style="position:absolute;left:100px;top:60px;width:24px;height:24px;padding:0"></button><p style="position:absolute;left:114px;top:50px;width:90px;height:60px;margin:0;background:#fff;border:1px solid #777">이웃 카드</p></div></div>',
    '',
    'target',
    '',
  ],
  '32 a 14 px button at the end of a list that scrolls': [
    `<div style="height:90px;width:200px;overflow:auto;position:relative"><div style="height:200px"><button aria-label="지우기" style="position:absolute;right:0;top:40px;width:14px;height:14px;padding:0;border:0;background:#333"></button></div></div>`,
    '',
    'target',
    '',
  ],
  '33 a 14 px button in the corner of the window': [
    '<button aria-label="닫기" style="position:fixed;right:0;top:0;width:14px;height:14px;padding:0;border:0;background:#333"></button>',
    ':focus-visible{outline-offset:2px}',
    'target',
    '',
  ],
  '34 no ring in a popup that closes when the focus leaves it': [
    POPUP('<p>보기 설정</p><button class="no">표로 보기</button> <button class="no">닫기</button>'),
    `${GRAY}.no:focus-visible{outline:none}`,
    'ring',
    '',
  ],
  '35 a popup that keeps the focus though the page behind it is open': [
    POPUP('<p>보기 설정</p><button>표로 보기</button> <button>닫기</button>', { keeps: true }),
    GRAY,
    'trap',
    '',
  ],
  '36 pale text in a modal dialog': [
    POPUP('<p style="color:#aaa">창 안의 흐린 글자</p><button>만들기</button> <button>닫기</button>', { modal: true }),
    GRAY,
    'contrast',
    'color-contrast aria-hidden-focus?',
  ],
  '38 a button that a fixed header half hides for good': [
    '<div style="position:fixed;top:0;left:0;width:100%;height:40px;background:#fff;border-bottom:1px solid #777;z-index:9">머리글</div><button aria-label="반쯤 가려진 버튼" style="position:absolute;left:10px;top:30px;height:24px;width:60px"></button><div style="height:2000px"></div>',
    '',
    'target',
    'color-contrast?',
  ],
  '39 rows of 22 px at a fraction of a pixel': [
    `<div style="padding-top:.375px">${LINKS(6)}</div>`,
    `${LINE}.line{height:22px;line-height:22px}`,
    'target',
    'target-size',
  ],
  '37 a sticky header that hides the focus on the way back': [
    `<header style="position:sticky;top:0;height:60px;background:#fff;border-bottom:1px solid #777">머리말</header>${LINKS(60)}`,
    LINE,
    'hidden',
    '',
  ],
});
// ---- fields that show something else than their value, and things that go away with the focus ----
const NO = '.no:focus-visible{outline:none}';
const HEADER = '<header style="width:1000px;display:flex"><button>첫 버튼</button><span style="margin-left:auto">잘린 글</span></header>';
const field = (label, tag) => `<label>${label} ${tag}</label> `;
/** A popup that a script closes as soon as the focus is no longer in it, wherever it goes. */
const CLOSES = (body, script = '') =>
  `<button>앞 버튼</button><div id="pop" role="dialog" aria-label="보기 설정" style="position:absolute;left:300px;top:100px;padding:16px;background:#fff;border:1px solid #777">${body}</div><button>뒤 버튼</button><script>{const pop=document.getElementById('pop');pop.addEventListener('focusout',(e)=>{if(!pop.contains(e.relatedTarget))pop.remove()});${script};pop.querySelector('button').focus()}</script>`;
const EDITOR = (attributes = '') =>
  `<button>앞 버튼</button><input id="edit" aria-label="제목" value="글"${attributes}><button>뒤 버튼</button><script>edit.onblur=()=>edit.replaceWith(Object.assign(document.createElement('p'),{textContent:edit.value}));edit.focus()</script>`;
/** Things that show only while the focus is in them: a menu, and three links to skip parts of the page. */
const WITHIN = (name = '') =>
  `<nav class="skips" aria-label="건너뛰기"><a href="#a"${name}>본문으로</a> <a href="#b"${name}>찾기로</a></nav><div class="item"><button>메뉴</button><div class="menu"><a href="#c"${name}>표</a><a href="#d"${name}>보드</a></div></div><button>뒤 버튼</button>`;
const SHOWS =
  '.skips{position:absolute;top:-100px}.skips:focus-within{top:8px;background:#fff}.menu{display:none;position:absolute;top:160px;padding:8px}.item:focus-within .menu{display:grid;gap:8px}.menu a,.skips a{display:inline-block;height:28px;color:#0b3d91}';
const MOVED =
  '<div style="position:relative;height:300px;touch-action:none"><div style="position:absolute;transform:translate(20px,20px);width:3000px;height:200px"><button>카드 1</button><p style="position:absolute;left:640px;top:60px;width:200px">걸친 글입니다</p></div></div>';
Object.assign(GOOD, {
  'fields without a value whose text can be read, a large gray one, and an empty one in a pale frame': [
    `${field('보기', '<select><option value="" selected>전체 보기</option></select>')}${field('기한', '<input type="date">')}${field('파일', '<input type="file">')}${field('담당', '<select multiple><option>하나</option><option>둘</option></select>')}${field('정렬', '<select style="height:48px;font-size:28px;color:#8a8a8a;background:#fff"><option value="" selected>최근 순서</option></select>')}${field('이름', '<input style="border:0;border-bottom:4px solid;color:#8a8a8a">')}`,
    'select,input{height:32px}',
    'color-contrast?',
  ],
  'a popup that a script closes as soon as the focus is gone, with rings that a script draws around its buttons': [
    CLOSES(
      '<span class="ring"><button class="no">표로 보기</button></span> <span class="ring"><button class="no">닫기</button></span>',
      "for(const box of pop.querySelectorAll('.ring')){box.addEventListener('focusin',()=>box.classList.add('on'));box.addEventListener('focusout',()=>box.classList.remove('on'))}",
    ),
    `${NO}.ring{display:inline-block}.on{outline:3px solid #0b62d6}`,
  ],
  'a popup and a link that a script takes out of the page when it sees, without an event, that the focus is gone': [
    `<button>하나</button><div id="late" style="position:absolute;top:60px;left:300px;padding:8px;background:#fff;border:1px solid #888"><button>표로 보기</button></div><p>옮겼습니다. <a id="undo" href="https://example.com/">되돌리기</a></p><button>끝</button><script>for(const one of [late,undo]){let held=false;const look=()=>{const here=one.contains(document.activeElement);if(held&&!here){one.remove();return}held||=here;requestAnimationFrame(look)};look()}</script>`,
    'button{height:32px}a{display:inline-block;padding:4px}',
  ],
  'a field that a script closes when it loses the focus': [EDITOR(), 'input{height:32px}'],
  'a menu and links that show only while the focus is in them': [WITHIN(), SHOWS],
  'a page where the focus begins in the middle': [
    '<button>하나</button><button>둘</button><input id="word" aria-label="찾기"><button>셋</button><script>word.focus()</script>',
    'input{height:32px}',
  ],
  'an app that never scrolls, with a wide table that scrolls in its box and a board that is moved by hand': [
    `<header style="display:flex;gap:8px"><button>하나</button><span style="margin-left:auto">끝</span></header><div style="height:100px;overflow:auto" tabindex="0" role="region" aria-label="표"><table style="width:1300px"><tr><td>첫 칸</td><td style="text-align:right">마지막 칸</td></tr></table></div>${MOVED}`,
    'html,body{overflow:hidden;height:100%}[role=region]{outline-offset:-2px}',
  ],
  'a wide decoration and a board that is moved by hand, which only the window cuts': [
    `<div style="width:2000px;height:30px;background:#eee"></div>${MOVED}`,
    'body{overflow:hidden;height:100vh}',
  ],
  'buttons under a fixed bar of a page that scrolls in body': [
    `<div style="height:1500px">${Array.from({ length: 30 }, (_, i) => `<div style="height:44px"><button>줄 ${i + 1}</button></div>`).join('')}</div><footer style="position:fixed;left:0;right:0;bottom:0;height:60px;background:#fff;border-top:1px solid #777">막대</footer>`,
    'html{overflow:hidden;height:100%}body{overflow:auto;height:100%;scroll-padding-bottom:70px}',
  ],
});
Object.assign(BAD, {
  '41 a select in the color of the page, whose chosen option has an empty value': [
    field('보기', '<select style="color:#fff;background:#fff"><option value="" selected>전체 보기</option></select>'),
    'select{height:32px}',
    'contrast',
    'color-contrast?',
  ],
  '42 an empty date in a pale color': [
    field('기한', '<input type="date" style="height:32px;color:#ccc">'),
    '',
    'contrast',
    'color-contrast?',
  ],
  '43 a pale field for a file': [field('파일', '<input type="file" style="height:32px;color:#ccc">'), '', 'contrast', 'color-contrast'],
  '44 a list in the color of the page, of which nothing is chosen': [
    field('담당', '<select multiple style="color:#fff;background:#fff"><option>하나</option><option>둘</option></select>'),
    '',
    'contrast',
    'color-contrast?',
  ],
  '45 a button that only the browser names, in the color of the page': [
    '<form><input type="submit" style="height:32px;color:#fff;background:#fff;border:1px solid #333"></form>',
    '',
    'contrast',
    'color-contrast?',
  ],
  '46 no ring in a popup that a script closes as soon as the focus is gone': [
    CLOSES('<button class="no">표로 보기</button> <button class="no">닫기</button>'),
    NO,
    'ring',
    '',
  ],
  '47 no ring on links that show only while the focus is in their box': [WITHIN(' class="no"'), `${SHOWS}${NO}`, 'ring', ''],
  '48 no ring on a field that a script closes when it loses the focus': [
    EDITOR(' class="no" style="caret-color:transparent"'),
    `input{height:32px}${NO}`,
    'ring',
    '',
  ],
  '49 a button that keeps Tab, above the field where the focus begins': [
    '<button id="keeps">못 나감</button><input id="word" aria-label="찾기"><button>뒤 버튼</button><script>keeps.onkeydown=(e)=>{if(e.key==="Tab"&&!e.shiftKey)e.preventDefault()};word.focus()</script>',
    'input{height:32px}',
    'trap',
    '',
  ],
  '50 a window that does not scroll, because body says so, and cuts off a header at 720 px': [
    HEADER,
    'body{overflow:hidden}',
    'overflow',
    '',
  ],
  '51 a body that cuts off a header in a window that scrolls': [HEADER, 'html{overflow-x:auto}body{overflow-x:clip}', 'overflow', ''],
  '52 a page that scrolls in body and is wider than the window at 200%': [
    '<div style="width:1000px;height:1200px;background:#eee">넓은 상자</div>',
    'html{overflow:hidden;height:100%}body{overflow:auto;height:100%}',
    'overflow',
    '',
  ],
});
// ---- a board that a person moves by hand, and what lies in and over a field ----
/** The board of the design: a frame, the board that says `touch-action: none`, and a layer of no size that a script moves. `beside` lies on the board and not in the layer. */
const BOARD = (inside, beside = '', layer = 'transform:translate(20px,20px)') =>
  `<div style="position:fixed;inset:60px 0 0;overflow:hidden"><div style="position:absolute;inset:0;overflow:hidden;touch-action:none"><div style="position:absolute;top:0;left:0;${layer}">${inside}</div>${beside}</div></div>`;
const CARD = (left, inside) =>
  `<div style="position:absolute;translate:${left}px 30px;width:200px;padding:8px;border:1px solid #777;background:#fff;overflow:hidden">${inside}</div>`;
const AT = (left, label) => `<button style="position:absolute;left:${left}px;top:0;width:120px">${label}</button>`;
const INPUT = (style) =>
  `<input class="p" aria-label="찾기" placeholder="이슈를 검색하세요" style="width:240px;height:36px;color:#111;${style}">`;
add({
  good: {
    'a board like the one of the design: cards that shorten their titles, and names of columns that move with it in a box of their own': [
      BOARD(
        CARD(
          0,
          '<p style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">말줄임으로 줄어드는 아주 긴 카드 제목입니다</p><p style="overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2">두 줄만 보이는 긴 설명입니다 두 줄만 보이는 긴 설명입니다 두 줄만 보이는 긴 설명입니다</p><button>열기</button>',
        ) +
          CARD(600, '<button>걸친 카드</button>') +
          CARD(900, '<button>먼 카드</button>'),
        `<div style="position:absolute;inset:0;overflow:hidden;pointer-events:none">${[20, 650, 920].map((left, i) => `<b style="position:absolute;left:0;top:0;white-space:nowrap;transform:translateX(${left}px)">${i + 1}번째 단계</b>`).join('')}</div>`,
      ),
      '',
      'color-contrast?',
    ],
    'a board that is fixed to the window, cuts nothing itself and moves with translate': [
      `<div style="position:fixed;inset:60px 0 0;touch-action:none"><div style="position:absolute;translate:20px 20px;scale:1">${AT(0, '카드 1')}${AT(660, '카드 2')}</div></div>`,
      '',
    ],
    'a board that only the frame around it cuts, with a small button at the edge': [
      `<div style="position:relative;width:600px;height:200px;overflow:hidden;border:1px solid #777"><div style="height:200px;touch-action:none"><div style="position:absolute;transform:translate(20px,20px)">${AT(0, '카드 1')}<button aria-label="더 보기" style="position:absolute;left:562px;top:0;width:24px;height:24px;padding:0"></button>${AT(660, '카드 2')}</div></div></div>`,
      '',
    ],
  },
  bad: {
    '53 a card on a board that cuts its own title and its button': [
      BOARD(
        CARD(
          0,
          '<p style="width:120px;overflow:hidden;white-space:nowrap">아주 긴 카드 제목이 말줄임 없이 잘립니다</p><button style="width:90px;overflow:hidden;white-space:nowrap;text-align:left">아주 긴 이름의 버튼입니다</button>',
        ),
      ),
      '',
      'overflow',
      '',
    ],
    '54 a lane that moves with the board and cuts a card': [
      BOARD(`<div style="position:relative;width:400px;height:80px;overflow:hidden;border:1px solid #777">${AT(340, '걸친 카드')}</div>`),
      '',
      'overflow',
      '',
    ],
    '55 a toolbar on a board that does not move with it': [
      BOARD(
        AT(0, '카드'),
        '<div style="position:absolute;left:600px;top:10px;display:flex;gap:8px"><button>확대</button><button>축소</button><button>맞춤</button></div>',
      ),
      '',
      'overflow',
      '',
    ],
    '56 a card on a board that shows 14 px of a button': [
      BOARD(
        '<div style="position:relative;width:100px;height:60px;overflow:hidden;background:#fff"><button aria-label="닫기" style="position:absolute;left:-10px;top:10px;width:24px;height:24px;padding:0;border:0;background:#333"></button></div>',
      ),
      '',
      'target',
      '',
    ],
    '57 a dialog on a board that is wider than the window at 200%': [
      BOARD(
        AT(0, '카드'),
        '<div style="position:fixed;left:50%;top:80px;width:900px;transform:translateX(-50%);display:flex;justify-content:space-between;border:1px solid #777;background:#fff"><p>제목</p><button>닫기</button></div>',
      ),
      '',
      'overflow',
      '',
    ],
  },
});
add({
  good: {
    'fields and a link that can be read, with thick frames, a sign in the box, a shadow and an underline of other strengths': [
      `${INPUT('border:4px solid')} <span style="position:relative"><b style="position:absolute;left:180px;top:0;color:#767676">Ctrl K</b><input aria-label="명령" value="찾기" style="width:240px;height:36px;color:#111"></span> ${field('이름', '<input value="글자" style="border:0;border-bottom:4px solid;color:#111;height:32px">')}${field('보기', '<select style="border:4px solid;color:#111;background:#fff;height:36px"><option value="" selected style="color:#fff">전체 보기</option></select>')}${field('요약', '<textarea style="border:0;box-shadow:inset 0 -4px;color:#111">요약</textarea>')}<p><a href="#x" style="display:inline-block;padding:4px;color:#111;text-decoration:underline 2px #ddd">또렷한 링크</a></p>`,
      '.p::placeholder{color:#666}',
    ],
  },
  bad: {
    '58 a pale placeholder above a thick line in the color of its field': [
      INPUT('border:0;border-bottom:4px solid'),
      '.p::placeholder{color:#ccc}',
      'contrast',
      '',
    ],
    '59 a pale placeholder below a longer label in the same box': [
      '<div style="position:relative;width:240px"><label for="who" style="position:absolute;left:9px;top:4px;font-size:11px;line-height:14px">담당하는 분의 이름</label><input id="who" class="p" placeholder="홍길동" style="width:240px;height:48px;padding:18px 8px 4px;border:1px solid #777;color:#111;box-sizing:border-box"></div>',
      '.p::placeholder{color:#ccc}',
      'contrast',
      '',
    ],
    '60 options in the color of the page, in a list with a thick frame': [
      field(
        '담당',
        '<select multiple style="border:4px solid;color:#111;background:#fff"><option style="color:#fff">하나</option><option style="color:#fff">둘</option></select>',
      ),
      '',
      'contrast',
      '',
    ],
    '61 a pale placeholder above a line that a shadow draws in its field': [
      INPUT('border:0;box-shadow:inset 0 -4px'),
      '.p::placeholder{color:#ccc}',
      'contrast',
      '',
    ],
    '62 a pale link with a dark underline': [
      '<p><a href="#x" style="display:inline-block;padding:4px;color:#ccc;text-decoration:underline 2px #111">흐린 링크 글자</a></p>',
      '',
      'contrast',
      'color-contrast',
    ],
  },
});
// ---- boxes that cut something with a place of its own, gradients, and the rows of a field ----
/** A box that cuts a button with a place of its own. Whether it holds the button at all is up to `style`. */
const CUT = (style, position = 'absolute') =>
  `<div style="${style};width:200px;height:80px;overflow:hidden;border:1px solid #777"><button style="position:${position};left:150px;top:10px;width:120px">잘린 버튼</button></div>`;
/** The same board with something before its layer: it lies below the layer, unless it says `z-index`. */
const FIRST = (before, inside) =>
  BOARD('').replace(
    '<div style="position:absolute;top:0;left:0;transform:translate(20px,20px)"></div>',
    () => `${before}<div style="position:absolute;top:0;left:0;transform:translate(20px,20px)">${inside}</div>`,
  );
/** A small button at some place, and a box of 100 x 60 px around it. */
const SMALL = (place, size = 24) =>
  `<button aria-label="닫기" style="position:absolute;${place};width:${size}px;height:${size}px;padding:0;border:0;background:#333"></button>`;
const BOX = (inside) => `<div style="position:relative;width:100px;height:60px;overflow:hidden;background:#fff">${inside}</div>`;
const GRADIENT = (end) =>
  `background:linear-gradient(90deg,#111,${end});-webkit-background-clip:text;background-clip:text;color:transparent;width:max-content`;
const WHO = (style = '') =>
  `<div style="position:relative;width:240px"><label for="who" style="position:absolute;left:4px;top:2px;font-size:15px;line-height:20px;white-space:nowrap">담당하는 분의 전체 이름입니다</label><input id="who" placeholder="홍길동" style="width:100px;height:40px;padding:18px 4px 2px;border:1px solid #777;color:#111;box-sizing:border-box${style}"></div>`;
const CLOSE = (color) =>
  `<p style="margin:0;font-size:14px;line-height:1;color:${color}">바로 위 작은 글<b style="display:block;font-size:16px;color:#111">묶음별 항목 값 정렬</b></p>`;
add({
  good: {
    'a popover opened from a card that cuts what sticks out of it': [
      `<div style="translate:20px 0px;width:200px;height:40px;overflow:hidden;border:1px solid #777"><button>카드 1</button><div id="pop" popover="manual" style="margin:0;left:300px;top:200px;width:260px;padding:8px;border:1px solid #777"><button>표로 보기</button></div></div><script>pop.showPopover()</script>`,
      '',
    ],
    'a modal dialog with one button, opened from a card that cuts what sticks out of it': [
      `<div style="translate:20px 0px;width:200px;height:40px;overflow:hidden;border:1px solid #777"><button>카드 1</button><dialog id="box" aria-label="창" style="width:400px"><p>창 안의 글자</p><button>확인</button></dialog></div><script>box.showModal()</script>`,
      '',
    ],
    'a board with two layers that move alike, and before them a toolbar and the name of a column': [
      FIRST(
        `<div style="position:absolute;z-index:9;left:8px;bottom:16px;transform:translateZ(0);display:flex;gap:8px"><button>확대</button><button>맞춤</button></div><b style="position:absolute;left:0;top:200px;white-space:nowrap;translate:660px 0;pointer-events:none">둘째 단계의 이름</b><div style="position:absolute;top:0;left:0;width:2000px;height:400px;transform:translate(20px,20px)"></div>`,
        `${AT(0, '카드 1')}${AT(660, '카드 2')}`,
      ),
      '',
      'color-contrast?',
    ],
  },
  bad: {
    '63 a card that holds a fixed button because of its filter, and cuts it': [CUT('filter:opacity(1)', 'fixed'), '', 'overflow', ''],
    '64 a wide toolbar over a board that a script moves by pixels, before the layer': [
      FIRST(
        '<div style="position:absolute;z-index:9;left:0;bottom:16px;transform:translate(8px,0);width:900px;display:flex;justify-content:space-between"><button>확대</button><button>맞춤</button></div>',
        `${AT(0, '카드 1')}${AT(660, '카드 2')}`,
      ),
      '',
      'overflow',
      '',
    ],
    '65 a card whose clip-path cuts a title that lies in the box around it': [
      '<div style="position:relative;height:120px"><div style="width:200px;height:80px;background:#eee;clip-path:inset(0 round 8px)"><p style="position:absolute;left:8px;top:8px;margin:0;white-space:nowrap">아주 긴 제목이 카드의 오른쪽 끝에서 잘립니다 정말로</p></div></div>',
      '',
      'overflow',
      'color-contrast?',
    ],
    '66 a tooltip over a board that lets the pointer through': [
      BOARD(
        AT(0, '카드'),
        '<div role="tooltip" style="position:absolute;left:0;top:0;transform:translate(600px,60px);width:220px;pointer-events:none;background:#111;color:#fff">카드에 대한 긴 설명이 여기에 이어집니다</div>',
      ),
      '',
      'overflow',
      '',
    ],
    '67 a dialog opened from a card on a board, wider than the window at 200%': [
      `${BOARD(CARD(0, '<button>카드</button><dialog id="box" aria-label="창" style="width:900px;max-width:none"><p style="text-align:right">창의 오른쪽 글자</p><button>확인</button></dialog>'))}<script>box.showModal()</script>`,
      '',
      'overflow',
      '',
    ],
  },
});
add({
  good: {
    'buttons of which a list, a row, a board, a popup and the page show less than half for the moment, and one with 24 px between two signs':
      [
        `<div style="position:relative;height:3000px">${SMALL('left:300px;top:170px', 52).replace('<button', '<button tabindex="-1"')}<div role="dialog" aria-label="보기" style="position:absolute;left:310px;top:166px;width:80px;height:60px;background:#fff;border:1px solid #777">보기</div><div style="position:absolute;left:300px;top:250px">${SMALL('left:0;top:0', 52)}<i style="position:absolute;left:-4px;top:12px;width:18px;height:28px;background:#fc0"></i><i style="position:absolute;left:38px;top:12px;width:18px;height:28px;background:#fc0"></i></div>${SMALL('left:10px;top:86px')}${SMALL('left:50px;top:990px')}<div id="list" tabindex="0" role="region" aria-label="목록" style="position:absolute;top:150px;width:200px;height:80px;overflow:auto;outline-offset:-2px"><div style="height:300px">${SMALL('left:10px;top:70px')}${SMALL('left:50px;top:26px')}</div></div><div id="row" tabindex="0" role="region" aria-label="줄" style="position:absolute;top:250px;width:200px;height:60px;overflow:auto;outline-offset:-2px"><div style="width:600px">${SMALL('left:26px;top:10px')}${SMALL('left:230px;top:10px')}</div></div><div style="position:absolute;top:330px;width:200px;height:60px;overflow:hidden;touch-action:none"><div style="position:absolute;transform:translate(0px,0px)">${SMALL('left:-14px;top:10px')}${SMALL('left:190px;top:10px')}</div></div></div><script>list.scrollTop=40;row.scrollLeft=40;scrollTo(0,150)</script>`,
        'h1{margin:0;height:50px}',
      ],
  },
  bad: {
    '68 a button at the edge of the window that Tab passes by, and of which its neighbour leaves 10 px': [
      `<div role="toolbar" aria-label="도구" style="position:relative;height:80px"><button>첫 도구</button>${SMALL('left:0;top:40px').replace('<button', '<button tabindex="-1"')}<span style="position:absolute;left:10px;top:36px;width:60px;height:32px;background:#fff">이웃</span></div>`,
      '',
      'target',
      '',
    ],
    '69 a list that scrolls only up and down and cuts a button at its left side': [
      `<div tabindex="0" role="region" aria-label="목록" style="position:relative;width:200px;height:80px;overflow:hidden auto"><div style="height:300px">${SMALL('left:-14px;top:10px')}</div></div>`,
      '',
      'target',
      '',
    ],
    '70 a button of which the left edge of the window leaves 10 px': [SMALL('left:-14px;top:100px'), '', 'target', ''],
    '71 a list that a person has scrolled a little, and that leaves 23 px of a button at its start': [
      `<div id="list" tabindex="0" role="region" aria-label="목록" style="position:relative;width:200px;height:80px;overflow:auto"><div style="width:600px;height:300px">${SMALL('left:-4px;top:10px', 27)}</div></div><script>list.scrollLeft=4</script>`,
      '',
      'target',
      '',
    ],
  },
});
add({
  good: {
    'letters of nested parts cut out of a dark gradient, and a line close above the title in its paragraph': [
      `<h2 style="font-size:24px;${GRADIENT('#0b3d91')}">제목 <a href="#x"><b><span>안의 이름</span></b></a> 끝</h2>${CLOSE('#555')}`,
      '',
      'color-contrast?',
    ],
    'a label larger than its field, a list with a choice that is off and a row that its edge cuts, and rows of a text that its edge cuts': [
      `${WHO()}<select multiple aria-label="고르기" style="height:46px;width:200px;font-size:16px;color:#111;background:#fff;border:1px solid #333"><option disabled>먼저 고르세요</option><option>첫째 사람</option><option selected>둘째 사람</option></select> <textarea aria-label="요약" style="width:120px;height:43px;line-height:normal;font-size:16px;color:#111;border:1px solid #333;padding:4px">첫째 줄\n제목\n===\n끝</textarea>`,
      '::placeholder{color:#555}',
      'color-contrast?',
    ],
  },
  bad: {
    '72 a pale placeholder below a label and a hint that touch, and are both larger than its field': [
      WHO().replace(
        '<label',
        '<span style="position:absolute;left:84px;top:18px;font-size:15px;line-height:20px;white-space:nowrap">비우면 저장하지 않고 한 번 더 묻습니다</span><label',
      ),
      '::placeholder{color:#ccc}',
      'contrast',
      'color-contrast?',
    ],
    '73 a pale second row in a list below a longer dark one': [
      field(
        '담당',
        '<select multiple style="height:80px;width:260px;font-size:16px;color:#111;background:#fff"><option>아주 길고 선명하게 잘 보이는 첫째 줄</option><option style="color:#ccc">흐린 둘째</option></select>',
      ),
      '',
      'contrast',
      'color-contrast?',
    ],
    '74 a second row of a text in the color of its ground': [
      '<textarea aria-label="요약" style="width:280px;height:90px;line-height:36px;font-size:16px;color:#111;background:linear-gradient(180deg,#fff 0%,#fff 45%,#222 45%,#222 100%);border:1px solid #333;padding:4px">아주 길고 선명한 첫째 줄입니다\n안 보임</textarea>',
      '',
      'contrast',
      'color-contrast?',
    ],
    '75 a pale line close above the dark title in its paragraph': [CLOSE('#ccc'), '', 'contrast', 'color-contrast color-contrast?'],
    '76 letters of a nested part cut out of a gradient that is too light at its end': [
      `<h2 style="font-size:24px;${GRADIENT('#ddd')}"><span>끝으로 갈수록 흐려지는 제목입니다</span></h2>`,
      '',
      'contrast',
      'color-contrast?',
    ],
  },
});
// ---- what hides a control for the moment, letters that cross something dark, a board that nobody has moved yet, and boxes that a clip-path cuts ----
const TINY = (wide, high, place, rest = '') =>
  `<button aria-label="닫기"${rest} style="position:absolute;${place};width:${wide}px;height:${high}px;padding:0;border:0;border-radius:0;background:#333"></button>`;
const AFTER = '.after::after{content:"";position:absolute;inset:-6px}.wide::after{content:"";position:absolute;inset:-10px}';
const LARGE = ' class="after"';
const LATER = ' tabindex="-1"';
const REST = 'transform:translate(0px,0px)';
const LIST = (style, inside, script = '') =>
  `<div id="list" tabindex="0" role="region" aria-label="목록" style="position:relative;width:200px;overflow:auto;outline-offset:-2px;${style}">${inside}</div>${script ? `<script>${script}</script>` : ''}`;
const TITLE = (top, label) => `<div style="position:sticky;top:0;height:32px;margin-top:${top}px;background:#eee;z-index:1">${label}</div>`;
const TOOLS = (style) =>
  `<div style="position:absolute;width:900px;display:flex;justify-content:space-between;background:#fff;${style}"><button>확대</button><button>맞춤</button></div>`;
const LONG = '<p style="margin:0;white-space:nowrap">아주 긴 제목이 카드의 오른쪽 끝에서 잘립니다 정말로</p>';
const PATH = (value, inside) => `<div style="position:relative;width:240px;height:80px;background:#eee;clip-path:${value}">${inside}</div>`;
add({
  good: {
    'small icons with a large hit area of which a popup, a list and a sticky header show half, a wide button of which the window shows 3 px, and a box whose label of two lines is cut by its list':
      [
        `<header style="position:sticky;top:0;height:60px;background:#fff;z-index:2">머리글</header><div style="height:3000px">${TINY(16, 16, 'left:20px;top:350px', LARGE + LATER)}${TINY(16, 16, 'left:300px;top:500px', LARGE + LATER)}<div role="dialog" aria-label="보기" style="position:absolute;left:200px;top:480px;width:108px;height:60px;background:#fff">보기</div><button style="position:absolute;left:20px;top:1197px;width:300px">넓은 버튼</button><div style="height:400px"></div>${LIST('height:90px', `<div style="height:400px">${TINY(16, 16, 'left:20px;top:78px', LARGE)}<label style="position:absolute;left:60px;top:66px;width:90px;font-size:14px;line-height:20px"><input type="checkbox" style="margin:0 4px 0 0">두 줄로 이어지는 이름</label></div>`)}</div><script>scrollTo(0,300)</script>`,
        `html{scroll-padding:70px 0}${AFTER}`,
      ],
    'a card whose button shows only in the gap between a toolbar and the edge of its board, with a sign over the middle of that board': [
      BOARD(
        `${AT(0, '카드 1')}${TINY(100, 24, 'left:1330px;top:300px', LATER)}`,
        '<div role="toolbar" aria-label="도구" style="position:absolute;right:16px;top:280px;width:120px;height:120px;background:#fff;border:1px solid #777"></div><div style="position:absolute;left:620px;top:260px;width:200px;height:200px;background:#eee"></div>',
      ),
      '',
    ],
  },
  bad: {
    '77 a button 14 px high that the lower edge of the window cuts, in a page that scrolls': [
      `<div style="height:3000px">${TINY(32, 14, 'left:20px;top:893px')}</div>`,
      '',
      'target',
      '',
    ],
    '78 a small icon whose large hit area a sign covers at one corner': [
      `<div style="position:relative;height:120px">${TINY(14, 14, 'left:300px;top:40px', ' class="wide"')}<i style="position:absolute;left:312px;top:52px;width:60px;height:40px;background:#fc0"></i></div>`,
      AFTER,
      'target',
      '',
    ],
    '79 a list whose title leaves 20 px for buttons of 32 px': [
      LIST(
        'height:52px;scroll-padding-top:32px',
        `${TITLE(0, '첫 묶음')}${[1, 2, 3, 4, 5, 6].map((n) => `<button style="display:block;margin:8px">줄 ${n}</button>`).join('')}`,
      ),
      '',
      'target',
      '',
    ],
    '80 a small icon whose large hit area lies under the next title of its list': [
      LIST(
        'height:160px',
        `<div style="height:600px">${TITLE(0, '첫 묶음')}${TINY(16, 16, 'left:20px;top:64px', LARGE)}${TITLE(48, '둘째 묶음')}</div>`,
        'list.scrollTop=10',
      ),
      AFTER,
      'target',
      '',
    ],
    '81 a button without a ring in a menu that closes when something scrolls': [
      `${LIST('height:60px', `<div style="height:300px">${TINY(32, 32, 'left:20px;top:46px', LATER)}</div>`)}<div id="menu" role="dialog" aria-label="보기 설정" style="position:absolute;left:400px;top:100px;padding:16px;background:#fff"><button class="no">표로 보기</button></div><script>document.addEventListener('scroll',()=>menu.remove(),true)</script>`,
      NO,
      'ring',
      '',
    ],
  },
});
add({
  good: {
    'a dark label across the letters of its field, and white letters that a dark shadow or a dark outline shows': [
      `<div style="position:relative;width:260px"><label for="who" style="position:absolute;left:12px;top:14px;font-size:16px;font-weight:700;line-height:20px;color:#111">담당하는 분</label><input id="who" placeholder="이슈를 검색해 보세요" style="width:260px;height:44px;padding:8px;border:1px solid #777;color:#111;box-sizing:border-box"></div><p style="color:#fff;font-size:20px;text-shadow:0 0 2px #000,0 0 2px #000,0 0 2px #000,0 0 2px #000">그림자로 보이는 글자</p><p style="color:#fff;font-size:24px;-webkit-text-stroke:3px #111;paint-order:stroke">테두리로 보이는 글자</p>`,
      '::placeholder{color:#767676}',
    ],
  },
  bad: {
    '82 a white label on the dark edge of its field': [
      '<div style="position:relative;width:260px;margin-top:20px"><label for="who" style="position:absolute;left:12px;top:-9px;font-size:14px;line-height:20px;color:#fff">담당하는 분의 이름</label><input id="who" value="홍길동" style="width:260px;height:44px;padding:8px;border:2px solid #111;color:#111;box-sizing:border-box"></div>',
      '',
      'contrast',
      'color-contrast?',
    ],
    '83 a small pale label over the large dark letters of its field': [
      '<div style="position:relative;width:260px"><label for="who" style="position:absolute;left:12px;top:14px;font-size:12px;line-height:16px;color:#ccc">담당하는 분의 이름</label><input id="who" value="검색할 이슈" style="width:260px;height:44px;padding:4px 8px;border:1px solid #777;color:#111;font-size:26px;font-weight:700;box-sizing:border-box"></div>',
      '',
      'contrast',
      'color-contrast',
    ],
    '84 a small pale line across two large dark ones that touch': [
      '<div style="position:relative;height:64px;font-size:26px;font-weight:700;line-height:28px;white-space:nowrap"><p style="position:absolute;left:0;top:0;margin:0">크고 짙은 첫째 줄</p><p style="position:absolute;left:0;top:26px;margin:0">크고 짙은 둘째 줄</p><p style="position:absolute;left:4px;top:27px;margin:0;font-size:12px;font-weight:400;line-height:16px;color:#ccc">작고 흐린 글이 여기에 있습니다</p></div>',
      '',
      'contrast',
      'color-contrast color-contrast?',
    ],
    '85 a small pale line under a large dark part of itself': [
      '<p style="position:relative;width:max-content;font-size:12px;color:#ccc">작고 흐린 글<b style="position:absolute;left:0;top:-10px;font-size:26px;white-space:nowrap;color:#111">크고 짙은 글자</b></p>',
      '',
      'contrast',
      'color-contrast?',
    ],
    '86 letters in the magenta of their ground, under dark ones of their ::before': [
      '<p class="two" style="position:relative;width:max-content;padding:8px;color:#f0f;background:#f0f">바탕과 같은 색</p>',
      '.two::before{content:"크고 짙은 글자들";position:absolute;left:4px;top:-2px;font-size:26px;white-space:nowrap;color:#111}',
      'contrast',
      'color-contrast?',
    ],
  },
});
add({
  good: {
    'a board that nobody has moved yet, with two layers of cards and the names of its columns in a strip over them': [
      BOARD(
        AT(0, '카드 1'),
        `<div style="position:absolute;z-index:1;left:0;top:0;${REST}">${AT(660, '카드 2')}</div><div style="position:absolute;z-index:2;left:0;top:0;width:100%;height:32px;pointer-events:none;transform:translateX(0px)"><b style="position:absolute;left:660px;top:0;white-space:nowrap">둘째 단계의 이름</b></div>`,
        REST,
      ),
      '',
      'color-contrast?',
    ],
    'a box that its clip-path cuts far outside, and a text for a screen reader that only a clip-path hides': [
      `${PATH('inset(0px -300px 0px 0px)', LONG)}<span style="position:absolute;clip-path:inset(50%);white-space:nowrap">화면을 읽어 주는 프로그램만 읽는 긴 설명입니다</span>`,
      '',
      'color-contrast?',
    ],
  },
  bad: {
    '87 a wide toolbar at the upper left corner of a board that nobody has moved yet': [
      BOARD('<button style="position:absolute;left:0;top:120px">카드 1</button>', TOOLS(`z-index:9;left:0;top:0;${REST}`), REST),
      '',
      'overflow',
      '',
    ],
    '88 the same toolbar in a box that has the z-index': [
      BOARD(
        `${AT(0, '카드 1')}${AT(660, '카드 2')}`,
        `<div style="position:absolute;z-index:9;inset:0;pointer-events:none">${TOOLS(`left:0;top:120px;pointer-events:auto;${REST}`)}</div>`,
        REST,
      ),
      '',
      'overflow',
      'color-contrast?',
    ],
    '89 a card that a clip-path with xywh() and calc() cuts at 60% of its width': [
      PATH('xywh(0 0 calc(100% - 40%) 100%)', '<p style="margin:0;white-space:nowrap">카드 안에서 잘리는 제목</p>'),
      '',
      'overflow',
      '',
    ],
    '90 a hint over a board that has a layer of its own but is not moved': [
      BOARD(
        AT(0, '카드 1'),
        '<p style="position:absolute;left:560px;bottom:8px;margin:0;white-space:nowrap;transform:translateZ(0);pointer-events:none">두 손가락으로 보드를 옮길 수 있습니다</p>',
        REST,
      ),
      '',
      'overflow',
      'color-contrast?',
    ],
    '91 a button of which a clip-path leaves a corner of 6 px': [
      PATH('inset(0 0 70% 50%)', TINY(32, 32, 'left:94px;top:18px', LATER)),
      '',
      'target',
      '',
    ],
  },
});
// ---- shadows, outlines and emoji whose pixels are not those of the letters, and what stands still over a board that nobody has moved yet but is written like its layer ----
const CARDS = `${AT(0, '카드 1')}${AT(660, '카드 2')}`;
const COVER = (style, tools) => `<div style="position:absolute;${style}">${TOOLS(`left:0;top:300px;${tools}`)}</div>`;
add({
  good: {
    'white letters that a hard dark shadow shows beside a white outline, a dark outline beside a pale shadow, and one soft dark glow; an emoji alone and one before a dark word':
      [
        '<p style="color:#fff;font-size:20px;-webkit-text-stroke:1px #fff;text-shadow:2px 2px 0 #111">그림자로 보이는 글자</p><p style="color:#fff;font-size:24px;-webkit-text-stroke:2px #111;paint-order:stroke;text-shadow:4px 4px 0 #ddd">테두리로 보이는 글자</p><p style="color:#fff;font-size:16px;text-shadow:0 0 2px #000,0 0 2px #000">은은하게 보이는 글자</p><p style="font-size:16px;color:#111">🚀</p><p style="font-size:16px;color:#111">⚫ 됨</p>',
        '',
        'color-contrast?',
      ],
  },
  bad: {
    '92 a white title with a soft white glow across a dark line': [
      '<div style="position:relative;height:60px"><i style="position:absolute;left:0;top:14px;width:300px;height:6px;background:#111"></i><p style="position:absolute;left:12px;top:0;margin:0;font-size:24px;line-height:36px;white-space:nowrap;color:#fff;text-shadow:0 0 12px #fff,0 0 12px #fff,0 0 12px #fff">하얗게 번진 제목</p></div>',
      '',
      'contrast',
      'color-contrast?',
    ],
    '93 pale letters with a pale outline across large dark ones': [
      '<div style="position:relative;height:40px"><b style="position:absolute;left:0;top:0;font-size:26px;white-space:nowrap;color:#111">크고 짙은 글자들</b><span style="position:absolute;left:4px;top:6px;font-size:14px;white-space:nowrap;color:#ddd;-webkit-text-stroke:1px #eee">작고 흐린 글자</span></div>',
      '',
      'contrast',
      'color-contrast',
    ],
    '94 a white word behind a black emoji': [
      '<p style="width:max-content;font-size:16px;color:#fff">⚫ 됨</p>',
      '',
      'contrast',
      'color-contrast?',
    ],
  },
});
add({
  good: {
    'a board at 90% that nobody has moved yet: a sign, a layer of cards as large as the board, and one without a size that holds a line of 3000 px':
      [
        BOARD(
          '<b style="position:absolute;left:0;top:60px;white-space:nowrap">첫 줄</b>',
          `<div style="position:absolute;inset:0;transform-origin:0 0;${REST} scale(0.9)">${AT(0, '카드 1')}${AT(720, '카드 2')}</div><div style="position:absolute;left:0;top:0;transform-origin:0 0;${REST} scale(0.9)"><i style="position:absolute;left:0;top:90px;width:3000px;height:1px;background:#777"></i>${AT(900, '표지')}</div>`,
          `transform-origin:0 0;${REST} scale(0.9)`,
        ),
        '',
        'color-contrast?',
      ],
    'a board that nobody has moved yet, with higher cards in a layer as large as that of the lines, and a strip of names that is written like them':
      [
        BOARD(
          '<b style="position:absolute;left:0;top:60px;white-space:nowrap">첫 줄</b>',
          `<div style="position:absolute;z-index:1;left:0;top:0;width:2000px;height:300px;${REST}">${CARDS}</div><div style="position:absolute;z-index:2;left:0;top:0;width:100%;height:32px;pointer-events:none;${REST}"><b style="position:absolute;left:660px;top:0;white-space:nowrap">둘째 단계의 이름</b></div>`,
          `width:2000px;height:300px;${REST}`,
        ),
        '',
        'color-contrast?',
      ],
  },
  bad: {
    '95 a hint before the layer of a board that nobody has moved yet, written like that layer': [
      BOARD(
        '',
        `<p style="position:absolute;left:560px;bottom:8px;margin:0;white-space:nowrap;pointer-events:none;${REST}">두 손가락으로 보드를 옮길 수 있습니다</p><div style="position:absolute;left:0;top:0;${REST}">${AT(0, '카드 1')}</div>`,
        'display:none',
      ),
      '',
      'overflow',
      'color-contrast?',
    ],
    '96 a wide toolbar in a box as large as such a board and its layer, without a z-index': [
      BOARD(CARDS, COVER(`inset:0;pointer-events:none;${REST}`, 'pointer-events:auto'), `right:0;bottom:0;${REST}`),
      '',
      'overflow',
      'color-contrast?',
    ],
    '97 the same toolbar in a higher box before the layer, in one that has the margin of the layer': [
      BOARD(
        '',
        `<div style="position:absolute;z-index:9;inset:0;pointer-events:none">${COVER('inset:0;transform:translate(20px,20px)', 'pointer-events:auto')}</div><div style="position:absolute;left:0;top:0;transform:translate(20px,20px)">${CARDS}</div>`,
        'display:none',
      ),
      '',
      'overflow',
      'color-contrast?',
    ],
    '98 the same toolbar in a box without a size, over a board that nobody has moved yet': [
      BOARD(CARDS, COVER(`z-index:9;left:0;top:0;${REST}`, ''), REST),
      '',
      'overflow',
      '',
    ],
  },
});
