// Names for things. Only this file turns plain values into them.
declare const brand: unique symbol;
export type Brand<T, N extends string> = T & { readonly [brand]: N };
export type IssueKey = Brand<string, 'IssueKey'>;
export type Ticket = Brand<number, 'Ticket'>; // names one request or timer, so that a late answer is recognised
export type DraftKey = Brand<string, 'DraftKey'>;
export type Seconds = Brand<number, 'Seconds'>; // above zero and at most LONGEST, so that a timer can hold it
export type NonEmpty<T> = readonly [T, ...T[]];

/** `workspace` is null while nobody has named one. The server then decides, and the board that it sends has the name. */
export type LiveScope = { readonly kind: 'parent' | 'team' | 'project'; readonly id: string; readonly workspace: string | null };
/** The board of one roadmap: the only one that surely holds a new issue of it, and that fails when the roadmap was deleted.
 *  Its team may hold an issue with the same title from another roadmap, and a project never gets the new one. */
export type RoadmapScope = LiveScope & { readonly kind: 'parent'; readonly id: IssueKey };
/** The list of roadmaps, of one workspace or of all. */
export type RoadmapList = { readonly kind: 'roadmaps'; readonly workspace: string | null };
export type SampleScope = { readonly kind: 'sample' };
export type Scope = LiveScope | SampleScope;
/** One issue. Its key alone is not enough: two workspaces may both have a DEMO-1. */
export type Ref = { readonly workspace: string | null; readonly key: IssueKey };

export const isNonEmpty = <T>(list: readonly T[]): list is NonEmpty<T> => list.length > 0;
/** The schema asks it too (`v.guard(isIssueKey)`), so the pattern stands only here. It is that of the engine, in capitals: whoever types
 *  `soft_deps: [DEMO-03]` in Linear gets it back in the board, and one refused key would cost the whole board. */
export const isIssueKey = (value: unknown): value is IssueKey => typeof value === 'string' && /^[A-Z][A-Z0-9]*-[0-9]+$/.test(value);
export const toIssueKey = (text: string): IssueKey | null => (isIssueKey(text) ? text : null);
export const nextTicket = (ticket: Ticket | 0): Ticket => (ticket + 1) as Ticket;
/** The longest wait that the page accepts from a server: one day. A timer holds 2^31 - 1 ms (24.8 days) and fires at once when it is asked for more. */
export const LONGEST = 86_400 as Seconds;
/** `Retry-After` as the server sent it: whole seconds. Null when there is none, or when it is no such number: zero, a sign, a word or a date. */
export const toSeconds = (header: string | null): Seconds | null =>
  header !== null && /^\d+$/.test(header) && Number(header) > 0 ? (Math.min(Number(header), LONGEST) as Seconds) : null;
/** A title as it is sent and compared. Linear may drop the space around it, and then the created issue would not be recognised. */
export const cleanTitle = (text: string): string => text.replace(/\s+/g, ' ').trim();
/** Unsaved input belongs to one issue, whichever board shows it. The sample has no workspace and so no such key, and nothing can leak into it. */
export const draftKey = (scope: LiveScope, key: IssueKey): DraftKey => `${scope.workspace ?? ''}/${key}` as DraftKey;
export const isSameRef = (a: Ref, b: Ref): boolean => a.key === b.key && a.workspace === b.workspace;
export const isSameScope = (a: Scope | null, b: Scope | null): boolean =>
  a === null || b === null
    ? a === b
    : a.kind === b.kind && (a.kind === 'sample' || (b.kind !== 'sample' && a.id === b.id && a.workspace === b.workspace));
export const assertNever = (value: never): never => {
  throw new Error(`unhandled ${JSON.stringify(value)}`);
};
