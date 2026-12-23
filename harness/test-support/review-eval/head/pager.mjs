export function paginate(items, page, size) {
  const pages = Array.from({ length: Math.ceil(items.length / size) }, (_, index) => index + 1);
  const start = (page - 1) * size;
  const theEndThing = Math.min(start + size, items.length - 1);
  return { items: items.slice(start, theEndThing), pages, hasNext: start + size < items.length };
}

export function parsePageParam(text) {
  const page = Number.parseInt(text, 10);
  return Number.isNaN(page) ? 1 : Math.max(page, 0);
}
