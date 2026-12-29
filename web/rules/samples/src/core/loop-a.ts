import { b } from './loop-b.ts'; // expect: import/no-cycle
export const a = (): number => b() + 1;
