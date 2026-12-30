// What a new read repeats stays the object that the page already has, so that React draws only what changed. Pure.
const says = (value: unknown): string => JSON.stringify(value);

/** `held` when `next` says the same, or else `next`. */
export const keep = <Value>(held: Value, next: Value): Value => (says(held) === says(next) ? held : next);

/** `next`, with every card of `held` that says the same. */
export function keepEach<Item extends { readonly key: string }>(held: readonly Item[], next: readonly Item[]): readonly Item[] {
  const old = new Map(held.map((item) => [item.key, item]));
  return next.map((item) => keep(old.get(item.key) ?? item, item));
}
