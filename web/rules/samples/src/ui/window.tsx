// The window under another name, and the doors that lead back to it.
export const w1 = () => self.fetch('/api'); // expect: no-restricted-globals
export const w2 = () => top?.fetch('/api'); // expect: no-restricted-globals
export const w3 = () => parent.fetch('/api'); // expect: no-restricted-globals
export const w4 = () => frames.fetch('/api'); // expect: no-restricted-globals
export const w5 = (): unknown => opener; // expect: no-restricted-globals
export const w6 = () => open('/x')?.fetch('/api'); // expect: no-restricted-globals
export const w7 = () => document.defaultView?.fetch('/api'); // expect: no-restricted-properties
const { defaultView } = document; // expect: no-restricted-properties
export const w8 = () => defaultView?.fetch('/api');
export const w9 = (el: HTMLIFrameElement) => el.contentWindow?.focus(); // expect: no-restricted-properties
export const w10 = () => document.open('/x', 'y', 'z'); // expect: no-restricted-properties
export const w11 = () => navigator.sendBeacon('/api'); // expect: no-restricted-properties
export const w12 = () => { document.location.href = '/x'; }; // expect: no-restricted-properties
export const w13 = () => navigation.navigate('/x'); // expect: no-restricted-globals
export const w14 = () => { document.cookie = 'a=b'; }; // expect: no-restricted-properties
export const w15 = () => cookieStore.set('a', 'b'); // expect: no-restricted-globals
export const w16 = () => caches.open('a'); // expect: no-restricted-globals
export const w17 = () => Function('return 1') as unknown; // expect: @typescript-eslint/no-implied-eval, no-new-func, no-restricted-globals
const F = Function; // expect: no-restricted-globals
export const w18 = () => new F('return 1') as unknown;
type E = { readonly e: UIEvent };
export const v1 = ({ e }: E) => e.view?.fetch('/api'); // expect: @typescript-eslint/no-deprecated
export const v2 = ({ e }: E) => e.view?.localStorage; // expect: @typescript-eslint/no-deprecated
export const v3 = ({ e }: E) => e.view?.sessionStorage; // expect: @typescript-eslint/no-deprecated
export const v4 = ({ e }: E) => e.view?.indexedDB; // expect: @typescript-eslint/no-deprecated
export const v5 = ({ e }: E) => e.view?.history; // expect: @typescript-eslint/no-deprecated
export const v6 = ({ e }: E) => e.view?.location; // expect: @typescript-eslint/no-deprecated
export const v7 = ({ e }: E) => e.view?.window; // expect: @typescript-eslint/no-deprecated
export const v8 = ({ e }: E) => e.view?.document; // expect: @typescript-eslint/no-deprecated, no-restricted-syntax
export const v9 = ({ e }: E) => e.view?.setInterval(() => { /* tick */ }, 5); // expect: @typescript-eslint/no-deprecated
export const legal = (at: { readonly top: number; readonly view: { readonly kind: string } }, open: boolean) => (open ? at.top : at.view.kind);
const later = (key: string) => { void key; }; type Late = readonly [() => void, number]; type Give = (key: string) => void;
export const t1 = (raw: number) => setTimeout(later, 1, raw); // expect: @typescript-eslint/no-deprecated
export const t2 = (raw: number) => setInterval(later, 1, raw); // expect: @typescript-eslint/no-deprecated, no-restricted-globals
export const t3 = (raw: number) => globalThis.setTimeout(later, 1, raw); // expect: @typescript-eslint/no-deprecated, no-restricted-globals
export const t4 = (raw: number) => globalThis.setInterval(later, 1, raw); // expect: @typescript-eslint/no-deprecated, no-restricted-globals
export const t5 = (all: Late) => setTimeout(...all); // expect: @typescript-eslint/no-implied-eval
export const t6 = (all: readonly [number, number]) => setTimeout(later, ...all); // expect: @typescript-eslint/no-deprecated
export const legalTimer = (at: number) => { const timer = setTimeout(() => { /* tick */ }, at); clearTimeout(timer); };
export const m1 = (el: HTMLMetaElement) => { el.httpEquiv = 'refresh'; }; // expect: @typescript-eslint/no-deprecated
export const m2 = (el: HTMLMetaElement) => { el.setAttribute('http-equiv', 'refresh'); }; // expect: no-restricted-syntax
export const v10 = ({ e }: E) => { const { view } = e; return view; }; // expect: @typescript-eslint/no-deprecated
export const v11 = ({ e }: E) => { const all = { ...e }; return all.view; }; // expect: @typescript-eslint/no-deprecated
export const v12 = ({ e: { view } }: E) => view; // expect: @typescript-eslint/no-deprecated
export const v13 = { [`plain`]: 1 }; // expect: no-restricted-syntax
export const t7 = setTimeout; // expect: @typescript-eslint/no-deprecated
export const t8 = { setTimeout }; // expect: @typescript-eslint/no-deprecated
export const t9 = (page: Pick<typeof globalThis, 'setTimeout'>) => { const { setTimeout: run } = page; return run; }; // expect: @typescript-eslint/no-deprecated
export const t10 = (page: { readonly setInterval: (run: () => void) => number }) => page.setInterval;
export const t11 = setTimeout.bind(null); // expect: @typescript-eslint/no-deprecated
export const legalClock = { setTimeout: (run: () => void): ReturnType<typeof setTimeout> => setTimeout(run, 1) };
export const legalTimers = (page: { readonly setTimeout: (run: () => void) => number }): number => page.setTimeout(() => { /* later */ });
export const t12 = (page: { readonly setInterval: (run: () => void) => number }) => { const { setInterval: run } = page; return run; };
export const t13 = (page: { readonly setTimeout: (run: () => void) => number }) => page.setTimeout;
export const t14 = { setInterval }; // expect: @typescript-eslint/no-deprecated, no-restricted-globals
export const t15 = (give: Give) => setTimeout(give, 1); // expect: @typescript-eslint/no-deprecated
export const t16 = (give: Give, page: Window) => [page.setTimeout(give), page.setInterval(give, 1)]; // expect: @typescript-eslint/no-deprecated, @typescript-eslint/no-deprecated
export const t17 = (give: Give) => typeof setTimeout(give, 1); // expect: @typescript-eslint/no-deprecated
export const t18 = (give: Give, page: Window) => typeof page.setTimeout.call(page, give); // expect: @typescript-eslint/no-deprecated, @typescript-eslint/no-deprecated
export const t19 = (give: Give, run: Window['setTimeout']) => run(give, 1); // expect: @typescript-eslint/no-deprecated
export const legalLate = (run: (value: undefined) => void, page: Window) => [setTimeout(run, 1), page.setTimeout(run), page.setInterval(run, 1)];
export const legalId = (id: ReturnType<typeof setTimeout> | undefined, all: { readonly run: typeof setTimeout; readonly tick: typeof setInterval }): boolean => id === undefined || all.run.length === all.tick.length;
export const legalMore = (run: Parameters<Window['setTimeout']>[0], ms: Parameters<Window['setTimeout']>[1]): number => setTimeout(run, ms);
export const legalPort = ({ setTimeout }: { readonly setTimeout: (run: () => void, ms: number) => number }): number => setTimeout(() => { /* later */ }, 1);
export const legalSetter = (state: readonly [number, (ms: number) => void]) => { const [interval, setInterval] = state; setInterval(interval + 1); };
export type LegalEither =
  | typeof setTimeout
  | typeof setInterval;
// Bun counts the character in t20 as the end of a line. So it reports t21 one line further down, just where the type of a timer stands.
export const t20 = '%2028%plain'; export const t21 = (give: Give) => setTimeout(give, 1);
/*----*/ export type S = ReturnType<typeof setTimeout>; // expect: @typescript-eslint/no-deprecated
