const css = 'a { color: red }'; const status = Math.random() > 0.5 ? 'done' : 'todo'; // expect: no-restricted-properties
export const M1 = () => <style>{css}</style>; // M1 style element expect: no-restricted-syntax
export const M2 = () => <script src="/x.js" />; // M2 script element expect: no-restricted-syntax
export const M3 = () => <b className={`badge-${status}`}>x</b>; // M3 class from a template expect: no-restricted-syntax
export const M4 = () => <b className={'badge-' + status}>x</b>; // M4 class from two parts expect: no-restricted-syntax
export const M5 = () => <iframe srcDoc={css} title="x" />; // M5 HTML in a frame expect: no-restricted-syntax, no-restricted-syntax, react/iframe-missing-sandbox
export const M6 = () => { const code = new Function('return 1'); return <b>{String(code)}</b>; }; // M6 code from text expect: @typescript-eslint/no-implied-eval, no-new-func, no-restricted-globals
const Box = 'div';
export const M7 = () => <Box dangerouslySetInnerHTML={{ __html: css }} />; // M7 HTML through a tag in a variable expect: react/no-danger
