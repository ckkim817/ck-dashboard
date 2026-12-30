// The only file that touches the network, the clock and the history.
import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { toIssueKey, type Scope } from './core/ids.ts';
import { addressOf, start, update, type Address, type Event, type State, type Step } from './state/page.ts';
import { broken } from './state/promises.ts';
import { pack, recorder } from './state/trace.ts';
import { createTransport, type Why } from './transport/http.ts';
import { App } from './ui/App.tsx';

declare global {
  /** The last events as JSON without private text, for `check/replay.mjs`. Type `copy(ckTrace())` in the console. */
  var ckTrace: () => string;
  /** The hash of `src/`. `build.mjs` puts it in. */
  var ckBuild: string;
}
const element = document.getElementById('app');
if (element === null) throw new Error('index.html has no #app');
/** React only writes a crash that an error boundary has caught to the console. Reported, it counts as the fault that it is. */
const root = createRoot(element, { onCaughtError: (error) => reportError(error) });
/** One bar per step in the performance panel. The DOM types know only the label, Chromium also takes a start, an end, a track and a group. */
const panel: { readonly timeStamp: (label: string, start: number, end: number, track: string, group: string) => void } = console;
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const transport = createTransport({
  send: (path, init) => fetch(path, init),
  now: () => performance.now(),
  setTimer: (run, ms) => setTimeout(run, ms),
  clearTimer: (id) => clearTimeout(id),
  tell: (event, why) => send(event, why),
  misfit: (path) => globalThis.ckFault?.('shape', path),
});

/** The names are those of v1: `?parent=DEMO-1&workspace=...&issue=DEMO-2`, and `?demo=1` for the sample. */
function read(search: string): Address {
  const query = new URLSearchParams(search);
  const kind = (['parent', 'project', 'team'] as const).find((name) => query.get(name));
  const scope: Scope | null =
    query.get('demo') === '1'
      ? { kind: 'sample' }
      : kind === undefined
        ? null
        : { kind, id: query.get(kind) ?? '', workspace: query.get('workspace') || null };
  return { scope, card: scope === null ? null : toIssueKey(query.get('issue') ?? '') };
}
function write({ scope, card }: Address): string {
  const query = new URLSearchParams(
    scope === null
      ? {}
      : scope.kind === 'sample'
        ? { demo: '1' }
        : { [scope.kind]: scope.id, ...(scope.workspace === null ? {} : { workspace: scope.workspace }) },
  );
  if (card !== null) query.set('issue', card);
  return query.size === 0 ? '/' : `/?${query}`;
}

/** A letter, a digit, a mark or a symbol, but none of those that draw nothing: fillers, the empty Braille cell, the place of an object, the note without a head. */
const INK = /[[\p{L}\p{N}\p{P}\p{S}]--[\p{Default_Ignorable_Code_Point}\u{2800}\u{fffc}\u{1d159}]]/v;
/**
 * Does the browser show a text that stands straight in this element? A text has no box to ask, so each question goes to the element that knows.
 * How it is painted (colour, filter, clipping) and where on the screen is not looked at, and what a control or a canvas draws by itself is no text.
 */
function isShown(parent: Element): boolean {
  const { fontSize, visibility } = getComputedStyle(parent); // both are inherited, so no box further out has a say
  if (visibility !== 'visible' || fontSize === '0px') return false;
  for (let box: Element | null = parent; box !== null; box = box.parentElement) {
    const { contentVisibility, display, opacity } = getComputedStyle(box);
    if (display === 'contents') continue; // it makes no box: its `opacity` does nothing, and `checkVisibility()` always says no
    if (opacity === '0' || !box.checkVisibility()) return false;
    // `checkVisibility()` only sees a `content-visibility: hidden` further out, not the one of the box itself. On an inline box that one does nothing, so `innerText` has to tell.
    if (contentVisibility === 'hidden' && !(box instanceof HTMLElement && INK.test(box.innerText))) return false;
    if (box.matches(':modal, :popover-open')) return true; // it lies on top of the page: no `opacity` further out reaches it, and `checkVisibility()` has seen the rest
  }
  return true;
}
/** Is there any text that somebody can read? A blank page may still hold spaces, characters without a width, or a text that is not shown. */
function isDrawn(page: Element): boolean {
  const texts = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
  while (texts.nextNode() !== null) {
    const { nodeValue, parentElement } = texts.currentNode;
    if (INK.test(nodeValue ?? '') && parentElement !== null && isShown(parentElement)) return true;
  }
  return false;
}
/** Tells a test which screen somebody can use: `html[data-ready]`. An effect runs only after React has drawn. A loading, a blank and a crashed page have none. */
function Ready({ at, from }: { readonly at: State['place']['at']; readonly from: number }): null {
  useEffect(() => {
    panel.timeStamp('render', from, performance.now(), 'ck', 'page');
    const { dataset } = document.documentElement;
    let frame = 0;
    // A screen that fades in shows nothing yet, and no render comes after it. So this looks again with each frame until there is something to read.
    const look = (): void => {
      if (element !== null && isDrawn(element)) dataset['ready'] = at;
      else frame = requestAnimationFrame(look);
    };
    if (at !== 'locating' && at !== 'opening') look();
    return () => {
      cancelAnimationFrame(frame);
      delete dataset['ready'];
    };
  });
  return null;
}
let state: State;
/** One function for all renders. With a new one each time every card would be drawn again. */
const fromPerson = (event: Event): void => send(event);
/** What a person has asked for goes out at once, also while Linear wants a pause. */
function apply([next, effects]: Step, why: Why): void {
  state = next;
  root.render(
    <>
      <App state={state} send={fromPerson} zone={zone} />
      <Ready at={state.place.at} from={performance.now()} />
    </>,
  );
  const address = write(addressOf(state));
  if (effects.some((effect) => effect.do === 'pushAddress')) history.pushState(null, '', address);
  else if (address !== `${location.pathname}${location.search}`) history.replaceState(null, '', address); // the server has named the workspace, or a card has opened
  for (const effect of effects) {
    if (effect.do === 'pushAddress') continue;
    if (effect.do === 'wake') setTimeout(() => send({ type: 'hoverDue', timer: effect.timer }), 150);
    else void transport.run(effect, why);
  }
}
function send(event: Event, why: Why = 'person'): void {
  const from = performance.now();
  const step = update(state, event);
  panel.timeStamp('update', from, performance.now(), 'ck', 'page');
  // A broken promise only gets a name. Without its step the page would wait for ever, and an exception would end in the `catch` of whoever called.
  const promise = broken(state, event, step);
  if (promise !== null) globalThis.ckFault?.(`promise ${promise}`);
  trace.note(state, event, step[0], Math.round(from));
  apply(step, why);
}
addEventListener('popstate', () => send({ type: 'navigated', to: read(location.search) }));
// The server ends a write that it has got, but nobody would hear how it went, and a question would be gone.
addEventListener('beforeunload', (event) => {
  if (state.write.at !== 'idle') event.preventDefault();
});
document.addEventListener('visibilitychange', () => transport.setVisible(document.visibilityState === 'visible'));
transport.setVisible(document.visibilityState === 'visible'); // a tab may be opened in the background
for (const type of ['pointerdown', 'pointermove', 'keydown', 'wheel'] as const)
  addEventListener(type, transport.touched, { capture: true, passive: true });
const first = start(read(location.search));
const trace = recorder(first[0]);
globalThis.ckTrace = () => pack(trace.take(), globalThis.ckBuild);
apply(first, 'person');
