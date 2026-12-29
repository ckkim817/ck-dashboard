declare const save: () => Promise<number>; // expect: no-restricted-syntax
export const lost = () => { save(); }; // P2 promise nobody waits for expect: @typescript-eslint/no-floating-promises
export const always = () => { if (save()) return 1; return 2; }; // P3 promise as a condition expect: @typescript-eslint/no-misused-promises, typescript/TS2801
export const each = (list: readonly number[]) => { list.forEach(async () => { await save(); }); }; // P4 async callback where nobody waits expect: @typescript-eslint/no-misused-promises
