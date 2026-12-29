// The same forbidden thing by another way: its name in a constant, another name for the object, blanks in a URL.
const key = 'title' as const; type Key = typeof key;
export const n1 = 'setAttribute'; // expect: no-restricted-syntax
export const n2 = `setAttribute`; // expect: no-restricted-syntax
export const n3 = 'cookie'; // expect: no-restricted-syntax
export const n4 = 'defaultView'; // expect: no-restricted-syntax
export const n5 = `inner\u0048TML`; // expect: no-restricted-syntax
export const n6 = (el: HTMLElement) => el.inner\u0048TML; // expect: no-restricted-properties
export const c1 = () => document[key]; // expect: no-restricted-syntax
export const c2 = (name: 'language') => navigator[name]; // expect: no-restricted-syntax
export const c3 = (name: 'max') => Math[name](1, 2); // expect: no-restricted-syntax
export const c4 = (name: 'keys') => Object[name]({}); // expect: no-restricted-syntax
const d1 = document; // expect: no-restricted-syntax
const d2 = navigator; // expect: no-restricted-syntax
const d3 = Math; // expect: no-restricted-syntax
const d4 = Object; // expect: no-restricted-syntax
export const p1 = (doc = document) => doc.title; // expect: no-restricted-syntax
export const p2 = (nav = navigator) => nav.language; // expect: no-restricted-syntax
export const p3 = (dice = Math) => dice.max(1, 2); // expect: no-restricted-syntax
export const p4 = (all = Object) => all.keys({}); // expect: no-restricted-syntax
export const a1 = (el: HTMLElement) => { el.setAttribute.call(el, 'style', 'color:red'); }; // expect: @typescript-eslint/no-deprecated
export const a2 = (el: HTMLElement) => { const { setAttribute: set } = el; set.call(el, 'style', 'color:red'); }; // expect: @typescript-eslint/no-deprecated
export const a3 = Element.prototype.setAttribute; // expect: no-restricted-properties
export const u1 = '   javascript:alert(1)'; // expect: no-restricted-syntax
export const u2 = '\tjavascript:alert(1)'; // expect: no-restricted-syntax
export const u3 = '\u0001javascript:alert(1)'; // expect: no-restricted-syntax
export const u4 = 'java\nscript:alert(1)'; // expect: no-restricted-syntax
export const u5 = 'JavaScript\r:alert(1)'; // expect: no-restricted-syntax
export const u6 = (x: string) => `  javascript:${x}`; // expect: no-restricted-syntax
export const u7 = (x: string) => `java\nscript:${x}`; // expect: no-restricted-syntax
export const u8 = (x: string) => `\u0001javascript:${x}`; // expect: no-restricted-syntax
export const U9 = () => <form action="  javascript:alert(1)" />; // expect: no-restricted-syntax, no-restricted-syntax
export const o1 = (el: HTMLElement) => el.ownerDocument.title; // expect: no-restricted-properties
export const o2 = (el: HTMLIFrameElement) => el.contentDocument; // expect: no-restricted-properties
export const o3 = () => navigator.serviceWorker; // expect: no-restricted-properties
export const o4 = () => Object.getOwnPropertyDescriptor(Document.prototype, 'title'); // expect: no-restricted-globals, no-restricted-properties, no-restricted-properties
export const o5 = () => Object.getOwnPropertyDescriptors(Document.prototype); // expect: no-restricted-globals, no-restricted-properties, no-restricted-properties
export const o6 = (el: HTMLElement) => { const { getOwnPropertyDescriptor: of } = Object; return of(el, 'title'); }; // expect: no-restricted-properties, no-restricted-syntax
export const g1 = (e: Event) => e.currentTarget instanceof Window; // expect: no-restricted-globals
export const g2 = () => new Image(); // expect: no-restricted-globals
export const g3 = () => new Audio('/a'); // expect: no-restricted-globals
export const g4 = () => new Worker('/a'); // expect: no-restricted-globals
export const g5 = () => new SharedWorker('/a'); // expect: no-restricted-globals
export const g6 = () => new WebTransport('https://a.example'); // expect: no-restricted-globals
export const g7 = () => new BroadcastChannel('a'); // expect: no-restricted-globals
export const g8 = () => Reflect.ownKeys({}); // expect: no-restricted-globals
export const g9 = () => new Proxy({}, {}); // expect: no-restricted-globals
export const used = [d1, d2, d3, d4];
const { title } = document; const { max } = Math; const words = ['javascript', 'see javascript: urls', 'a set of cookies'];
export const legal = (el: HTMLElement, at: Key, list: Readonly<Record<string, number>>, name: string) => [title, max(1, 2), words, list[name], el.title, el[at], document.title, navigator.language, Object.keys({}), Math.max(1, 2)];
export const Legal = () => <a href="/?scope=a" title="javascript">x</a>;
export const K1 = ({ x }: { readonly x: string }) => <b className={['a', x].join(' ')}>x</b>; // expect: no-restricted-syntax
export const K2 = ({ x }: { readonly x: string }) => <b className={'a '.concat(x)}>x</b>; // expect: no-restricted-syntax
export const LegalClass = ({ kind }: { readonly kind: 'a' | 'b' }) => <b className={{ a: 'red', b: 'blue' }[kind]}>{['a', kind].join(' ')}</b>;
export const o7 = () => navigator.storage; // expect: no-restricted-properties
export const c5 = (name: 'parse') => JSON[name]('1'); // expect: @typescript-eslint/no-deprecated, no-restricted-syntax
const d5 = JSON; // expect: no-restricted-syntax
const { keys } = Object; // expect: no-restricted-syntax
export const p5 = (text = JSON) => text.stringify(1); // expect: no-restricted-syntax
let e1: unknown;
e1 = document; // expect: no-restricted-syntax
e1 = navigator; // expect: no-restricted-syntax
e1 = Math; // expect: no-restricted-syntax
e1 = JSON; // expect: no-restricted-syntax
e1 = Object; // expect: no-restricted-syntax
export const t1 = function (this: Window) { return this.name; }; // expect: no-restricted-syntax
export const t2 = { a: 1, b(): number { return this.a; } }; // expect: no-restricted-syntax
export const usedToo = [d5, keys, e1];
export const b1 = (el: HTMLElement) => el.getAttributeNode('title'); // expect: no-restricted-properties
export const b2 = (el: HTMLElement) => el.attributes.getNamedItem('title'); // expect: no-restricted-properties
export const b3 = 'setNamedItem'; // expect: no-restricted-syntax
export const b4 = `getAttributeNodeNS`; // expect: no-restricted-syntax
export const h1 = () => new RTCPeerConnection(); // expect: no-restricted-globals
export const h2 = () => new FontFace('a', 'url(/a)'); // expect: no-restricted-globals
export const h3 = () => new Option('a'); // expect: no-restricted-globals
export const h4 = () => new XSLTProcessor(); // expect: no-restricted-globals
export const H5 = () => <meta httpEquiv="refresh" content="0;url=/x" />; // expect: no-restricted-syntax, no-restricted-syntax
export const H6 = () => <base href="/x/" />; // expect: no-restricted-syntax
export const H7 = () => <link rel="preconnect" href="https://example.org/" />; // expect: no-restricted-syntax
type Go = { readonly go: () => void };
export const H8 = ({ go }: Go) => <form action={go} />; // expect: no-restricted-syntax
export const H9 = ({ go }: Go) => <button type="submit" formAction={go} />; // expect: no-restricted-syntax
export const H10 = ({ go }: Go) => <input type="submit" formAction={go} />; // expect: no-restricted-syntax
const Form = 'form';
export const H16 = ({ go }: Go) => <Form action={go} />; // expect: no-restricted-syntax
export const H17 = ({ go }: Go) => <form {...{ action: go }} />; // expect: no-restricted-syntax
export const H18 = ({ go }: Go) => <button type="submit" {...{ formAction: go }} />; // expect: no-restricted-syntax
export const LegalForm = ({ go }: Go) => <form onSubmit={go}><button type="submit" /></form>;
export const h11 = () => clientInformation; // expect: @typescript-eslint/no-deprecated, no-restricted-globals
export const h12 = () => documentPictureInPicture; // expect: no-restricted-globals
export const h13 = () => document.implementation.createHTMLDocument('x'); // expect: no-restricted-properties
export const h14 = 'createHTMLDocument'; // expect: no-restricted-syntax
export const h15 = `createHTMLDocument`; // expect: no-restricted-syntax
import { select } from 'd3-selection'; // expect: import/no-extraneous-dependencies
export const j1 = (el: HTMLElement) => { select(el).html('<b>x</b>'); }; // expect: no-restricted-syntax
export const j2 = (el: HTMLElement) => { select(el).attr('style', 'color:red'); }; // expect: no-restricted-syntax
export const j3 = (el: HTMLElement, name: string) => { select(el).attr(name, 'x'); }; // expect: no-restricted-syntax
export const legalD3 = (el: SVGGElement) => [select(el).attr('transform', 'none').text('x'), select(el).html()];
import { Name } from '../core/schema.ts';
export const m1 = (raw: unknown): unknown => Name['~standard'].validate(raw); // expect: no-restricted-properties, no-restricted-syntax
export const m2 = (raw: unknown): unknown => Name['~run']({ value: raw }, {}); // expect: no-restricted-properties, no-restricted-syntax
export const m3 = '~standard'; // expect: no-restricted-syntax
