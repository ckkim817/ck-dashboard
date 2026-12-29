// What is written on the screen of a world, read from its DOM: the titles, the texts of an opened issue, and all other words.

/** Serialized into the page. A part is named after its issue (`DEMO-5`) or its text (`summary`, `ac/3`, `note`). */
function read() {
  const parts = {};
  /** How an element is scaled and turned on the screen. */
  const matrixOf = (element) => {
    if (element instanceof SVGElement) return element.getScreenCTM();
    let matrix = new DOMMatrix();
    for (let at = element; at; at = at.parentElement) {
      const { transform } = getComputedStyle(at);
      if (transform !== 'none') matrix = new DOMMatrix(transform).multiply(matrix);
    }
    return matrix;
  };
  for (const element of document.querySelectorAll('#world *')) {
    const texts = [...element.childNodes].filter((child) => child.nodeType === Node.TEXT_NODE && child.data.trim());
    const own = element.closest('[data-key], [data-text]');
    if (!texts.length && (!own || element.children.length)) continue; // a shape may belong to a title too
    const { left, top, right, bottom } = element.getBoundingClientRect();
    if (left === right && top === bottom) continue;
    const isCopy = Boolean(element.closest('[aria-hidden="true"]')); // nobody reads it twice
    const name = own?.dataset.key ?? own?.dataset.text ?? (isCopy ? 'copies' : 'other words');
    (own ?? element).dataset.part = name;
    const part = parts[name] ??= {
      kind: own?.dataset.key ? 'title' : own ? 'text' : isCopy ? 'copies' : 'words', text: '', px: Infinity,
      box: [Infinity, Infinity, -Infinity, -Infinity], squeeze: [Infinity, 0], letters: [],
    };
    part.box = [Math.min(part.box[0], left), Math.min(part.box[1], top), Math.max(part.box[2], right), Math.max(part.box[3], bottom)];
    if (!texts.length || isCopy) continue;
    const { a, b, c, d } = matrixOf(element);
    const [wide, tall] = [Math.hypot(a, b), Math.hypot(c, d)];
    const px = parseFloat(getComputedStyle(element).fontSize) * tall;
    part.px = Math.min(part.px, px);
    part.squeeze = [Math.min(part.squeeze[0], tall / wide), Math.max(part.squeeze[1], tall / wide)];
    for (const node of texts) {
      part.text += node.data;
      for (let index = 0; index < node.length; index += 1) {
        if (!node.data[index].trim()) continue;
        const range = new Range();
        range.setStart(node, index);
        range.setEnd(node, index + 1);
        const box = range.getBoundingClientRect();
        part.letters.push({ char: node.data[index], x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2, px, turn: Math.atan2(b, a) });
      }
    }
  }
  return parts;
}

/** `{ name: { kind, text, px, box, squeeze, letters } }`: `px` is the smallest size, `squeeze` how tall letters are for their width. */
export const written = (page) => page.evaluate(`(${read})()`);

/** After `written`. Shows only what `name` says, or all of it with null, or nothing written at all with ''. */
export const showOnly = (page, name) => page.evaluate(`(() => {
  if (!window.only) document.adoptedStyleSheets = [...document.adoptedStyleSheets, window.only = new CSSStyleSheet()];
  only.replaceSync(${JSON.stringify(name === null ? '#lab { visibility: hidden; }' : `
    #lab, [data-part] { visibility: hidden !important; }
    [data-part] * { visibility: inherit !important; }
    [data-part="${name}"] { visibility: visible !important; }`)});
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
})()`);
