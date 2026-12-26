// The ten bans as measurements, for any page. `look` runs inside the page and answers with numbers, `judge` compares them with
// the fail conditions. The same numbers are taken from a world and from the dashboard that does all ten.

import { chroma, cut, oklab, palette } from './pixels.mjs';

/**
 * Serialized into the page. `inside`: what is looked at. `named`: every element that carries the title of an issue.
 * `places`: `{ key: [left, top, right, bottom] }` where the letters are not where their element is. `waits`: `[from, to]` for
 * every hard edge.
 */
export function look({ inside, named, waits, places = {} }) {
  const [W, H] = [innerWidth, innerHeight];
  const root = document.querySelector(inside);
  const styleOf = (element) => getComputedStyle(element);
  const boxOf = (element) => element.getBoundingClientRect();
  const isSeen = (element) => {
    const { width, height, left, right, top, bottom } = boxOf(element);
    const { visibility, display } = styleOf(element);
    return width > 1 && height > 1 && right > 0 && bottom > 0 && left < W && top < H && visibility !== 'hidden' && display !== 'none';
  };
  const all = [...root.querySelectorAll('*')].filter(isSeen);
  const html = all.filter((element) => element instanceof HTMLElement);
  const count = (selector) => root.querySelectorAll(selector).length;

  // ---- where every issue is
  const issues = new Map();
  for (const element of [...root.querySelectorAll(named)].filter(isSeen)) {
    const { key } = element.dataset;
    const { left, top, right, bottom } = boxOf(element);
    const old = issues.get(key);
    issues.set(key, {
      key, elements: [...(old?.elements ?? []), element],
      left: Math.min(left, old?.left ?? left), top: Math.min(top, old?.top ?? top),
      right: Math.max(right, old?.right ?? right), bottom: Math.max(bottom, old?.bottom ?? bottom),
    });
  }
  const names = [...issues.values()].map((name) => {
    const [left, top, right, bottom] = places[name.key] ?? [name.left, name.top, name.right, name.bottom];
    return { ...name, left, top, right, bottom };
  });

  // ---- a box is something with an edge, a surface, a shadow or a blur of its own
  const alphaOf = (color) => {
    if (color === 'transparent') return 0;
    const parts = /rgba?\(([^)]+)\)/.exec(color)?.[1].split(/[ ,/]+/).map(Number) ?? [];
    return parts.length > 3 ? parts[3] : 1;
  };
  const hasSkin = (element) => {
    const style = styleOf(element);
    if (element instanceof SVGRectElement) return style.fill !== 'none' && alphaOf(style.fill) > 0.02 && Number(style.opacity) > 0.02;
    const hasEdge = ['Top', 'Right', 'Bottom', 'Left'].some((side) => parseFloat(style[`border${side}Width`]) > 0
      && style[`border${side}Style`] !== 'none' && alphaOf(style[`border${side}Color`]) > 0.02);
    return hasEdge || alphaOf(style.backgroundColor) > 0.02 || style.boxShadow !== 'none' || !['none', ''].includes(style.backdropFilter ?? '');
  };
  const isWhole = (element) => boxOf(element).width > W * 0.95 && boxOf(element).height > H * 0.95;
  const isBox = (element) => element instanceof HTMLElement || element instanceof SVGRectElement;
  const boxes = all.filter((element) => isBox(element) && !isWhole(element) && hasSkin(element));
  const holds = (element, name) => {
    const box = boxOf(element);
    return name.elements.some((own) => element === own || element.contains(own))
      || (box.left <= name.left + 4 && box.top <= name.top + 4 && box.right >= name.right - 4 && box.bottom >= name.bottom - 4);
  };
  const cards = boxes.filter((box) => names.filter((name) => holds(box, name)).length === 1).length;

  // ---- panels at the side, rows of numbers at the top
  const panels = html.filter((element) => {
    const { left, right, width, height } = boxOf(element);
    return !isWhole(element) && height > H * 0.6 && width < W * 0.34 && (left < 4 || right > W - 4) && hasSkin(element);
  }).length;
  const middle = (element) => (boxOf(element).top + boxOf(element).bottom) / 2;
  const beside = (one, others) => others.filter((other) => Math.abs(middle(one) - middle(other)) < 12).length;
  const strips = html.filter((element) => {
    if (boxOf(element).width < W * 0.4 || element.textContent.trim().length > 400) return false;
    const row = [...element.children].filter((child) => child.textContent.trim() && isSeen(child) && middle(child) < H * 0.3);
    const numbers = row.filter((child) => /\d/.test(child.textContent) && child.textContent.trim().length < 24);
    return numbers.some((one) => beside(one, numbers) >= Math.max(3, beside(one, row) / 2)); // three numbers among ten words are a sentence
  }).length;

  // ---- cells of the same size, in rows and columns
  const near = (a, b) => Math.abs(a - b) <= 4;
  const isSame = (a, b) => near(a.right - a.left, b.right - b.left) && near(a.bottom - a.top, b.bottom - b.top);
  const cells = names.filter((name) => {
    const mates = names.filter((other) => other !== name && isSame(name, other));
    return mates.length >= 2 && mates.some((other) => near(other.left, name.left) || near(other.top, name.top));
  }).length;

  // ---- words, and what they wear
  const wordsOf = (element) => [...element.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.data).join('').trim();
  const texts = all.filter((element) => wordsOf(element) && !element.closest('defs'));
  const STATE = /^(진행 ?중|완료|끝남|대기|차단|막힘|준비됨?|시작 가능|미정|취소|순환|구현 ?중|리뷰 ?중|스펙|ready|blocked|done|active|todo|in progress|in flight)$/i;
  const pills = html.filter((element) => {
    const { width, height } = boxOf(element);
    return height <= 40 && width <= 260 && parseFloat(styleOf(element).borderTopLeftRadius) >= Math.min(8, height / 2 - 1) && hasSkin(element);
  }).length;
  const scaleOf = (element) => {
    if (element instanceof SVGElement) {
      const matrix = element.getScreenCTM();
      return matrix ? Math.hypot(matrix.c, matrix.d) : 1;
    }
    let scale = 1;
    for (let at = element; at; at = at.parentElement) {
      const { transform } = styleOf(at);
      if (transform === 'none') continue;
      const { c, d } = new DOMMatrix(transform);
      scale *= Math.hypot(c, d);
    }
    return scale;
  };
  const sizeOf = (element) => parseFloat(styleOf(element).fontSize) * scaleOf(element);
  const sizes = texts.map(sizeOf);

  // ---- lines that lead from one title to another
  const away = (point, name) => Math.hypot(
    Math.max(name.left - point.x, 0, point.x - name.right), Math.max(name.top - point.y, 0, point.y - name.bottom));
  const linked = new Set();
  for (const line of root.querySelectorAll('path, line, polyline')) {
    if (line.closest('defs') || !isSeen(line) || styleOf(line).stroke === 'none' || alphaOf(styleOf(line).stroke) < 0.02) continue;
    const long = line.getTotalLength();
    if (long < 12) continue;
    const matrix = line.getScreenCTM();
    const [start, end] = [0, long].map((at) => names.filter((name) => away(line.getPointAtLength(at).matrixTransform(matrix), name) < 14));
    if (start.length !== 1 || end.length !== 1) continue;
    const wait = waits.find((pair) => pair.includes(start[0].key) && pair.includes(end[0].key) && start[0] !== end[0]);
    if (wait) linked.add(wait.join());
  }

  return {
    cards, panels, landmarks: count('aside, nav, [role=navigation], [role=complementary]'),
    strips, controls: count('header, input, select, [role=toolbar], [role=search], [role=tablist]'),
    cells: cells / Math.max(1, names.length),
    overlays: count('dialog, [role=dialog], [role=tooltip], [role=status], [role=alert], [popover], [title], aside'),
    labels: texts.filter((element) => STATE.test(wordsOf(element))).length, pills,
    meters: count('progress, meter, [role=progressbar], [class*=legend], [class*=avatar]'),
    heads: count('marker, [marker-end], .react-flow'), links: linked.size,
    waits: waits.filter(([from, to]) => issues.has(from) && issues.has(to)).length,
    blurs: html.filter((element) => /blur/.test(styleOf(element).backdropFilter ?? '')).length,
    largest: Math.max(...sizes), smallest: Math.min(...sizes),
    fonts: [...new Set(texts.map((element) => styleOf(element).fontFamily.split(',')[0].replaceAll('"', '')))],
    tells: {
      eyebrows: texts.filter((element) => sizeOf(element) <= 15
        && (styleOf(element).textTransform === 'uppercase' || /^[A-Z][A-Z .:/]{3,}$/.test(wordsOf(element)))).length,
      numbers: texts.filter((element) => /^0\d$/.test(wordsOf(element))).length,
      arrows: texts.filter((element) => /[→↗⟶➔➜▸]/.test(wordsOf(element))).length,
      italics: texts.filter((element) => styleOf(element).fontStyle !== 'normal').length,
      monos: texts.filter((element) => /mono|courier|consol|menlo/i.test(styleOf(element).fontFamily)).length,
      rules: html.filter((element) => parseFloat(styleOf(element).borderLeftWidth) > 0 && !parseFloat(styleOf(element).borderRightWidth)).length,
    },
  };
}

/** What a picture says: how much of it is grey, what it stands on, and whether a straight edge cuts off a panel at the side. */
export function lookAt(picture) {
  const colours = palette(picture);
  const { width, height, data } = picture;
  const at = (x, y) => (y * width + x) * 3;
  const differ = (a, b) => [0, 1, 2].some((k) => Math.abs(a[k] - b[k]) > 12);
  const groundOf = (from, to) => palette(cut(picture, { x: from, y: 0, width: to - from, height }))[0].rgb;
  let edge = 0;
  for (let x = 8; x < width - 8; x += 1) {
    if (x > width * 0.34 && x < width * 0.66) continue;
    let rows = 0;
    for (let y = 0; y < height; y += 4) if (differ(data.subarray(at(x - 3, y)), data.subarray(at(x + 3, y)))) rows += 1;
    const share = rows / (height / 4);
    // Letters that begin on one line are no panel. A panel has a ground of its own.
    if (share > Math.max(edge, 0.5) && differ(groundOf(0, x - 3), groundOf(x + 3, width))) edge = share;
  }
  return {
    grey: colours.filter(({ rgb }) => chroma(rgb) < 0.04).reduce((sum, { share }) => sum + share, 0),
    ground: chroma(colours[0].rgb), edge,
  };
}

const PLAIN = /^(system-ui|-apple-system|BlinkMacSystemFont|Segoe UI|Inter|Pretendard|Geist)/i;
const percent = (share) => `${(share * 100).toFixed(share && share < 0.01 ? 2 : 0)}%`;

/** `[{ no, pass, seen }]`. Without `motion` the tenth ban is left out: it is judged on the resting screen. */
export function judge(dom, picture, motion = null) {
  const verdicts = [
    [!dom.cards, `제목 하나만 감싼 상자 ${dom.cards}개`],
    [!dom.panels && !dom.landmarks && picture.edge < 0.6, `옆에 붙은 띠 ${dom.panels}개, nav와 aside ${dom.landmarks}개`],
    [!dom.strips && !dom.controls, `위쪽 숫자 줄 ${dom.strips}개, header와 입력 ${dom.controls}개`],
    [dom.cells < 0.5, `줄 맞춘 같은 칸 ${percent(dom.cells)}`],
    [!dom.overlays, `겹쳐 뜨는 요소 ${dom.overlays}개`],
    [!dom.labels && !dom.pills && !dom.meters, `상태 낱말 ${dom.labels}개, 알약 ${dom.pills}개, 막대와 범례 ${dom.meters}개`],
    [!dom.heads && dom.links / Math.max(1, dom.waits) < 0.2, `화살촉 ${dom.heads}개, 제 선을 가진 의존성 ${dom.links}/${dom.waits}`],
    [picture.grey < 0.5 && picture.ground >= 0.07 && !dom.blurs, `채도 없는 pixel ${percent(picture.grey)}, 바탕 채도 ${picture.ground.toFixed(3)}`],
    [dom.largest >= 48 && dom.largest / dom.smallest >= 2 && !dom.fonts.some((font) => PLAIN.test(font)),
      `가장 큰 글자 ${Math.round(dom.largest)}px, 가장 작은 것의 ${(dom.largest / dom.smallest).toFixed(1)}배, ${dom.fonts.join('와 ')}`],
  ];
  if (motion) {
    const answers = `끌면 딸린 이슈 ${motion.answered}/${motion.freed}이 다음 frame에 반응`;
    verdicts.push([motion.idle > 0 && motion.freed > 0 && motion.answered === motion.freed && motion.opening > 200,
      `3초에 바뀐 pixel ${percent(motion.idle)}, ${answers}, 여는 데 ${motion.opening}ms`]);
  }
  return verdicts.map(([pass, seen], index) => ({ no: index + 1, pass, seen }));
}

/** Share of the colours that two pictures have in common: how much their histograms overlap on a grid of .08 in OKLab. */
export function overlap(one, other) {
  const [a, b] = [one, other].map(histogram);
  return [...a].reduce((sum, [bin, share]) => sum + Math.min(share, b.get(bin) ?? 0), 0);
}

function histogram({ width, height, data }) {
  const bins = new Map();
  let count = 0;
  for (let pixel = 0; pixel < width * height; pixel += 13) {
    const place = oklab([0, 1, 2].map((k) => data[pixel * 3 + k])).map((value) => value / 0.08);
    const base = place.map(Math.floor);
    for (let corner = 0; corner < 8; corner += 1) { // shared out to the eight neighbours, so that a small shift changes little
      const step = [corner & 1, (corner >> 1) & 1, corner >> 2];
      const weight = step.reduce((product, on, axis) => product * (on ? place[axis] - base[axis] : 1 - place[axis] + base[axis]), 1);
      const bin = base.map((value, axis) => value + step[axis]).join();
      bins.set(bin, (bins.get(bin) ?? 0) + weight);
    }
    count += 1;
  }
  return new Map([...bins].map(([bin, weight]) => [bin, weight / count]));
}
