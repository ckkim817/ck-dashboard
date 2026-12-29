// eslint-disable-next-line @typescript-eslint/no-explicit-any -- expect: bun/no-restricted-text
export const s1 = (x: any) => x; // S1 any under eslint-disable-next-line expect: @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-return, bun/no-restricted-text
// oxlint-disable-next-line typescript/no-explicit-any -- expect: bun/no-restricted-text
export const s2 = (x: any) => x; // S2 any under oxlint-disable-next-line expect: @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-return, bun/no-restricted-text
export const s3 = (x: any) => x; // eslint-disable-line S3 any beside eslint-disable-line -- expect: @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-return, bun/no-restricted-text, bun/no-restricted-text
/* eslint-disable */ // expect: bun/no-restricted-text
export const s4 = (x: any) => x; // S4 any under eslint-disable expect: @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-return, bun/no-restricted-text
/* eslint-enable */ // expect: bun/no-restricted-text
/* eslint @typescript-eslint/no-explicit-any: off */ // expect: bun/no-restricted-text
export const s5 = (x: any) => x; // S5 any after a config comment expect: @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-return
// @ts-expect-error C6 silenced type error expect: @typescript-eslint/ban-ts-comment, bun/no-restricted-text
export const s6: number = 'a';
// biome-ignore lint/suspicious/noExplicitAny: because expect: bun/no-restricted-text
export const s7 = (x: any) => x; // S7 any under biome-ignore expect: @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-return, bun/no-restricted-text
// prettier-ignore C8 silenced formatter expect: bun/no-restricted-text
export const s8 = [1,2];
