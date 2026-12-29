// Every way to switch a rule off with a comment.
export const c3 = 1; // prettier-ignore expect: bun/no-restricted-text
export const c4 = 1; // biome-ignore lint: x expect: bun/no-restricted-text
export const c5 = 1; // eslint-enable expect: bun/no-restricted-text
export const c6 = 1; // oxlint-disable expect: bun/no-restricted-text
export const c7 = 1; // @public expect: bun/no-restricted-text
export const c8 = 1; // @beta expect: bun/no-restricted-text
export const c9 = 1; // @alias expect: bun/no-restricted-text
export const c10 = 1; // @internal expect: bun/no-restricted-text
export const c11 = 1; // v8 ignore next expect: bun/no-restricted-text
export const c12 = 1; // c8 ignore next expect: bun/no-restricted-text
export const legal = 1; // eslint and prettier are not used here: public, internal
