// HTTP, clock, timers and history come in as arguments.
export const t1 = () => Date.now(); // expect: no-restricted-syntax, no-restricted-globals
export const t2 = (run: () => void) => { setTimeout(run, 1); }; // expect: no-restricted-globals
export const t3 = () => document.hidden; // expect: no-restricted-globals
export const t4 = () => fetch('/api'); // expect: no-restricted-globals
export const t5 = () => new Intl.DateTimeFormat('ko').format(undefined); // expect: no-restricted-globals
export const legal = (ports: { readonly fetch: (path: string) => Promise<number> }) => ports.fetch('/api');
