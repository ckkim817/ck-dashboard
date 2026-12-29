import { a } from './loop-a.ts'; // expect: import/no-cycle
export const b = (): number => (a() > 5 ? 0 : 1);
