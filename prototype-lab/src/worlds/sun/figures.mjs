// People and chairs, twice each: the symbol that an architect draws on a site plan, and a whole body that nobody sees and that only
// casts the long shadow. Everything is drawn 1 px high and then scaled.

import * as THREE from 'three';

import { node } from '../svg.mjs';
import { INK } from './type.mjs';

const SWING = 0.36; // radians of a leg
const LEG = 0.49;
const SEAT = 0.14; // half the width of a chair

/** A body for the light, made of `material`. `pose(phase)` moves its legs and arms. */
export function createBody(kind, material) {
  const group = new THREE.Group();
  const add = (geometry, parent = group) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    parent.add(mesh);
    return mesh;
  };
  const pose = kind === 'person' ? person(group, add) : chair(add);
  return {
    group,
    pose,
    dispose() {
      group.removeFromParent();
      group.traverse((part) => part.geometry?.dispose());
    },
  };
}

function person(group, add) {
  const limb = (parent, from, to, thick, thin) => {
    const [a, b] = [new THREE.Vector3(...from), new THREE.Vector3(...to)];
    const bone = add(new THREE.CylinderGeometry(thin, thick, a.distanceTo(b), 16), parent);
    bone.position.copy(a).lerp(b, 0.5);
    bone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
    add(new THREE.SphereGeometry(thick, 16, 12), parent).position.copy(a);
    add(new THREE.SphereGeometry(thin, 16, 12), parent).position.copy(b);
  };
  const joint = (y, z) => {
    const pivot = new THREE.Group();
    pivot.position.set(0, y, z);
    group.add(pivot);
    return pivot;
  };
  const legs = [-1, 1].map((side) => {
    const hip = joint(side * 0.04, 0.5);
    limb(hip, [0, 0, 0], [0, 0, -0.47], 0.056, 0.03);
    limb(hip, [0, 0, -0.485], [0.07, 0, -0.49], 0.026, 0.022);
    return hip;
  });
  const arms = [-1, 1].map((side) => {
    const shoulder = joint(side * 0.115, 0.79);
    limb(shoulder, [0, 0, 0], [0.02, side * 0.015, -0.33], 0.032, 0.022);
    return shoulder;
  });
  const round = ([x, y, z], [w, d, h]) => {
    const mesh = add(new THREE.SphereGeometry(1, 24, 18));
    mesh.position.set(x, y, z);
    mesh.scale.set(w, d, h);
  };
  round([0, 0, 0.65], [0.08, 0.125, 0.21]); // the trunk
  round([0.02, 0, 0.94], [0.068, 0.06, 0.08]); // the head, a little ahead of it
  limb(group, [0, -0.09, 0.79], [0, 0.09, 0.79], 0.045, 0.045);
  limb(group, [0, 0, 0.8], [0.005, 0, 0.88], 0.034, 0.03);
  return (phase) => {
    const angle = Math.sin(phase) * SWING;
    [-1, 1].forEach((side, index) => {
      legs[index].rotation.y = side * angle;
      arms[index].rotation.y = -side * angle * 0.8;
    });
    return -(1 - Math.cos(angle)) * LEG; // with the legs apart, the body is lower
  };
}

function chair(add) {
  const box = ([w, d, h], [x, y, z]) => add(new THREE.BoxGeometry(w, d, h)).position.set(x, y, z);
  box([2 * SEAT, 2 * SEAT, 0.03], [0, 0, 0.27]);
  for (const i of [-1, 1]) {
    const high = i < 0 ? 0.54 : 0.27; // the two at the back carry the backrest
    for (const j of [-1, 1]) box([0.026, 0.026, high], [i * SEAT * 0.9, j * SEAT * 0.9, high / 2]);
  }
  box([0.03, 2 * SEAT, 0.14], [-SEAT * 0.9, 0, 0.47]);
  return () => 0;
}

/** The symbol on the plan. `pose(phase)` moves the shoes. */
export function createSymbol(kind, parent) {
  const element = node('g', {}, parent);
  const round = (x, y, width, height, rx, fill) => node('rect', { x, y, width, height, rx, fill }, element);
  if (kind === 'chair') {
    round(-SEAT, -SEAT, 2 * SEAT, 2 * SEAT, 0.045, INK.roof);
    round(-SEAT - 0.02, -SEAT - 0.012, 0.062, 2 * SEAT + 0.024, 0.03, INK.ink);
    return { element, pose() {} };
  }
  const shoes = [-1, 1].map((side) => round(0, -side * 0.045 - 0.035, 0.09, 0.07, 0.035, INK.ink));
  round(-0.085, -0.17, 0.16, 0.34, 0.08, INK.roof);
  node('circle', { r: 0.066, cx: 0.03, fill: INK.ink }, element);
  return {
    element,
    pose(phase) {
      const angle = Math.sin(phase) * SWING;
      [-1, 1].forEach((side, index) => {
        const far = -side * Math.sin(angle) * LEG;
        const from = Math.min(0, far - 0.03);
        shoes[index].setAttribute('x', from.toFixed(4));
        shoes[index].setAttribute('width', (Math.max(0, far + 0.09) - from).toFixed(4));
      });
    },
  };
}
