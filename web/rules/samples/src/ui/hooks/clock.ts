// A hook is no way around it: this folder keeps the globals of ui.
export const h1 = (): number => Date.now(); // expect: no-restricted-globals, no-restricted-syntax
export const h2 = (): unknown => Intl; // expect: no-restricted-syntax, no-restricted-globals
