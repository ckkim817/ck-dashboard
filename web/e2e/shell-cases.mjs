// Is the program that starts really the windowless one that was checked? Every other name, revision, content and process has to be refused, whatever else starts at the same moment.
//   slot-lock --pool browser -- node web/e2e/shell-cases.mjs [--verbose]
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  constants,
  cpSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  symlinkSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { children, folderOf, launch, PIN, shellOf, strangerIn } from '../scripts/shell.mjs';
import { folder, test } from './open.mjs';

const SHELL = path.join(import.meta.dirname, '../scripts/shell.mjs');
const CLI = path.join(path.dirname(createRequire(import.meta.url).resolve('playwright-core/package.json')), 'cli.js');
const NAME = 'chrome-headless-shell';
const real = await shellOf();
/** Where the program lies in a folder of browsers. */
const IN = path.relative(realpathSync(folderOf()), real);
const run = (args, { env = {}, cwd } = {}) =>
  new Promise((done) => {
    execFile(process.execPath, args, { cwd, env: { ...process.env, ...env } }, (error, stdout, stderr) =>
      done({ code: error?.code ?? 0, text: `${stdout}${stderr}`.trim() }),
    );
  });
/** A folder of browsers in which `make` puts the program. */
const installed = (make) => {
  const at = folder();
  const file = path.join(at, IN);
  mkdirSync(path.dirname(file), { recursive: true });
  make(file);
  return at;
};

await test(async ({ browser, check }) => {
  const names = children()
    .map(({ args }) => path.basename(args.split(' --')[0]))
    .filter((name) => name !== 'ps');
  check(
    path.basename(real) === NAME && browser.version() === PIN.version && names.length >= 3 && names.every((name) => name === NAME),
    `${NAME} ${PIN.version}, and nothing else runs`,
    `${browser.version()}, ${names.join(', ')}`,
  );

  // ---- what lies in the folder ----
  const windows = path.join(folder(), 'Google Chrome for Testing');
  writeFileSync(windows, '#!/bin/sh\necho a window\n', { mode: 0o755 });
  const FOLDERS = [
    [
      'the name leads to the browser with windows',
      (file) => symlinkSync(windows, file),
      /leads to Google Chrome for Testing, which may open windows/,
    ],
    [
      'one byte is different',
      (file) => {
        cpSync(real, file, { mode: constants.COPYFILE_FICLONE });
        const handle = openSync(file, 'r+');
        writeSync(handle, Buffer.from([1]), 0, 1, 90_000_000);
        closeSync(handle);
      },
      /is not the program that was checked: sha256 [0-9a-f]{16}\.\.\., expected [0-9a-f]{16}\.\.\./,
    ],
    [
      'it is another program',
      (file) => writeFileSync(file, '#!/bin/sh\necho no browser\n', { mode: 0o755 }),
      /is not the program that was checked/,
    ],
    ['nothing is installed', () => {}, /is not installed in .*\. Run: node web\/scripts\/shell\.mjs --install/],
  ];
  await Promise.all(
    FOLDERS.map(async ([name, make, want]) => {
      const { code, text } = await run([SHELL], { env: { PLAYWRIGHT_BROWSERS_PATH: installed(make) } });
      check(code === 1 && want.test(text) && !/a window|no browser/.test(text), name, `exit ${code}, ${text}`);
    }),
  );
  const refused = async (options) => shellOf(options).catch(({ message }) => message);
  const next = [{ name: 'chromium-headless-shell', revision: '1270', browserVersion: '162.0.1.2' }];
  const [newer, unknown] = await Promise.all([refused({ descriptors: next }), refused({ pin: { ...PIN, sha256: {} } })]);
  check(/now wants chrome-headless-shell r1270/.test(newer), 'playwright-core wants another revision', newer);
  check(/no sha256 is written for /.test(unknown), 'nobody has checked it on this kind of computer', unknown);

  // ---- what runs then ----
  /** The hash fits, and yet another program starts. It is the same windowless one under another name. */
  const other = installed(() => {});
  cpSync(path.dirname(real), path.dirname(path.join(other, IN)), { recursive: true, mode: constants.COPYFILE_FICLONE });
  const hidden = path.join(path.dirname(path.join(other, IN)), 'other-program');
  renameSync(path.join(other, IN), hidden);
  for (const [name, script] of [
    ['a script that turns into another program', `#!/bin/sh\nexec "${hidden}" "$@"\n`],
    ['a script that starts another program and waits', `#!/bin/sh\n"${hidden}" "$@"\n`],
  ]) {
    writeFileSync(path.join(other, IN), script);
    chmodSync(path.join(other, IN), 0o755);
    const host = Object.keys(PIN.sha256)[0];
    const pin = {
      ...PIN,
      sha256: {
        [host]: createHash('sha256')
          .update(readFileSync(path.join(other, IN)))
          .digest('hex'),
      },
    };
    const said = await launch({ folder: other, pin }).then(
      async (one) => {
        await one.close();
        return 'accepted';
      },
      ({ message }) => message.split('\n')[0],
    );
    check(/(other-program|\/bin\/sh .*) was started instead of chrome-headless-shell/.test(said), name, said);
  }
  /** As the gate does it: servers, workers and `git` start again and again while the browser starts. */
  const others = [];
  const timer = setInterval(() => others.push(spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' })), 25);
  const versions = await Promise.all([launch(), launch()])
    .then((two) => Promise.all(two.map((one) => one.close().then(() => one.version()))))
    .catch(({ message }) => [message]);
  clearInterval(timer);
  const alive = others.filter(({ exitCode, signalCode }) => exitCode === null && signalCode === null).length;
  await Promise.all(others.map((one) => new Promise((done) => (one.once('exit', done), one.kill('SIGKILL')))));
  check(
    others.length > 0 && alive === others.length && versions.every((one) => one === PIN.version),
    'other programs start at the same moment and go on',
    `${versions.join(', ')}, ${alive} of ${others.length} times node`,
  );

  // ---- the list of the system, also as Linux writes it ----
  const file = `/srv/a b/.cache/ms-playwright/chromium_headless_shell-1260/${NAME}-linux64/${NAME}`;
  const mark = '--ck-launch=1';
  const HEALTHY = [
    [1, 0, '/sbin/init'],
    [10, 1, 'node gate.mjs 2'],
    [11, 10, 'node preview.mjs'],
    [20, 10, `${file} --headless ${mark} --no-startup-window`],
    [21, 20, `${file} --type=zygote`],
    [22, 21, `${file} --type=renderer`],
    [30, 10, `${file} --headless --ck-launch=2`],
    [31, 30, '/usr/bin/google-chrome --type=gpu-process'],
  ];
  for (const [name, rows, want] of [
    ['a sibling and the browser of somebody else are not looked at', HEALTHY, null],
    [
      'a grandchild is another program',
      HEALTHY.with(5, [22, 21, '/opt/google/chrome/chrome --type=renderer']),
      '/opt/google/chrome/chrome',
    ],
    ['a program whose name only begins the same', HEALTHY.with(3, [20, 10, `${file}-old ${mark}`]), `${file}-old`],
    ['the browser is not in the list', HEALTHY.filter(([id]) => id !== 20), 'nothing'],
  ]) {
    const got = strangerIn(
      rows.map(([id, parent, args]) => `${String(id).padStart(7)} ${String(parent).padStart(7)} ${args}`).join('\n'),
      mark,
      file,
    );
    check(got === want, name, String(got));
  }

  // ---- where the browsers are: the same answer as Playwright's own ----
  const work = folder();
  const here = path.join(work, 'here/sub');
  mkdirSync(here, { recursive: true });
  const asks = `import { folderOf } from ${JSON.stringify(SHELL)}; console.log(folderOf());`;
  await Promise.all(
    [
      ['not set', {}],
      ['empty', { PLAYWRIGHT_BROWSERS_PATH: '' }],
      ['0', { PLAYWRIGHT_BROWSERS_PATH: '0' }],
      ['relative', { PLAYWRIGHT_BROWSERS_PATH: 'browsers' }],
      ['relative, from npm run', { PLAYWRIGHT_BROWSERS_PATH: 'browsers', INIT_CWD: path.join(work, 'here') }],
      ['absolute', { PLAYWRIGHT_BROWSERS_PATH: path.join(work, 'browsers') }],
      ['set by npm', { npm_config_playwright_browsers_path: path.join(work, 'browsers') }],
    ].map(async ([name, more]) => {
      const options = { cwd: here, env: { PLAYWRIGHT_BROWSERS_PATH: undefined, INIT_CWD: undefined, HOME: work, ...more } };
      const [own, theirs] = await Promise.all([
        run(['--input-type=module', '-e', asks], options),
        run([CLI, 'install', '--dry-run', '--only-shell', 'chromium'], options),
      ]);
      const wanted = /Install location:\s+(.*)\/chromium_headless_shell-/.exec(theirs.text)?.[1];
      check(own.text === wanted, `PLAYWRIGHT_BROWSERS_PATH ${name}`, `${own.text}, and Playwright says ${wanted}`);
    }),
  );
});
