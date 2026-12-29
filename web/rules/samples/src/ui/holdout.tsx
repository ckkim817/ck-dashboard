// Written after both rule sets were fixed. None of the rules was made for these lines.
import { createElement } from 'react'; // expect: @typescript-eslint/no-restricted-imports
declare const root: HTMLElement; declare const html: string; // expect: no-restricted-syntax, no-restricted-syntax
Reflect.set(root, 'innerHTML', html); // H1 through Reflect expect: no-restricted-globals, no-restricted-syntax
const name = 'innerHTML'; root[name] = html; // H2 name in a constant expect: no-restricted-syntax
root[`innerHTML`] = html; // H3 name as a template expect: @typescript-eslint/dot-notation, no-restricted-properties, no-restricted-syntax, no-restricted-syntax
root.setAttributeNS(null, 'style', html); // H4 other setter expect: no-restricted-properties
document.write(html); // H5 old sink expect: @typescript-eslint/no-deprecated, no-restricted-properties
const spread = { dangerouslySetInnerHTML: { __html: html } }; // H6 spread later expect: no-restricted-syntax
export const Spread = () => <div {...spread} />;
export const Made = () => createElement('div', { dangerouslySetInnerHTML: { __html: html } }); // H7 without JSX expect: no-restricted-syntax
const attr = document.createAttribute('style'); // H8 attribute node expect: no-restricted-properties
attr.value = html; root.setAttributeNode(attr); // expect: no-restricted-properties
setTimeout('alert(1)', 0); // H9 text as code expect: @typescript-eslint/no-deprecated, @typescript-eslint/no-implied-eval
(0, eval)(html); // H10 indirect eval expect: no-eval
Element.prototype.setHTMLUnsafe.call(root, html); // H11 through the prototype expect: @typescript-eslint/no-deprecated, no-restricted-properties, no-restricted-properties
const key = 'onclick'; root.setAttribute(key, html); // H12 handler name in a constant expect: no-restricted-syntax
export const Link = () => <a href={`javascript:${html}`}>x</a>; // H13 script URL expect: no-restricted-syntax
root.style.setProperty('color', `var(--${html})`); // legal: the CSP allows it
