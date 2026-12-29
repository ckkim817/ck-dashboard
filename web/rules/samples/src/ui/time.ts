// The only file that makes text of a time. The time and the zone are arguments, and it asks the machine nothing.
export const legal = (at: string, zone: string): string => new Intl.DateTimeFormat('ko', { timeZone: zone, hour: '2-digit' }).format(new Date(at));
export const legal2 = (at: string, zone: string): number => Date.parse(at) + Intl.DateTimeFormat('ko', { timeZone: zone }).formatToParts(0).length;
export const legal3 = (at: string, zone: string): string => new Date(at).toLocaleString('ko', { timeZone: zone });
export const legal4 = (at: string, zone: string): string => new Date(at).toLocaleDateString('ko', { timeZone: zone }) + new Date(at).toLocaleTimeString('ko', { timeZone: zone });
export const legal5 = (at: number): readonly unknown[] => [new Date(at).getTime(), new Date(at).getUTCDay(), new Date(at).toISOString(), Date.UTC(2026, 11, 27)];
export const legal6 = (format: Intl.DateTimeFormat, n: number): string => format.format(n) + n.toLocaleString('ko');
export const t1 = (): number => Date.now(); // expect: no-restricted-syntax
export const t2 = (): string => new Date().toISOString() + new Date(2026, 11, 27).toISOString(); // expect: no-restricted-syntax, no-restricted-syntax
export const t3 = (): string => Date(); // expect: no-restricted-syntax
export const t4 = (at: number): string => new Date(at).toString() + new Date(at).getHours(); // expect: no-restricted-syntax, no-restricted-syntax
export const t5 = (at: number): string => String(new Date(at)); // expect: no-restricted-syntax
export const t6 = (d: Date): number => d.getTime(); // expect: no-restricted-syntax
const D = Date; // expect: no-restricted-syntax
const { NumberFormat } = Intl; // expect: no-restricted-syntax
const Format = Intl.DateTimeFormat; // expect: no-restricted-syntax
export const t7 = (at: number): readonly unknown[] => [new D(at), new NumberFormat(), new Format('ko')]; // expect: @typescript-eslint/no-deprecated
export const t8 = (at: number): string => new Intl.DateTimeFormat('ko').format(at); // expect: @typescript-eslint/no-deprecated
export const t9 = (at: number, zone?: string): string => new Intl.DateTimeFormat('ko', { timeZone: zone }).format(at); // expect: @typescript-eslint/no-deprecated
export const t10 = (at: number): string => Intl.DateTimeFormat('ko', { hour: '2-digit' }).format(at); // expect: @typescript-eslint/no-deprecated
export const t11 = (zone: string): string => new Intl.DateTimeFormat(undefined, { timeZone: zone }).format(0); // expect: no-restricted-syntax, @typescript-eslint/no-deprecated
export const t12 = (a: string, b: string): string => new Intl.RelativeTimeFormat().format(Intl.Collator().compare(a, b), 'day'); // expect: no-restricted-syntax, no-restricted-syntax
export const t13 = (format: Intl.DateTimeFormat): string => format.format(undefined); // expect: @typescript-eslint/no-deprecated
export const t14 = (format: Intl.DateTimeFormat): number => format.formatToParts(undefined).length; // expect: @typescript-eslint/no-deprecated
export const t15 = (at: number): string => new Date(at).toLocaleString('ko'); // expect: @typescript-eslint/no-deprecated
export const t16 = (at: number): string => new Date(at).toLocaleDateString('ko'); // expect: @typescript-eslint/no-deprecated
export const t17 = (at: number): string => new Date(at).toLocaleTimeString('ko', { timeZone: undefined }); // expect: @typescript-eslint/no-deprecated
export const t18 = () => [window, globalThis, fetch, localStorage, setInterval]; // expect: @typescript-eslint/no-deprecated, no-restricted-globals, no-restricted-globals, no-restricted-globals, no-restricted-globals, no-restricted-globals
