// HTML names have no case, and there is more than one way to set a style.
type P = { readonly el: HTMLElement };
export const a1 = ({ el }: P) => { el.setAttribute('STYLE', 'color:red'); }; // expect: no-restricted-syntax
export const a2 = ({ el }: P) => { el.setAttribute('ONCLICK', 'alert(1)'); }; // expect: no-restricted-syntax
export const a3 = ({ el }: P) => { el.setAttribute('SRCDOC', '<b>x</b>'); }; // expect: no-restricted-syntax, no-restricted-syntax
export const a4 = ({ el }: P) => { el.setAttribute('src', '/x.js'); }; // expect: no-restricted-syntax
export const a5 = ({ el }: P) => { el['setAttribute']('style', 'color:red'); }; // expect: @typescript-eslint/dot-notation, no-restricted-syntax
export const a6 = ({ el }: P) => { el.style.cssText = 'color:red'; }; // expect: no-restricted-properties
export const a7 = ({ el }: P) => { el.style = 'color:red'; }; // expect: no-restricted-syntax
export const a8 = () => document.execCommand('insertHTML', false, '<b>x</b>'); // expect: @typescript-eslint/no-deprecated, no-restricted-properties
export const a9 = (el: HTMLElement & { setHTML(x: string): void }) => { el.setHTML('<b>x</b>'); }; // expect: @typescript-eslint/method-signature-style, no-restricted-properties
export const a10 = () => Document.parseHTMLUnsafe('<b>x</b>'); // expect: no-restricted-globals, no-restricted-properties
export const a11 = ({ el }: P) => { el.setHTMLUnsafe('<b>x</b>'); }; // expect: no-restricted-properties
export const a12 = ({ el }: P) => { el.insertAdjacentHTML('beforeend', '<b>x</b>'); }; // expect: no-restricted-properties
export const s1 = 'innerHTML'; // expect: no-restricted-syntax
export const s2 = 'OUTERHTML'; // expect: no-restricted-syntax
export const s3 = 'insertAdjacentHTML'; // expect: no-restricted-syntax
export const s4 = 'createContextualFragment'; // expect: no-restricted-syntax
export const s5 = 'parseFromString'; // expect: no-restricted-syntax
export const s6 = 'setHTML'; // expect: no-restricted-syntax
export const s7 = 'setHTMLUnsafe'; // expect: no-restricted-syntax
export const s8 = 'parseHTMLUnsafe'; // expect: no-restricted-syntax
export const s9 = 'srcDoc'; // expect: no-restricted-syntax
export const s10 = 'dangerouslySetInnerHTML'; // expect: no-restricted-syntax
export const t1 = `innerHTML`; // expect: no-restricted-syntax
export const t2 = `OUTERHTML`; // expect: no-restricted-syntax
export const t3 = `insertAdjacentHTML`; // expect: no-restricted-syntax
export const t4 = `createContextualFragment`; // expect: no-restricted-syntax
export const t5 = `parseFromString`; // expect: no-restricted-syntax
export const t6 = `setHTML`; // expect: no-restricted-syntax
export const t7 = `setHTMLUnsafe`; // expect: no-restricted-syntax
export const t8 = `parseHTMLUnsafe`; // expect: no-restricted-syntax
export const t9 = `srcDoc`; // expect: no-restricted-syntax
export const t10 = `dangerouslySetInnerHTML`; // expect: no-restricted-syntax
export const o1 = { innerHTML: 'x' }; // expect: no-restricted-syntax
export const o2 = { outerHTML: 'x' }; // expect: no-restricted-syntax
export const o3 = { srcDoc: 'x' }; // expect: no-restricted-syntax
export const o4 = { cssText: 'x' }; // expect: no-restricted-syntax
export const o5 = { dangerouslySetInnerHTML: { __html: 'x' } }; // expect: no-restricted-syntax
export const c1 = ({ s }: { readonly s: string }) => <svg><g className={`a ${s}`} /></svg>; // expect: no-restricted-syntax
export const legal1 = ({ el }: P) => { el.style.translate = '1px'; el.style.setProperty('--x', '1'); el.setAttribute('aria-label', 'x'); };
export const legal2 = () => <p style={{ color: 'red' }} className="a b">a</p>;
type S = { style: string };
export const a13 = (el: S) => { [el.style] = ['color:red']; }; // expect: no-restricted-syntax
export const a14 = (el: S) => { ({ a: el.style } = { a: 'color:red' }); }; // expect: no-restricted-syntax
export const a15 = (el: S) => { for (el.style of ['color:red']) return; }; // expect: no-restricted-syntax
export const a16 = (el: S) => { for (el.style in { a: 1 }) return; }; // expect: no-restricted-syntax
export const a17 = (el: S, list: string[]) => { [el.style = 'color:red'] = list; }; // expect: no-restricted-syntax
export const legal3 = ({ el }: P) => { for (const name of el.style) el.style.removeProperty(name); return [el.style, { a: el.style }]; };
