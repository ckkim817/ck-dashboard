// Any other file of ui: the time is text already, or it is a number that comes in.
import { legal as text } from './time.ts';
export const c1 = () => <time>{Date.now()}</time>; // expect: no-restricted-globals, no-restricted-syntax
export const c2 = () => <time>{new Date().toISOString()}</time>; // expect: no-restricted-globals, no-restricted-syntax
export const c3 = (at: string) => <time>{new Date(at).getHours()}</time>; // expect: no-restricted-globals, no-restricted-syntax
const format = new Intl.DateTimeFormat('ko', { timeZone: 'Asia/Seoul' }); // expect: no-restricted-globals
export const c4 = (at: number) => <time>{format.format(at)}</time>;
export const c5 = (n: number) => <b>{new Intl.NumberFormat('ko').format(n)}</b>; // expect: no-restricted-globals
export const c6 = (n: number) => <b>{n.toLocaleString()}</b>; // expect: no-restricted-syntax
export const c7 = ({ at }: { readonly at: Date }) => <time>{at.toISOString()}</time>; // expect: no-restricted-syntax
const timer = performance; // expect: no-restricted-syntax
export const c8 = (event: Event, file: File) => [timer, performance.timeOrigin, event.timeStamp, file.lastModified]; // expect: no-restricted-syntax, no-restricted-syntax, no-restricted-syntax
export const c9 = ['timeStamp', 'timeOrigin', 'lastModified', 'requestAnimationFrame', `timeStamp`, `timeOrigin`, `lastModified`, `requestAnimationFrame`]; // expect: no-restricted-syntax, no-restricted-syntax, no-restricted-syntax, no-restricted-syntax, no-restricted-syntax, no-restricted-syntax, no-restricted-syntax, no-restricted-syntax
export const c10 = () => [PerformanceObserver, PerformanceMark, AudioContext, OfflineAudioContext, MediaRecorder]; // expect: no-restricted-globals, no-restricted-globals, no-restricted-globals, no-restricted-globals, no-restricted-globals
export const c11 = () => JSON.stringify([performance.mark('a'), performance.measure('a')]); // expect: no-restricted-syntax, no-restricted-syntax
export const c12 = (key: 'mark' | 'measure') => JSON.stringify(performance[key]('a')); // expect: no-restricted-syntax
type Times = { readonly performance: number };
export const legal = (times: Times): Times => { performance.mark('drawn'); performance.measure('draw', 'drawn'); return { performance: times.performance }; };
export const Legal = ({ at, zone }: { readonly at: string; readonly zone: string }) => <time dateTime={at}>{text(at, zone)}</time>;
