// Without a boundary in the file these are names like any other.
import type { IssueKey } from '../core/ids.ts';
export type Result<Value, Error> = { readonly ok: true; readonly value: Value } | { readonly ok: false; readonly error: Error };
export interface ErrorInfo { readonly key: IssueKey }
export const legal = <Value, Error>(result: Result<Value, Error>): Error | null => (result.ok ? null : result.error);
