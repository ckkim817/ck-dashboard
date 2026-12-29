declare const fetch: (path: string) => Promise<unknown>; // expect: no-restricted-syntax
export const d1 = () => fetch('/api');
declare let history: { back(): void }; // expect: @typescript-eslint/method-signature-style, no-restricted-syntax
export const d2 = () => { history.back(); };
