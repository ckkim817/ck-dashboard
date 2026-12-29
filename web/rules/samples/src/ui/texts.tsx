// %2014% T1 dash in a comment expect: bun/no-restricted-text
export const t2 = 'one %2014% two'; // T2 dash in a string expect: bun/no-restricted-text
export const t3 = (n: number) => `one %00B7% ${n}`; // T3 dot in a template expect: bun/no-restricted-text
export const T4 = () => <p>one %00B7% two</p>; // T4 dot in JSX text expect: bun/no-restricted-text
export const T5 = () => <p title="one %2014% two">x</p>; // T5 dash in an attribute expect: bun/no-restricted-text
export const T6 = () => <p>이슈를 저장했다</p>; // T6 plain form in JSX text expect: bun/no-restricted-text
export const t7 = '저장했습니다. 다시 읽었습니다.'; // OK polite text
export const t8 = '이슈를 저장\u2014완료'; // T8 dash as an escape expect: bun/no-restricted-text
