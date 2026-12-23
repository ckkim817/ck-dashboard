import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { METRICS } from '../dashboard/public/js/core/layout.mjs';
import { SCENARIOS } from '../test-support/ui-preview.mjs';

const HARNESS = path.join(import.meta.dirname, '..');
const PUBLIC = path.join(HARNESS, 'dashboard', 'public');
const read = (file) => readFileSync(path.join(HARNESS, file), 'utf8');

const publicFiles = readdirSync(PUBLIC, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
  .map((entry) => path.relative(PUBLIC, path.join(entry.parentPath, entry.name)).split(path.sep).join('/')).sort();
const source = new Map(publicFiles.map((file) => [file, read(`dashboard/public/${file}`)]));
const scripts = publicFiles.filter((file) => file.endsWith('.mjs'));
const coreScripts = scripts.filter((file) => file.startsWith('js/core/'));
const tokens = source.get('css/tokens.css');
const css = source.get('css/app.css');

// ---------------------------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------------------------

test('the page consists of exactly these files and needs no package', () => {
  assert.deepEqual(publicFiles, [
    'css/app.css', 'css/tokens.css', 'favicon.svg', 'index.html', 'js/app.mjs',
    'js/core/api.mjs', 'js/core/edges.mjs', 'js/core/forms.mjs', 'js/core/layout.mjs', 'js/core/model.mjs', 'js/core/sync.mjs',
    'js/core/text.mjs', 'js/core/url.mjs',
    'js/ui/board.mjs', 'js/ui/create.mjs', 'js/ui/dom.mjs', 'js/ui/inspector.mjs', 'js/ui/toolbar.mjs',
  ]);
  const { dependencies, devDependencies } = JSON.parse(read('package.json'));
  assert.deepEqual([dependencies, devDependencies], [undefined, undefined]);
});

test('index.html loads only files of this server and has nothing inline', () => {
  const html = source.get('index.html');
  assert.doesNotMatch(html, /<style|\sstyle=|\son[a-z]+=|<base|<iframe|javascript:/i);
  for (const [, attributes, content] of html.matchAll(/<script([^>]*)>([^]*?)<\/script>/g)) {
    assert.match(attributes, /\ssrc="/);
    assert.equal(content, '');
  }
  const addresses = [...html.matchAll(/\s(?:src|href)="([^"]*)"/g)].map(([, address]) => address);
  assert.equal(addresses.length, 4);
  for (const address of addresses) {
    assert.match(address, /^\/[^/]/);
    assert.ok(existsSync(path.join(PUBLIC, address)), address);
  }
});

test('the icon and the stylesheets load nothing', () => {
  assert.doesNotMatch(source.get('favicon.svg'), /<style|<script|<image|<use|href|\son[a-z]+=/i);
  for (const sheet of [tokens, css]) assert.doesNotMatch(sheet, /@import|url\(/i);
});

// ---------------------------------------------------------------------------------------------
// Scripts
// ---------------------------------------------------------------------------------------------

/** Ways to turn text into markup, styles or code, each with a line that it has to find. */
const BANNED = new Map([
  [/innerHTML|outerHTML|insertAdjacentHTML|setHTMLUnsafe/, 'node.innerHTML = text;'],
  [/document\.write/, 'document.write(text);'],
  [/DOMParser|createContextualFragment/, 'new DOMParser().parseFromString(text, type);'],
  [/\beval\b|new Function\b/, 'eval(text);'],
  [/cssText/, 'node.style.cssText = text;'],
  [/setAttribute(NS)?\(\s*['"`](style|on|src|srcdoc)/, "node.setAttribute('style', text);"],
  [/import\(/, 'await import(name);'],
]);

test('no script uses an API that turns text into markup, styles or code', () => {
  for (const [pattern, example] of BANNED) {
    assert.match(example, pattern);
    for (const file of scripts) assert.doesNotMatch(source.get(file), pattern, file);
  }
});

test('only ui/dom.mjs creates elements, sets their position and makes links', () => {
  const uses = (pattern) => scripts.filter((file) => pattern.test(source.get(file)));
  assert.deepEqual(uses(/createElement(NS)?\b/), ['js/ui/dom.mjs']);
  assert.deepEqual(uses(/\.style\b/), ['js/ui/dom.mjs']);
  assert.deepEqual(uses(/setAttribute\('(href|target|rel)'/), ['js/ui/dom.mjs']);
});

test('core modules touch neither the page nor the clock and import only each other', () => {
  for (const file of coreScripts) {
    const text = source.get(file);
    assert.doesNotMatch(text, /\b(document|window|localStorage|globalThis|setTimeout|setInterval)\b|Date\.now|Math\.random|new Date\(\)/, file);
    for (const [, specifier] of text.matchAll(/from '([^']+)'/g)) assert.match(specifier, /^\.\/[a-z]+\.mjs$/, file);
  }
});

test('only the start of app.mjs reads globals of the browser', () => {
  const [parts, start] = source.get('js/app.mjs').split('\nif (globalThis.window === globalThis) {');
  assert.doesNotMatch(parts, /globalThis|\bsetTimeout\b|Date\.now/);
  assert.match(start, /createApp\(/);
});

// ---------------------------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------------------------

const newFiles = [
  ...publicFiles.map((file) => `dashboard/public/${file}`),
  ...readdirSync(import.meta.dirname).filter((file) => /^ui-.*\.test\.mjs$/.test(file)).map((file) => `test/${file}`),
  'test-support/fake-dom.mjs', 'test-support/ui-fixtures.mjs', 'test-support/ui-preview.mjs',
];

test('new files have no forbidden punctuation, personal paths or real issue keys', () => {
  assert.equal(newFiles.length, 18 + 5 + 3);
  for (const file of newFiles) {
    const text = read(file);
    // Em and en dash, middle dot and the characters that look like it.
    assert.doesNotMatch(text, /[\u2013\u2014\u2015\u00b7\u2022\u2219\u22c5\u2027\u30fb\u318d\uff65]/, file);
    assert.doesNotMatch(text, /\/(?:Users|home)\/[A-Za-z]/, file);
    const keys = text.match(/\b[A-Z][A-Z\d]*-\d+\b/g) ?? [];
    assert.deepEqual(keys.filter((key) => !/^(DEMO|UTF|SHA)-/.test(key)), [], file);
  }
});

test('the only image is the icon', () => {
  const entries = readdirSync(HARNESS, { recursive: true }).filter((name) => /\.(png|jpe?g|gif|webp|avif|svg|ico|bmp|pdf)$/i.test(name));
  assert.deepEqual(entries.map((name) => name.split(path.sep).join('/')), ['dashboard/public/favicon.svg']);
});

test('the README explains the page and every preview scenario', () => {
  const [, section] = /\n## Dashboard UI\n([^]*?)\n## /.exec(read('README.md'));
  assert.match(section, /node harness\/test-support\/ui-preview\.mjs/);
  for (const name of SCENARIOS.keys()) assert.ok(section.includes(`\`${name}\``), name);
  for (const directory of ['js/core/', 'js/ui/', 'js/app.mjs', 'css/tokens.css']) assert.ok(section.includes(directory), directory);
  for (const key of ['Escape', '`R`', 'Tab', 'Enter']) assert.ok(section.includes(key), key);
});

// ---------------------------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------------------------

const palette = new Map([...tokens.matchAll(/--([a-z0-9-]+):\s*(?:light-dark\((#[0-9a-f]{6}),\s*(#[0-9a-f]{6})\)|(#[0-9a-f]{6}));/g)]
  .map(([, name, light, dark, both]) => [name, { light: light ?? both, dark: dark ?? both }]));

function contrast(a, b) {
  const [high, low] = [a, b].map((color) => {
    const [red, green, blue] = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16) / 255)
      .map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4));
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  }).sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

const ON_SURFACE = ['ink', 'ink-2', 'ink-3', 'accent', 'done', 'danger', 'warn-ink'];
/** Every text color with the backgrounds it is used on. */
const TEXTS = {
  page: ['ink', 'ink-2', 'ink-3', 'accent', 'danger'],
  'lane-alt': ['ink', 'ink-2', 'ink-3'],
  surface: ON_SURFACE,
  'done-bg': ['ink', 'ink-2', 'ink-3', 'done'],
  'active-bg': [...ON_SURFACE, 'active'],
  'done-badge': ['on-badge'],
  'active-badge': ['on-badge'],
  'idle-badge': ['ink-2'],
  'tentative-badge': ['tentative-ink'],
  'accent-soft': ['accent'],
  accent: ['on-accent'],
  danger: ['surface'],
  'danger-soft': ['danger'],
  'warn-soft': ['warn-ink'],
};
const MARKS = {
  surface: ['edge', 'edge-soft', 'done', 'active', 'accent', 'danger', 'line-strong'],
  'lane-alt': ['edge', 'edge-soft', 'done', 'active', 'accent', 'danger', 'line-strong'],
  page: ['done', 'active', 'accent', 'danger', 'line-strong'],
};

test('the contrast formula gives the known extremes', () => {
  assert.equal(contrast('#000000', '#ffffff'), 21);
  assert.equal(contrast('#777777', '#777777'), 1);
  assert.equal(contrast('#767676', '#ffffff').toFixed(2), '4.54');
});

test('texts have a contrast of 4.5 and marks of 3 in both themes', () => {
  for (const [pairs, minimum] of [[TEXTS, 4.5], [MARKS, 3]]) {
    for (const [background, colors] of Object.entries(pairs)) {
      for (const color of colors) {
        for (const theme of ['light', 'dark']) {
          const ratio = contrast(palette.get(color)[theme], palette.get(background)[theme]);
          assert.ok(ratio >= minimum, `${color} on ${background} in ${theme}: ${ratio.toFixed(2)}`);
        }
      }
    }
  }
});

test('app.css takes its colors from the tokens', () => {
  const known = new Set([...tokens.matchAll(/--([a-z0-9-]+):/g)].map(([, name]) => name).concat('border', 'glow'));
  for (const [, name] of css.matchAll(/var\(--([a-z0-9-]+)\)/g)) assert.ok(known.has(name), name);
  // The only other color is the shade behind a dialog.
  assert.deepEqual(css.match(/#[0-9a-f]{3,8}\b|\b(?:rgb|hsl|oklch)a?\([^)]*\)/gi), ['rgb(0 0 0 / 0.45)']);
});

test('app.css repeats the geometry of layout.mjs correctly', () => {
  const { labelW, padLeft, headerH } = METRICS;
  assert.match(css, new RegExp(`\\.lane-name \\{[^}]*width: ${labelW}px;`));
  assert.match(css, new RegExp(`\\.lane-hint \\{[^}]*left: ${labelW + padLeft}px;`));
  assert.match(css, new RegExp(`scroll-margin: ${headerH + 12}px 20px 20px ${labelW + 12}px;`));
});

test('a filter fades only cards, so the lines between them stay readable', () => {
  const faded = [...css.matchAll(/^([^{}\n]*) \{ opacity: 0\.\d+; \}$/gm)].flatMap(([, selectors]) => selectors.split(', '));
  assert.deepEqual(faded.filter((selector) => selector.startsWith('.has-')), [
    '.has-path .card:not(.is-path)', '.has-filter .card:not(.is-match)', '.has-path .edge:not(.is-path)',
  ]);
});

test('focus stays visible, and animations stop for people who ask for less motion', () => {
  assert.match(css, /:focus-visible \{ outline: 2px solid var\(--accent\)/);
  assert.doesNotMatch(css, /outline: (none|0)/);
  const [, calm] = /@media \(prefers-reduced-motion: reduce\) \{\s*([^}]*\})/.exec(css);
  assert.equal(calm, '*, *::before, *::after { animation: none !important; transition: none !important; }');
});
