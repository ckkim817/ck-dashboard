import { open } from '../state/open.ts';
declare const root: HTMLElement; // expect: no-restricted-syntax
declare const text: string; // expect: no-restricted-syntax
root.innerHTML = text; // A1 plain expect: no-restricted-properties
root['innerHTML'] = text; // A2 computed, constant expect: @typescript-eslint/dot-notation, no-restricted-properties, no-restricted-syntax
root['inner' + 'HTML'] = text; // A3 computed, joined expect: no-restricted-syntax, no-restricted-syntax, typescript/TS7053
Object.assign(root, { innerHTML: text }); // A4 through assign expect: no-restricted-properties, no-restricted-syntax
const { insertAdjacentHTML: put } = root; put.call(root, 'beforeend', text); // A5 destructured expect: @typescript-eslint/no-deprecated, no-restricted-properties
document.createRange().createContextualFragment(text); // A6 other sink expect: no-restricted-properties
new DOMParser().parseFromString(text, 'text/html'); // A7 other sink expect: no-restricted-properties
root.setAttribute('style', 'color: red'); // A8 blocked by the CSP without an error expect: no-restricted-syntax
root.setAttribute('onclick', text); // A9 inline handler expect: no-restricted-syntax
const wild = root as any; // A10 any expect: @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-type-assertion
const sure = root.firstChild!; // A11 non-null expect: @typescript-eslint/no-non-null-assertion
const twice = root as unknown as string; // A12 double cast expect: @typescript-eslint/no-unsafe-type-assertion
// @ts-ignore A13 silenced expect: @typescript-eslint/ban-ts-comment, bun/no-restricted-text
const late = open(5);
export const title = '진행 중 %00B7% 3건 %2014% 완료'; // A14 forbidden punctuation expect: bun/no-restricted-text, bun/no-restricted-text
export const label = '이슈를 저장했다'; // A15 plain form instead of polite expect: bun/no-restricted-text
void [wild, sure, twice, late];
