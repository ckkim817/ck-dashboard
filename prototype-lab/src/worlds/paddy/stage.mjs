// The drawing of 물꼬. From below: the soil in SVG, all water on one canvas, the bunds and the names in SVG again. A camera move
// shows two scenes at once. Each part of a scene is one picture then, because SVG text is laid out anew whenever its scale
// changes. Only names that are in both scenes travel letter by letter, on a layer above.

import { faded, node, px, writer } from '../svg.mjs';
import { matrixOf } from './camera.mjs';
import { INK } from './type.mjs';

const GLOW = { water: '#e6f3f4', bund: INK.sun, soft: '#eceb8f' };

export function createStage(root) {
  const layer = (name) => {
    const element = Object.assign(document.createElement('div'), { className: name });
    root.append(element);
    return element;
  };
  const [lands, water, tops, writing] = [layer('lands'), document.createElement('canvas'), layer('bunds'), layer('names')];
  water.className = 'water';
  tops.before(water);
  const pen = water.getContext('2d');
  const road = node('svg', { class: 'road' }, writing); // for names on their way
  let [width, height, density] = [0, 0, 1];

  // ---- soil and bunds, once for every scene
  const grounds = new Map();
  function createGround(scene) {
    const box = { viewBox: `0 0 ${width} ${height}` };
    const [land, top, names] = [node('svg', box, lands), node('svg', { ...box, fill: 'none' }, tops), node('svg', box)];
    road.before(names);
    node('rect', { x: -2 * width, y: -2 * height, width: 5 * width, height: 5 * height, fill: scene.base }, land);
    for (const { d, color, of } of scene.soils) {
      const soil = node('path', { d, fill: color }, land);
      if (of) soil.dataset.of = of;
    }
    for (const [thick, lines] of Map.groupBy(scene.lines, (line) => line.width)) {
      node('path', { d: lines.map((line) => line.d).join(''), stroke: INK.bund, 'stroke-width': thick, 'stroke-linecap': 'round' }, top);
    }
    const glows = new Map([...scene.glows].map(([key, { outline, stream, width: thick }]) => {
      const bund = writer(node('path', { d: outline, 'stroke-width': thick, class: 'glow' }, top));
      const run = stream && writer(node('path', {
        d: stream, stroke: GLOW.water, 'stroke-width': (thick * 3) / 4.5, pathLength: 1, class: 'glow',
      }, top));
      return [key, { bund, run }];
    }));
    const gates = scene.gates.map((gate) => {
      const lid = gate.lid ? writer(node('path', { d: gate.d, stroke: INK.bund, 'stroke-width': gate.lid }, top)) : null;
      const group = node('g', { class: 'gate' }, top);
      if (gate.of) Object.assign(group.dataset, { of: gate.of, to: gate.to });
      node('path', { d: gate.d, class: 'grip', 'stroke-width': gate.width * 3 }, group);
      node('path', { d: gate.d, stroke: INK.ink, 'stroke-width': gate.width }, group);
      if (gate.hollow) node('path', { d: gate.inner, stroke: gate.hollow, 'stroke-width': gate.core }, group);
      return { ...gate, lid, leaf: writer(group) };
    });
    const parts = [land, top, names].map(writer);
    return {
      names,
      /** Where the camera sees this scene, and how much of its soil, its bunds and its names is there. */
      place(camera, fades) {
        const transform = camera ? `matrix(${matrixOf(camera).map((value) => value.toFixed(5)).join()})` : '';
        parts.forEach((part, index) => {
          part.style('transform', transform);
          part.style('opacity', faded(fades[index]));
        });
      },
      /** `look(key)` answers `{ bund, stream, soft }`: how bright the bunds are, and how far the water has come along them. */
      shine(look) {
        for (const [key, { bund, run }] of glows) {
          const { bund: bright = 0, stream = 0, soft = false } = look(key) ?? {};
          bund.style('stroke', soft ? GLOW.soft : GLOW.bund);
          bund.style('opacity', bright.toFixed(3));
          run?.style('opacity', stream ? '1' : '0');
          run?.style('strokeDasharray', `${stream.toFixed(4)} 1`);
        }
      },
      /** The gates that wait for `key` go up. Where water runs through, the bund below is open. */
      lift(key, way, isOpen) {
        for (const { of, to, lid, leaf, isStuck } of gates) {
          const isUp = way && of === key;
          leaf.style('transform', isUp ? `translate(${px(way[0])}px,${px(way[1])}px)` : '');
          if (!isStuck) lid?.style('opacity', isUp && isOpen(to) ? '0' : '');
        }
      },
      remove() {
        for (const part of [land, top, names]) part.remove();
      },
    };
  }

  // ---- names, letter by letter
  const views = new Map();
  function createName({ chars, key, part, grip, strike }) {
    const group = node('g');
    if (key) group.dataset.key = key;
    if (part) group.dataset.text = part;
    if (grip) node('path', { d: grip.d, class: 'grip', 'stroke-width': grip.width }, group);
    const line = strike && writer(node('path', { d: strike.d, stroke: INK.bund, 'stroke-width': strike.width, fill: 'none' }, group));
    const letters = chars.map((char) => {
      const element = node('text', {}, group);
      element.textContent = char;
      return writer(element);
    });
    const whole = writer(group);
    let drawn = null;
    return {
      /** `home`: the scene it stands in, or null while it is on its way. */
      update({ letters: now, color, fade, outline, home }) {
        const parent = home ? groundOf(home).names : road;
        if (group.parentNode !== parent) parent.append(group);
        whole.style('opacity', faded(fade));
        whole.style('fill', outline ? outline.ground : color); // the strokes of small letters are thin, so the outline lies around them
        whole.style('stroke', outline ? color : '');
        whole.style('strokeWidth', outline ? px((200 * outline.width) / now[0][3]) : '');
        line?.style('opacity', home ? '' : '0');
        if (drawn === now) return;
        drawn = now;
        now.forEach(([x, y, angle, size], index) => {
          letters[index].style('transform', `translate(${px(x)}px,${px(y)}px) rotate(${angle.toFixed(5)}rad) scale(${(size / 100).toFixed(5)})`);
        });
      },
      remove: () => group.remove(),
    };
  }
  function groundOf(scene) {
    if (!grounds.has(scene)) grounds.set(scene, createGround(scene));
    return grounds.get(scene);
  }

  return {
    resize(nextWidth, nextHeight) {
      [width, height, density] = [nextWidth, nextHeight, devicePixelRatio];
      Object.assign(water, { width: Math.round(width * density), height: Math.round(height * density) });
      road.setAttribute('viewBox', `0 0 ${width} ${height}`);
      for (const ground of grounds.values()) ground.remove();
      grounds.clear();
    },
    /** While the camera moves, every part is a layer of its own, and nothing is painted again. */
    set moving(on) { root.classList.toggle('moving', on); },
    ground: groundOf,
    /** Only these scenes are left. */
    keep(scenes) {
      for (const [scene, ground] of grounds) {
        if (scenes.includes(scene)) continue;
        ground.remove();
        grounds.delete(scene);
      }
    },
    names(items) {
      const seen = new Set();
      for (const item of items) {
        seen.add(item.id);
        if (views.get(item.id)?.chars !== item.chars.join('')) {
          views.get(item.id)?.view.remove();
          views.set(item.id, { chars: item.chars.join(''), view: createName(item) });
        }
        views.get(item.id).view.update(item);
      }
      for (const [id, { view }] of views) {
        if (seen.has(id)) continue;
        view.remove();
        views.delete(id);
      }
    },
    /** `layers`: `{ camera, fade, shape, soaked }`. The sky is far away, so it does not move with the land, but it drifts. */
    water(layers, { sun: [x, y, radius], drift }) {
      const sky = pen.createLinearGradient(drift[0], drift[1], width * 0.82 + drift[0], height * 1.05 + drift[1]);
      for (const [place, color] of INK.sky) sky.addColorStop(place, color);
      const look = (camera) => {
        const [a, b, c, d, e, f] = camera ? matrixOf(camera) : [1, 0, 0, 1, 0, 0];
        pen.setTransform(a * density, b * density, c * density, d * density, e * density, f * density);
      };
      look(null);
      pen.globalAlpha = 1;
      pen.clearRect(0, 0, width, height);
      const isBlending = layers.length > 1;
      pen.globalCompositeOperation = isBlending ? 'lighter' : 'source-over'; // two half skies make a whole one
      for (const { camera = null, fade = 1, shape, soaked } of layers) {
        pen.globalAlpha = fade;
        for (const { area, at, radius } of soaked) {
          pen.save();
          look(camera);
          pen.clip(area);
          pen.fillStyle = INK.wet;
          pen.beginPath();
          if (radius === Infinity) pen.rect(-width, -height, 3 * width, 3 * height);
          else pen.arc(...at, radius, 0, 2 * Math.PI);
          pen.fill();
          pen.restore();
        }
        if (soaked.length) pen.globalCompositeOperation = 'source-over'; // water stands on this ground
        pen.save();
        look(camera);
        pen.clip(shape);
        look(null);
        pen.fillStyle = sky;
        pen.beginPath();
        pen.rect(0, 0, width, height);
        if (isBlending) { // where the sun is there must not be any sky, or the two add up to white
          pen.moveTo(x + radius, y);
          pen.arc(x, y, radius, 0, 2 * Math.PI);
        }
        pen.fill('evenodd');
        pen.fillStyle = INK.sun;
        pen.beginPath();
        pen.arc(x, y, radius, 0, 2 * Math.PI);
        pen.fill();
        pen.restore();
        if (isBlending) pen.globalCompositeOperation = 'lighter';
      }
    },
    destroy() {
      for (const element of [lands, water, tops, writing]) element.remove();
    },
  };
}
