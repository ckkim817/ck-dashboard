// The lab itself: which world shows which data, and what every key does. The address always says what is on the screen.

import '@fontsource/ibm-plex-sans-kr/400.css';
import '@fontsource/ibm-plex-sans-kr/700.css';

import { follow, read, sourceOf } from '../model/load.mjs';
import { isPast, toModel, upcoming } from '../model/state.mjs';
import { WORLDS } from '../worlds/index.mjs';
import { loadLetters } from '../worlds/letters.mjs';
import { drawNow } from '../worlds/motion.mjs';
import { formatAddress, parseAddress } from './address.mjs';
import { el } from './dom.mjs';
import { watchHand } from './hand.mjs';
import { commandOf } from './keys.mjs';
import css from './lab.css?inline';
import { createPanels } from './panels.mjs';
import { createReader } from './reader.mjs';
import { createSwitcher } from './switcher.mjs';

const EVERY = 60; // seconds between two looks at a live roadmap
const HOLD = 400; // ms Space needs from now to finished
const NEEDS_PARENT = 'Live는 부모 이슈를 알아야 열린다: ROADMAP_PARENT=<키> npm run dev';

export function startLab(ground, lab) {
  const page = document.documentElement;
  const quiet = matchMedia('(prefers-reduced-motion: reduce)');
  const address = parseAddress(location.search);
  const parentOfServer = read('/lab/config').then(({ result }) => result.parent, () => null);
  const counts = {};
  const earlier = []; // the first criterion of every page before this one

  const shadow = lab.attachShadow({ mode: 'open' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  shadow.adoptedStyleSheets = [sheet];

  let source = null; // { kind, parent, snapshot, stop }
  let scene = null; // { no, module, model, world, stage }
  let turn = 0;
  let over = null;
  let focused = null;
  let traced = null;

  // ---- rest. `data-ready` says that the screen is laid out and that nothing but the idle moves
  let moving = 0;
  async function during(work) {
    moving += 1;
    delete page.dataset.ready;
    try {
      return await work;
    } finally {
      moving -= 1;
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (moving || !scene) return;
        page.dataset.ready = '1';
        switcher.place();
      }));
    }
  }

  /** Without motion the old picture gives way to the new one within 120 ms, whatever the change is. */
  async function change(work) {
    if (!quiet.matches || !document.startViewTransition) return work();
    let done;
    const fade = document.startViewTransition(() => { // until this returns the browser holds the old picture and gives nobody a frame
      done = work();
      drawNow();
    });
    await fade.finished.catch(() => {});
    return done;
  }

  // ---- idle. It means that somebody is at work, so without a worker there is no loop at all
  let beating = false;
  const alive = () => Boolean(scene?.model.lead) && !quiet.matches && !document.hidden;
  const beat = (ms) => {
    beating = alive();
    if (!beating) return;
    scene.world.tick(ms);
    requestAnimationFrame(beat);
  };
  const wake = () => {
    if (beating || !alive()) return;
    beating = true;
    requestAnimationFrame(beat);
  };

  // ---- data
  async function readSource(kind) {
    const parent = kind === 'live' ? address.parent ?? await parentOfServer : null;
    const url = sourceOf(kind, parent);
    if (!url) throw new Error(NEEDS_PARENT);
    if (kind === 'live') switcher.tell(`${parent} 읽는 중`);
    const { result, etag } = await read(url);
    return { kind, url, etag, parent, snapshot: result };
  }

  /** Only now, when it is there, does the other roadmap leave, and with it whatever was open or imagined in it. */
  function use(next) {
    if (next === source) return;
    if (source) {
      source.stop?.();
      Object.assign(address, { done: [], inspect: null, from: 0 });
      earlier.length = 0;
      remember();
    }
    source = next;
    counts[next.kind] = next.snapshot.issues.length + (next.snapshot.roadmap ? 1 : 0);
    if (next.kind !== 'live') return;
    source.stop = follow(next.url, {
      etag: next.etag,
      seconds: address.poll ?? EVERY,
      onChange: renew,
      onTrouble: complain,
    });
  }

  /** What is wrong with the data, in one line, or silence. */
  const complain = (error = null) => switcher.tell(error ? `Live를 다시 읽지 못했다: ${error.message}`
    : source.snapshot.issues.length ? null : `${source.parent ?? '로드맵'}에 딸린 이슈가 없다`);

  /** The roadmap changed while we look at it. The world goes on from what it shows: one change at a time, and never under the hand. */
  let renewing = false;
  async function renew(snapshot) {
    source.snapshot = snapshot;
    const model = modelOf(source);
    await loadLetters(scene.module, model);
    while (renewing || letGo || hand.isDown()) await new Promise((resolve) => { requestAnimationFrame(resolve); });
    if (source.snapshot !== snapshot) return;
    scene.model = model;
    keepOpen(model);
    forget();
    tellAll();
    complain();
    wake();
    renewing = true;
    try {
      await turnTo(() => scene.world.update(model, address.from));
    } finally {
      renewing = false;
    }
  }

  const modelOf = (data) => toModel(data.snapshot, { kind: data.kind, done: !source || source === data ? address.done : [] });

  /** An issue that is no longer there cannot stay open, and a page that is no longer there gives way to the first one. */
  function keepOpen(model) {
    if (!address.inspect) return;
    const issue = model.get(address.inspect);
    if (issue && (!address.from || address.from < issue.ac.items.length)) return;
    Object.assign(address, { inspect: issue && address.inspect, from: 0 });
    earlier.length = 0;
    remember();
  }

  // ---- world
  /** Brings the screen to what the address says. Whoever is overtaken by a later call gives up. */
  const bring = () => during(arrive());
  async function arrive() {
    const mine = ++turn;
    remember();
    const load = () => WORLDS[address.world - 1].load();
    const show = async (module, next) => {
      let [model, snapshot] = [null, null];
      while (snapshot !== next.snapshot) { // a live roadmap may go on while the letters are on their way
        snapshot = next.snapshot;
        model = modelOf(next);
        if (mine === turn) await loadLetters(module, model);
        if (mine !== turn) return;
      }
      use(next);
      if (next.kind === address.data) complain();
      await enter(module, model);
    };
    try {
      const isThere = source?.kind === address.data;
      // Live may need seconds. Another world does not wait for it, and comes with the data that is there.
      if (scene && !isThere && scene.no !== address.world) await show(await load(), source);
      if (mine === turn) await show(...await Promise.all([load(), isThere ? source : readSource(address.data)]));
    } catch (error) {
      if (mine === turn) fallBack(error);
    }
  }

  async function enter(module, model) {
    const old = scene;
    const stage = el('div', { className: 'stage' });
    keepOpen(model);
    ground.append(stage);
    ground.style.backgroundColor = module.colors.ground;
    lab.style.setProperty('--ink', module.colors.ink);
    const world = module.mount(stage, {
      model, reduced: quiet.matches, meant: hand.meant, open: address.inspect, from: address.from,
      emit(...said) { if (scene?.stage === stage) emit(...said); }, // a world that is leaving has nothing to say any more
    });
    scene = { no: address.world, module, model, world, stage };
    letGo?.(); // the hand held something of the world that was here before
    letGo = null;
    traced = null;
    forget();
    tellAll();
    wake();
    const fade = { duration: quiet.matches ? 120 : 240, fill: 'both' };
    const fades = [stage.animate({ opacity: [0, 1] }, { ...fade, fill: 'none' })];
    if (old) fades.push(old.stage.animate({ opacity: [1, 0] }, fade));
    await Promise.all(fades.map((animation) => animation.finished));
    old?.world.destroy();
    old?.stage.remove();
    if (focused) answer();
    await world.ready;
  }

  /** What could not be read is said in one line. What was on the screen stays, and without a screen there is always the demo. */
  function fallBack({ message }) {
    const why = message === NEEDS_PARENT ? message : `읽지 못했다: ${message}`;
    const wanted = address.data;
    Object.assign(address, { data: source?.kind ?? 'demo', world: scene?.no ?? address.world });
    remember();
    if (scene) tellAll();
    else if (wanted !== 'demo') {
      bring().then(() => switcher.tell(why));
      return;
    }
    switcher.tell(why);
  }

  const remember = () => history.replaceState(null, '', formatAddress(address));

  /** Everything that is not a world but speaks about it. */
  function tellAll() {
    const { model } = scene;
    switcher.show({ world: address.world, kind: source.kind, counts, parent: source.parent ?? address.parent });
    reader.show(model, address.inspect && [address.inspect, ...model.get(address.inspect).before, ...model.get(address.inspect).dependents]);
    panels.follow(address.world);
  }

  // ---- a rehearsal, by the hand of the world or by Space. While it lasts nothing else is answered
  let letGo = null;
  function begin() {
    if (!letGo) during(new Promise((resolve) => { letGo = resolve; }));
  }
  function end() {
    if (!letGo) return;
    letGo();
    letGo = null;
    traced = undefined; // the hand may have changed what the world shows, so it is asked again
    answer();
  }
  /** What a world says by itself: `rehearse` and `inspect` with a key or null, and `turn` with a promise while it changes its picture. */
  function emit(what, about) {
    if (what === 'inspect') open(about);
    if (what === 'turn') during(about);
    if (what !== 'rehearse') return;
    if (about) begin();
    else {
      forget();
      end();
    }
  }

  // ---- answers
  /** The screen has changed under the hand: it points at nothing until it moves again. */
  function forget() {
    over = null;
    hand.forget();
  }

  /** Shows what is pointed at, or else what has the focus. */
  function answer() {
    const key = over ?? focused;
    if (!scene || letGo || turning || traced === key) return;
    traced = key;
    during(scene.world.trace(key === address.inspect ? null : key));
  }

  /** From one picture of a world to the next. The world forgets what it was asked about, and is asked again when it is there. */
  let turning = 0;
  async function turnTo(next) {
    traced = null;
    turning += 1;
    try {
      await during(change(next));
    } finally {
      turning -= 1;
    }
    answer();
  }

  function open(key, from = 0) {
    if (!scene.model.get(key)) return; // it has just left the roadmap
    if (key !== address.inspect) earlier.length = 0;
    Object.assign(address, { inspect: key, from });
    remember();
    forget();
    tellAll();
    turnTo(() => scene.world.inspect(key, from));
  }

  function close() {
    const key = address.inspect;
    Object.assign(address, { inspect: null, from: 0 });
    earlier.length = 0;
    remember();
    forget();
    tellAll();
    turnTo(() => scene.world.inspect(null));
    if (focused) reader.focus(key);
  }

  function turnPage(step) {
    if (!address.inspect) return;
    const { from, shown, total } = scene.world.page();
    if (step > 0 && from + shown < total) {
      earlier.push(from);
      open(address.inspect, from + shown);
    }
    if (step < 0 && from > 0) open(address.inspect, earlier.pop() ?? Math.max(0, from - shown));
  }

  /** Space: from now to finished while it is held, and back when it is let go. Whatever is over already does not answer. */
  function hold() {
    const { world, model } = scene;
    const key = focused ?? over ?? model.lead?.key ?? upcoming(model)[0];
    if (!key || isPast(model.get(key)) || address.inspect || letGo || renewing) return;
    const start = performance.now();
    const over400 = (now) => (quiet.matches ? 1 : Math.max(0, Math.min(1, (now - start) / HOLD)));
    const listening = new AbortController();
    const step = (now) => {
      if (listening.signal.aborted || scene.world !== world) return;
      world.rehearse(key, over400(now));
      if (over400(now) < 1) requestAnimationFrame(step);
    };
    const release = () => {
      listening.abort();
      if (scene.world === world) world.rehearse(null).then(end);
      else end();
    };
    begin();
    addEventListener('keyup', (event) => { if (event.code === 'Space') release(); }, { signal: listening.signal });
    addEventListener('blur', release, { signal: listening.signal });
    requestAnimationFrame(step);
  }

  function go(world) {
    if (world === address.world) return;
    address.world = world;
    bring();
  }

  function choose(kind) {
    if (kind === address.data) return;
    address.data = kind;
    bring();
  }

  const DOES = {
    world: ({ no, step }) => go(no ?? ((address.world - 1 + step + WORLDS.length) % WORLDS.length) + 1),
    data: () => choose(address.data === 'demo' ? 'live' : 'demo'),
    bans: () => panels.toggle('bans', address.world),
    notes: () => panels.toggle('notes', address.world),
    hide: () => switcher.toggle(),
    back: () => (address.inspect ? close() : shadow.activeElement?.blur()),
    rehearse: hold,
    page: ({ step }) => turnPage(step),
  };
  const UNDER_A_PANEL = ['world', 'data', 'bans', 'notes', 'hide'];

  const reader = createReader(shadow, {
    onFocus(key) {
      focused = key;
      if (key) forget();
      answer();
    },
    onOpen: (key) => (key === address.inspect ? close() : open(key)),
  });
  const switcher = createSwitcher(shadow, {
    onWorld: go, onData: choose, onToggle: () => DOES.data(), onPanel: (name) => DOES[name](),
  });
  const panels = createPanels(shadow);
  const hand = watchHand(ground, {
    titles: () => (page.dataset.ready ? scene.world.describe() : []), // while they move, what is seen under the hand counts
    isBusy: () => renewing,
    point(key) {
      over = key;
      answer();
    },
    click(key, isPrint) {
      if (!scene || letGo) return;
      if (key && key !== address.inspect) open(key);
      else if (address.inspect && !isPrint) close();
    },
    turn: turnPage,
    stick: () => scene?.module.stick,
  });

  addEventListener('keydown', (event) => {
    const command = commandOf(event);
    if (!command || !scene || (panels.shown && !UNDER_A_PANEL.includes(command.does))) return;
    if (command.does === 'rehearse' && shadow.activeElement?.closest('.bar')) return; // Space presses a button there
    event.preventDefault();
    if (!event.repeat) DOES[command.does](command);
  });
  addEventListener('pointermove', (event) => switcher.move(event));
  document.addEventListener('visibilitychange', wake);
  quiet.addEventListener('change', bring);
  let resized = null;
  const fitSoon = () => {
    clearTimeout(resized);
    resized = setTimeout(() => {
      if (renewing) fitSoon(); // one change at a time
      else if (scene) during(scene.world.resize(innerWidth, innerHeight));
    }, 120);
  };
  addEventListener('resize', fitSoon);

  /** For the tools, which look at the lab from outside. */
  globalThis.lab = {
    get model() { return scene?.model; },
    get world() { return scene?.world; },
    describe: () => scene.world.describe(),
  };
  bring();
}
