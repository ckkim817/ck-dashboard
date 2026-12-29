// Korean particles and number words. Which particle fits depends on the last sound of the word before it.

const RIEUL = 8;
const ANY = 1;

/** The final consonant of the last sound: 0 for none, 8 for ㄹ, another number otherwise. Reads Hangul, digits and Latin. */
function batchim(text) {
  const word = text.replace(/[\s)\]}"'.,/:]+$/, '');
  const last = word.at(-1) ?? '';
  const syllable = last.charCodeAt(0) - 0xac00;
  if (syllable >= 0 && syllable < 11172) return syllable % 28;
  if (/[178]/.test(last)) return RIEUL; // 일, 칠, 팔
  if (/[036]/.test(last)) return ANY; // 영, 삼, 육
  if (/\d/.test(last)) return 0;
  const latin = /[A-Za-z]+$/.exec(word)?.[0] ?? '';
  if (latin === latin.toUpperCase()) { // read letter by letter: 엘, 엠, 엔, 아르
    if (/[LR]/.test(last)) return RIEUL;
    return /[MN]/.test(last) ? ANY : 0;
  }
  if (/l$/.test(latin)) return RIEUL;
  return /(m|n|ng|[aeiou][bkpt]|ck)$/.test(latin) ? ANY : 0;
}

const PAIRS = { 은: '는', 이: '가', 을: '를', 과: '와' };

/** josa.이('화면') is '이', josa.이('검토') is '가'. */
export const josa = Object.fromEntries(Object.entries(PAIRS)
  .map(([closed, open]) => [closed, (text) => (batchim(text) ? closed : open)]));

const ONES = ['영', '하나', '둘', '셋', '넷', '다섯', '여섯', '일곱', '여덟', '아홉'];
const TENS = ['', '열', '스물', '서른', '마흔', '쉰', '예순', '일흔', '여든', '아흔'];
const SHORT = [[/하나$/, '한'], [/둘$/, '두'], [/셋$/, '세'], [/넷$/, '네'], [/스물$/, '스무']];

/** 하나, 열둘, 아흔아홉. From a hundred on, digits. */
export function count(n) {
  if (n >= 100) return String(n);
  if (n < 10) return ONES[n];
  return TENS[Math.floor(n / 10)] + (n % 10 ? ONES[n % 10] : '');
}

/** The same before a noun: 한 가지, 열두 가지, 스무 가지. */
export const countOf = (n) => SHORT.reduce((word, [end, short]) => word.replace(end, short), count(n));
