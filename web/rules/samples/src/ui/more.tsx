import { useEffect, useRef, useState } from 'react'; // expect: @typescript-eslint/no-restricted-imports
import { Dialog, Select } from '@base-ui/react'; // expect: @typescript-eslint/no-restricted-imports
import { Select as Direct } from '@base-ui/react/select'; // expect: @typescript-eslint/no-restricted-imports
import { send } from '../transport/more.ts'; // expect: import/no-restricted-paths
import * as fc from 'fast-check'; // expect: import/no-extraneous-dependencies
declare const root: HTMLElement; declare const text: string; declare const node: Attr; declare const key: string; declare const list: readonly number[]; // expect: no-restricted-syntax, no-restricted-syntax, no-restricted-syntax, no-restricted-syntax, no-restricted-syntax
sessionStorage.setItem('a', 'b'); // expect: no-restricted-globals
indexedDB.open('a'); // expect: no-restricted-globals
void new XMLHttpRequest(); // expect: no-restricted-globals
void new WebSocket('wss://a.example'); // expect: no-restricted-globals
void new EventSource('/a'); // expect: no-restricted-globals
setInterval(() => { /* tick */ }, 5); // expect: no-restricted-globals
root.outerHTML = text; // expect: no-restricted-properties
export const frame = (f: HTMLIFrameElement) => { f.srcdoc = text; }; // expect: no-restricted-properties
document.createAttributeNS(null, 'style'); // expect: no-restricted-properties
root.setAttributeNode(node); // expect: no-restricted-properties
root.setAttributeNodeNS(node); // expect: no-restricted-properties
document.writeln(text); // expect: @typescript-eslint/no-deprecated, no-restricted-properties
export const dice = () => Math.random(); // expect: no-restricted-properties
export const url = 'javascript:alert(1)'; // expect: no-restricted-syntax, no-script-url
root.setAttribute(`on${key}`, text); // expect: no-restricted-syntax
export const joined = (o: Readonly<Record<string, string>>) => [o['inner' + key], o[`inner${key}`]]; // expect: no-restricted-syntax, no-restricted-syntax
export const before = (i: number) => list[i - 1];
export const spread = () => ({ outerHTML: text }); // expect: no-restricted-syntax
export const Out = ({ to }: { readonly to: string }) => <a href={to} target="_blank">x</a>; // expect: react/jsx-no-target-blank
export const Frame = () => <iframe src="/x" title="x" />; // expect: no-restricted-syntax, react/iframe-missing-sandbox
export const Doc = () => <iframe srcDoc={text} sandbox="" title="x" />; // expect: no-restricted-syntax, no-restricted-syntax
export function Refs() {
  const box = useRef(0); const [n, set] = useState({ a: 1 });
  box.current = n.a; // expect: react-hooks/refs
  useEffect(() => { document.title = String(n.a); }, [n.a]);
  return <button type="button" onClick={() => { n.a = 2; set(n); }}>{n.a}</button>; // expect: react-hooks/immutability
}
export const used = [Dialog, Select, Direct, send, fc];
export const quoted = (o: Readonly<Record<string, string>>) => o["inner" + key]; // expect: no-restricted-syntax
