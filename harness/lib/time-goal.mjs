// Whether a line says how long work may take. Such a goal makes an agent skip checks, so no instruction text has one, not
// even as advice. A program may be given a time: `CI must finish within 10 minutes`. So the question is whose time it is.
// English says it with the subject in front of the verb, Korean with a particle. Where nobody is named it is an order: a goal.
import { CODE } from './markdown.mjs';

const { raw } = String;
const either = (...patterns) => new RegExp(patterns.join('|'), 'giu');
const word = (list) => new RegExp(`^(?:${list})$`, 'iu');
/** [text before, match, text behind], for each place where a pattern matches. */
const around = (text, pattern) => Array.from(text.matchAll(pattern), ({ 0: found, index }) => [text.slice(0, index), found, text.slice(index + found.length)]);
const TIMEOUT = /time-?out|타임아웃/i;
/** Whatever runs, answers or expires without an agent. A name that is missing here only means that a line about it is taken for a goal. */
const PROGRAM = raw`(?:CI|UI|e2e|GitHub|Linear|Orca|npm|node|git|docker|process(?:es)?|quer(?:y|ies)|retr(?:y|ies)|polling|waiting|(?:${'API app backup benchmark boot bot browser build bundler? cache call check command compile compiler connection container cron daemon dashboard database deployment download emulator endpoint eval export fetch gate handshake heartbeat hook image import install installation interval job lease lint linter load lock lookup loop migration monitor page ping pipeline poll probe proxy queue refresh reload render request response restart rollback run runner sandbox screenshot script server service shell shutdown simulator slot snapshot socket start start-?up stream suite sync tab terminal test time-?out token transaction typecheck upload wait watcher webhook workflow'.split(' ').join('|')})s?)`;

// --- English ---------------------------------------------------------------------------------------------------------

const EN_TIME = raw`(?:(?:\d+|an?|half an?|one|two|three|four|five|ten|fifteen|twenty|thirty|forty(?:-five)?|sixty|ninety|a few|a couple of|a quarter(?: of an)?)[\s-]*(?:min(?:ute)?s?|h(?:ou)?rs?|(?-i:m|h))|(?:\d+|an?|one|two|a few|half a)[\s-]+(?:working[\s-]+)?(?:days?|weeks?)|the hour)\b`;
const LENGTH = raw`(?:about\s+)?(?:\d+\s*(?:-|~|to)\s*)?${EN_TIME}`;
const WITHIN = raw`(?:<=?|≤|\b(?:within|inside|below|under|(?<!\b(?:again|back) )in(?: under| less than| at most)?|less than|at most|max(?:imum)?(?: of)?|time limit(?: of| is)?:?|not? (?:more|longer|later) than))\s*`;
const PIECE = raw`(?:issues?|tasks?|tickets?|PRs?|fix(?:es)?|reviews?|stages?|cycles?|rounds?|findings?|specs?|bugs?|features?|work)`;
const GOAL = raw`(?:target|goal|budget|deadline|guide(?:line)?)`;
/** Words that only a goal has. */
const EN_GOAL = either(
  raw`\b(?:aim for|you have|time[ -]?box(?:ed)?(?: to| of| at)?:?|${GOAL}(?:[^.,;:\d]{0,40}?(?:\s(?:of|is)|:))?)\s+(?:${WITHIN})?${LENGTH}`, raw`\b${EN_TIME}(?:[\s-]+(?:${GOAL}|time[ -]?box)|\s(?:is|as)\s(?:\w+\s){0,2}${GOAL})\b`, raw`${WITHIN}${LENGTH}\sof\s(?:work|effort)\b`,
  raw`\b(?:if|when|unless) (?:you|we) [^,;:]{0,30}?\b(?:finish|complete|done|ready)\s(?:(?:it|this|all|with|the|your|${PIECE})\s){0,4}${WITHIN}${LENGTH}`,
  raw`(?<!\b(?:may|can|could|might|will) )\bspend\s+(?:up to\s+|only\s+|${WITHIN})?${LENGTH}`, raw`\b(?:allow|allot|allocate|reserve|use)\s+(?:up to\s+|only\s+|${WITHIN})?${LENGTH}(?=\s+(?:per|for|on|each)\b|\W*$)`, raw`\b${LENGTH}\s+(?:per|for each|for every)\s+(?:low\s+)?${PIECE}\b`,
);
const EN_LIMIT = either(raw`(?:${WITHIN}|\b)${LENGTH}[\s-]+(?:max(?:imum)?|limit|cap|or less|at most|(?:is|are|should be) (?:enough|plenty|ideal|best|the (?:limit|max(?:imum)?|cap)))\b`, WITHIN + LENGTH);
/** `take no longer than`, `not exceed`. */
const EN_OVER = either(raw`\b(?:(?:spend|take|need|use|work)(?:s|ing)?\s(?:[^,;:]{0,20}?\s)?(?:(?:more|longer) than|over)|(?:run|last)(?:s|ning|ing)? (?:for )?(?:(?:more|longer) than|over)|exceed(?:s|ing)?|go(?:es|ing)? (?:over|beyond|past))\s+${LENGTH}`, raw`\bfor (?:(?:more|longer) than|over)\s+${LENGTH}`, raw`\b(?:takes?|needs?) no (?:more|longer) than\s+${LENGTH}`);
/** `A low issue takes 15 minutes`. */
const EN_TAKE = either(raw`\b(?:takes?|needs?)\s+(?:(?:about|around|roughly|only|up to)\s+)?${LENGTH}`);
/** `Keep each stage under 15 minutes`. */
const EN_KEEP = either(raw`\b(?:keep|limit|hold|cap|time-?box)(?:s|ing)?\s+(?<what>[^,;:.]{1,60}?)\s(?:(?:to|at)\s+|${WITHIN})${LENGTH}`);
const EN_ENDS = /^(?:\s+(?:per|for|in total|total|overall|each|including|with)\b[^,;]*)?[^\p{L}\p{N}]*$/iu;

const DET = word('the|an?|each|every|all|any|both|this|that|these|those|your|our|its|their|one|no');
const PREP = word('of|in|on|for|from|with|without|at|by|under|behind|per|inside|after|before|during|against|via|including');
const MUST = word('must|should|shall|will|would|can|could|may|might|has|have|had|needs?|ought|is|are');
const HELP = word('to|be|been|was|were|gets?|got|not|never|always|usually|typically|often|also|only|still|then|now|just|supposed|expected');
const LEAD = word('-|and|but|or|so|then|also|now|just|please|always|finally|first|still|ideally|preferably|(?:do|does)(?:n[\'’]t)?|not|never');
const PART = word('parts?|shards?|hal(?:f|ves)|batch(?:es)?|most|rest|run');
const STAYS = word('wait(?:s|ing)?|polls?|sleeps?|retry|retries|pauses?|holds?|keeps?|asks?|lists?');
/** `Wait for X to`, `make sure that X`, `so that X`: X acts. `Your job is to`: you act. */
const TOLD = /^.*\b(?:(?:wait(?:s|ing)? for|expects?|asks?|tells?|lets?|makes?(?! (?:sure|to)\b)|allows?|forces?|requires?|wants?|configures?|make sure|ensures?|check that|verify that|so)\s+(?:that\s+)?(?!to\b)|(?:is|means?|remember|note|assume) that\s|(?:job|role|task|aim|goal|point|idea) is to\b)/i;
/** `A stage that runs the tests must`, `A low issue, tests included, is`: what stands between a subject and its verb. */
const INSERTED = [/\s(?:that|which|who)\s(?!(?:must|should|shall|has|have|needs?)\b)\S+\s[^,;:]*?(?=\s(?:must|should|shall|(?:has|have|needs?) to)\s)/gi, /,[^,]*\b(?:includ\w+|with|even|once)\b[^,]*,/gi];
const CONDITION = /\b(?:if|when|unless|until|once|that|which)\b[^,;:]*$/i;
const NOT = /(?:\b(?:not|never)|n['’]t)\b[^,;:]*$/i;
const BANNED = new RegExp(raw`\b(?:no|nothing|without)\b[^,;:]*$|${NOT.source}`, 'i');

/** Verbs of work in all forms: an order (`finish`), a statement (`finishes`), a state (`is finished`) or an act (`finishing`). */
const FORMS = new Map(['done', 'over', 'ready', 'written', 'spent'].map((state) => [state, 'state']));
/** Their orders and statements that are also nouns: `each fix`, `all reviews`. */
const NOUNS = new Set();
const addVerbs = (verbs, isNoun) => verbs.split(' ').forEach((verb) => {
  const stem = verb.replace(/(?<![aeo])y$/, 'i');
  const states = stem + (/(?:s|sh|ch|x|i)$/.test(stem) ? 'es' : 's');
  FORMS.set(verb, 'order').set(states, 'statement');
  for (const state of [`${stem}ed`, `${verb}d`, `${verb}${verb.at(-1)}ed`]) FORMS.set(state, 'state');
  for (const act of [`${verb}ing`, `${verb.slice(0, -1)}ing`, `${verb}${verb.at(-1)}ing`]) FORMS.set(act, 'act');
  if (isNoun) NOUNS.add(verb).add(states);
});
addVerbs('finish complete submit deliver implement resolve solve take stay write reach prepare reproduce decide verify spend respond investigate diagnose tackle refactor rework approve analyze');
addVerbs('merge ship deploy fix review close land address handle wrap fit report reply answer triage end open hand do make clear turn process draft rebase', true);
const OTHER_ORDER = word('run|skip|use|start|stop|split|cut|drop|restart|set|read|test|check|build|call|get|have|try|consider|go|keep|avoid|add|remove|cache|trim|limit|wait|install|push|pull|create|leave|batch|repeat|move|see|measure|plan|be|commit');

const PROGRAM_NAME = new RegExp(raw`(?:^|[-/.])${PROGRAM}$`, 'iu');
const PIECE_NAME = word(PIECE);
const WORKER = word(`you|we|they|it|(?:worker|agent|reviewer|author|implementer|orchestrator|coordinator|owner|developer|engineer|change)s?|${PIECE}`);
const wordsOf = (text) => text.match(/[\p{L}\p{N}'./&-]*[\p{L}\p{N}&]/gu) ?? [];
const lastClause = (text) => text.split(/[,;:(]/).at(-1);
/** `Finish the`, `then run the tests and`, but not `check runs must`. */
const isOrder = (words) => { const first = (words.find((one) => !LEAD.test(one)) ?? '').toLowerCase(); return (FORMS.get(first) === 'order' || OTHER_ORDER.test(first)) && !words.some((one) => MUST.test(one)); };

/** Whether these words, up to their verb, name programs and nothing else: `The gate and its tests must`. */
function areProgram(all) {
  let words = all.slice(Math.max(0, all.findIndex((one) => !LEAD.test(one))));
  if (PREP.test(words[0])) words = words.slice(words.findIndex((one, i) => i > 1 && DET.test(one)) + 1 || words.length); // `On CI the tests must`
  if (/ing$/i.test(words[0]) && !FORMS.has(words[0].toLowerCase()) && words.length > 1) words = words.slice(1); // `Running the suite must`
  const names = [[]];
  for (const one of words) {
    if (/^(?:and|or|plus|&)$/i.test(one)) names.push([]);
    else if (one === 'of' && PART.test(names.at(-1).at(-1))) names.splice(-1, 1, []); // `each shard of the suite`
    else if (PREP.test(one) || MUST.test(one) || HELP.test(one)) break;
    else if (!DET.test(one)) names.at(-1).push(one);
    else if (names.at(-1).length > 0) { names.at(-1).pop(); break; } // `the worker runs the tests`: its last word was a verb
  }
  const heads = names.filter((name) => name.length > 0).map((name) => {
    const at = name.findIndex((one) => WORKER.test(one));
    // `workers run tests and`, `the worker runs tests and`: a verb follows its subject. But `the PR checks` is one name.
    if (at >= 0 && at < name.length - 2 && name.slice(at, at + 2).some((one) => /[^sui]s$/i.test(one))) return name[at];
    return name.filter((one, i) => i === 0 || !/^(?:itself|alone|time|steps?|parts?|files?|matrix|\w+ly)$/i.test(one)).at(-1);
  });
  return heads.length > 0 && heads.every((head) => PROGRAM_NAME.test(head));
}

/** Whether a clause orders work or says that work gets done. `ends`: nothing follows it. */
function saysWork(clause, ends) {
  const words = wordsOf(clause.replace(TOLD, '').replace(/\btakes? (?:effect|place|over)\b/gi, ''));
  for (let i = words.length - 1; i >= 0; i -= 1) {
    const [verb, before] = [words[i].toLowerCase(), words.slice(0, i)];
    const form = FORMS.get(verb);
    if (!form) continue;
    const [first, last] = [before.at(-2) ?? '', before.at(-1) ?? ''];
    const has = (list) => before.some((one) => list.test(one));
    // `each fix`, `the code review`, `finish all reviews`, `the dialog closes`
    if (NOUNS.has(verb) && (DET.test(last) || (form === 'statement' ? !has(WORKER) : DET.test(first) && ![/s$/i, MUST, HELP, WORKER].some((list) => list.test(last))))) continue;
    if (form === 'state' && !ends && before.some((one) => !LEAD.test(one)) && !has(/^(?:is|are|was|were|be|been|gets?|has|have)$/i)) continue; // `issues closed within`
    if ((has(/^(?:can|could|might|was|were)$/i) && !has(/^you$/i)) || (has(/^(?:usually|typically|often|normally|generally)$/i) && !has(WORKER))) return false; // no order, but a description
    if (form === 'state' && words[i + 1] === 'by' && areProgram(words.slice(i + 2))) return false; // `is merged by the bot`
    if (form !== 'statement' && isOrder(before)) return true;
    if (/^(?:they|it|each|parts?|half)$/i.test(before.find((one) => !DET.test(one)) ?? '') && wordsOf(TOLD.exec(clause)?.[0] ?? '').some((one) => PROGRAM_NAME.test(one))) return false; // `split the suite so each part`
    return !areProgram(before);
  }
  // Another verb, but a piece of work: `Knock out each issue`.
  return words.some((one) => PIECE_NAME.test(one)) && !words.slice(isOrder(words) ? 1 : 0).some((one) => PROGRAM_NAME.test(one)) && !wordsOf(clause).some((one) => STAYS.test(one)) && !/(?:ed|en)$/i.test(words.at(-1));
}

/** `A low issue`, but not `The issue list` and not `A fix can`. */
function isWork(subject) {
  const words = wordsOf(lastClause(subject).replace(TOLD, ''));
  return PIECE_NAME.test(words.findLast((one) => !MUST.test(one) && !HELP.test(one))) && !words.some((one) => PROGRAM_NAME.test(one) || /^(?:can|could|may|might)$/i.test(one));
}

function englishGoal(sentence) {
  const isFree = (before) => !CONDITION.test(before.replace(TOLD, '')) && !NOT.test(before);
  const forProgram = (after) => areProgram(wordsOf(/^\s+(?:for|per|on|to)\s+(.*)/i.exec(after)?.[1] ?? ''));
  const stays = (before) => wordsOf(lastClause(before)).some((one) => STAYS.test(one));
  if (around(sentence, EN_GOAL).some(([before, found, after]) => isFree(before) && !TIMEOUT.test(lastClause(before) + found) && !stays(before) && !forProgram(after))) return true;
  if (around(sentence, EN_OVER).some(([before, found]) => {
    const words = wordsOf(lastClause(before).replace(TOLD, ''));
    return (BANNED.test(before) || /^(?:take|need)s? no /i.test(found)) && !CONDITION.test(before) && !areProgram(words) && !(/^for /i.test(found) && (stays(before) || words.some((one) => PROGRAM_NAME.test(one))));
  })) return true;
  if (around(sentence, EN_TAKE).some(([before]) => isFree(before) && isWork(before))) return true;
  if ([...sentence.matchAll(EN_KEEP)].some(({ index, groups: { what } }) => isFree(sentence.slice(0, index)) && !/\bfor$/i.test(what) && !areProgram(wordsOf(what)))) return true;
  return around(sentence, EN_LIMIT).some(([before, , after]) => {
    if (!isFree(before) || /^\s+of (?:each other|one another)\b/i.test(after)) return false;
    const clause = lastClause(before).split('|').at(-1);
    const ends = EN_ENDS.test(after.replace(/\([^()]*\)/g, ''));
    if (!wordsOf(clause).every((one) => LEAD.test(one) || /^(?:in|an?|there|is)$/i.test(one))) return saysWork(clause, ends);
    // Nothing stands before the limit in its clause: the clause before says more, or a heading, or the order comes later.
    const above = before.slice(0, before.length - clause.length);
    if (/[,;]$/.test(above)) return /\bincluded,$/i.test(above) || saysWork(lastClause(above.slice(0, -1)), true);
    if (ends) return !areProgram(wordsOf((before.split(/[:|(]/).filter((part) => /\w/.test(part)).at(-1) ?? '').split(/[,;]/)[0])) && !forProgram(after);
    return after.split(/[,;:]/).some((main) => !NOT.test(main) && !CONDITION.test(main) && saysWork(main, false));
  });
}

// --- Korean ----------------------------------------------------------------------------------------------------------

const KO_TIME = raw`(?:(?:\d+|한|두|세|네|몇|다섯|열|십|십오|이십|삼십)\s*(?:분|시간)(?:\s*반)?|\d+\s*(?:일|(?:min|(?-i:m|h))\b)|반나절|하루|이틀|사흘|일주일|당일|오늘)(?:\s*정도)?`;
const KO_LENGTH = raw`(?:\d+\s*[-~]\s*)?${KO_TIME}`;
const KO_PIECE = raw`(?:작업|이슈|티켓|(?<![\p{L}\p{N}])PR|리뷰|스펙|구현|수정|지적|결함|버그|기능|단계|라운드)`;
/** Words that only a goal has. */
const KO_GOAL = either(raw`${KO_PIECE}(?:당|마다|\s?하나에|\s*시간)\s*[은는이:]?\s*${KO_LENGTH}\s*$`, raw`(?:목표|마감|가이드(?:라인)?)\s*(?:시간)?\s*(?:[은는이가]|:)?\s*(?:[^.,;\d]{0,12}(?:포함|까지)\s*)?${KO_LENGTH}(?!마다)|${KO_TIME}[^.]{0,20}(?:목표|가이드(?:라인)?)(?:로|다|이다|[을를]\s*(?:지|맞|따)|\W*$)|${KO_TIME}\s*(?:컷|타임 ?박스)`);
/** `15분을 넘기지 않는다`, `15분까지만`, `15분이면 된다`. */
const KO_OVER = either(
  raw`${KO_TIME}\s*(?:까지만|(?:만|까지|씩)\s*(?:쓰|쓴|하|한|주|준)|을\s*(?:쓰|쓴|들이|들인)|이?면\s*(?:충분|끝|된|돼|족)|(?:미만|이하|이내|안)(?:으?로\s*(?:한|하|해|유지)|이?어야|여야))`,
  raw`${KO_TIME}[을를]?\s*(?:넘(?:기|으|겨|어)?(?:(?:면|서는?|선)\s*안|지\s*(?:않(?![는은] )|말|마|못))|(?:넘게|이상|보다\s*(?:오래|더|많이|길게))\s*(?:쓰|걸리|들이|끌|붙잡|매달리)(?:면\s*안|지\s*(?:않(?![는은] )|말|마))|초과\s*(?:금지|불가|하지))`,
);
/** `low 작업은 15분 걸린다`. */
const KO_TAKE = either(raw`${KO_TIME}\s*(?:쯤|가량|안팎)?(?:이|으로)?\s*걸(?:린다|립니다|려야|리는\s*(?:것|게))`);
const KO_LIMIT = either(raw`(?:최대|늦어도|<=?|≤|(?:제한 ?시간|시간 ?제한|한도|상한)(?:[은는이가]|:)?)\s*${KO_LENGTH}`, raw`${KO_TIME}\s*(?:안(?:에(?:는|만)?|으로|쪽(?:에|으로)?|팎(?:에|으로)?)?(?![가-힣])|이내(?:에는?|로|[은는이가을를])?(?![가-힣])|이내(?=다|[^가-힣]*$)|내외?(?:로|에)?(?![가-힣])|만에|한도|미만|이하)`);
const KO_ENDS = /^(?:이?다|입니다|임)?[^\p{L}\p{N}]*$/u;
const PAST = /(?:지난|최근|직전)\s*$/;

const DENIED = raw`(?!하?지\s*(?:않|말|마))`;
const BY_ITSELF = raw`(?!\s?(?:되|된|돼|됨|됩))`;
/** Somebody finishes: `끝낸다`, but not `끝난다`, and not `끝내지 않는다`. */
const KO_FINISH = new RegExp(raw`(?:끝(?:내|낸|낼|냄|냅|냈)|마(?:치|친|칠|쳐|쳤)|(?:마무리|완료)${BY_ITSELF})${DENIED}`, 'iu');
const KO_ACT = new RegExp(raw`(?:(?:머지|merge|배포|제출|처리|해결|구현|수정|작성|재현|판정|분석|검토|반영|(?<!다시 )확인)${BY_ITSELF}|고(?:치|친|쳐)|닫(?:는다|기|아)|찾(?:는다|아|기)|답(?:한|하|변)|(?:PR|리뷰|스펙|보고서?|결론|결과|의견|초안)(?:(?:[을를]|까지)\s*(?:연|열|올|내|낸|보내|보낸|쓰|쓴)|\s*(?:열기|올리|보내)))${DENIED}|^\s*(?:한다|하라|해라|합니다|할 것|권장|추천|원칙|기준|유지|지[키킨]|좋|바람직|충분)`, 'iu');
/** It gets finished, as what the sentence states and not as a condition or a feature. */
const KO_DONE = new RegExp(raw`(?:끝나|(?:완료|마무리|머지|merge|배포|제출|처리|해결|구현|수정|반영)\s?(?:되어|되|돼))(?:야|게|도록|면\s*(?:된|좋|충)|는\s*(?:것|게|편))|끝(?:난다|납니다|남)|(?:완료|마무리|머지|merge|배포|제출|처리|해결|구현|수정|반영)\s?(?:된다|됩니다|됨)`, 'iu');

const KO_PROGRAM = raw`(?:(?<![\p{L}\p{N}])${PROGRAM}|타임아웃|대기|기다|호출|명령어?|검사|체크|실행|시험|테스트|게이트|서버|빌드|컴파일|번들|린트|린터|캐시|토큰|주기|간격|프로세스|스크립트|요청|응답|재시도|스위트|파이프라인|설치|배치|종료|재시작|새로고침|렌더링|로딩|브라우저|화면|대시보드|슬롯|잠금|컨테이너|이미지|에뮬레이터|시뮬레이터|스냅샷|스크린샷|다운로드|업로드|훅|봇|크론|연결)`;
const KO_WORK = raw`(?:${KO_PIECE}|사이클|워커|에이전트|리뷰어|변경|과제|태스크|할 일|low|medium|high)`;
/** `서버는`, `CI가`, `검사 하나는`, but not `CI가 초록이면` and not `테스트가 있는 작업을`. */
const ACTOR = either(raw`(?:(?<program>${KO_PROGRAM})|${KO_WORK})(?:들)?(?:\s?(?:하나|전체|자체|시간|전부|모두|수명))*(?:[은는]|마다|별로|[이가](?![^,;]*면\s)(?!\s+\S*(?:는|은|한|된|던|할|될)\s))(?![가-힣])`);
const NAMED = either(raw`(?<program>${KO_PROGRAM})|${KO_WORK}|포함|(?<!때)까지|합쳐|합해|비롯|더해`);
/** `구현과 테스트가`, `구현, 리뷰, 테스트는`: not the program alone. */
const TOGETHER = new RegExp(raw`${KO_WORK}(?:과|와|및|하고|랑|,|\/|\+|\s)+$`, 'iu');
/** What `는` and `가` still reach: not over `하고`, `하되`, `해도`, `한 뒤` or a comma. */
const ENDING = raw`(?<!시작하)고\s|(?:되|며|면서)\s|(?:아|어|여|려|해|와|워|라)도\s|(?:뒤|후|다음|때)(?:에)?\s`;
const [CLAUSE, PHRASE] = [new RegExp(ENDING), new RegExp(raw`[,;]\s|${ENDING}`)];
const reached = (text, ends = PHRASE) => text.length - text.split(ends).at(-1).length;
/** Whether the last one named in a part of the text is a program. */
function isProgram(text, names, from = 0) {
  const last = [...text.slice(from).matchAll(names)].at(-1);
  return Boolean(last?.groups.program) && !TOGETHER.test(text.slice(0, from + last.index));
}

/** Checks do not finish on their own as a server does. */
const ACTIVITY = /(?:검사|체크|시험|테스트|게이트|린트)(?:들)?[은는]\s/;
const KO_OBJECT = new RegExp(raw`${KO_PIECE}(?:들)?(?:[은는을를]|마다|에는?)(?![가-힣])`, 'iu');
const KO_NO_ACT = /되|된|돼|됨|됩|지(?:워|며|면|고)|진다|열린|닫힌|바뀌|바뀐|보인|나타|사라|만료|생기|생긴|오면|온다|달린|달리|없|있|않|못/;

function koreanGoal(sentence) {
  if (around(sentence, KO_GOAL).some(([before]) => !TIMEOUT.test(before))) return true;
  const isActor = (before) => isProgram(before, ACTOR, reached(before));
  if (around(sentence, KO_OVER).some(([before]) => !isActor(before))) return true;
  if (around(sentence, KO_TAKE).some(([before]) => { const last = [...before.slice(reached(before)).matchAll(ACTOR)].at(-1); return last && !last.groups.program; })) return true;
  return around(sentence, KO_LIMIT).some(([before, , after]) => {
    if (PAST.test(before)) return false;
    if (KO_ENDS.test(after.replace(/\([^()]*\)/g, ''))) return !isProgram(before, NAMED, reached(before, CLAUSE));
    const rest = after.split(/[,;]/)[0];
    const main = rest.split(/면(?=\s)/)[0];
    const acts = isActor(before) || isProgram(main, ACTOR);
    if (/지\s*못|못\s/.test(main) && isProgram(before + main, NAMED)) return false; // `명령을 5분 안에 처리하지 못하면`
    // `검사는 15분 안에 끝낸다`: somebody finishes the checks. `서버는 5분 안에 종료를 끝낸다`: the server does it.
    if (KO_FINISH.test(main)) return !acts || (ACTIVITY.test(before) && !/[을를이가]\s/.test(before + main));
    if (KO_ACT.test(main)) return !acts;
    if (KO_DONE.test(rest)) return !acts && !isProgram(before, NAMED, reached(before));
    // Another verb, but a piece of work: `이슈를 15분 안에 해치운다`.
    return (KO_OBJECT.test(before.slice(reached(before))) || KO_OBJECT.test(/^\s*\S+/.exec(main)?.[0] ?? '')) && !acts && !KO_NO_ACT.test(main);
  });
}

// --- Both ------------------------------------------------------------------------------------------------------------

/** A ban on time goals with the examples it names: `no time goal such as ...`, `... 같은 시간 목표는 쓰지 않는다`. What stands behind it counts again. */
const BANS = either(
  raw`(?:\b(?:no|never|not|without)|n['’]t)\b[^.,;:]*?\btime[ -](?:goal|target|limit|budget)s?\b(?:\s*(?:\(|,?\s*(?:such as|like|e\.g\.|for example|for instance))(?:(?!\b(?:but|just|instead|however|yet|still)\b)[^;])*)?`,
  raw`\btime[ -](?:goal|target)s?\b[^.;]*?\b(?:(?:is|are) (?:not|never|banned|forbidden)|have no place)\b`,
  raw`(?:^.*(?:같은|처럼|등의?|식의|라는)\s+)?시간 ?(?:목표|제한)(?:\([^)]*\))?[을를은는이가도]?\s*(?:[^\s,.\d]+\s+){0,3}?(?:(?:넣|쓰|두|적|정하|세우|주|만들|잡)지\s*(?:않|말|마)|금지|없)[가-힣]*(?:\s*\(?\s*예(?:를 들어|컨대)?\s*[:,][^)]*)?`,
);
const TOOL = /^(?:-|(?:node|npm|npx|bun|bunx|git|gh|orca|sh|bash|curl|[\w-]+-(?:lock|ctl|check))\b)|\.(?:sh|m?[jt]s|py)\b/;
/** A line without what it only quotes: `"10분 안에 끝낸다"는 쓰지 않는다`. A code span of one or two words is no quotation, and a command is a program. */
const unquoted = (line) => line.replace(CODE, (all, ticks, code) => (TOOL.test(code) ? 'command' : /^\S+(?: \S+)?$/.test(code) ? code : 'X')).replace(/\*/g, '')
  .replace(/"[^"]*"|“[^”]*”|‘[^’]*’|(?<![\p{L}\p{N}])'[^']+'(?![a-z])/gu, 'X');

/** These are the usual wordings, so a new one may still pass. */
export const isTimeGoal = (line) => unquoted(line).split(/(?<=[.!?])(?<!\b(?:e\.g|i\.e|etc|vs)\.)\s+/)
  .map((sentence) => INSERTED.reduce((all, one) => all.replace(one, ''), sentence.replace(BANS, ','))).some((sentence) => englishGoal(sentence) || koreanGoal(sentence));
