// The last events and the state before the oldest of them, as a text that may leave this computer: whatever a person, Linear or Orca wrote is replaced.
// The same text gets the same stand-in, so `check/replay.mjs` can run the page again.
import { cleanTitle, isIssueKey, type Brand } from '../core/ids.ts';
import { Snapshot } from '../core/schema.ts';
import type { Event, State } from './page.ts';

type Moment = { readonly ms: number; readonly before: State; readonly event: Event };
export type Trace = {
  readonly start: State;
  readonly events: readonly { readonly ms: number; readonly event: Event }[];
  readonly end: State;
};
/** The mouse makes 40 of them in a second while it moves over a board. */
const EVENTS = 2000;
/** The list of a board with 250 issues is 0.7 MB, and a tab that stays open reads hundreds of them. */
const LISTS = 8;

/** The list on the screen, and the one that an event brings. An answer without a change brings the same list once more. */
const shownBy = ({ place }: State): object | null =>
  place.at === 'showing' ? place.board.cards : place.at === 'choosing' ? place.roadmaps : null;
function broughtBy(event: Event): object | null {
  if (event.type === 'snapshotRead') return event.board.cards;
  if (event.type === 'roadmapsRead') return event.roadmaps;
  return event.type === 'looked' ? event.entries : null;
}
/** How many of the oldest moments have to go, so that the rest needs at most `LISTS` lists. One of them may stand only in the state before the first event, and one only in `end`: what a read repeats stays the old object there (core/keep.ts). */
function surplus(moments: readonly Moment[], end: State): number {
  const last = shownBy(end);
  const held = new Set<object>(last === null ? [] : [last]);
  return (
    moments.findLastIndex(({ before, event }) => {
      const [shown, brought] = [shownBy(before), broughtBy(event)];
      if (brought !== null) held.add(brought);
      return held.size + (shown === null || held.has(shown) ? 0 : 1) > LISTS;
    }) + 1
  );
}
export function recorder(first: State) {
  const moments: Moment[] = [];
  let end = first;
  return {
    note: (before: State, event: Event, after: State, ms: number): void => {
      end = after;
      moments.push({ ms, before, event });
      if (moments.length > EVENTS) moments.shift();
      if (broughtBy(event) !== null) moments.splice(0, surplus(moments, end));
    },
    take: (): Trace => ({ start: moments[0]?.before ?? end, events: moments.map(({ ms, event }) => ({ ms, event })), end }),
  };
}

/** Stands for any number: it counts requests, seconds or columns, and nobody typed it. */
const NUMBER = '#';
/** Our fields, and the words and numbers of ours that may stand in them. Only these leave as they are, so a gap in the table spoils a trace and never leaks. What the server sends comes from its schema. */
const FIELDS =
  'about again answer board cards command created doubts drafts end entries event events form fresh from grid home hover id inputs issue key known meta missing notice open origin parent parents place read ref roadmap roadmaps scope show start text title to wanted workspace write';
const WORDS = {
  at: 'checking choosing closed done failed idle issue locating none on opening partial refused roadmap sending showing unknown unsure waiting',
  card: '',
  code: 'ambiguous_workspace body_too_large cycle_check_incomplete dep_remove_failed forbidden_host forbidden_origin internal invalid_argument invalid_json invalid_meta_value linear_auth_expired linear_body_too_large linear_invalid_parent linear_invalid_project linear_invalid_state linear_invalid_workspace linear_issue_not_found linear_not_connected linear_off linear_rate_limited linear_team_required linear_timeout linear_workspace_ambiguous meta_verify_failed method_not_allowed not_found orca_invalid_argument orca_not_found orca_timeout partial_failure relations_unavailable runtime_unavailable scope_required shutting_down unsupported_media_type would_create_cycle',
  found: 'gone',
  kind: 'issue live meta parent project roadmap roadmaps sample team',
  phase: 'backlog brainstorming canceled done implementing proposed reviewing spec-review verifying',
  say: 'created parentGone partly refused saved unchanged unknown',
  type: 'answered cardClosed cardOpened checkedAgain createdAnyway formClosed formSubmitted foundOpened hoverDue issueFormOpened lookFailed lookGone looked metaSaved metaTyped navigated pointed readFailed refreshed roadmapFormOpened roadmapsRead scopeChosen snapshotRead titleTyped unsureDismissed',
  ms: NUMBER,
  next: NUMBER,
  retryAfter: NUMBER,
  ticket: NUMBER,
  timer: NUMBER,
  col: NUMBER,
  columns: NUMBER,
  index: NUMBER,
  laneIndex: NUMBER,
  row: NUMBER,
  rows: NUMBER,
  tentativeCol: NUMBER,
  wave: NUMBER,
} as const;

/** What the types say, as `field:` and `field:word`, and `field:not JSON` for a value that would be lost, such as a function or the methods of a `Date`. */
type Found<T, F extends string = ''> =
  T extends Brand<number, string>
    ? `${F}:${typeof NUMBER}`
    : T extends Brand<string, string> | number | boolean | null
      ? never
      : T extends undefined | bigint | symbol | ((...args: never) => unknown)
        ? `${F}:not JSON`
        : T extends string
          ? string extends T
            ? never
            : `${F}:${T}`
          : T extends ReadonlyMap<unknown, infer V>
            ? Found<V, F>
            : T extends readonly (infer I)[]
              ? Found<I, F>
              : string extends keyof T
                ? never // a record: its names are those of a person
                : { [K in keyof T & string]: `${K}:` | Found<T[K], K> }[keyof T & string];
type Split<S extends string> = S extends `${infer First} ${infer Rest}` ? First | Split<Rest> : S;
type Listed = `${Split<typeof FIELDS>}:` | { [F in keyof typeof WORDS]: `${F}:` | `${F}:${Split<(typeof WORDS)[F]>}` }[keyof typeof WORDS];
/** Every field of ours with its words. The compiler names here what the table lacks, such as `found:gone`. */
const OURS = new Map<string, Set<string>>(
  Object.entries({ ...WORDS, ...({} satisfies Readonly<Record<Exclude<Found<Trace>, Listed | Found<Snapshot>>, never>>) }).map(
    ([field, words]) => [field, new Set(words.split(' '))],
  ),
);
/** The fields in which people choose the names too. */
const FREE = new Set<string>();
function learn(field: string, ...words: readonly string[]): void {
  OURS.set(field, new Set([...(OURS.get(field) ?? []), ...words]));
}
/** Takes the fields and the words from a schema of Valibot, whose parts are plain objects. */
function learnFrom(schema: unknown, field: string): void {
  if (typeof schema === 'object' && schema !== null) learnPart(schema, field);
}
function learnPart(schema: object, field: string): void {
  if ('entries' in schema && typeof schema.entries === 'object' && schema.entries !== null)
    for (const [name, part] of Object.entries(schema.entries)) {
      learn(name);
      learnFrom(part, name);
    }
  const words: readonly unknown[] = [
    ...('options' in schema && Array.isArray(schema.options) ? schema.options : []),
    ...('literal' in schema ? [schema.literal] : []),
  ];
  learn(field, ...words.filter((word) => typeof word === 'string'));
  if (words.some((word) => typeof word === 'number')) learn(field, NUMBER);
  if ('item' in schema) learnFrom(schema.item, field);
  if ('wrapped' in schema) learnFrom(schema.wrapped, field);
  if ('key' in schema) FREE.add(field);
}
for (const field of FIELDS.split(' ')) learn(field);
learnFrom(Snapshot, '');

/** The trace as JSON. What stands in several places is written once, in `shared`, so an open tab that reads the same board all night still gives a small text. */
export function pack(trace: Trace, build: string): string {
  const texts = new Map<string, { readonly name: string; readonly forms: string[] }>();
  const numbers = new Map<number, number>();
  const seen = new Set<object>();
  const repeated = new Set<object>();
  const places = new Map<object, number>();
  const shared: unknown[] = [];
  let keys = 0;
  /** Blanks that `cleanTitle` takes away still make another text. Their number is only that of the form. */
  const standIn = (text: string): string => {
    const clean = cleanTitle(text);
    const known = texts.get(clean) ?? {
      name: clean === '' ? '' : isIssueKey(clean) ? `DEMO-${(keys += 1)}` : `text-${texts.size + 1}`,
      forms: [clean],
    };
    texts.set(clean, known);
    if (!known.forms.includes(text)) known.forms.push(text);
    return known.name + ' '.repeat(known.forms.indexOf(text));
  };
  /** The names in a `Map` are those of `draftKey`: a workspace and an issue. Both stand alone elsewhere, so they are replaced one by one. */
  const standInKey = (text: string): string =>
    text
      .split(/\/(?=[^/]*$)/)
      .map((part) => standIn(part))
      .join('/');
  const search = (value: unknown): void => {
    if (typeof value !== 'object' || value === null) return;
    if (seen.has(value)) {
      repeated.add(value);
      return;
    }
    seen.add(value);
    for (const part of value instanceof Map ? value.values() : Object.values(value)) search(part);
  };
  /** `field` is null where nothing is ours. */
  const copy = (value: unknown, field: string | null): unknown => {
    const words = field === null ? undefined : OURS.get(field);
    if (typeof value === 'string') return words?.has(value) === true ? value : standIn(value);
    if (typeof value === 'number') {
      if (words?.has(NUMBER) === true) return value;
      numbers.set(value, numbers.get(value) ?? 1_000_001 + numbers.size);
      return numbers.get(value);
    }
    if (typeof value !== 'object' || value === null) return value;
    if (!repeated.has(value)) return parts(value, field);
    const place = places.get(value) ?? shared.push(null) - 1;
    if (!places.has(value)) {
      places.set(value, place);
      shared[place] = parts(value, field);
    }
    return { $shared: place };
  };
  function parts(value: object, field: string | null): unknown {
    if (Array.isArray(value)) return value.map((part) => copy(part, field));
    if (value instanceof Map) return { $map: [...value].map(([key, part]) => [standInKey(String(key)), copy(part, field)]) };
    return Object.fromEntries(
      Object.entries(value).map(([name, part]) => {
        const isOurs = field !== null && OURS.has(name);
        return [isOurs ? name : standIn(name), copy(part, isOurs && !FREE.has(name) ? name : null)];
      }),
    );
  }
  search(trace);
  return JSON.stringify({ v: 1, build, run: copy(trace, ''), shared });
}
