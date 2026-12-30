// Does the page know when it is broken, and when nobody can read it? Every fault below is put into a copy of the page, one at a time. Then html[data-faults] is 1 or more, or html[data-ready] is missing, or build.mjs refuses the page.
//   slot-lock --pool browser -- node web/e2e/faults.mjs [--verbose]
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { build, each, edit, folder, isLocked, openPage, serve, tell, test, tryBuild } from './open.mjs';

const WEB = path.join(import.meta.dirname, '..');
const APP = 'src/ui/App.tsx';
/** The page that can crash, and that draws something else when it is told to. */
const PLANTED = [
  [
    APP,
    "import { WriteStatus } from './write-status.tsx';\n",
    "import { WriteStatus } from './write-status.tsx';\nimport { instead, Planted } from '../plants.tsx';\n",
  ],
  [
    APP,
    'export function App({ state, send, zone }: Props): ReactElement {\n',
    'export function App({ state, send, zone }: Props): ReactElement {\n  const only = instead(state.place.at);\n  if (only !== null) return only;\n',
  ],
  [
    APP,
    '        <CreateDialog state={state} send={send} />\n',
    '        <CreateDialog state={state} send={send} />\n        <Planted />\n',
  ],
];
const PLANTS = { 'src/plants.tsx': readFileSync(path.join(import.meta.dirname, 'plants.tsx'), 'utf8') };
/** Words that no fault may keep. */
const PRIVATE = /비밀|acme|연봉|%/i;

// ---- what goes wrong while the page runs ----
/** What React runs into, by the name in plants.tsx, and what the page writes down. */
const CRASHES = {
  'inside of an error boundary': 'error TypeError',
  'without an error boundary': 'error TypeError',
  'in an effect': 'error RangeError',
  'that React recovers from': 'error Error',
  'when a button is pressed': 'error SyntaxError',
};
/** Runs in the page before everything else. `ckPlants` is what can go wrong in a script, by name. */
const plants = () => {
  const SECRET = '비밀 제목';
  const add = (name, change, parent = document.body) => {
    const element = document.createElement(name);
    change(element);
    parent.append(element);
    return element;
  };
  const bad = () =>
    Object.defineProperty({}, 'name', {
      get() {
        throw bad();
      },
    });
  const badError = () =>
    Object.defineProperty(new Error('x'), 'name', {
      get() {
        throw new Error('y');
      },
    });
  const reject = (value) => void Promise.reject(value);
  const style = (rules) => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(rules);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    void document.body.offsetWidth;
  };
  globalThis.ckPlants = {
    // thrown
    'an uncaught error': () => {
      throw new Error(SECRET);
    },
    'a missed rejection': () => reject(new Error(SECRET)),
    'a rejection with a text': () => reject(SECRET),
    'a rejection with nothing': () => reject(),
    'an uncaught object whose name throws': () => {
      throw bad();
    },
    'a rejection whose name throws': () => reject(bad()),
    'an uncaught Error whose name throws': () => {
      throw badError();
    },
    'a rejection with a Proxy that throws': () => {
      const fail = () => {
        throw new Error('x');
      };
      reject(new Proxy({}, { get: fail, getPrototypeOf: fail }));
    },
    'an error that is named like a text of a person': () => {
      throw Object.assign(new Error('x'), { name: SECRET });
    },
    // said by the browser
    'ResizeObserver loop': () => {
      const box = add('div', (element) => (element.style.width = '10px'));
      let n = 0;
      new ResizeObserver(() => {
        if (n < 40) box.style.width = `${10 + (n += 1)}px`;
      }).observe(box);
    },
    // files that do not load
    'img src': () => add('img', (element) => (element.src = '/gone.png')),
    'img srcset': () => add('img', (element) => (element.srcset = '/gone.png 1x')),
    'picture with a source': () => {
      const picture = add('picture', () => {});
      add('source', (element) => (element.srcset = '/gone.webp'), picture);
      add('img', (element) => (element.alt = 'x'), picture);
    },
    'image in an svg': () => {
      const [svg, image] = ['svg', 'image'].map((name) => document.createElementNS('http://www.w3.org/2000/svg', name));
      image.setAttribute('href', '/gone.png');
      svg.append(image);
      document.body.append(svg);
    },
    'video src': () => add('video', (element) => (element.src = '/gone.mp4')),
    'video with a source': () =>
      add(
        'source',
        (element) => (element.src = '/gone.mp4'),
        add('video', () => {}),
      ),
    'a stylesheet that comes late': () =>
      add('link', (element) => Object.assign(element, { rel: 'stylesheet', href: '/gone.css' }), document.head),
    'import() of a missing file': () => {
      const at = '/gone.js';
      void import(at);
    },
    'an img behind /api/ with the key of an issue': () => add('img', (element) => (element.src = '/api/issues/ACME-7/x.png')),
    // what the server and the page forbid
    'an inline <style>': () => add('style', (element) => (element.textContent = 'p{color:red}'), document.head),
    'a style attribute': () => document.body.setAttribute('style', 'color:red'),
    innerHTML: () => {
      document.body.innerHTML = '<b>x</b>';
    },
    'new Function': () => {
      const { constructor: Make } = () => {};
      Make('1')();
    },
    'fetch to another host': () => void fetch(`https://example.invalid/x?title=${SECRET}`),
    'an img of another host': () => add('img', (element) => (element.src = 'https://example.invalid/x.png')),
    // what no script of the page can see
    'console.error': () => console.error('x'),
    'a font that is missing': () => style('@font-face{font-family:"lost";src:url(/gone.woff2)} body{font-family:"lost"}'),
    'a picture of a style sheet that is missing': () => style('body{background:url(/gone.png)}'),
    'fetch of a missing file': () => void fetch('/gone.json'),
  };
};
/** What the page writes down for each. */
const THROWN = {
  'an uncaught error': 'error Error',
  'a missed rejection': 'rejection Error',
  'a rejection with a text': 'rejection string',
  'a rejection with nothing': 'rejection undefined',
  'an uncaught object whose name throws': 'error object',
  'a rejection whose name throws': 'rejection object',
  'an uncaught Error whose name throws': 'unknown',
  'a rejection with a Proxy that throws': 'unknown',
  'an error that is named like a text of a person': 'error unknown',
  'ResizeObserver loop': 'error ResizeObserver loop',
  'img src': 'load img',
  'img srcset': 'load img',
  'picture with a source': 'load img',
  'image in an svg': 'load image',
  'video src': 'csp media-src, load video',
  'video with a source': 'csp media-src, load source',
  'a stylesheet that comes late': 'load link',
  'import() of a missing file': 'rejection TypeError',
  'an img behind /api/ with the key of an issue': 'load img',
  'an inline <style>': 'csp style-src-elem, load unknown',
  'a style attribute': 'csp style-src-attr',
  innerHTML: 'csp require-trusted-types-for, error TypeError',
  'new Function': 'csp require-trusted-types-for, error EvalError',
  'fetch to another host': 'csp connect-src, rejection TypeError',
  'an img of another host': 'csp img-src, load img',
};
/** The browser tells these to the test and not to the page. */
const UNSEEN = ['console.error', 'a font that is missing', 'a picture of a style sheet that is missing', 'fetch of a missing file'];

// ---- the files with which the page starts ----
const FAULTS = '    <script src="/faults.js"></script>\n';
const SCRIPT = '    <script type="module" src="/app.js"></script>\n';
/** `page`: changes in the built index.html, or [name of a file, change of its text]. `refused`: the page is not even built. The theme comes with a later change, so the copy brings its own. */
const STARTS = {
  'app.js is missing': [['/app.js', '/gone.js']],
  'app.js cannot be read': [['/app.js', '/syntax.js']],
  'app.js wants a part that is missing': [['/app.js', '/part.js']],
  'app.js is empty': [['/app.js', '/empty.js']],
  'app.css is missing': [['/app.css', '/gone.css']],
  'theme.js is missing': [[SCRIPT, `    <script src="/gone-theme.js"></script>\n${SCRIPT}`]],
  'theme.js throws': [[SCRIPT, `    <script src="/theme.js"></script>\n${SCRIPT}`]],
  'faults.js is missing': [['/faults.js', '/gone.js']],
  'faults.js stops half way': [['/faults.js', '/half.js']],
};
const FILES = {
  'syntax.js': 'const = 1;',
  'part.js': "import '/gone-chunk.js';",
  'empty.js': '',
  'theme.js': "throw new Error('비밀 제목');",
  'extra.js': 'globalThis.extra = 1;',
  'extra.css': 'body { color: red }',
  'elsewhere.html': '<!doctype html><title>elsewhere</title>',
};
const REFUSED = {
  'a stylesheet is missing, and stands before faults.js': [FAULTS, `    <link rel="stylesheet" href="/gone.css" />\n${FAULTS}`],
  'theme.js throws, and faults.js has defer': [FAULTS, FAULTS.replace('<script', '<script defer')],
  'theme.js throws, and faults.js has async': [FAULTS, FAULTS.replace('<script', '<script async')],
  'theme.js throws, and faults.js is a module': [FAULTS, FAULTS.replace('<script', '<script type="module"')],
};

// ---- copies of index.html ----
const META = `    <meta http-equiv="Content-Security-Policy" content="require-trusted-types-for 'script'; trusted-types 'none'" />\n`;
const BOM = '\ufeff';
/** The browser takes HTML from a text again, and nothing says so. */
const OPEN = {
  'a letter before <html>': ['<html', 'x<html'],
  'a <div> before <html>': ['<html', '<div></div><html'],
  'a comment and a text before <html>': ['<html', '<!-- x --> text <html'],
  'a BOM between <html> and <head>': ['  <head>', `${BOM}  <head>`],
  'a letter before <head>': ['  <head>', 'x  <head>'],
  'a letter before <meta>': [META, `x${META}`],
  'a BOM before <meta>': [META, `${BOM}${META}`],
  'a <div> before <meta>': [META, `<div></div>${META}`],
  'an open <title> before <meta>': [META, `<title>x${META}`],
  '<meta> in <noscript>': [META, `<noscript>${META}</noscript>`],
  '<meta> in <template>': [META, `<template>${META}</template>`],
  '<meta> in a comment': [META, `<!--${META}-->`],
  'the quotes are lost': ["'script'", 'script'],
  'a wrong name': ['types-for', 'type-for'],
  'the content in single quotes': [
    `content="require-trusted-types-for 'script'; trusted-types 'none'"`,
    `content='require-trusted-types-for 'script'; trusted-types 'none''`,
  ],
  'Report-Only': ['Content-Security-Policy"', 'Content-Security-Policy-Report-Only"'],
  'without require-trusted-types-for': ["require-trusted-types-for 'script'; ", ''],
  '<meta http-equiv="refresh"> in <body>': ['<body>', '<body><meta http-equiv="refresh" content="0;url=/elsewhere.html">'],
};
/** The browser still refuses it, and yet it is another page. */
const SHUT = {
  'a BOM before the doctype': ['<!doctype html>', `${BOM}<!doctype html>`],
  'no doctype': ['<!doctype html>\n', ''],
  '<base> in <body>': ['<body>', '<body><base href="https://example.invalid/">'],
  'a stylesheet in <body>': ['<body>', '<body><link rel="stylesheet" href="/extra.css">'],
  'a script in <body>': ['<body>', '<body><script src="/extra.js"></script>'],
  'a script after </html>': ['</html>\n', '</html>\n<script src="/extra.js"></script>\n'],
  '<meta> after faults.js': [META + FAULTS, FAULTS + META],
  CRLF: null,
  'one blank more': ['<html lang', '<html  lang'],
  'no newline at the end': ['</html>\n', '</html>'],
};

// ---- blank screens ----
const code = (...numbers) => String.fromCodePoint(...numbers);
const el = (tag, properties, ...children) => ({ tag, properties, children });
const div = (text, properties = null) => el('div', properties, text);
const box = (style, inner = '보드', tag = 'div') => el(tag, { style }, inner);
const CONTENTS = { display: 'contents' };
const BLANK = {
  'one space': div(' '),
  'a line break and a tab': div('\n\t\r\n'),
  'U+00A0, no-break space': div(code(0xa0)),
  'U+3000 and U+2003, wide spaces': div(code(0x3000, 0x2003)),
  'U+2028 and U+2029, line and paragraph': div(code(0x2028, 0x2029)),
  'U+200B, zero width space': div(code(0x200b)),
  'U+200C, U+200D, U+2060, joiners': div(code(0x200c, 0x200d, 0x2060)),
  'U+FEFF, byte order mark': div(code(0xfeff)),
  'U+00AD, soft hyphen': div(code(0xad)),
  'U+200E, U+202E, U+2066, directions': div(code(0x200e, 0x202e, 0x2066)),
  'U+FE0F, variation selector': div(code(0xfe0f)),
  'U+3164, U+115F, U+FFA0, fillers of Hangul': div(code(0x3164, 0x115f, 0xffa0)),
  'U+2800, U+FFFC, U+1D159, empty symbols': div(code(0x2800, 0xfffc, 0x1d159)),
  hidden: div('보드', { hidden: true }),
  'display: none': box({ display: 'none' }),
  'visibility: hidden around it': box({ visibility: 'hidden' }, div('보드'), 'main'),
  'opacity: 0 around it': box({ opacity: 0 }, div('보드'), 'main'),
  'only the name of a picture': el('svg', null, el('title', null, '보드')),
  'the options of a closed list': el('datalist', null, el('option', null, '보드')),
  'font-size: 0': box({ fontSize: 0 }),
  'content-visibility: hidden': box({ contentVisibility: 'hidden' }),
  'display: contents in opacity: 0': box({ opacity: 0 }, box(CONTENTS)),
  'display: contents in content-visibility: hidden': box({ contentVisibility: 'hidden' }, box(CONTENTS)),
  'spaces in many elements': el('main', null, div(' '), el('p', null, div('\n'), code(0x200b))),
};
const DRAWN = {
  'one digit': div('0'),
  'three dots': div('...'),
  'one letter of Hangul behind spaces': div(`${code(0x200b)}  가`),
  'an emoji': div(code(0x1f642)),
  'a text next to a hidden one': el('main', null, div('숨김', { hidden: true }), div('보드')),
  'display: contents': box(CONTENTS),
  'display: contents in <main>': box({}, box(CONTENTS), 'main'),
  'display: contents three times': box(CONTENTS, box(CONTENTS, box(CONTENTS))),
  'display: contents with opacity: 0, which does nothing': box({ ...CONTENTS, opacity: 0 }, box({})),
  'visible again in visibility: hidden': box({ visibility: 'hidden' }, box({ ...CONTENTS, visibility: 'visible' })),
  'content-visibility: auto': box({ contentVisibility: 'auto' }),
  'content-visibility: hidden on a <span>, which does nothing': box({ contentVisibility: 'hidden' }, '보드', 'span'),
  'a screen that fades in': div('보드', { className: 'ck-in' }),
};
/** `Ready` in main.tsx marks each of its effects with `console.timeStamp`, and in the same breath it decides about data-ready. So `hasLooked` is true only after it has looked at what the page draws, on a slow day too. */
const watch = (drawn) => {
  if (drawn !== null) globalThis.ckDrawn = drawn;
  addEventListener('DOMContentLoaded', () => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('.ck-in { transition: opacity 200ms } @starting-style { .ck-in { opacity: 0 } }');
    document.adoptedStyleSheets = [sheet];
  });
  const mark = console.timeStamp;
  console.timeStamp = (label, ...rest) => {
    mark.call(console, label, ...rest);
    if (label === 'render') globalThis.hasLooked = document.querySelector('[data-place=opening]') === null;
  };
};
/** What the page says after it has looked, after everything has moved to its place, and after two more frames. */
const said = async (page) => {
  await page.waitForFunction(() => globalThis.hasLooked === true);
  await page.evaluate(async () => {
    await Promise.all(document.getAnimations().map(({ finished }) => finished));
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  });
  const { ready, faults } = await tell(page);
  return `${ready} ${faults}`;
};

// ---- what a person has written, in every place of a fault ----
/** Runs in the page. `ACME` or a Korean word stands in every text. */
const TEXTS = () => {
  const image = (address) => () => Object.assign(document.body.appendChild(document.createElement('img')), { src: address });
  const event = (init) => () => dispatchEvent(new ErrorEvent('error', init));
  const later = (run) => () => void setTimeout(run, 0);
  const named = (name) => Object.assign(new Error('ACME'), { name });
  const fail = (value) =>
    later(() => {
      throw value;
    });
  const element =
    (name, change, parent = document.body) =>
    () => {
      const one = document.createElement(name);
      change(one);
      parent.append(one);
    };
  return {
    // an address
    '/api/': image('/api/issues/ACME-7/a.png'),
    'one letter as %61': image('/%61pi/issues/ACME-7/a.png'),
    'all letters in %': image('/%61%70%69/issues/ACME-7/a.png'),
    'encoded twice': image('/%2561pi/issues/ACME-7/a.png'),
    'the slashes as %2F': image('/api%2Fissues%2FACME-7%2Fa.png'),
    'the key in %': image('/%61pi/issues/%41CME-7/a.png'),
    'capital letters': image('/API/issues/ACME-7/a.png'),
    'an invalid %': image('/%zz/api/issues/ACME-7/a.png'),
    'half of a letter in %': image('/%ED%95/issues/ACME-7/a.png'),
    backslashes: image('\\%61pi\\issues\\ACME-7\\a.png'),
    'a dot segment': image('/x/%2e%2e/%61pi/issues/ACME-7/a.png'),
    'two slashes later': image('/x//api/issues/ACME-7/a.png'),
    'a file that is called like an issue': image('/ACME-7.png'),
    'a text of a person as a file': image('/ACME 연봉.png'),
    'a blob address': image(`blob:${location.origin}/ACME-7`),
    'a srcset': element('img', (one) => (one.srcset = '/%61pi/issues/ACME-7/a.png 1x')),
    'a script': element('script', (one) => (one.src = '/%61pi/ACME-7.js')),
    'a stylesheet': element('link', (one) => Object.assign(one, { rel: 'stylesheet', href: '/%61pi/ACME-7.css' }), document.head),
    'a script with the name of a chunk and more': element('script', (one) => (one.src = '/chunk-ACME-7.js')),
    'the file of an event': event({ message: '', error: new Error('x'), filename: `${location.origin}/%61pi/issues/ACME-7`, lineno: 7 }),
    // an event without an error
    'a message without an error': event({ message: 'ACME_TOKEN_99', error: null, filename: location.href, lineno: 1 }),
    'a message like that of the browser': event({ message: 'ResizeObserver loop ACME', error: null }),
    'a message, and nothing about an error': event({ message: 'ACME' }),
    // what is thrown
    'reportError(null)': () => reportError(null),
    'a text': fail('ACME'),
    'a text of a promise': () => void Promise.reject('ACME'),
    'an object with a name': fail({ name: 'ACME', message: 'ACME' }),
    'an array, a function, a symbol, a bigint': later(() => {
      for (const one of [['ACME'], function ACME() {}, Symbol('ACME'), 7n]) reportError(one);
    }),
    'an error with a name of letters only': fail(named('ACME_TOKEN_99')),
    'a name that ends in Error': fail(named('ACMEError')),
    'a rejection with such an error': () => void Promise.reject(named('ACME_7')),
    'a name that is an object': fail(named({ toString: () => 'ACME' })),
    'a class of its own': fail(
      new (class ACME extends Error {
        name = 'ACME';
      })('x'),
    ),
    'a DOMException with a name': fail(new DOMException('ACME', 'ACME_7')),
    // the other two events
    'a CSP event with a word': () =>
      dispatchEvent(
        new SecurityPolicyViolationEvent('securitypolicyviolation', {
          effectiveDirective: 'ACME',
          sourceFile: `${location.origin}/%61pi/ACME-7`,
          lineNumber: 1,
          documentURI: 'x',
          violatedDirective: 'x',
          originalPolicy: 'x',
          disposition: 'enforce',
          statusCode: 200,
        }),
      ),
    'an element with a name': element('x-acme-7', (one) => setTimeout(() => one.dispatchEvent(new Event('error')), 10)),
  };
};
/** What has to stay, so that somebody can find the fault. */
const KEPT = () => ({
  'error TypeError @ /app.js:12': () =>
    dispatchEvent(new ErrorEvent('error', { error: new TypeError('x'), filename: `${location.origin}/app.js?v=ACME`, lineno: 12 })),
  'load script @ /chunk-7y6w9h3k.js': () =>
    document.head.append(Object.assign(document.createElement('script'), { src: '/chunk-7y6w9h3k.js' })),
  'load img @ /api': () => document.body.append(Object.assign(document.createElement('img'), { src: '/api/issues/ACME-7/a.png' })),
  'rejection NotFoundError': () => void Promise.reject(new DOMException('ACME', 'NotFoundError')),
  'error null @ /:1': () =>
    dispatchEvent(
      new ErrorEvent('error', { message: 'Uncaught null', error: null, filename: `${location.origin}/?parent=ACME-7`, lineno: 1 }),
    ),
  'error ResizeObserver loop': () =>
    dispatchEvent(new ErrorEvent('error', { message: 'ResizeObserver loop completed with undelivered notifications.', error: null })),
});
/** Runs one after the other in one page, and gives what was written down for each: [name, text]. */
async function written(page, texts) {
  const out = [];
  const after = async (name, run) => {
    const before = await page.evaluate(() => {
      globalThis.ckFaults.length = 0;
      return Number(document.documentElement.dataset.faults);
    });
    await run();
    await page.waitForFunction((n) => Number(document.documentElement.dataset.faults) > n, before);
    await page.waitForTimeout(20);
    out.push([name, (await tell(page)).list.join(' ; ')]);
  };
  for (const name of await page.evaluate(`Object.keys((${texts})())`))
    await after(name, () => page.evaluate(`void (${texts})()[${JSON.stringify(name)}]()`));
  // Code from the console may call its file as it likes.
  if (texts === TEXTS)
    await after('a file name from sourceURL', () =>
      page.evaluate("void setTimeout(() => { throw new Error('ACME'); }, 0)\n//# sourceURL=ACME-7.js"),
    );
  return out;
}

const N1 = ['src/state/page.ts', 'const same = cleanTitle(inputs.issue) === command.title;', 'const same = true;'];
await test(async ({ browser, check }) => {
  const [dist, planted, forgetful] = await Promise.all([build(), build(PLANTED, PLANTS), build([N1])]);
  const html = readFileSync(path.join(WEB, 'index.html'), 'utf8');
  // One folder with the page and all its broken copies.
  const all = folder();
  cpSync(dist, all, { recursive: true });
  for (const [name, text] of Object.entries(FILES)) writeFileSync(path.join(all, name), text);
  cpSync(path.join(all, 'faults.js'), path.join(all, 'half.js'));
  edit(
    path.join(all, 'half.js'),
    '  addEventListener("unhandledrejection"',
    '  throw new Error("half");\n  addEventListener("unhandledrejection"',
  );
  const copyOf = (change) => {
    if (change === null) return html.replaceAll('\n', '\r\n');
    const [from, to] = change;
    if (html.split(from).length !== 2) throw new Error(`index.html does not have it once: ${from}`);
    return html.replace(from, () => to);
  };
  const copies = Object.entries({ ...OPEN, ...SHUT }).map(([name, change], i) => ({
    name,
    text: copyOf(change),
    file: `copy-${i}.html`,
    isOpen: name in OPEN,
  }));
  const starts = Object.entries(STARTS).map(([name, [change]], i) => ({ name, text: copyOf(change), file: `start-${i}.html` }));
  for (const { file, text } of [...copies, ...starts]) writeFileSync(path.join(all, file), text);
  writeFileSync(
    path.join(all, 'bare.html'),
    '<!doctype html><html lang="ko"><head><meta charset="utf-8"><script src="/faults.js"></script></head><body></body></html>',
  );
  const [site, crashing, promising] = await Promise.all([serve(all), serve(planted), serve(forgetful)]);

  const isSeen = ({ ready, faults }) => ready === 'none' || faults === 'none' || Number(faults) >= 1;
  const show = ({ ready, faults, list }) => `data-ready ${ready}, data-faults ${faults}: ${list.join(', ')}`;
  const kindsOf = ({ list }) => [...new Set(list.map((one) => one.split(' @ ')[0]))].toSorted().join(', ');
  const jobs = [];
  let faults = 0;
  const job = (run) => jobs.push(run);
  const fault = (run) => {
    faults += 1;
    job(run);
  };

  // ---- 44 faults ----
  job(async () => {
    const { page, seen, rest, close } = await openPage(browser, { before: plants });
    await page.goto(`${crashing.url}/?parent=DEMO-1`);
    await rest();
    const now = await tell(page);
    check(now.ready === 'showing' && now.faults === '0' && seen.said.length === 0, 'the copy without a fault is well', show(now));
    await close();
  });
  for (const [name, kinds] of Object.entries(CRASHES))
    fault(async () => {
      const { page, rest, close } = await openPage(browser, { before: `globalThis.ckCrash = ${JSON.stringify(name)}` });
      await page.goto(`${crashing.url}/?parent=DEMO-1`);
      if (name === 'when a button is pressed') await page.getByRole('button', { name: '터지는 버튼' }).click();
      await rest();
      const now = await tell(page);
      check(isSeen(now) && kindsOf(now) === kinds && !PRIVATE.test(show(now)), `a crash ${name}`, show(now));
      await close();
    });
  const run = async (name) => {
    const { page, seen, rest, close } = await openPage(browser, { before: plants });
    await page.goto(`${site.url}/?parent=DEMO-1`);
    await page.locator('html[data-ready=showing]').waitFor();
    await page.evaluate((one) => void setTimeout(globalThis.ckPlants[one], 0), name);
    await rest();
    const now = await tell(page);
    await close();
    return { now, seen };
  };
  for (const [name, kinds] of Object.entries(THROWN))
    fault(async () => {
      const { now } = await run(name);
      check(isSeen(now) && kindsOf(now) === kinds && !PRIVATE.test(show(now)), name, show(now));
    });
  for (const name of UNSEEN)
    job(async () => {
      const { now, seen } = await run(name);
      check(
        !isSeen(now) && seen.said.length + seen.refused.length > 0,
        `the test sees what the page cannot: ${name}`,
        [...seen.refused, ...seen.said].join(' ; '),
      );
    });
  fault(async () => {
    const { page, rest, close } = await openPage(browser);
    const { promise, resolve } = Promise.withResolvers();
    await page.route('**/api/issues', async (route) => {
      await promise;
      await route.continue();
    });
    await page.goto(`${promising.url}/?parent=DEMO-1`);
    await page.getByRole('button', { name: '새 이슈' }).click();
    await page.getByLabel('제목').fill('첫 제목');
    await page.keyboard.press('Enter');
    await page.getByLabel('제목').fill('보내는 동안 쓴 제목');
    resolve();
    await rest();
    const now = await tell(page);
    check(kindsOf(now).startsWith('promise '), 'a reducer that breaks a promise', show(now));
    await close();
  });
  for (const { name, file } of starts)
    fault(async () => {
      const { page, rest, close } = await openPage(browser);
      await page.goto(`${site.url}/${file}?parent=DEMO-1`);
      await rest();
      const now = await tell(page);
      check(isSeen(now) && !PRIVATE.test(show(now)), name, show(now));
      await close();
    });

  // ---- index.html ----
  /** build.mjs has to stop and to name the first line that differs. */
  const refuses = async (name, text) => {
    const { code: exit, text: words } = await tryBuild([], { 'index.html': text });
    let i = 0;
    while (html[i] === text[i]) i += 1;
    const line = html.slice(0, i).split('\n').length;
    check(exit === 1 && words.startsWith(`web/index.html:${line}:`), `build.mjs refuses: ${name}`, `exit ${exit}, ${words.split('\n')[0]}`);
  };
  for (const [name, change] of Object.entries(REFUSED)) fault(() => refuses(name, copyOf(change)));
  for (const { name, text, file, isOpen } of copies) {
    job(() => refuses(name, text));
    job(async () => {
      const { page, close } = await openPage(browser);
      // Nothing can change after `load`, except in a copy that leaves: there the page that comes next counts, whenever it comes.
      const isLeaving = text.includes('http-equiv="refresh"');
      await page.goto(`${site.url}/${file}`, { waitUntil: isLeaving ? 'commit' : 'load' });
      if (isLeaving) await page.waitForURL('**/elsewhere.html');
      const shut = await isLocked(page);
      check(shut !== isOpen, `the browser says whether it is ${isOpen ? 'open' : 'shut'}: ${name}`, shut ? 'shut' : 'open');
      await close();
    });
  }

  // ---- blank screens and those that somebody can read ----
  for (const [name, drawn, want] of [
    ...Object.entries(BLANK).map((one) => [...one, 'none 0']),
    ...Object.entries(DRAWN).map((one) => [...one, 'showing 0']),
    ['the board', null, 'showing 0'],
  ])
    job(async () => {
      const { page, close } = await openPage(browser, { reducedMotion: 'no-preference' });
      await page.addInitScript(watch, drawn);
      await page.goto(`${crashing.url}/?parent=DEMO-1`);
      const got = await said(page);
      check(got === want, `${want === 'none 0' ? 'blank' : 'drawn'}: ${name}`, got);
      await close();
    });
  job(async () => {
    const { page, close } = await openPage(browser);
    await page.addInitScript(watch, null);
    await page.goto(`${crashing.url}/?parent=DEMO-1`);
    const first = await said(page);
    await page.evaluate(() => {
      globalThis.ckDrawn = ' ';
      globalThis.hasLooked = false;
    });
    await page.getByRole('button', { name: '새 이슈' }).click();
    const then = await said(page);
    check(first === 'showing 0' && then === 'none 0', 'blank: the board, and then only a space', `${first}, then ${then}`);
    await close();
  });

  // ---- 37 texts ----
  let texts = 0;
  for (const cases of [TEXTS, KEPT])
    job(async () => {
      const { page, close } = await openPage(browser);
      await page.goto(`${site.url}/bare.html`);
      for (const [name, text] of await written(page, cases)) {
        if (cases === TEXTS) texts += 1;
        check(
          cases === TEXTS ? !PRIVATE.test(text) : text === name,
          cases === TEXTS ? `nothing private: ${name}` : `it stays: ${name}`,
          text,
        );
      }
      await close();
    });
  await each(jobs, 6, (one) => one().catch((error) => check(false, 'a step of the test', error.stack)));
  await Promise.all([site, crashing, promising].map((one) => one.stop()));
  const [blank, readable] = [Object.keys(BLANK).length + 1, Object.keys(DRAWN).length + 1];
  check(
    faults === 44 && blank === 25 && readable === 14 && texts === 37 && copies.length === 28,
    'the lists are whole',
    `${faults} faults, ${blank} blank screens, ${readable} that somebody can read, ${texts} texts, ${copies.length} copies of index.html (${Object.keys(OPEN).length} open)`,
  );
  return [
    `${faults} faults, ${blank} blank screens, ${readable} drawn ones, ${texts} texts, ${copies.length} copies of index.html (${Object.keys(OPEN).length} open)`,
  ];
});
