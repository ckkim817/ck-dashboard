// The few things that every world drawn in SVG needs.

const NS = 'http://www.w3.org/2000/svg';

export function node(name, attributes = {}, parent = null) {
  const element = document.createElementNS(NS, name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  parent?.append(element);
  return element;
}

/** Writes a style or an attribute, and only when it is new. */
export function writer(element) {
  const last = {};
  return {
    style(name, value) {
      if (last[name] === value) return;
      last[name] = value;
      element.style[name] = value;
    },
    attribute(name, value) {
      if (last[name] === value) return;
      last[name] = value;
      if (value === null) element.removeAttribute(name);
      else element.setAttribute(name, value);
    },
  };
}

export const px = (value) => value.toFixed(2);
/** An opacity for CSS. Nothing at all when it is whole, so that no layer is made for it. */
export const faded = (value) => (value < 0.999 ? value.toFixed(3) : '');
