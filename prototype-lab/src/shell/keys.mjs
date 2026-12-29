// Which key does what. Keys are read by their place (`event.code`), so they also work while Hangul is typed.

const BY_CODE = {
  BracketLeft: { does: 'world', step: -1 },
  BracketRight: { does: 'world', step: 1 },
  KeyD: { does: 'data' },
  KeyB: { does: 'bans' },
  KeyN: { does: 'notes' },
  KeyH: { does: 'hide' },
  Escape: { does: 'back' },
  Space: { does: 'rehearse' },
  ArrowLeft: { does: 'page', step: -1 },
  ArrowRight: { does: 'page', step: 1 },
};
for (let no = 1; no <= 5; no += 1) {
  BY_CODE[`Digit${no}`] = { does: 'world', no };
  BY_CODE[`Numpad${no}`] = { does: 'world', no };
}

const TEXT_FIELD = 'input, textarea, [contenteditable]';

/** What a key press means, or null. Somebody who writes a note, or composes a syllable, is not giving commands. */
export function commandOf(event) {
  const target = event.composedPath?.()[0] ?? event.target;
  if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return null;
  if (target?.matches?.(TEXT_FIELD) && event.code !== 'Escape') return null;
  return BY_CODE[event.code] ?? null;
}
