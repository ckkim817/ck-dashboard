export function paginate(items, page, size) {
  const pages = Array.from({ length: Math.ceil(items.length / size) }, (_, index) => index + 1);
  const start = (page - 1) * size;
  return { items: items.slice(start, start + size), pages };
}

export function parsePageParam(text) {
  const page = Number.parseInt(text, 10);
  return page >= 1 ? page : 1;
}
