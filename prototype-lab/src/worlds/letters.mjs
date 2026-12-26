// A Korean web font comes in about ninety slices. Whoever measures before all the slices of a screen are there lays it out with
// the widths of another font.

/** What `agenda` can write under a page of criteria. */
const NOTICE = '남은 조건 개 가운데 부터 번째 까지 0123456789/.,';

const textOf = (issue) => [issue.key, issue.title, issue.summary, ...issue.ac.items.map((item) => item.text)].join('');

/** Loads every letter that `faces` can need for this model. `words` are the ones a world adds itself. */
export async function loadLetters({ faces, words = '' }, model) {
  const letters = [...new Set(model.issues.map(textOf).join('') + NOTICE + words)].join('');
  await Promise.all(faces.map((face) => document.fonts.load(face, letters)));
}
