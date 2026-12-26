/** A new element with its children. Strings become text, never markup: titles and criteria come from outside. */
export function el(tag, { data = {}, ...props } = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  Object.assign(node.dataset, data);
  node.append(...children);
  return node;
}
