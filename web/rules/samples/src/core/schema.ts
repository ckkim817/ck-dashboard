import * as v from 'valibot';
import { useState } from 'react'; // expect: @typescript-eslint/no-restricted-imports, import/no-restricted-paths, unicorn/prefer-export-from
export const Name = v.pipe(v.string(), v.minLength(1));
export const used = useState; // expect: no-restricted-syntax
export * from 'valibot'; // expect: no-restricted-syntax
export { string } from 'valibot'; // expect: no-restricted-syntax
// The rest of the file: Valibot does not leave it under another name.
import * as w from 'valibot'; // expect: no-restricted-syntax
import { number } from 'valibot'; // expect: no-restricted-syntax
import { type InferOutput } from 'valibot';
import type { InferInput } from 'valibot';
export const s1 = [w.string(), number()];
export const { string: s2 } = v; // expect: no-restricted-syntax, no-restricted-syntax
export const s3 = v.string; // expect: no-restricted-syntax
export const s4 = { v }; // expect: no-restricted-syntax, no-restricted-syntax
export const s5 = [v]; // expect: no-restricted-syntax
export const s6 = () => v; // expect: no-restricted-syntax
export default v; // expect: import/no-default-export, no-restricted-syntax
export type S7 = InferOutput<typeof Name> | InferInput<typeof Name> | v.InferOutput<typeof Name>;
export const legal = (raw: unknown) => v.safeParse(v.pipe(v.string(), v.transform(Number), v.finite()), raw);
// A schema that claims a type. The guard is the way: its type is the one of the predicate.
import { isIssueKey, type IssueKey } from './ids.ts';
export const c1 = v.custom<IssueKey>((x) => typeof x === 'string'); // expect: no-restricted-syntax
export const c2 = v.customAsync<IssueKey>(() => true); // expect: no-restricted-syntax
export const c3 = (raw: unknown): readonly IssueKey[] => v.parse(v.array(v.any()), raw); // expect: @typescript-eslint/no-unsafe-return, no-restricted-syntax
export const legalKey = (raw: unknown): readonly IssueKey[] => v.parse(v.array(v.pipe(v.string(), v.guard(isIssueKey))), raw);
const n = 'custom';
export const c4 = v[n]<IssueKey>(() => true); // expect: no-restricted-syntax
