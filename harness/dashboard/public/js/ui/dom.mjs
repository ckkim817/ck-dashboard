// The only place that creates elements. Text is always a text node and attributes come from fixed
// lists, so nothing that Linear or the server sends can turn into markup, a style or a script.

const SVG = 'http://www.w3.org/2000/svg';
const HTML_ATTRIBUTES = new Set([
  'autocomplete', 'checked', 'class', 'disabled', 'for', 'hidden', 'id', 'label', 'list', 'max', 'open', 'placeholder', 'role', 'rows',
  'selected', 'spellcheck', 'tabindex', 'title', 'type', 'value',
]);
const SVG_ATTRIBUTES = new Set(['class', 'cx', 'cy', 'd', 'height', 'r', 'viewBox', 'width']);

const isMissing = (value) => value === null || value === undefined || value === false;

function build(node, allowed, attributes, children) {
  for (const [name, value] of Object.entries(attributes ?? {})) {
    const isAria = /^aria-[a-z]+$/.test(name);
    if (!isAria && !allowed.has(name) && !/^data-[a-z-]+$/.test(name)) throw new TypeError(`The attribute ${name} is not allowed`);
    if (isAria && typeof value === 'boolean') node.setAttribute(name, String(value));
    else if (!isMissing(value)) node.setAttribute(name, value === true ? '' : String(value));
  }
  // Element.append() would write "null" for a missing child.
  node.append(...children.flat().filter((child) => !isMissing(child)));
  return node;
}

/** An HTML element. Missing children and attributes are left out. */
export const h = (tag, attributes, ...children) => build(document.createElement(tag), HTML_ATTRIBUTES, attributes, children);

/** The same for SVG. */
export const s = (tag, attributes, ...children) => build(document.createElementNS(SVG, tag), SVG_ATTRIBUTES, attributes, children);

/** Adds a listener and returns the node. */
export function on(node, type, listener) {
  node.addEventListener(type, listener);
  return node;
}

/** Listens to every edit in a form. People cause both events, but a tool that picks an option may send only `change`. */
export const onEdit = (form, listener) => ['input', 'change'].forEach((type) => on(form, type, listener));

export const button = (attributes, content, onClick) => on(h('button', { type: 'button', ...attributes }, content), 'click', onClick);

/**
 * Puts children into a node, unless they look like the ones that are there: then those stay, and with
 * them the focus, selected text, an open list and scroll positions. Returns whether it replaced them.
 */
export function setContent(node, ...children) {
  const next = [...h('div', null, ...children).childNodes];
  const old = [...node.childNodes];
  if (next.length === old.length && next.every((child, index) => child.isEqualNode(old[index]))) return false;
  node.replaceChildren(...next);
  return true;
}

/** Position and size in px. The content security policy allows this, but no `style` attributes. */
export function place(node, { x, y, w, h: height }) {
  for (const [property, value] of [['left', x], ['top', y], ['width', w], ['height', height]]) {
    if (value === undefined) continue;
    if (!Number.isFinite(value)) throw new TypeError(`${property} must be a number, got ${value}`);
    node.style[property] = `${value}px`;
  }
  return node;
}

/** The color of a Linear label or state as a dot, or nothing when it is not a plain hex color. */
export function colorDot(color) {
  if (!/^#[0-9a-f]{6}$/i.test(color ?? '')) return null;
  const dot = h('span', { class: 'color-dot', 'aria-hidden': true });
  dot.style.backgroundColor = color;
  return dot;
}

/**
 * The only way to make a link. Addresses that are not absolute http(s) URLs stay visible as text.
 * Returns null without an address.
 */
export function safeLink(address, text, attributes) {
  if (!address) return null;
  let url = null;
  try {
    url = new URL(address);
  } catch {
    // Not absolute. There is deliberately no base address that would make it one.
  }
  if (url?.protocol !== 'https:' && url?.protocol !== 'http:') {
    return h('span', { class: 'plain-address' }, text === address ? text : `${text} (${address})`);
  }
  const link = h('a', attributes, text);
  link.setAttribute('href', url.href);
  link.setAttribute('target', '_blank');
  link.setAttribute('rel', 'noopener noreferrer');
  return link;
}

let fieldCount = 0;

/**
 * A control with a label above and room for one message below. `say(text, tone)` shows the message;
 * the tone `error` also marks the control as invalid. `box` is the element around the control, if any.
 */
export function field(label, control, { wide = false, box = control } = {}) {
  fieldCount += 1;
  const id = `field-${fieldCount}`;
  const note = h('p', { class: 'field-note', id: `${id}-note`, hidden: true });
  control.setAttribute('id', id);
  control.setAttribute('aria-describedby', note.id);
  const element = h('div', { class: wide ? 'field field-wide' : 'field' }, h('label', { for: id }, label), box, note);
  return {
    element,
    control,
    say(text = null, tone = 'hint') {
      note.hidden = !text;
      note.textContent = text ?? '';
      note.className = `field-note is-${tone}`;
      control.setAttribute('aria-invalid', String(Boolean(text) && tone === 'error'));
    },
  };
}

/** Options for a select as `[value, text]` pairs. A value that is not among them is added. */
export function fillSelect(select, options, value) {
  const all = options.some(([known]) => known === value) ? options : [...options, [value, value]];
  setContent(select, all.map(([known, text]) => h('option', { value: known }, text)));
  if (select.value !== value) select.value = value;
}
