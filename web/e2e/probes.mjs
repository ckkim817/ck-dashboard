// What axe-core 4.14.1 does not see: where the keyboard goes, whether a person can see it there, how big a control really is, and the colors that end up on the screen.
// axe reads the DOM and the styles. These read the hit test of the browser and the pixels. Each returns [{ kind, text }], and an empty list means that nothing is wrong.
// Run `keyboard` last: a popup closes when the focus leaves it, and the others would not see it any more.
// While one control is looked at, the page does not hear that the focus is away for a moment, so a popup stays open until the walk itself leaves it.
// Start the browser with `--disable-frame-rate-limit`: a picture of one control then takes 2 ms instead of 34, because it does not wait for two frames. The answers are the same without it.
const RING = 3; // contrast between with and without focus (WCAG 1.4.11)
const SIZE = 24; // CSS pixels (WCAG 2.5.8, without its exception for lonely targets)
const PARTS = 12; // so often one control may keep the focus: a date field has a stop for every part
const CONTROLS =
  'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=checkbox],[role=switch],[role=radio],[role=tab],[role=option],[role=menuitem],[role=combobox],[role=slider],[tabindex="0"]';

/** Runs in the page: small helpers that every probe needs. */
function helpers(CONTROLS) {
  const name = (el) => {
    if (!el) return 'nothing';
    const text = (el.getAttribute?.('aria-label') ?? el.innerText ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
    return `<${el.localName}${el.id ? ` id="${el.id}"` : ''}>${text ? ` "${text}"` : ''}`;
  };
  const at = (x, y) => {
    let hit = document.elementFromPoint(x, y);
    while (hit?.shadowRoot) {
      const inner = hit.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === hit) break;
      hit = inner;
    }
    return hit;
  };
  const above = (el) => el.parentElement ?? el.parentNode?.host ?? null;
  const holds = (el, hit) => {
    for (let one = hit; one; one = one.parentNode ?? one.host) if (one === el) return true;
    return hit?.closest?.('label')?.control === el;
  };
  /** Where a person sees a control: its own box. One that shows nothing of itself is seen in its label (`.sr-only` beside a drawn box) or in the card that it covers with ::after. */
  const shown = (box) => box.width > 1 && box.height > 1;
  const seatOf = (el) =>
    shown(el.getBoundingClientRect())
      ? el
      : ([...(el.labels ?? [])].find((label) => shown(label.getBoundingClientRect())) ?? el.offsetParent ?? el);
  const boxOf = (el) => seatOf(el).getBoundingClientRect();
  /** A script may place things one frame after the window or the focus has changed: a popup, a layout, the camera of a board. */
  const settled = () =>
    new Promise((done) => {
      setTimeout(done, 1000);
      requestAnimationFrame(() => requestAnimationFrame(done));
    });
  /** The boxes in which an element lies, from the inside to the outside, up to the page. A fixed or an absolute one does not lie in every box around it. The browser says in which: `position` holds it, but also `translate`, a filter, `contain` and more, and nothing holds what is in the top layer. Only a `clip-path` cuts all that is in it, held or not. */
  const around = (el) => {
    const root = document.scrollingElement;
    const out = [];
    for (let one = el; one && one !== root;) {
      const { position } = getComputedStyle(one);
      const from = one.parentElement;
      one = /fixed|absolute/.test(position) && one.offsetParent !== undefined ? one.offsetParent : from;
      for (let up = from; up && up !== one && !el.closest(':popover-open,dialog:modal'); up = up.parentElement)
        if (/^inset/.test(getComputedStyle(up).clipPath)) out.push(up);
      if (position === 'absolute' && (!one || (one === document.body && getComputedStyle(one).position === 'static'))) one = root;
      if (one) out.push(one);
    }
    return out;
  };
  /** How a script has moved this box, or '' when it has not. A share of its own size (`-50%`) only puts a box in the middle of something. */
  const motion = (el) => {
    const { translate, scale, rotate } = getComputedStyle(el);
    const list = el.computedStyleMap().get('transform');
    return [...(list instanceof CSSTransformValue ? [...list].map(String) : []), translate, scale, rotate]
      .filter((one) => one !== 'none' && !one.includes('%'))
      .join(' ');
  };
  const takes = (el) =>
    getComputedStyle(el).pointerEvents !== 'none' ||
    [...el.querySelectorAll('*')].some((one) => getComputedStyle(one).pointerEvents !== 'none');
  /** Has a script moved this box across, and has it moved it down? */
  const moved = (el) => {
    const { transform, translate } = getComputedStyle(el);
    const { e, f } = new DOMMatrix(transform);
    const [x, y = 0] = translate.split(' ').map((one) => parseFloat(one) || 0);
    return [e + x !== 0, f + y !== 0];
  };
  const rests = (el) => !moved(el).includes(true);
  /** A name at the edge of a board, such as that of a column: it lets the pointer through, and it follows the layer in one direction only or, when `still` ones count too, has not been moved yet. A tooltip is moved in both, and `translateZ(0)` moves nothing. */
  const isName = (el, still = true) => {
    const [across, down] = moved(el);
    return (across !== down || (still && !across && motion(el) !== 'translate3d(0px, 0px, 0px)')) && !takes(el);
  };
  /** How large a box is before a script scales it: [width, height]. A `bare` one has no size of its own, as most layers do. */
  const sizeOf = (el) => {
    const { width, height } = el.getBoundingClientRect();
    return [el.offsetWidth ?? width, el.offsetHeight ?? height];
  };
  const bare = (el) => !sizeOf(el).every((one) => one > 1);
  /** What a box on a board looks like: 0 a layer, bare or at least as large as the board; 1 one as large that may as well be a cover on which tools lie, because nobody has moved it yet and the pointer goes through it; 2 a thing with a size of its own, such as a toolbar. */
  const look = (el, board) => {
    const [wide, high] = sizeOf(el);
    if (bare(el)) return 0;
    if (wide < board.clientWidth || high < board.clientHeight) return 2;
    return rests(el) && getComputedStyle(el).pointerEvents === 'none' ? 1 : 0;
  };
  /** The layer of a board is the lowest of the boxes that a script has moved, that hold something and that are no names: a toolbar or a popup lies higher and stands still over it. How high a box lies is up to the outermost `z-index`, and of two that are the same the one that looks more like a layer is taken. */
  const level = (el, board) => {
    let high = 0;
    for (let one = el; one && one !== board; one = one.parentElement) high = Number(getComputedStyle(one).zIndex) || high;
    return high;
  };
  const lowest = new Map();
  const lowestOf = (board) => {
    if (!lowest.has(board)) {
      const all = [];
      const search = (up) => {
        for (const one of up.children)
          if (!motion(one)) search(one);
          else if (takes(one) || one.textContent.trim()) all.push([isName(one, false) ? 1 : 0, level(one, board), look(one, board), one]);
      };
      search(board);
      lowest.set(board, all.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2])[0]?.[3] ?? null);
    }
    return lowest.get(board);
  };
  /** Does a box move with that layer? It does when a script has moved both alike. But as long as nobody has moved the board, all that stands still over it looks the same. So a second box has to look like a layer too: as large as the first one, at least as large as the board and no higher than the first one, or bare, and then nothing that a person reads or uses in it is as wide as the board, as a toolbar may be. Names that have not been moved yet lie in a bare box or in one as wide as the board.
   *  When in doubt a box stands still, but a bare one with only narrow things in it is believed. Move the board a little and ask again to be sure. */
  const follows = (el, board) => {
    const first = lowestOf(board);
    if (!first || el === first || isName(el, false)) return first !== null;
    const wide = (one) => sizeOf(one)[0] >= board.clientWidth;
    if (isName(el)) return bare(el) || wide(el);
    if (motion(el) !== motion(first)) return false;
    if (bare(el))
      return !rests(el) || ![...el.children].some((one) => wide(one) && (one.querySelector(CONTROLS) || one.textContent.trim()));
    const kind = look(el, board);
    return (kind === 0 && level(el, board) <= level(first, board)) || (kind !== 1 && String(sizeOf(el)) === String(sizeOf(first)));
  };
  /** The box with which a person moves `el` by hand in the box `up` (null: in the window), or null when nobody can: the layer of a board, which says `touch-action: none`, or a name beside it.
   *  All that lies in the layer moves with it, a card that cuts its own title too. So only the boxes around the layer can show more: the board, and what lies between the two or around the board. */
  const layerOf = (el, up) => {
    const boxes = [el, ...around(el)];
    let own = null;
    let layer = null;
    for (let one = el; one && one !== document.body; one = one.parentElement) {
      if (own && getComputedStyle(one).touchAction === 'none') {
        if (follows(own, one)) layer = own;
      }
      if (boxes.includes(one) && motion(one)) own = one;
    }
    return layer && (!up || (up !== layer && up.contains(layer))) ? layer : null;
  };
  /** What the window shows, and what decides whether it scrolls: `html`, or `body` when `html` leaves its overflow alone. Only in the first case `body` is a box of its own, which cuts and scrolls like any other. */
  const frame = () => (getComputedStyle(document.documentElement).overflow === 'visible' ? document.body : document.documentElement);
  /** The inside of a box on the screen, without its borders and scroll bars: [left, top, right, bottom]. For the page that is the window. */
  const WINDOW = [0, 0, innerWidth, innerHeight];
  const inside = (el) => {
    if (el === document.scrollingElement) return WINDOW;
    const box = el.getBoundingClientRect();
    if (el.offsetWidth === undefined) return [box.left, box.top, box.right, box.bottom];
    const [wide, high] = [box.width / el.offsetWidth || 1, box.height / el.offsetHeight || 1];
    const [x, y] = [box.left + el.clientLeft * wide, box.top + el.clientTop * high];
    return [x, y, x + el.clientWidth * wide, y + el.clientHeight * high];
  };
  const common = (a, b) => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
  const inner = (el) => common(inside(el), WINDOW);
  /** How far an `inset()` in a `clip-path` cuts into a box from the left, the top, the right and the bottom, in px on the screen, or null. The browser reports `xywh()` and `rect()` as one too. */
  const inset = (el, { clipPath }) => {
    const parts = /^inset\((.*)\)/
      .exec(clipPath)?.[1]
      .split(' round ')[0]
      .match(/(?:[^\s()]|\([^()]*\))+/g);
    if (!parts) return null;
    const [top, right = top, bottom = top, left = right] = parts;
    const { width, height } = el.getBoundingClientRect();
    const long = (one, whole, scale) => {
      try {
        const [px, share] = CSSNumericValue.parse(one).toSum('px', 'percent').values;
        return px.value * scale + (share.value / 100) * whole;
      } catch {
        return 0;
      }
    };
    const [wide, high] = [width / el.offsetWidth || 1, height / el.offsetHeight || 1];
    return [long(left, width, wide), long(top, height, high), long(right, width, wide), long(bottom, height, high)];
  };
  /** What a box lets through of all that is in it: [left, top, right, bottom] on the screen. A side that cuts nothing is infinitely far away. */
  const OPEN = [-Infinity, -Infinity, Infinity, Infinity];
  const clip = (el) => {
    if (el === document.scrollingElement) return WINDOW;
    const style = getComputedStyle(el);
    if (style.display === 'contents') return OPEN;
    const box = el.getBoundingClientRect();
    const cut = inset(el, style);
    const [left, top, right, bottom] = inside(el);
    const cuts = (way) =>
      style.display !== 'inline' && (way !== 'visible' || /paint|strict|content/.test(style.contain) || style.contentVisibility === 'auto');
    const [x, y] = [cuts(style.overflowX), cuts(style.overflowY)];
    return common(
      [x ? left : -Infinity, y ? top : -Infinity, x ? right : Infinity, y ? bottom : Infinity],
      cut ? [box.left + cut[0], box.top + cut[1], box.right - cut[2], box.bottom - cut[3]] : OPEN,
    );
  };
  /** What can move a control for a person: the page and the boxes that scroll, and a board that is moved by hand. */
  const movers = (el) =>
    around(el).filter(
      (up) =>
        up === document.scrollingElement ||
        (up !== frame() && clip(up).some(Number.isFinite) && (/auto|scroll/.test(getComputedStyle(up).overflow) || layerOf(el, up))),
    );
  /** The part of the window in which a control can be seen now. */
  const view = (el) => movers(el).map(clip).reduce(common, WINDOW);
  /** The open dialogs that shut off the page behind them: they say so, or controls that a person sees are hidden from a screen reader meanwhile, which is how Base UI does it (without `aria-modal`). */
  const modals = () => {
    const seen = (el) => {
      const box = el.getBoundingClientRect();
      return (
        el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && shown(box) && box.right > 0 && box.left < innerWidth
      );
    };
    const off = [...document.querySelectorAll('[aria-hidden=true],[inert]')].filter((part) =>
      [...part.querySelectorAll(CONTROLS)].some(seen),
    );
    return [...document.querySelectorAll('dialog:modal,[aria-modal=true],[role=dialog],[role=alertdialog]')].filter(
      (box) =>
        seen(box) && (box.matches('dialog:modal,[aria-modal=true]') || off.some((part) => !part.contains(box) && !box.contains(part))),
    );
  };
  /** Can a person see this box now? */
  const inView = (el) => {
    const box = el.getBoundingClientRect();
    return (
      el.isConnected &&
      el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
      shown(box) &&
      box.right > 0 &&
      box.bottom > 0 &&
      box.left < innerWidth &&
      box.top < innerHeight
    );
  };
  /** Does an open popup or a message lie over the control here? It goes away again. */
  const POPUP = 'dialog,[popover],[role=dialog],[role=alertdialog],[role=menu],[role=listbox]';
  const passing = (el, hit) => {
    const box = hit.closest(`${POPUP},[role=tooltip],[role=status],[role=alert]`);
    return box !== null && !holds(box, el);
  };
  /** The popup around a control, when it holds other controls too, or the page. */
  const popupOf = (el) => {
    for (let up = above(el); up && up !== document.body; up = above(up))
      if (
        (/fixed|absolute/.test(getComputedStyle(up).position) || up.matches(POPUP)) &&
        [...up.querySelectorAll(CONTROLS)].some((one) => one !== el && shown(one.getBoundingClientRect()))
      )
        return up;
    return document.body;
  };
  /** A place for the focus that nobody sees and that moves nothing. */
  const post = (id, tabIndex) =>
    Object.assign(document.createElement('i'), { id, tabIndex, style: 'position:fixed;top:0;left:0;width:0;height:0;outline:none' });
  return {
    name,
    at,
    above,
    holds,
    shown,
    seatOf,
    boxOf,
    settled,
    around,
    common,
    clip,
    layerOf,
    frame,
    movers,
    inner,
    view,
    modals,
    inView,
    passing,
    popupOf,
    post,
  };
}
const inPage = (page, body, argument) =>
  page.evaluate(`(${body})((${helpers})(${JSON.stringify(CONTROLS)}), ${JSON.stringify(argument ?? null)})`);
/** PNGs of the same size, compared in a blank page, because the browser is the only PNG reader here. */
const inLab = (lab, body, shots, argument) =>
  lab.evaluate(`(async () => { const read = async (text) => { const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + text)).blob()); const canvas = new OffscreenCanvas(image.width, image.height); const pen = canvas.getContext('2d', { willReadFrequently: true }); pen.drawImage(image, 0, 0); return pen.getImageData(0, 0, image.width, image.height); };
  const LINE = Float64Array.from({ length: 256 }, (_, i) => (i / 255 <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4)); const differ = (a, b, i) => a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]; const light = (data, i) => 0.2126 * LINE[data[i]] + 0.7152 * LINE[data[i + 1]] + 0.0722 * LINE[data[i + 2]]; const ratio = (a, b, i) => { const x = light(a, i); const y = light(b, i); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  return (${body})(await Promise.all(${JSON.stringify(shots.map((shot) => shot.toString('base64')))}.map(read)), { ratio, differ }, ${JSON.stringify(argument)}); })()`);

/** `Tab` to the last control and `Shift+Tab` back to the first: nobody may be caught, the control with the focus must not be covered, and the focus must be seen. In a modal dialog the focus goes round in it.
 *  It begins where the focus is, as a person does in a dialog or a popup that has just opened, and at the top of the page when nothing has it.
 *  The ring is looked at once for every control: one of the same class may stand on another color or in a box that cuts its ring off.
 *  Call it after the other three: a tooltip that is still closing when the walk ends lies over another control for a moment. */
export async function keyboard(page, lab, { limit = 400 } = {}) {
  const wrong = [];
  const say = (kind, text) => wrong.push({ kind, text });
  let stops = 0;
  const begun = await inPage(
    page,
    `({ post }) => { const on = document.activeElement; const first = post('probe-first', 0); document.body.prepend(first); document.body.append(post('probe-last', 0)); window.probeSeen = new Set(); window.probeWalk = []; if (on && on !== document.body) { window.probeStart = on; return true; } first.focus(); return false; }`,
  );
  /** The stop where the focus is now. With `late` it is the same stop once more, two frames later. */
  const look = (late = false) =>
    inPage(
      page,
      `async ({ name, at, holds, shown, boxOf, settled, view, modals }, late) => { if (late) { await settled(); window.probeWalk.length = window.probeLength; } window.probeLength = window.probeWalk.length;
    let el = document.activeElement; while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement; if (el?.id === 'probe-last' || el?.id === 'probe-first') return { end: el.id }; if (el && el === window.probeUntil) return { end: 'probe-until' }; if (!el || el === document.body) return { lost: true, modal: modals().length > 0 };
    const again = window.probeWalk.indexOf(el); const stays = window.probeWalk.at(-1) === el; window.probeWalk.push(el); const box = boxOf(el); const [left, top, right, bottom] = view(el); const x = (Math.max(box.left, left) + Math.min(box.right, right)) / 2; const y = (Math.max(box.top, top) + Math.min(box.bottom, bottom)) / 2;
    const out = box.right <= left || box.bottom <= top || box.left >= right || box.top >= bottom || box.width < 1 || box.height < 1; const hit = out ? null : at(x, y); const cover = out || holds(el, hit) || holds(hit, el) ? null : name(hit); const seen = window.probeSeen.has(el); if (!out && !cover) window.probeSeen.add(el); const field = el.matches('input:not([type=checkbox],[type=radio],[type=button],[type=submit],[type=range]),textarea,[contenteditable]');
    return { name: name(el), again, stays, seen, out, cover, field, drawn: !shown(el.getBoundingClientRect()), modal: modals().some((box) => holds(box, el)), around: [Math.max(left, box.left - 6), Math.max(top, box.top - 6), Math.min(right, box.right + 6), Math.min(bottom, box.bottom + 6)] };
  }`,
      late,
    );
  /** Two pictures of the control with the focus, and the second one without it. How many pixels change, or null when the control goes away with the focus or has left the page. It depends on how the focus leaves:
   *  `quiet`: it goes nowhere, and no script hears of it. Every ring of CSS goes away, and a popup that a script would close stays.
   *  `inside` and `around`: a box has gone away with it, as `:focus-within` does it with a menu or the buttons of a row. So the focus goes to another place in that box, or beside it.
   *  `aloud`: it goes to another place in the popup or on the page, and the scripts hear it. That is for a ring that a script draws. */
  const change = async (how, shot) => {
    const there = await inPage(
      page,
      `({ above, popupOf, post }, how) => { const el = window.probeWalk.at(-1); if (!el.isConnected) return false; const box = window.probeBox?.isConnected ? window.probeBox : el; if (how !== 'quiet') (how === 'aloud' ? popupOf(el) : how === 'inside' && box !== el ? box : above(box)).append(window.probeAway = post('probe-away', -1)); return true; }`,
      how,
    );
    if (!there) return null;
    const a =
      await shot(); /** `probeWay` moves the focus. When it has to be quiet, it stops the four events before anybody else gets them. */
    await inPage(
      page,
      `async ({ above, inView, settled }, how) => { const el = window.probeWalk.at(-1); const end = window.probeAway; window.probeBoxes = []; for (let up = el; up && up !== document.body; up = above(up)) if (inView(up)) window.probeBoxes.push(up);
      window.probeWay = (go) => { if (how === 'aloud') { go(); return; } const stop = (event) => event.stopImmediatePropagation(); const kinds = ['focusout', 'blur', 'focusin', 'focus']; for (const kind of kinds) addEventListener(kind, stop, true); try { go(); } finally { for (const kind of kinds) removeEventListener(kind, stop, true); } };
      window.probeWay(() => { end?.focus({ preventScroll: true }); if (!end || end.getRootNode().activeElement !== end) el.blur(); }); if (how === 'aloud') await settled(); }`,
      how,
    );
    const b = await shot(); // it also brings every transition to its end, so only now it is clear what is gone
    const gone = await inPage(
      page,
      `async ({ above, inView, post, settled }) => { const el = window.probeWalk.at(-1); const lost = window.probeBoxes.filter((one) => !inView(one)); const to = (one) => window.probeWay(() => one.focus({ preventScroll: true })); if (lost.length) window.probeBox = lost.at(-1); to(el);
      // What is not drawn cannot take the focus back. Then the focus goes beside the box first, which brings the box back, as the step before it did for a person.
      if (lost.length && el.isConnected && el.getRootNode().activeElement !== el) { const beside = post('probe-beside', -1); above(lost.at(-1)).append(beside); to(beside); await settled(); to(el); beside.remove(); }
      window.probeAway?.remove(); delete window.probeAway; return lost.includes(el); }`,
    );
    return gone
      ? null
      : inLab(
          lab,
          `([a, b], { ratio, differ }, least) => { let n = 0; for (let i = 0; i < a.data.length; i += 4) if (differ(a.data, b.data, i) && ratio(a.data, b.data, i) >= least) n += 1; return n; }`,
          [a, b],
          RING,
        );
  };
  /** What is wrong with a stop: [kind, text], or null. `sure`: nobody looks again after this, so the scripts may hear it now. */
  const judge = async (stop, key, sure = false) => {
    if (stop.end || stop.lost) return null;
    if (stop.out || stop.cover)
      return ['hidden', `${stop.name} has the focus ${stop.out ? 'where nobody can see it' : `behind ${stop.cover}`} after ${key}`];
    if (stop.seen) return null;
    const [x, y] = stop.around.map(Math.floor);
    const [right, bottom] = stop.around.slice(2).map(Math.ceil);
    const clip = { x, y, width: right - x, height: bottom - y };
    const shot = () => page.screenshot({ clip, scale: 'css', animations: 'disabled', caret: stop.field ? 'initial' : 'hide' });
    const need = stop.field ? 10 : Math.min(Math.round(clip.width + clip.height - 24), stop.drawn ? 2 * SIZE : Infinity);
    const all = [await change('quiet', shot)];
    if (all[0] === null) {
      all.push(await change('inside', shot), await change('around', shot));
      if (all.every((one) => one === null)) return null;
    } // it can only be seen while it has the focus itself, like a skip link: that is its sign
    if (sure && !all.some((one) => one >= need)) all.push(await change('aloud', shot));
    const seen = Math.max(...all);
    return seen < need ? ['ring', `${stop.name}: the focus changes ${seen} pixels by ${RING}:1 or more, and ${need} are needed`] : null;
  };
  /** Returns whether it went round in a modal dialog. With `here` the control that has the focus now is the first stop. `goals`: the places where it may end. */
  const walk = async (key, goals, here) => {
    await page.evaluate(() => {
      window.probeWalk = [];
    });
    let before = 'the start of the page';
    let out = false;
    let kept = 0;
    let anew = 0; // from a modal dialog of the browser the focus goes once through the window of the browser
    for (let step = 0; ; step += 1) {
      if (step > limit) {
        say('trap', `${key} does not reach the end after ${limit} steps, last ${before}`);
        return false;
      }
      if (step || !here) await page.keyboard.press(key);
      let stop = await look();
      if (!step && here && (stop.end || stop.lost)) continue;
      const later = async () => {
        stop = { ...(await look(true)), seen: stop.seen };
      };
      if (stop.lost || stop.again >= 0) await later(); // a script may still be moving things: nothing is called wrong at the first look
      if (stop.end) {
        if (!goals.includes(stop.end)) say('trap', `${key} after ${before} goes back to where the walk began`);
        return false;
      }
      if (stop.lost) {
        if (stop.modal && !out) {
          out = true;
          await page.evaluate(() => {
            window.probeWalk.push(null);
          });
          continue;
        }
        say('trap', `${key} after ${before} loses the focus`);
        return false;
      }
      if (stop.stays && (kept += 1) <= PARTS) continue;
      if (stop.again >= 0) {
        if (!stop.modal) say('trap', `${key} after ${before} goes back to ${stop.name}, so the rest of the page cannot be reached`);
        return stop.modal;
      }
      kept = 0;
      before = stop.name;
      const stays = () =>
        page.evaluate(() => {
          const el = window.probeWalk.at(-1);
          return el !== undefined && el.getRootNode().activeElement === el;
        });
      let fault = await judge(stop, key);
      const doubt = fault !== null;
      if (doubt) {
        await later();
        fault = await judge(stop, key, true);
      }
      // After a click a script may rightly show no ring until a key has brought the focus. Only now, because a popup may close on the way.
      if (fault && here && !step) {
        for (const one of ['Tab', 'Shift+Tab']) await page.keyboard.press(one);
        if (await stays()) {
          await later();
          fault = await judge(stop, key, true);
        }
      }
      if (fault) say(...fault);
      // A script has closed what had the focus, because it has heard the last look. Then the walk begins again without it.
      if (doubt && anew < 3 && !(await stays())) {
        anew += 1;
        before = 'the start of the page';
        await page.evaluate(
          (id) => {
            window.probeWalk = [];
            document.getElementById(id).focus();
          },
          key === 'Tab' ? 'probe-first' : 'probe-last',
        );
        continue;
      }
      if (!stop.seen && fault?.[0] !== 'hidden') stops += 1;
    }
  };
  try {
    if (begun) await page.keyboard.press('Shift'); // after a click the first control may rightly have no ring, and any key brings it
    const round = await walk('Tab', ['probe-last'], begun);
    await page.evaluate(
      (round) => (round && window.probeStart?.isConnected ? window.probeStart : document.getElementById('probe-last')).focus(),
      round,
    );
    await walk('Shift+Tab', ['probe-first'], round);
    // What stands before the control where it began has only seen Shift+Tab up to now. When that control is gone, the walk goes on to the end.
    if (begun && !round) {
      await page.evaluate(() => {
        window.probeUntil = window.probeStart;
        document.getElementById('probe-first').focus();
      });
      await walk('Tab', ['probe-until', 'probe-last'], false);
    }
  } finally {
    await page.evaluate(() => {
      for (const id of ['probe-first', 'probe-last', 'probe-away', 'probe-beside']) document.getElementById(id)?.remove();
      for (const key of ['Walk', 'Length', 'Seen', 'Start', 'Until', 'Box', 'Boxes', 'Way', 'Away']) delete window[`probe${key}`];
    });
  }
  return Object.assign(wrong, { stops });
}

/** Every control that can be hit in the window must be hit over a square of 24 px. Only a link inside a sentence may be as high as its line.
 *  What a box around it, the window or something that lies over it hides for good does not count. When something hides it only for the moment, it is really brought to where it can be seen best, as a person would do it: its list or the page is scrolled, or the layer of its board is moved. Then all goes back, before the page is drawn or hears of it. What lies under an open popup or a message counts, because they go away. */
export const targets = (page) =>
  inPage(
    page,
    `async ({ name, at, holds, seatOf, boxOf, settled, around, common, clip, layerOf, frame, movers, view, passing }, { SIZE, CONTROLS }) => { const wrong = []; const root = document.scrollingElement; let scrolled = false;
  /** Where to begin: in the middle of what can be seen of a control and, when that is not enough, in the middle of every piece that can be hit in three rows and three columns of it.
   *  All places are whole numbers: the browser looks for boxes in a square of 1 px that begins at the point, so at half a pixel it would ask about two. */
  const starts = function* (el, [left, top, right, bottom]) { if (right - left < 1 || bottom - top < 1) return; const hits = ([x, y]) => holds(el, at(x, y)); const [xs, ys] = [[left, right], [top, bottom]].map(([a, b]) => [2, 1, 3].map((n) => Math.floor(a + ((b - a) * n) / 4))); if (hits([xs[0], ys[0]])) yield [xs[0], ys[0]];
    for (const i of [0, 1, 2]) for (const [a, b, spot] of [[left, right, (n) => [n, ys[i]]], [top, bottom, (n) => [xs[i], n]]]) { const free = []; const step = b - a > 200 ? 4 : 1; for (let n = Math.floor(a); n < b; n += step) if (hits(spot(n))) { if (free.at(-1)?.[1] === n - step) free.at(-1)[1] = n; else free.push([n, n]); } yield* free.map(([a, b]) => spot(Math.floor((a + b + 1) / 2))); } };
  /** What lies over a control at this point: undefined when it can be hit there, also under what goes away by itself, and null when the control does not go so far. */
  const lid = (el, x, y) => { if (holds(el, at(x, y))) return undefined; const all = document.elementsFromPoint(x, y); const under = all.findIndex((one) => holds(el, one)); return under > 0 ? all.slice(0, under).find((one) => !passing(el, one)) : null; };
  /** How far a control goes in one direction, and what hides the rest there: what lies over it, or a box that ends there. */
  const reach = (el, x, y, dx, dy, edges) => { for (let n = 0; n < SIZE; n += 1) { const [px, py] = [x + dx * n, y + dy * n]; const over = lid(el, px, py); if (over !== undefined) return [n, over ?? edges.find(([, [left, top, right, bottom]]) => (dx < 0 ? px <= left : dx ? px >= right - 1 : dy < 0 ? py <= top : py >= bottom - 1))?.[0]]; } return [SIZE]; };
  /** What can be hit of a control where it is now, across and down: how much, whether that is enough, and what hides the rest.
   *  At a fraction of a pixel a neighbour that touches the control takes one pixel of it in the hit test, so 23 are enough there. But the hit test also counts the pixels that a box only touches, almost three in a scaled layer. So a control whose own box is smaller is too small, unless more than that can be hit. */
  const judge = (el) => { const { left, top, right, bottom } = boxOf(el); const edges = [...new Set([...around(seatOf(el)), root])].filter((up) => up === root || up !== frame()).map((up) => [up, clip(up)]); const part = edges.reduce((all, [, one]) => common(all, one), [left, top, right, bottom]); let best = null; const worth = (one) => one.reduce((sum, { ok, all }) => sum + (ok ? 2 * SIZE : all), 0);
    for (const spot of starts(el, part)) { const [x, y] = spot; const now = [[1, 0], [0, 1]].map(([dx, dy], i) => { const [a, low] = reach(el, x - dx, y - dy, -dx, -dy, edges); const [b, high] = reach(el, x, y, dx, dy, edges); const all = a + b; const from = part[i]; const size = part[i + 2] - from; const places = [11, 22, 0].map((n) => Math.max(spot[i] - a, Math.min(spot[i] + b - 23, spot[i] - n))); return { all, places, by: [low, high].filter(Boolean), ok: (size > SIZE - 0.5 || all > size + (from % 1 || size % 1 ? 3 : 0)) && all >= (from % 1 ? SIZE - 1 : SIZE) }; });
      if (now[0].ok && now[1].ok) { const lids = now[0].places.flatMap((left) => now[1].places.map((top) => [[0, 0], [22, 0], [0, 22], [22, 22]].map(([dx, dy]) => lid(el, left + dx, top + dy)).find(Boolean))); if (lids.every(Boolean)) for (const one of now) Object.assign(one, { ok: false, by: lids }); }
      if (!best || worth(now) > worth(best)) best = now; if (now.every(({ ok, by }) => ok || !by.length)) break; } return best; };
  /** The same at the best place to which a person can bring it: in the middle of a box that can move it or, when it is not enough there, everywhere else in that box. What goes with it hides it for good. */
  const bring = (el) => { let now = judge(el); if (!now) return now; const back = []; const ups = movers(el); for (const up of new Set([...ups, root])) for (const i of [0, 1]) { if (now[i].ok || !now[i].by.length) continue; const layer = layerOf(el, up); const { overflowX, overflowY } = getComputedStyle(up === root ? frame() : up); const way = i ? overflowY : overflowX; if (!layer && (!ups.includes(up) || (up === root ? /hidden|clip/.test(way) : !/auto|scroll/.test(way)))) continue;
      const side = i ? 'top' : 'left'; const place = () => boxOf(el)[side]; const from = place(); const start = i ? up.scrollTop : up.scrollLeft; let motion; const go = (d) => { motion?.cancel(); if (!layer) { scrolled = true; up.scrollTo({ [side]: start - d, behavior: 'instant' }); } else if (d) { motion = layer.animate({ translate: Array(2).fill(i ? '0 ' + d + 'px' : d + 'px') }, { duration: 1000, composite: 'add' }); motion.pause(); } }; back.push(() => go(0));
      const { by } = now[i]; const gaps = () => by.map((one) => (one === root ? 0 : one.getBoundingClientRect()[side]) - place()); const were = gaps(); const tried = new Set([0]); let best = 0;
      const look = (d) => { go(d); const moved = Math.round(place() - from); if (tried.has(moved)) return false; tried.add(moved); if (tried.size === 2 && gaps().every((gap, k) => Math.abs(gap - were[k]) < 0.5)) return true; const one = judge(el); if (!one) return false; const last = one[i].ok || !one[i].by.length; if (last || one[i].all > now[i].all) { now = one; best = d; } return last; };
      const seen = view(el); const half = (seen[i + 2] - seen[i]) / 2; const middle = seen[i] + half - from - boxOf(el)[i ? 'height' : 'width'] / 2; const steps = []; for (let n = 0; n <= half; n += 4) steps.push(middle + n, middle - n); if (!steps.some(look)) [-3, -2, -1, 1, 2, 3].map((n) => best + n).some(look); go(best); }
    while (back.length) back.pop()(); return now; };
  /** The page does not hear of the scrolling: a popup may close then, and the other probes would not see it any more. Only what has listened on the window for the capture phase before still hears it. */
  const quiet = (event) => event.stopImmediatePropagation(); const hear = (how) => ['scroll', 'scrollend'].forEach((kind) => how(kind, quiet, true)); hear(addEventListener);
  try { for (const el of document.querySelectorAll(CONTROLS)) { if (el.matches(':disabled,[aria-disabled=true],[inert] *') || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const link = (el.getAttribute('role') ?? (el.localName === 'a' ? 'link' : '')) === 'link'; if (link && getComputedStyle(el).display === 'inline' && el.parentElement.innerText.trim().length > el.innerText.trim().length) continue; const { width, height } = boxOf(el); const now = bring(el); if (!now) continue; const [wide, high] = now.map(({ ok }) => ok);
    if (!wide || !high) wrong.push({ kind: 'target', text: name(el) + ' cannot be hit ' + SIZE + ' px ' + (wide ? 'high' : high ? 'wide' : 'wide and high') + ' (box ' + Math.round(width) + 'x' + Math.round(height) + ')' }); }
  } finally { if (scrolled) await settled(); hear(removeEventListener); } return wrong; }`,
    { SIZE, CONTROLS },
  );

/** Contrast of all text in the window, from four pictures: as it is, without the text, and with the text in white and in black (and two more of a shadow or an outline alone). So opacity, filters, gradients, images and glass are all in it. The last two show where a person could see letters at all, and how much of a pixel a letter covers:
 *  text that is cut off, scrolled away, covered or only there for a screen reader has no ink in it, however that was done, and letters whose own color cannot be seen have ink and no contrast, also where they cross something dark.
 *  Lines whose boxes touch, such as a label in a field or a line close above a title, change in different pictures, because the pixels in a box may belong to the other one. In a field of several rows each row is judged. The page behind an open modal dialog is not judged: it is off until the dialog closes. */
export async function contrast(page, lab) {
  const { lines, scale } = await inPage(
    page,
    `({ name, at, holds, inner, modals }) => { const lines = []; const open = modals(); const OFF = ':disabled,[aria-disabled=true],[inert]'; const isLarge = ({ fontSize, fontWeight }) => parseFloat(fontSize) >= 24 || (parseFloat(fontSize) >= 18.66 && Number(fontWeight) >= 700);
    /** What a field shows, which is not always its value: the label of the chosen option, the parts of an empty date, the word that the browser writes on a button. */
    const shows = (el) => (el.localName === 'select' ? [...el.selectedOptions].map(({ label }) => label).join(' ').trim() : /^opt/.test(el.localName) ? el.label.trim() : el.value || el.placeholder || (/^(date|time|datetime-local|month|week|submit|reset|file)$/.test(el.type) ? el.type : '')); const hit = new CSSStyleSheet(); hit.replaceSync('*{pointer-events:auto!important}'); document.adoptedStyleSheets = [...document.adoptedStyleSheets, hit]; const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const cut = new Set(); const add = (el, style, line) => { const [left, top, right, bottom] = line.box; line.covered = !holds(el, at((left + right) / 2, (top + bottom) / 2)); if (line.covered && open.some((box) => !holds(box, el))) return; if (style.webkitTextFillColor === style.color) el.setAttribute('data-probe-plain', ''); lines.push({ ...line, el, by: name(el).split('>')[0] + '>', size: parseFloat(style.fontSize), outline: parseFloat(style.webkitTextStrokeWidth) > 0, shade: (style.textShadow.match(/\\S+px \\S+px \\S+px/g) ?? []).join() });
      for (let up = el; up && !cut.has(up); up = up.parentElement) { cut.add(up); if (getComputedStyle(up).backgroundClip.includes('text')) up.setAttribute('data-probe-cut', ''); } }; // the background may belong to a box around the text
    for (let node = walk.nextNode(); node; node = walk.nextNode()) { const el = node.parentElement; if (!node.data.trim() || !el || el.closest(OFF + ',script,style,noscript') || !el.checkVisibility({ visibilityProperty: true })) continue; const style = getComputedStyle(el); const range = document.createRange(); range.selectNodeContents(node); const text = node.data.trim().replace(/\\s+/g, ' ').slice(0, 40);
      for (const r of range.getClientRects()) { const [left, top, right, bottom] = [Math.max(0, r.left), Math.max(0, r.top), Math.min(innerWidth, r.right), Math.min(innerHeight, r.bottom)]; if (right - left < 3 || bottom - top < 3) continue; add(el, style, { text, box: [left, top, right, bottom], large: isLarge(style) }); } }
    /** The fields, and of a list every row that can be seen: its choices and the names of its groups. */
    const isList = (el) => el.localName === 'select' && (el.multiple || el.size > 1); const rowsOf = (list) => { const box = inner(list); return [...list.querySelectorAll('option,optgroup')].map((el) => { const { left, top, right, bottom } = el.getBoundingClientRect(); const first = el.localName === 'optgroup' ? el.querySelector('option')?.getBoundingClientRect().top : undefined; return { el, box: [Math.max(box[0], left), Math.max(box[1], top), Math.min(box[2], right), Math.min(box[3], first ?? bottom)] }; }); };
    for (const { el, box } of [...document.querySelectorAll('input:not([type=checkbox],[type=radio],[type=range],[type=color],[type=hidden]),textarea,select')].flatMap((el) => (isList(el) ? rowsOf(el) : [{ el, box: inner(el) }]))) { if (!shows(el) || el.closest(OFF) || !el.checkVisibility() || box[2] - box[0] < 3 || box[3] - box[1] < 3) continue; const style = getComputedStyle(el); add(el, style, { text: shows(el).replace(/\\s+/g, ' ').slice(0, 40), box, large: isLarge(style), field: true, rows: /^(textarea|opt)/.test(el.localName) }); }
    /** Every element with a line gets the number of its pictures. Two whose lines touch never get the same, and neither do two with different shadows. */
    const touch = (a, b) => a.box[0] < b.box[2] && a.box[2] > b.box[0] && a.box[1] < b.box[3] && a.box[3] > b.box[1]; const turns = new Map();
    for (const { el } of lines) { if (turns.has(el)) continue; const mine = lines.filter((one) => one.el === el); const taken = lines.filter((one) => turns.has(one.el) && (one.shade !== mine[0].shade || mine.some((line) => touch(line, one)))).map((one) => turns.get(one.el)); let turn = 0; while (taken.includes(turn)) turn += 1; turns.set(el, turn); el.setAttribute('data-probe-turn', turn); }
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((one) => one !== hit); return { lines: lines.map(({ el, ...line }) => ({ ...line, turn: turns.get(el) })), scale: devicePixelRatio }; }`,
  );
  const tidy = () =>
    page.evaluate(() => {
      for (const mark of ['data-probe-turn', 'data-probe-plain', 'data-probe-cut'])
        for (const el of document.querySelectorAll(`[${mark}]`)) el.removeAttribute(mark);
    });
  if (scale < 2) {
    await tidy();
    throw new Error(
      `the contrast needs a context with deviceScaleFactor 2, not ${scale}: on thinner strokes no pixel has the whole color (up to 30% too low)`,
    );
  }
  const shot = () => page.screenshot({ scale: 'device', animations: 'disabled', caret: 'hide' });
  /** The marked lines in other colors, one picture for each [letters, outline, shadow]. Letters that are cut out of a background lose the background.
   *  `color` stays as it is: borders, shadows, underlines and backgrounds may use it too, and only letters are to change. A text that lies in a marked one (`plain`), its `::before` and its `::after` keep their own color, because they would inherit it otherwise. The rest of the page is left alone. */
  const paint = async (mark, looks) => {
    const out = [];
    for (const look of looks) {
      await page.evaluate(
        ([mark, [color, outline = 'transparent', shade = 'none']]) => {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync(
            `*,*::before,*::after{transition:none!important}:where(${mark}) [data-probe-plain],${mark}::before,${mark}::after{-webkit-text-fill-color:currentcolor!important}${mark},${mark}::placeholder,${mark}::file-selector-button{-webkit-text-fill-color:${color}!important;-webkit-text-stroke-color:${outline}!important;text-shadow:${shade}!important}svg ${mark}{fill:${color}!important;stroke:transparent!important}${mark}[data-probe-cut],[data-probe-cut]:has(${mark}){background:none!important}`,
          );
          window.probeSheet = sheet;
          document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
        },
        [mark, look],
      );
      try {
        out.push(await shot());
      } finally {
        await page.evaluate(() => {
          document.adoptedStyleSheets = document.adoptedStyleSheets.filter((one) => one !== window.probeSheet);
          delete window.probeSheet;
        });
      }
    }
    return out;
  };
  // A line is judged in pieces of two letters, because a gradient may be fine at one end only, and a field in its rows. In a piece the letters are judged where they are most solid, which is the inside of the strokes, because their edges are blends: the middle value counts there, so nothing that the letters only cross here and there can help them or harm them. An outline (red) and a shadow (blue) are judged alone in the same way, by what they show beside the letters: a soft one is nowhere solid, so every pixel with at least half as much of it as the most solid ones counts with the color that it would have there. An emoji has no color of its own to judge, so it counts, by its strongest pixels, only where no letter is.
  // So a line is cut only where no letter is. A row that the edge of its field cuts to less than half a letter is left out, and a lone dot, with less ink than a thin letter, when there is anything else.
  const measure = (shots, some) =>
    inLab(
      lab,
      `([a, b, c, d, e, f], { ratio, differ }, { lines, scale }) => lines.map(({ box, size, rows }) => { const [left, top, right, bottom] = box.map((v, i) => Math.min(Math.round(v * scale), i % 2 ? a.height : a.width)); const step = Math.max(8, Math.round(size * 2 * scale)); const least = 6 * scale; let worst = null; let spare = null; const cover = (i) => Math.abs(c.data[i] - d.data[i]) + Math.abs(c.data[i + 1] - d.data[i + 1]) + Math.abs(c.data[i + 2] - d.data[i + 2]); const rank = (all) => all[Math.floor(all.length * 0.03)];
    const middle = (all) => all.sort((p, q) => p - q)[Math.floor(all.length / 2)]; const solid = (letters) => { letters.sort((p, q) => q[0] - p[0]); return middle(letters.filter(([much]) => much >= rank(letters)[0] * 0.98).map(([, one]) => one)); }; const strongest = (all) => { all.sort((p, q) => q - p); return all.length >= least ? rank(all) : 1; };
    const grown = (i, by) => ratio(Object.fromEntries([i, i + 1, i + 2].map((k) => [k, Math.max(0, Math.min(255, Math.round(b.data[k] + (a.data[k] - b.data[k]) * by)))])), b.data, i); const soft = (all) => { if (all.length < least) return 1; const [most] = rank(all.sort((p, q) => q[0] - p[0])); return middle(all.filter(([much]) => much >= most / 2).map(([much, i]) => grown(i, most / much))); };
    const judge = ({ letters, others, beside }) => (letters.length ? Math.max(solid(letters), ...beside.map(soft)) : strongest(others));
    const inked = (x0, y0, x1, y1) => { for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) if (cover((y * a.width + x) * 4)) return true; return false; };
    const bands = rows ? [] : [[top, bottom]]; if (rows) for (let y = top; y < bottom; y += 1) { const from = y; while (y < bottom && inked(left, y, right, y + 1)) y += 1; if (y > from && ((from > top + scale && y < bottom - scale) || y - from > size * scale / 2)) bands.push([from, y]); }
    for (const [high, low] of bands) for (let from = left, to; from < right; from = to) { const letters = []; const others = []; const beside = [[], []]; to = right - from < step * 1.5 ? right : from + step; while (to < right && to < from + 2 * step && inked(to, high, to + 1, low)) to += 1; for (let y = high; y < low; y += 1) for (let x = from; x < to; x += 1) { const i = (y * a.width + x) * 4; if (cover(i)) { letters.push([cover(i), ratio(a.data, b.data, i)]); continue; } if (differ(c.data, b.data, i)) others.push(ratio(a.data, b.data, i)); if (e) beside.forEach((all, k) => { const much = Math.abs(e.data[i + 2 * k] - f.data[i + 2 * k]); if (much) all.push([much, i]); }); }
      const much = letters.length + others.length; if (much >= size * scale) worst = Math.min(worst ?? Infinity, judge({ letters, others, beside })); else if (much >= (spare?.much ?? least)) spare = { letters, others, beside, much }; }
    return { worst: worst ?? (spare ? judge(spare) : null) }; })`,
      shots,
      { lines: some, scale },
    );
  const results = [];
  try {
    const real = await shot();
    for (const turn of new Set(lines.map((one) => one.turn))) {
      const now = lines.map((line, i) => i).filter((i) => lines[i].turn === turn);
      const { shade } = lines[now[0]];
      const beside = (outline, color) => [
        'transparent',
        outline,
        shade
          ? shade
              .split(',')
              .map((one) => `${one} ${color}`)
              .join()
          : 'none',
      ];
      const looks = [
        ['transparent'],
        ['#fff'],
        ['#000'],
        ...(shade || now.some((i) => lines[i].outline) ? [beside('#f00', '#00f'), beside('#000', '#000')] : []),
      ];
      (
        await measure(
          [real, ...(await paint(`[data-probe-turn="${turn}"]`, looks))],
          now.map((i) => lines[i]),
        )
      ).forEach((result, n) => {
        results[now[n]] = result;
      });
    }
  } finally {
    await tidy();
  }
  const wrong = [];
  let measured = 0;
  lines.forEach((line, i) => {
    const { worst } = results[i];
    const need = line.large ? 3 : 4.5;
    if (worst === null) return;
    measured += 1;
    if (worst < need - 0.05)
      wrong.push({
        kind: 'contrast',
        text: `${line.by} "${line.text}" ${worst < 1.005 ? 'cannot be seen at all' : `has ${worst.toFixed(2)}:1 on the screen`}, and ${need}:1 is needed`,
      });
  });
  return Object.assign(wrong, { lines: lines.length, measured, results: lines.map((line, i) => ({ ...line, ...results[i] })) });
}
/** At half the width (1440 px at 200%) nothing may stand where nobody can get to: the page may not be wider than its window, and a box that does not scroll may not cut off a text or a control at its right side.
 *  A window or a `body` that does not scroll cuts like any other box. Fine are an ellipsis, a box that shows nothing of itself, a label that its own control or heading hides completely, and what a person moves by hand with the layer of a board (`layerOf`). A card that cuts its own title or button on that board is not fine. */
export async function overflow(page, { width = 720, height = 450 } = {}) {
  const before = page.viewportSize();
  const resize = async (size) => {
    await page.setViewportSize(size);
    await inPage(page, '({ settled }) => settled()');
  };
  try {
    await resize({ width, height });
    return await inPage(
      page,
      `({ name, around, clip, layerOf, frame }, CONTROLS) => { const root = document.scrollingElement ?? document.documentElement; const top = frame(); const { body } = document; const more = (box) => box.scrollWidth - box.clientWidth; const shut = /hidden|clip/.test(getComputedStyle(top).overflowX); const wide = Math.max(shut ? 0 : more(root), top !== body && /auto|scroll/.test(getComputedStyle(body).overflowX) ? more(body) : 0); const worst = new Map(); const hidden = (el) => el.closest('[inert],[aria-hidden=true],script,style,noscript') || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    const look = (what, boxes, { left, right }, isText) => { const cut = (by, edge) => { if (right <= edge + 1 || layerOf(what, by)) return; const old = worst.get(by); worst.set(by, { n: (old?.n ?? 0) + 1, px: Math.max(old?.px ?? 0, right - edge), what: old && old.px >= right - edge ? old.what : what }); };
      for (const up of boxes) { if (up === top) break; const style = getComputedStyle(up); const [from, high, edge, low] = clip(up); if (edge === Infinity) continue; if (edge - from <= 1 || low - high <= 1 || (isText && (style.textOverflow !== 'clip' || (left >= edge - 1 && (up === what || up.matches(CONTROLS)))))) return; if (/auto|scroll/.test(style.overflowX)) right = Math.min(right, edge); else if (right > edge + 1) { cut(up, edge); return; } }
      if (shut || !boxes.includes(root)) cut(null, innerWidth); };
    for (const el of document.querySelectorAll(CONTROLS)) if (!hidden(el)) look(el, around(el), el.getBoundingClientRect(), false);
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); for (let node = walk.nextNode(); node; node = walk.nextNode()) { const el = node.parentElement; if (!node.data.trim() || !el || hidden(el)) continue; const boxes = [el, ...around(el)]; const range = document.createRange(); range.selectNodeContents(node); for (const r of range.getClientRects()) if (r.width >= 1 && r.height >= 1) look(el, boxes, r, true); }
    return [...(wide > 0 ? [{ kind: 'overflow', text: 'the page is ' + wide + ' px wider than a window of ' + innerWidth + ' px' }] : []), ...[...worst].map(([by, { n, px, what }]) => ({ kind: 'overflow', text: name(what) + ' ends ' + Math.round(px) + ' px outside ' + (by ? name(by).split('>')[0] + '>' : 'the window') + ', where nothing scrolls, in a window of ' + innerWidth + ' px' + (n > 1 ? ' (and ' + (n - 1) + ' more)' : '') }))]; }`,
      CONTROLS,
    );
  } finally {
    await resize(before);
  }
}
