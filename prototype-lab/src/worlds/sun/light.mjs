// The light of 볕, worked out by three.js: one low sun, and a sky that fills the shade with violet. Nobody draws a shadow here.
// While something moves, one sun on a coarse grid is enough. At rest, 48 suns spread over the disc of one are averaged, so that
// the edge of the shade grows soft with distance. Whoever walks is lit again alone, and only the ground around them.

import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

import { createBody } from './figures.mjs';
import { ALTITUDE, AZIMUTH } from './shade.mjs';
import { INK } from './type.mjs';

const SUNS = 48;
const DISC = 0.014; // radians
const SKY = [0.42, 0.26, 0.74]; // linear. Sky and sun together give the ground its own colour back
const SUN = [0.6, 0.76, 0.28];
const VEIL = 0.36; // how much of the sun comes through a cloud, from everywhere at once
const AWAY = 2600; // px from the middle of the yard to the sun
const PATCH = 4; // suns for the ground around somebody who walks
const WALKERS = 3; // the others stand still

const FULL = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }';

// Lit ground throws light back: a very wide blur of the picture itself, strongest where the sun is missing. And the late sun
// falls off towards the lower right.
const GRADE = `
uniform sampler2D light;
uniform float level;
varying vec2 vUv;
void main() {
  vec3 color = texture2D(light, vUv).rgb;
  vec3 bounce = vec3(0.);
  for (int i = 0; i < 16; i++) {
    float turn = float(i) * 2.4;
    bounce += textureLod(light, vUv + vec2(cos(turn), sin(turn)) * (.02 + .09 * sqrt(float(i) / 16.)), level).rgb;
  }
  color += bounce / 16. * vec3(.10, .05, .035) * (1. - smoothstep(.10, .5, dot(color, vec3(.3, .5, .2))));
  gl_FragColor = vec4(color * mix(1.08, .90, smoothstep(0., 1., vUv.x * .6 + (1. - vUv.y) * .4)), 1.);
  #include <colorspace_fragment>
}`;

// The shadow of one body: the ground with it, divided by the ground without it.
const RATIO = `
uniform sampler2D withBody;
uniform sampler2D without;
varying vec2 vUv;
void main() {
  vec3 share = texture2D(withBody, vUv).rgb / max(texture2D(without, vUv).rgb, vec3(.002));
  gl_FragColor = vec4(pow(clamp(share, 0., 1.), vec3(1. / 2.3)), 1.);
}`;

const linear = ([r, g, b]) => new THREE.Color().setRGB(r, g, b, THREE.LinearSRGBColorSpace);

export function createLight(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.autoClear = false;
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(0, 1, 0, -1, -2000, 4000);
  camera.position.z = 1000;
  let [width, height, unit, density] = [0, 0, 1, 1];

  // ---- the ground. Under a cloud there is neither sun nor shade, only one even light
  const mist = document.createElement('canvas');
  const veil = new THREE.CanvasTexture(mist);
  const square = new THREE.PlaneGeometry(1, 1);
  function field(color, high) {
    const albedo = new THREE.Color(color);
    const ground = new THREE.Mesh(square, new THREE.MeshLambertMaterial({ color: albedo }));
    ground.receiveShadow = true;
    const dim = new THREE.Color(...['r', 'g', 'b'].map((part, index) => albedo[part] * (SKY[index] + VEIL * SUN[index])));
    const cloud = new THREE.Mesh(square.clone(), new THREE.MeshBasicMaterial({ color: dim, alphaMap: veil, transparent: true, depthWrite: false }));
    scene.add(ground, cloud);
    return {
      cloud,
      put(x, y, w, h) {
        ground.position.set(x + w / 2, -(y + h / 2), high);
        cloud.position.set(x + w / 2, -(y + h / 2), high + 0.3);
        for (const mesh of [ground, cloud]) mesh.scale.set(w, h, 1);
        const [left, right, top, bottom] = [x / width, (x + w) / width, 1 - y / height, 1 - (y + h) / height];
        cloud.geometry.setAttribute('uv', new THREE.Float32BufferAttribute([left, top, right, top, left, bottom, right, bottom], 2));
      },
    };
  }
  const [sand, sea, roof] = [field(INK.sand, 0), field(INK.sea, 0.6), field(INK.roof, 1.2)];
  let hazed = null;
  function drawHaze(haze) {
    for (const { cloud } of [sand, sea, roof]) {
      cloud.visible = Boolean(haze?.full);
      cloud.material.opacity = haze?.full ?? 0;
    }
    if (!haze?.full || haze.banks === hazed) return;
    hazed = haze.banks;
    // The soft edge is the shadow of a shape far outside, which every browser can draw.
    const pen = mist.getContext('2d');
    pen.save();
    pen.fillStyle = '#000';
    pen.fillRect(0, 0, width, height);
    Object.assign(pen, { shadowColor: '#fff', shadowBlur: 13 * unit, shadowOffsetX: 2 * width, fillStyle: '#fff' });
    pen.translate(-2 * width, 0);
    for (const bank of haze.banks) pen.fill(bank);
    pen.restore();
    veil.needsUpdate = true;
  }

  // ---- walls and bodies
  const cube = new THREE.BoxGeometry(1, 1, 1);
  const unseen = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }); // casts a shadow, and leaves no mark itself
  const pieces = [];
  const [stone, floor] = [new THREE.Color(INK.wall), new THREE.Color(INK.flush)];
  function pieceAt(index) {
    if (!pieces[index]) {
      const mesh = new THREE.Mesh(cube, new THREE.MeshLambertMaterial());
      mesh.receiveShadow = true;
      scene.add(mesh);
      pieces.push(mesh);
    }
    return pieces[index];
  }
  function putWalls(walls) {
    let count = 0;
    for (const { isUpright, x, y, w, h, pieces: parts } of walls) {
      for (const { from, to, high, sunk } of parts) {
        const mesh = pieceAt(count);
        const [left, top] = isUpright ? [x, y + from * h] : [x + from * w, y];
        const [wide, tall] = isUpright ? [w, (to - from) * h] : [(to - from) * w, h];
        mesh.visible = wide > 0.01 && tall > 0.01;
        mesh.scale.set(wide, tall, high);
        mesh.position.set(left + wide / 2, -(top + tall / 2), high / 2);
        mesh.castShadow = high > 1;
        mesh.material.color.lerpColors(stone, floor, sunk);
        count += 1;
      }
    }
    for (const mesh of pieces.slice(count)) mesh.visible = false;
  }
  const bodies = new Map();
  function putBodies(people) {
    for (const [id, { body }] of bodies) {
      if (people.some((other) => other.id === id)) continue;
      body.dispose();
      bodies.delete(id);
    }
    for (const { id, kind, x, y, size, pose } of people) {
      if (!bodies.has(id)) {
        const body = createBody(kind, unseen);
        scene.add(body.group);
        bodies.set(id, { body });
      }
      const own = bodies.get(id);
      Object.assign(own, { x, y, size });
      own.body.group.scale.setScalar(size);
      own.body.group.visible = size > 1;
      turnBody(own, pose);
    }
  }
  function turnBody({ body, x, y, size }, { dx, dy, turn, phase }) {
    body.group.position.set(x + dx, -(y + dy), body.pose(phase) * size);
    body.group.rotation.z = -turn;
  }

  // ---- the sun. Three of them, but only one at a time: for the picture at rest, for a moving one, and for who walks
  scene.add(new THREE.AmbientLight(linear(SKY), Math.PI));
  const sunOf = (grid) => {
    const light = new THREE.DirectionalLight(linear(SUN), Math.PI / Math.sin(ALTITUDE));
    light.castShadow = true;
    light.visible = false;
    Object.assign(light.shadow, { bias: -0.0004, normalBias: 1 });
    light.shadow.mapSize.set(grid, grid);
    light.shadow.camera.up.set(0, 0, 1);
    Object.assign(light.shadow.camera, { near: 10, far: 6000 });
    scene.add(light, light.target);
    return light;
  };
  const [fine, coarse, near] = [sunOf(4096), sunOf(2048), sunOf(1024)];
  /** What the sun has to see: a piece of ground, and everything on it up to `high`. */
  function watch(light, x, y, w, h, high) {
    light.target.position.set(x, -y, 0);
    const side = (w * Math.sin(AZIMUTH) + h * Math.cos(AZIMUTH)) / 2 + 20;
    const deep = ((w * Math.cos(AZIMUTH) + h * Math.sin(AZIMUTH)) / 2) * Math.sin(ALTITUDE) + 20;
    Object.assign(light.shadow.camera, { left: -side, right: side, bottom: -deep, top: deep + high * Math.cos(ALTITUDE) });
    light.shadow.camera.updateProjectionMatrix();
  }
  /** One of `count` suns that together fill the disc of the real one. */
  function aim(light, index, count) {
    const turn = index * 2.39996;
    const off = count > 1 ? Math.sqrt((index + 0.5) / count) * DISC : 0;
    const [side, up] = [AZIMUTH + Math.cos(turn) * off, ALTITUDE + Math.sin(turn) * off];
    const { x, y } = light.target.position;
    light.position.set(x - Math.cos(side) * Math.cos(up) * AWAY, y + Math.sin(side) * Math.cos(up) * AWAY, Math.sin(up) * AWAY);
  }
  function expose(light, target, eye = camera) {
    light.visible = true;
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(scene, eye);
    light.visible = false;
  }

  // ---- pictures
  const plate = (options) => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, ...options });
  const wide = { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter };
  const quick = plate({ ...wide, samples: 4 }); // one sun, at 1 px for 1 px
  const single = plate({ samples: 4 }); // one of the 48
  const sum = plate(wide); // their average so far
  const still = plate({ type: THREE.UnsignedByteType, colorSpace: THREE.SRGBColorSpace }); // the finished ground, for people to walk on
  const over = { depthTest: false, depthWrite: false };
  const average = new FullScreenQuad(new THREE.MeshBasicMaterial({ transparent: true, ...over }));
  const show = new FullScreenQuad(new THREE.MeshBasicMaterial({ map: still.texture, ...over }));
  const grade = new FullScreenQuad(new THREE.ShaderMaterial({
    vertexShader: FULL, fragmentShader: GRADE, uniforms: { light: { value: null }, level: { value: 6 } }, ...over,
  }));
  const shadow = new FullScreenQuad(new THREE.ShaderMaterial({
    vertexShader: FULL, fragmentShader: RATIO, uniforms: { withBody: { value: null }, without: { value: null } }, ...over,
    blending: THREE.CustomBlending, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor,
  }));
  /** `share` of what `from` shows goes into `into`. */
  function blend(from, into, share) {
    Object.assign(average.material, { map: from.texture, opacity: share });
    renderer.setRenderTarget(into);
    average.render(renderer);
  }
  function develop(from, scale, into) {
    grade.material.uniforms.light.value = from.texture;
    grade.material.uniforms.level.value = 6 + Math.log2(scale);
    renderer.setRenderTarget(into);
    grade.render(renderer);
  }

  // ---- who walks
  const patches = new Map();
  function patchOf(id, own) {
    if (!patches.has(id)) {
      patches.set(id, { eye: new THREE.OrthographicCamera(), one: plate({ samples: 4 }), bare: plate(), lit: plate() });
    }
    const patch = patches.get(id);
    const long = own.size / Math.tan(ALTITUDE);
    const whole = (value) => Math.ceil(value * density) / density;
    const [w, h] = [whole(long * Math.cos(AZIMUTH) + 150 * unit), whole(long * Math.sin(AZIMUTH) + 130 * unit)];
    const [x, y] = [whole(own.x + (long * Math.cos(AZIMUTH) - w) / 2), whole(own.y + (long * Math.sin(AZIMUTH) - h) / 2)];
    Object.assign(patch, { x, y, w, h, isFresh: false });
    for (const target of [patch.one, patch.bare, patch.lit]) target.setSize(w * density, h * density);
    Object.assign(patch.eye, { left: x, right: x + w, top: -y, bottom: -(y + h), near: -2000, far: 4000 });
    patch.eye.position.z = 1000;
    patch.eye.updateProjectionMatrix();
    return patch;
  }
  function lightPatch({ x, y, w, h, eye, one }, high, into) {
    watch(near, x + w / 2, y + h / 2, w, h, high);
    for (let index = 0; index < PATCH; index += 1) {
      aim(near, index, PATCH);
      expose(near, one, eye);
      blend(one, into, 1 / (index + 1));
    }
  }
  function compose(walking) {
    renderer.setRenderTarget(null);
    renderer.setViewport(0, 0, width, height);
    show.render(renderer);
    for (const id of walking) {
      const { x, y, w, h, lit, bare } = patches.get(id);
      Object.assign(shadow.material.uniforms, { withBody: { value: lit.texture }, without: { value: bare.texture } });
      shadow.material.uniformsNeedUpdate = true;
      renderer.setViewport(x, height - y - h, w, h);
      shadow.render(renderer);
    }
    renderer.setViewport(0, 0, width, height);
  }

  let suns = 0; // how many the picture at rest has already
  let turn = 0;
  let walkers = [];
  let highest = 0;

  return {
    resize(nextWidth, nextHeight, nextUnit) {
      [width, height, unit] = [nextWidth, nextHeight, nextUnit];
      density = Math.min(devicePixelRatio, 2);
      renderer.setPixelRatio(density);
      renderer.setSize(width, height, false);
      Object.assign(camera, { right: width, bottom: -height });
      camera.updateProjectionMatrix();
      quick.setSize(width, height);
      for (const target of [single, sum, still]) target.setSize(width * density, height * density);
      Object.assign(mist, { width, height });
      veil.dispose();
      hazed = null;
    },
    /** Where everything is now. The picture at rest has to be worked out again. */
    place({ front, roof: corner, walls, people, haze }) {
      sand.put(-400, -400, width + 800, height + 800);
      sea.put(front, -400, Math.max(1, width + 400 - front), height + 800);
      roof.put(corner.x, corner.y, corner.w, corner.h);
      drawHaze(haze);
      putWalls(walls);
      putBodies(people);
      highest = Math.max(120 * unit, ...walls.flatMap((wall) => wall.pieces.map((piece) => piece.high)));
      for (const light of [fine, coarse]) watch(light, width / 2, height / 2, width + 200 * unit, height + 200 * unit, highest);
      suns = 0;
      walkers = people.filter(({ kind }) => kind === 'person').slice(0, WALKERS).map(({ id }) => id);
    },
    /** People moved, nothing else. */
    step(people) {
      for (const { id, pose } of people) turnBody(bodies.get(id), pose);
    },
    /** The whole yard at once, with one sun. */
    sketch() {
      aim(coarse, 0, 1);
      expose(coarse, quick);
      develop(quick, 1, null);
      suns = 0;
    },
    /** One more sun for the picture at rest. Answers whether there are more to come. */
    refine(isWalking) {
      const walking = isWalking ? walkers : [];
      const isNew = suns === 0;
      const showAll = (isSeen) => { for (const id of walking) bodies.get(id).body.group.visible = isSeen; };
      showAll(false);
      if (suns < SUNS) {
        aim(fine, suns, SUNS);
        expose(fine, single);
        suns += 1;
        blend(single, sum, 1 / suns);
        develop(sum, density, still);
      }
      if (isNew) for (const id of walking) lightPatch(patchOf(id, bodies.get(id)), highest, patches.get(id).bare);
      // At first everybody is lit, then one of them in every second frame: between those there is no whole index.
      const next = walking[(turn / 2) % walking.length];
      turn += 1;
      for (const id of isNew ? walking : [next].filter(Boolean)) {
        const { group } = bodies.get(id).body;
        group.visible = true;
        lightPatch(patches.get(id), highest, patches.get(id).lit);
        group.visible = false;
      }
      showAll(true);
      compose(walking);
      return suns < SUNS;
    },
    destroy() {
      for (const { body } of bodies.values()) body.dispose();
      for (const target of [quick, single, sum, still, ...[...patches.values()].flatMap(({ one, bare, lit }) => [one, bare, lit])]) target.dispose();
      for (const pass of [average, show, grade, shadow]) {
        pass.material.dispose();
        pass.dispose(); // all passes of a page share one geometry, which would hold on to this renderer and its whole stage
      }
      for (const light of [fine, coarse, near]) light.dispose();
      veil.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
