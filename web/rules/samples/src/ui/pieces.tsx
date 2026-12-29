// The rules read whole names. A name in pieces, or the document as an argument, would go past them.
const tail = 'HTML'; const [front, back] = ['inner', 'HTML'] as const;
const q1 = `inner${tail}` as const; // expect: no-restricted-syntax
const q2 = `inner${tail}` satisfies string; // expect: no-restricted-syntax
const q3: keyof HTMLElement = `inner${tail}`; // expect: no-restricted-syntax
const q4 = `${front}${back}` as const; // expect: no-restricted-syntax
export const q5 = { [`inner${tail}`]: 'x' }; // expect: no-restricted-syntax
export const q6 = { ['inner' + tail]: 'x' }; // expect: no-restricted-syntax
export const q7 = (el: HTMLElement, x: string) => { el[`inner${tail}` as const] = x; el[q1] = x; el[q2] = x; el[q3] = x; el[q4] = x; }; // expect: no-restricted-syntax
type Row = `row-${number}`; const label: string = `${front}${back}`; const row = (i: number) => `row-${i}` as const; const first: Row = `row-${1}`;
export const legalKeys = (i: number, a: string, b: string) => [label, row(i), first, { [`${a}-${b}`]: 1 }, { [`--lane-${i}`]: 1 }, { [i + 1]: 1 }, { [`${i}`]: 1 }, { [a + '/' + b]: 1 }, { [a]: 1 }];
type Put = (page: Document) => void;
export const r1 = (put: Put) => put(document); // expect: no-restricted-syntax
export const r2 = { page: document }; // expect: no-restricted-syntax
export const r3 = () => document; // expect: no-restricted-syntax
export const r4 = [navigator]; // expect: no-restricted-syntax
const { parse } = JSON; // expect: @typescript-eslint/no-deprecated, no-restricted-syntax
export const r5 = () => crypto.randomUUID(); // expect: no-restricted-globals
export const r6 = (bytes: BufferSource) => WebAssembly.validate(bytes); // expect: no-restricted-globals
export const r7 = (node: Node) => node.getRootNode() instanceof Document; // expect: no-restricted-globals
export const r8 = (node: Node) => node.getRootNode() instanceof HTMLDocument; // expect: no-restricted-globals
type Paper = { readonly document: string };
export const legalNames = (event: Event, paper: Paper) => [parse, event.target === document, typeof document, { document: paper.document }, document.body];
export const R9 = () => <object data="/x" aria-label="x" />; // expect: no-restricted-syntax
export const R10 = () => <embed src="/x" />; // expect: no-restricted-syntax
export const R11 = () => <a href="/x" ping="/y">x</a>; // expect: no-restricted-syntax
export const r12 = { httpEquiv: 'refresh' }; // expect: no-restricted-syntax
const Head = 'meta';
export const R13 = () => <Head http-equiv="refresh" content="0;url=/x" />; // expect: no-restricted-syntax
export const r14 = { 'http-equiv': 'refresh' }; // expect: no-restricted-syntax
