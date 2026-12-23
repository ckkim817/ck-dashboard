// The parts of a browser that the dashboard uses, small enough to run its page under `node --test`:
// a DOM with events, focus, dialogs and an address bar, a clock that only tests move, and a fetch
// that tests answer. Where browsers differ from what one would expect, this follows the browser.

import { readFileSync } from 'node:fs';
import path from 'node:path';

import { createApp } from '../dashboard/public/js/app.mjs';
import { demoSnapshot } from '../dashboard/demo-snapshot.mjs';
import { fetchRoadmapSnapshot, fetchWorkspaceOverview } from '../lib/sync.mjs';
import { createFakeOrca, now } from './demo.mjs';
import { ROADMAP, richDemo } from './ui-fixtures.mjs';

const INDEX = path.join(import.meta.dirname, '..', 'dashboard', 'public', 'index.html');
const SVG = 'http://www.w3.org/2000/svg';
const VOID_TAGS = new Set(['meta', 'link', 'input']);
const FOCUSABLE = new Set(['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'A', 'SUMMARY']);
const QUIET_EVENTS = new Set(['mouseenter', 'mouseleave', 'focus', 'blur', 'toggle', 'close']); // they do not bubble

/** Lets everything run that waits for nothing but promises. Reading a Response takes several turns. */
export async function flush() {
  for (let turn = 0; turn < 5; turn += 1) await new Promise((resolve) => { setImmediate(resolve); });
}

// ---------------------------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------------------------

class Target {
  #listeners = [];

  addEventListener(type, listener) {
    this.#listeners.push({ type, listener });
  }

  /** Calls the listeners from here outwards and returns the event. */
  dispatch(type, properties = {}) {
    const event = {
      type, target: this, defaultPrevented: false, isComposing: false, ctrlKey: false, altKey: false, metaKey: false,
      preventDefault() { this.defaultPrevented = true; },
      ...properties,
    };
    for (let node = this; node; node = QUIET_EVENTS.has(type) ? null : node.parentTarget) node.#call(event);
    return event;
  }

  #call(event) {
    for (const { type, listener } of [...this.#listeners]) if (type === event.type) listener(event);
  }
}

// ---------------------------------------------------------------------------------------------
// Nodes
// ---------------------------------------------------------------------------------------------

class Text {
  constructor(data) {
    this.data = String(data);
  }

  get textContent() {
    return this.data;
  }

  isEqualNode(other) {
    return other instanceof Text && other.data === this.data;
  }
}

const reflect = (name) => ({
  get() { return this.getAttribute(name) !== null; },
  set(on) { if (on) this.setAttribute(name, ''); else this.removeAttribute(name); },
});

class Element extends Target {
  #attributes = new Map();
  #value = null;
  #option = null;

  constructor(document, tag, isSvg = false) {
    super();
    // Not enumerable, because an assertion that fails on an element would print the whole page.
    for (const [name, value] of [['ownerDocument', document], ['parentNode', null], ['childNodes', []]]) {
      Object.defineProperty(this, name, { value, writable: true });
    }
    Object.assign(this, { tagName: isSvg ? tag : tag.toUpperCase(), isSvg, style: {}, checked: false, scrollTop: 0, clientWidth: 0, revealed: 0 });
  }

  get parentTarget() {
    return this.parentNode ?? (this === this.ownerDocument.documentElement ? this.ownerDocument : null);
  }

  // --- attributes

  getAttribute(name) {
    return this.#attributes.get(name) ?? null;
  }

  setAttribute(name, value) {
    // The content security policy drops these without an error, so a test would never notice.
    if (name === 'style' || name.startsWith('on')) throw new Error(`The page must not set the attribute ${name}`);
    this.#attributes.set(name, String(value));
    if (name === 'checked') this.checked = true;
    if (name === 'open') this.#toggled();
  }

  removeAttribute(name) {
    if (this.#attributes.delete(name) && name === 'open') this.#toggled();
  }

  #toggled() {
    if (this.tagName === 'DETAILS') queueMicrotask(() => this.dispatch('toggle'));
  }

  get attributes() {
    return Object.fromEntries(this.#attributes);
  }

  get className() {
    return this.getAttribute('class') ?? '';
  }

  set className(value) {
    this.setAttribute('class', value);
  }

  get classList() {
    const names = () => this.className.split(' ').filter(Boolean);
    const list = {
      contains: (name) => names().includes(name),
      add: (...added) => { this.className = [...new Set([...names(), ...added])].join(' '); },
      remove: (...removed) => { this.className = names().filter((name) => !removed.includes(name)).join(' '); },
      toggle: (name, on = !list.contains(name)) => (on ? list.add(name) : list.remove(name)),
    };
    return list;
  }

  // --- children

  get children() {
    return this.childNodes.filter((node) => node instanceof Element);
  }

  #adopt(nodes) {
    // Like in a browser, null and undefined become the words "null" and "undefined".
    return nodes.map((node) => (node instanceof Element || node instanceof Text ? node : new Text(node))).map((node) => {
      if (node instanceof Element) {
        node.parentNode?.childNodes.splice(node.parentNode.childNodes.indexOf(node), 1);
        node.parentNode = this;
      }
      return node;
    });
  }

  append(...nodes) {
    this.childNodes.push(...this.#adopt(nodes));
  }

  prepend(...nodes) {
    this.childNodes.unshift(...this.#adopt(nodes));
  }

  replaceChildren(...nodes) {
    const { ownerDocument: document } = this;
    const active = document.activeElement;
    const losesFocus = active !== document.body && this !== active && this.contains(active);
    for (const child of this.children) child.parentNode = null;
    this.childNodes = [];
    if (losesFocus) document.moveFocus(document.body);
    this.append(...nodes);
  }

  contains(node) {
    for (let step = node; step; step = step.parentNode) if (step === this) return true;
    return false;
  }

  isEqualNode(other) {
    const look = ({ tagName, attributes, style }) => JSON.stringify([tagName, attributes, style]);
    return other instanceof Element && look(this) === look(other) && this.childNodes.length === other.childNodes.length
      && this.childNodes.every((node, index) => node.isEqualNode(other.childNodes[index]));
  }

  get isConnected() {
    return this.ownerDocument.documentElement.contains(this);
  }

  get textContent() {
    return this.childNodes.map((node) => node.textContent).join('');
  }

  set textContent(text) {
    this.replaceChildren(...(text === '' ? [] : [text]));
  }

  // --- forms

  get value() {
    if (this.tagName === 'SELECT') return this.selectedOption?.value ?? '';
    if (this.tagName === 'OPTION') return this.getAttribute('value') ?? this.textContent;
    return this.#value ?? this.getAttribute('value') ?? '';
  }

  set value(value) {
    if (this.tagName === 'SELECT') this.#option = this.options.find((option) => option.value === value) ?? 'none';
    else this.#value = String(value);
  }

  get options() {
    return this.children.flatMap((child) => (child.tagName === 'OPTGROUP' ? child.children : [child]));
  }

  /** The first option is selected until another one is, and again when that one is gone. */
  get selectedOption() {
    if (this.#option === 'none') return null;
    return this.options.includes(this.#option) ? this.#option : this.options[0] ?? null;
  }

  // --- what people do

  get isUsable() {
    for (let node = this; node; node = node.parentNode) if (node.hidden || (node.tagName === 'DIALOG' && !node.open)) return false;
    return this.isConnected && !this.disabled;
  }

  focus() {
    if (this.isUsable && (FOCUSABLE.has(this.tagName) || this.getAttribute('tabindex') !== null)) this.ownerDocument.moveFocus(this);
  }

  /** A click of a person: disabled and hidden elements do not react, and a submit button sends its form. */
  click() {
    if (!this.isUsable) return;
    this.focus();
    if (this.dispatch('click').defaultPrevented) return;
    if (this.tagName === 'SUMMARY') this.parentNode.open = !this.parentNode.open;
    if (this.type === 'submit') this.closestForm.dispatch('submit');
  }

  get closestForm() {
    let node = this;
    while (node.tagName !== 'FORM') node = node.parentNode;
    return node;
  }

  /** Types into a text field, or picks an option or a checkbox state. */
  enter(value) {
    if (!this.isUsable) throw new Error('This control cannot be changed');
    if (typeof value === 'boolean') this.checked = value;
    else this.value = value;
    this.dispatch('input');
    if (typeof value === 'boolean' || this.tagName === 'SELECT') this.dispatch('change');
  }

  scrollIntoView() {
    this.revealed += 1;
  }

  // --- dialogs

  showModal() {
    if (this.open) throw new Error('The dialog is already open');
    this.returnFocus = this.ownerDocument.activeElement;
    this.open = true;
  }

  close() {
    if (!this.open) return;
    this.open = false;
    this.ownerDocument.moveFocus(this.returnFocus.isConnected ? this.returnFocus : this.ownerDocument.body);
    queueMicrotask(() => this.dispatch('close'));
  }
}
for (const name of ['hidden', 'disabled', 'open']) Object.defineProperty(Element.prototype, name, reflect(name));
for (const name of ['id', 'type', 'placeholder']) {
  Object.defineProperty(Element.prototype, name, {
    get() { return this.getAttribute(name) ?? ''; }, set(value) { this.setAttribute(name, value); },
  });
}
for (const name of ['innerHTML', 'outerHTML', 'insertAdjacentHTML']) {
  const refuse = () => { throw new Error(`The page must not use ${name}`); };
  Object.defineProperty(Element.prototype, name, { get: refuse, set: refuse });
}

// ---------------------------------------------------------------------------------------------
// Document and window
// ---------------------------------------------------------------------------------------------

class Document extends Target {
  title = '';
  visibilityState = 'visible';

  constructor(html) {
    super();
    let node = null;
    for (const [, closing, tag, rest, text] of html.replace(/<!doctype[^>]*>/i, '').matchAll(/<(\/?)([a-z0-9]+)([^>]*)>|([^<]+)/g)) {
      if (text !== undefined) {
        if (text.trim() !== '') node.append(text.trim());
      } else if (closing) {
        if (node.tagName !== tag.toUpperCase()) throw new Error(`index.html closes <${tag}> inside <${node.tagName.toLowerCase()}>`);
        node = node.parentNode ?? node;
      } else {
        const element = new Element(this, tag);
        for (const [, name, value = ''] of rest.matchAll(/([a-z-]+)(?:="([^"]*)")?/g)) element.setAttribute(name, value);
        if (node) node.append(element);
        else this.documentElement = element;
        if (!VOID_TAGS.has(tag)) node = element;
      }
    }
    const { documentElement: root } = this;
    // The page writes to this one data attribute and to no other.
    root.dataset = { set view(mode) { root.setAttribute('data-view', mode); }, get view() { return root.getAttribute('data-view'); } };
    this.body = root.children.find(({ tagName }) => tagName === 'BODY');
    this.activeElement = this.body;
  }

  createElement(tag) {
    return new Element(this, tag);
  }

  createElementNS(namespace, tag) {
    if (namespace !== SVG) throw new Error(`Unexpected namespace ${namespace}`);
    return new Element(this, tag, true);
  }

  getElementById(id) {
    return all(this.documentElement, (node) => node.id === id)[0] ?? null;
  }

  moveFocus(element) {
    const old = this.activeElement;
    if (old === element) return;
    this.activeElement = element;
    old.dispatch('blur');
    element.dispatch('focus');
  }
}

/** Every element below `root` that passes the test, in document order. */
export function all(root, test) {
  return root.children.flatMap((child) => [...(test(child) ? [child] : []), ...all(child, test)]);
}

/** Elements by attribute, and by its value if one is given. */
export const withAttribute = (root, name, value) => all(root, (node) => (
  value === undefined ? node.getAttribute(name) !== null : node.getAttribute(name) === value));

export const withClass = (root, name) => all(root, (node) => node.classList.contains(name));

/** The texts of all buttons that can be seen below `root`. */
export const buttonsOf = (root) => all(root, (node) => node.tagName === 'BUTTON' && !node.hidden).map((node) => node.textContent);

/**
 * The page of index.html in a window of `width` px at `address`. Call `press` for a key, `resize` for
 * a new width and `back` for the back button.
 */
export function createBrowser({ address = '/', width = 1600, clock = { now: () => 0 } } = {}) {
  const document = new Document(readFileSync(INDEX, 'utf8'));
  const window = new Target();
  document.parentTarget = window;

  const entries = [new URL(address, 'http://127.0.0.1:4321')];
  const go = (url) => new URL(url, entries.at(-1));
  const observers = [];
  const measures = [];
  let windowWidth = width;
  const [board, drawer] = ['board', 'drawer'].map((id) => document.getElementById(id));
  Object.defineProperty(board, 'clientWidth', { get: () => windowWidth - (drawer.hidden ? 0 : 420) });

  Object.assign(window, {
    document,
    history: {
      pushState(state, title, url) { entries.push(go(url)); },
      replaceState(state, title, url) { entries.splice(-1, 1, go(url)); },
    },
    location: { get search() { return entries.at(-1).search; }, get pathname() { return entries.at(-1).pathname; } },
    performance: {
      now: clock.now,
      measure(name) { measures.push(name); },
      clearMeasures() { measures.length = 0; },
    },
    ResizeObserver: class { constructor(callback) { this.observe = () => observers.push(callback); } },
  });
  return {
    window,
    document,
    entries,
    measures,
    resize(next) {
      windowWidth = next;
      observers.forEach((callback) => callback());
    },
    back() {
      entries.pop();
      window.dispatch('popstate');
    },
    /** The page sees the key first. Only then does Escape close an open dialog. */
    press(key, properties = {}) {
      const event = document.activeElement.dispatch('keydown', { key, code: `Key${key.toUpperCase()}`, ...properties });
      const dialog = all(document.body, (node) => node.tagName === 'DIALOG' && node.open)[0];
      if (key === 'Escape' && !event.defaultPrevented) dialog?.close();
      return event;
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Time and network
// ---------------------------------------------------------------------------------------------

/** A clock in milliseconds that stands still until `advance`, which also runs the timers on the way. */
export function createClock(start = Date.UTC(2026, 0, 20, 8)) {
  let time = start;
  let count = 0;
  const timers = new Map();
  return {
    now: () => time,
    setTimer(run, ms) {
      count += 1;
      timers.set(count, { at: time + ms, run });
      return count;
    },
    clearTimer: (id) => { timers.delete(id); },
    get pending() {
      return timers.size;
    },
    async advance(ms) {
      const end = time + ms;
      await flush();
      for (;;) {
        const [next] = [...timers].filter(([, { at }]) => at <= end).sort(([, a], [, b]) => a.at - b.at);
        if (!next) break;
        const [id, { at, run }] = next;
        timers.delete(id);
        time = Math.max(time, at);
        run();
        await flush();
      }
      time = end;
    },
  };
}

/** A JSON answer the way the dashboard server sends it. */
export const answer = (status, body, headers = {}) => new Response(body === null ? null : JSON.stringify(body), { status, headers });

/** The same for an error. */
export const failure = (status, code, { message = `about ${code}`, data, headers } = {}) => (
  answer(status, { ok: false, error: { code, message, ...(data ? { data } : {}) } }, headers));

/** What fetch does when nobody answers. */
export const lostConnection = () => { throw new TypeError('fetch failed'); };

/**
 * A fetch that `respond({ method, path, headers, body })` answers with a Response, a promise of one, or
 * an exception for a lost connection. `calls` lists every request in order.
 */
export function createFetch(respond) {
  const calls = [];
  const fetch = (target, { method = 'GET', headers = {}, body, signal } = {}) => {
    const call = { method, path: target, headers, body: body === undefined ? undefined : JSON.parse(body) };
    calls.push(call);
    return new Promise((resolve, reject) => {
      signal?.addEventListener('abort', () => reject(signal.reason));
      Promise.resolve(call).then(respond).then(resolve, reject);
    });
  };
  return { fetch, calls };
}

// ---------------------------------------------------------------------------------------------
// The dashboard in this browser
// ---------------------------------------------------------------------------------------------

/** A snapshot or overview with the headers of the dashboard server. */
export const answerDocument = (result, headers = {}) => answer(200, { ok: true, result }, {
  ETag: `W/"${result.generatedAt}"`, 'X-Roadmap-Generated-At': result.generatedAt, ...headers,
});

/**
 * Starts the page over the roadmap in `demo`. `routes` replaces answers by method and path, such as
 * `'POST /api/issues': (call) => answer(...)`. Everything else is read from `demo`, and a write that
 * no route answers is an error. `respond` replaces all of it, for example by a real server.
 */
export async function openPage({ demo = richDemo(), address = `/?parent=${ROADMAP}`, routes = {}, width, respond } = {}) {
  const clock = createClock();
  const browser = createBrowser({ address, width, clock });
  const orca = createFakeOrca(demo);
  const reads = {
    'GET /api/health': () => answer(200, { ok: true, defaultScope: { workspace: null, team: null, parent: null, project: null } }),
    'GET /api/demo': () => answerDocument(demoSnapshot()),
    'GET /api/overview': async () => answerDocument(await fetchWorkspaceOverview({ workspace: 'all', orca, now })),
    async 'GET /api/snapshot'({ path: target }) {
      const { parent = ROADMAP, include = '', refresh, ...scope } = Object.fromEntries(new URL(target, 'http://localhost').searchParams);
      return answerDocument(await fetchRoadmapSnapshot({
        orca, now, ...(scope.team || scope.project ? scope : { ...scope, parent }),
        includeComments: include.includes('comments'), includeAttachments: include.includes('attachments'),
      }));
    },
  };
  const { fetch, calls } = createFetch(respond ?? ((call) => {
    const route = `${call.method} ${call.path.split('?')[0]}`;
    return (routes[route] ?? reads[route])(call, reads[route]);
  }));
  globalThis.document = browser.document;
  const app = createApp({ window: browser.window, fetch, clock: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer });
  app.start();
  await flush();
  const { document } = browser;
  return {
    ...browser,
    app,
    calls,
    clock,
    demo,
    /** The requests from number `since` on, as "METHOD /path?query". */
    paths: (since = 0) => calls.slice(since).map((call) => `${call.method} ${call.path}`),
    element: (id) => document.getElementById(id),
    get mode() { return document.documentElement.dataset.view; },
    cards: () => withAttribute(document.body, 'data-key'),
    card: (key) => withAttribute(document.body, 'data-key', key)[0] ?? null,
    action: (name, root = document.body) => withAttribute(root, 'data-action', name)[0] ?? null,
  };
}
