// What lies over the light: all type, the symbols of a site plan, and the marks of a trace. It is vector and stays sharp, while
// the light below it may be coarse for as long as something moves.

import { faded, node, px, writer } from '../svg.mjs';
import { createSymbol } from './figures.mjs';
import { shadeOf } from './shade.mjs';
import { INK, TALL } from './type.mjs';
import { longOf } from './walls.mjs';

const GRAB = 12; // px around a wall that take hold of it
const DARKER = '#ebebeb'; // 8%, multiplied

export function createStage(root) {
  const layer = (tag, className) => {
    const element = tag === 'svg' ? node('svg') : document.createElement(tag);
    element.setAttribute('class', className);
    root.append(element);
    return element;
  };
  const canvas = layer('canvas', 'light');
  const [shades, grips] = [layer('svg', 'shades'), layer('svg', 'grips')];
  const [paint, glow] = [layer('div', 'paint'), layer('div', 'glow')];
  const marks = layer('svg', 'marks');
  const [bars, fallen, rays, bright, symbols] = ['bars', 'fallen', 'rays', 'bright', 'people'].map((name) => node('g', { class: name }, marks));

  /** Keeps one view for every item: `make(item)` answers `{ element, update(item) }`. */
  function views(make) {
    const known = new Map();
    return (items) => {
      const seen = new Set();
      for (const item of items) {
        seen.add(item.id);
        if (known.has(item.id) && known.get(item.id).like !== item.like) {
          known.get(item.id).element.remove();
          known.delete(item.id);
        }
        if (!known.has(item.id)) known.set(item.id, { ...make(item), like: item.like });
        known.get(item.id).update(item);
      }
      for (const [id, { element }] of known) {
        if (seen.has(id)) continue;
        element.remove();
        known.delete(id);
      }
    };
  }

  const names = views(({ key, words }) => {
    const element = document.createElement('p');
    element.dataset.key = key;
    const spans = words.map(({ text }) => {
      const span = document.createElement('span');
      span.textContent = text;
      element.append(span, ' ');
      return writer(span);
    });
    paint.append(element);
    const whole = writer(element);
    return {
      element,
      update({ words: now, size, color, outline, fade }) {
        const scale = size / 100;
        whole.style('opacity', faded(fade));
        whole.style('color', outline ? 'transparent' : color);
        whole.style('webkitTextStroke', outline ? `${px(outline / scale)}px ${color}` : '');
        now.forEach((word, index) => {
          spans[index].style('transform', `translate(${px(word.x)}px,${px(word.y)}px) scale(${scale.toFixed(4)},${(scale * TALL).toFixed(4)})`);
          spans[index].style('color', word.color ?? '');
        });
      },
    };
  });

  const prints = views(({ text, part, isLit }) => {
    const element = document.createElement('p');
    element.textContent = text;
    element.dataset.text = part;
    (isLit ? glow : paint).append(element);
    const own = writer(element);
    return {
      element,
      update({ x, y, size, turn, color, fade, reveal }) {
        const scale = size / 100;
        const [wide, tall] = [scale.toFixed(4), (scale * TALL).toFixed(4)];
        own.style('transform', `translate(${px(x)}px,${px(y)}px) rotate(${turn.toFixed(5)}rad) scale(${wide},${tall})`);
        own.style('color', color);
        own.style('opacity', faded(fade));
        own.style('clipPath', reveal < 1 ? `inset(-30% ${(100 - 102 * reveal).toFixed(2)}% -30% -2%)` : '');
      },
    };
  });

  const grip = views(({ of }) => {
    const element = node('rect', {}, grips);
    if (of) element.dataset.of = of;
    const own = writer(element);
    return { element, update(box) { for (const name of ['x', 'y', 'width', 'height']) own.attribute(name, px(box[name])); } };
  });

  const box = (parent, attributes) => views((item) => {
    const element = node('rect', attributes(item), parent);
    if (item.key) element.dataset.of = item.key;
    const own = writer(element);
    return {
      element,
      update({ x, y, w, h, fade, turn }) {
        for (const [name, value] of Object.entries({ x, y, width: Math.max(0, w), height: Math.max(0, h) })) own.attribute(name, px(value));
        if (turn !== undefined) own.attribute('transform', turn);
        own.style('opacity', faded(fade));
      },
    };
  });
  const bar = box(bars, () => ({ fill: INK.flush }));
  const strip = box(fallen, () => ({ fill: INK.wall }));
  const ray = box(rays, () => ({ fill: INK.wall }));
  const light = box(bright, () => ({ fill: '#ffffff' }));

  const shade = views(() => {
    const element = node('polygon', { fill: DARKER }, shades);
    const own = writer(element);
    return {
      element,
      update({ points, fade }) {
        own.attribute('points', points);
        own.style('opacity', faded(fade));
      },
    };
  });

  const person = views(({ kind }) => {
    const { element, pose } = createSymbol(kind, symbols);
    const own = writer(element);
    return {
      element,
      update({ x, y, size, pose: { dx, dy, turn, phase } }) {
        own.attribute('transform', `translate(${px(x + dx)} ${px(y + dy)}) rotate(${((turn * 180) / Math.PI).toFixed(3)}) scale(${size.toFixed(3)})`);
        pose(phase);
      },
    };
  });

  return {
    canvas,
    resize(width, height) {
      for (const svg of [shades, grips, marks]) svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    },
    /**
     * `look`: `{ wall(id), shade(id), ray(key) }`, how much of these marks is there, from 0 to 1. `unit` is the size of a px here.
     */
    draw(yard, look, unit) {
      names(yard.names);
      prints(yard.prints.map((print) => ({ ...print, like: print.isLit })));
      bar(yard.bars);
      strip(yard.fallen.map(({ id, x, y, w, h, over, turn, fade }) => ({
        id, x: -over, y: -h / 2, w: w + 2 * over, h, fade,
        turn: `translate(${px(x)} ${px(y)}) rotate(${((turn * 180) / Math.PI).toFixed(3)})`,
      })));
      ray(yard.names.filter(({ key }) => look.ray(key) > 0).map(({ key, x, y, w, h }) => ({
        id: key, x, y: y + h + 5 * unit, w: w * look.ray(key), h: 5 * unit, fade: 1,
      })));
      light(yard.walls.filter(({ id }) => look.wall(id) > 0).flatMap((wall) => stripsOf(wall).map((part, index) => ({
        ...part, id: `${wall.id}/${index}`, fade: look.wall(wall.id),
      }))));
      shade(yard.walls.filter(({ id }) => look.shade(id) > 0).flatMap((wall) => stripsOf(wall).map((part, index) => ({
        id: `${wall.id}/${index}`, points: shadeOf({ ...part, high: wall.pieces[index].high }), fade: look.shade(wall.id),
      }))));
      grip(yard.walls.map(({ id, of, x, y, w, h }) => ({
        id, of, x: x - GRAB * unit, y: y - GRAB * unit, width: w + 2 * GRAB * unit, height: h + 2 * GRAB * unit,
      })));
      person(yard.people);
    },
  };
}

/** The pieces of a wall as boxes on the plan. */
function stripsOf(wall) {
  const long = longOf(wall);
  return wall.pieces.map(({ from, to }) => (wall.isUpright
    ? { x: wall.x, y: wall.y + from * long, w: wall.w, h: (to - from) * long }
    : { x: wall.x + from * long, y: wall.y, w: (to - from) * long, h: wall.h }));
}
