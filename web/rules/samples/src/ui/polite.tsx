// Texts for people end politely. A noun is no sentence.
export const p1 = '이슈를 저장했다'; // expect: bun/no-restricted-text
export const p2 = '저장이 됐다'; // expect: bun/no-restricted-text
export const p3 = '새로 만들었다.'; // expect: bun/no-restricted-text
export const p4 = '값을 받았다!'; // expect: bun/no-restricted-text
export const p5 = '빈 값이었다가 오류였다'; // expect: bun/no-restricted-text
export const p6 = '이슈를 저장한다'; // expect: bun/no-restricted-text
export const p7 = '곧 저장된다'; // expect: bun/no-restricted-text
export const p8 = '다시 읽는다'; // expect: bun/no-restricted-text
export const p9 = '이슈가 있다'; // expect: bun/no-restricted-text
export const p10 = '이슈가 없다'; // expect: bun/no-restricted-text
export const p11 = '막힌 이슈이다'; // expect: bun/no-restricted-text
export const p12 = '연결하다'; // expect: bun/no-restricted-text
export const p13 = '좋은 회사이다'; // expect: bun/no-restricted-text
export const p14 = `이슈 ${1}건을 저장했다`; // expect: bun/no-restricted-text
export const P15 = () => <p>저장했다</p>; // expect: bun/no-restricted-text
export const legal = ['사이다', '김치와 사이다', '라이다', '아니다', '바다', '저장했습니다. 다시 읽습니다.', '다시 눌러 주세요.'];
