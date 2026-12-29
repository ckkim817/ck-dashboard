// What the layouts of the worlds need from a browser: a canvas that measures text, here with a pretended font that is always
// the same. Import this before a world. Also the data that the tests share.

import { readFileSync } from 'node:fs';

import { demoSnapshot } from '../../harness/dashboard/demo-snapshot.mjs';
import { toModel } from '../src/model/state.mjs';

const widthOf = (char) => (char === ' ' ? 0.28 : /[\uac00-\ud7a3]/.test(char) ? 0.92 : 0.56);

class Pen {
  font = '100px sans-serif';
  letterSpacing = '0px';

  measureText(text) {
    const size = Number(/([\d.]+)px/.exec(this.font)[1]);
    const width = [...text].reduce((sum, char) => sum + widthOf(char) * size + parseFloat(this.letterSpacing), 0);
    return {
      width, actualBoundingBoxLeft: -0.04 * size, actualBoundingBoxRight: width - 0.04 * size, actualBoundingBoxAscent: 0.8 * size,
      actualBoundingBoxDescent: 0.1 * size, fontBoundingBoxAscent: 0.88 * size, fontBoundingBoxDescent: 0.24 * size,
    };
  }
}
globalThis.document = { createElement: () => ({ getContext: () => new Pen() }) };
globalThis.Path2D = function Path2D() { return new Proxy({}, { get: () => () => {} }); };

const specimen = (name) => JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), 'utf8')).result;
export const SNAPSHOTS = { demo: demoSnapshot(), cycle: specimen('cycle'), rich: specimen('rich'), busy: specimen('busy') };
export const modelOf = (kind, ...done) => toModel(SNAPSHOTS[kind], { kind, done });
