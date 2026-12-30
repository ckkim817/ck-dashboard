// The only file that starts a browser. It is always the windowless `chrome-headless-shell` that playwright-core was made for.
//   node web/scripts/shell.mjs             checks it and prints its path
//   node web/scripts/shell.mjs --install   downloads it first
// `chromium.executablePath()` cannot answer the question: it names `Google Chrome for Testing`, whatever is started. And Playwright compares no hash after a download.
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const NAME = 'chrome-headless-shell';
/** sha256 of the program. The zip had the MD5 that Google's own bucket names for the same version (storage.googleapis.com/chrome-for-testing-public). */
export const PIN = {
  revision: '1260',
  version: '161.0.8219.4',
  sha256: { 'mac-arm64': 'b2385885acf7cf1ce8623b8e47eb8512b148a5ba48faa821f2da0bbaad70fb3b' },
};
const HOST = `${{ darwin: 'mac', linux: 'linux' }[process.platform]}${process.platform === 'linux' && process.arch === 'x64' ? '64' : `-${process.arch}`}`;
const core = path.dirname(createRequire(import.meta.url).resolve('playwright-core/package.json'));
const INSTALL = 'node web/scripts/shell.mjs --install';
export class ShellError extends Error {}
/** Where Playwright keeps its browsers: its own rule, read again at every call, because Playwright decides the folder once, when it is loaded. Nothing or an empty value means the cache of the user, `0` means beside playwright-core, a relative path begins at INIT_CWD, and npm may set them too. */
export function folderOf() {
  const read = (name) =>
    [name, `npm_config_${name.toLowerCase()}`, `npm_package_config_${name.toLowerCase()}`]
      .map((one) => process.env[one])
      .find((value) => value !== undefined);
  const named = read('PLAYWRIGHT_BROWSERS_PATH');
  if (named === '0') return path.join(core, '.local-browsers');
  const cache =
    process.platform === 'darwin'
      ? path.join(os.homedir(), 'Library/Caches')
      : process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache');
  return path.resolve(read('INIT_CWD') || process.cwd(), named || path.join(cache, 'ms-playwright'));
}

/** The checked path of the shell. Throws a sentence that says what to do. */
export async function shellOf({
  pin = PIN,
  descriptors = JSON.parse(readFileSync(path.join(core, 'browsers.json'), 'utf8')).browsers,
  folder = null,
} = {}) {
  const wanted = descriptors.find(({ name }) => name === 'chromium-headless-shell');
  if (wanted?.revision !== pin.revision || wanted.browserVersion !== pin.version)
    throw new ShellError(
      `playwright-core now wants ${NAME} r${wanted?.revision} (${wanted?.browserVersion}), and web/scripts/shell.mjs knows r${pin.revision} (${pin.version}). Compare the new zip with Google's MD5 and write its sha256 there`,
    );
  const at = folder ?? folderOf();
  const file = path.join(at, `chromium_headless_shell-${pin.revision}`, `${NAME}-${HOST}`, NAME);
  if (!existsSync(file)) throw new ShellError(`${NAME} r${pin.revision} is not installed in ${at}. Run: ${INSTALL}`);
  const real = realpathSync(file);
  if (path.basename(real) !== NAME) throw new ShellError(`${file} leads to ${path.basename(real)}, which may open windows`);
  const want = pin.sha256[HOST];
  if (!want) throw new ShellError(`no sha256 is written for ${HOST}`);
  const hash = createHash('sha256');
  for await (const part of createReadStream(real, { highWaterMark: 1 << 22 })) hash.update(part);
  const got = hash.digest('hex');
  if (got !== want)
    throw new ShellError(
      `${file} is not the program that was checked: sha256 ${got.slice(0, 16)}..., expected ${want.slice(0, 16)}.... Delete chromium_headless_shell-${pin.revision} and run: ${INSTALL}`,
    );
  return real;
}
/** Every process with its whole command line. The short name would do on macOS, but Linux cuts it to 15 letters. */
const PS = ['-axwwo', 'pid=,ppid=,args='];
const processes = () => spawnSync('/bin/ps', PS, { encoding: 'utf8', maxBuffer: 1 << 28 }).stdout;
const listOf = (text) =>
  text
    .split('\n')
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line))
    .filter(Boolean)
    .map(([, id, parent, args]) => ({ id: Number(id), parent: Number(parent), args }))
    .filter(({ args }) => !args.endsWith(` ${PS.join(' ')}`));
const below = (all, top) => all.filter(({ parent }) => parent === top).flatMap((one) => [one, ...below(all, one.id)]);
/** What this process has started and what still runs. */
export const children = (pid = process.pid) => below(listOf(processes()), pid);
/** One launch is found by its own argument, so a server or a worker that starts at the same moment has nothing to do with it. The answer is the first program in it that is not `file`, or null. */
export function strangerIn(text, mark, file) {
  const all = listOf(text);
  const own = all.filter(({ args }) => args.includes(mark));
  if (!own.length) return 'nothing';
  return (
    own
      .flatMap((one) => [one, ...below(all, one.id)])
      .find(({ args }) => args !== file && !args.startsWith(`${file} `))
      ?.args.split(' --')[0] ?? null
  );
}
/** Starts it. In a slot of the gate it carries `--ck-slot=<CK_SLOT>`: Playwright gives a browser its own process group, so only this mark tells the next part that an earlier one still runs. What really runs is looked up once more in the list of the system. */
export async function launch({ args = [], ...options } = {}) {
  const file = await shellOf(options);
  const { chromium } = await import('playwright-core');
  const mark = `--ck-launch=${randomUUID()}`;
  const { CK_SLOT } = process.env;
  const browser = await chromium.launch({
    executablePath: file,
    headless: true,
    args: [...args, ...(CK_SLOT ? [`--ck-slot=${CK_SLOT}`] : []), mark],
  });
  const other = strangerIn(processes(), mark, file) ?? (browser.version() === PIN.version ? null : `version ${browser.version()}`);
  if (other) {
    await browser.close();
    throw new ShellError(`${other} was started instead of ${NAME} ${PIN.version}`);
  }
  return browser;
}
if (import.meta.main) {
  try {
    if (process.argv.includes('--install')) {
      const { status } = spawnSync(process.execPath, [path.join(core, 'cli.js'), 'install', '--only-shell', 'chromium'], {
        stdio: 'inherit',
        env: { ...process.env, PLAYWRIGHT_SKIP_BROWSER_GC: '1' },
      });
      if (status) throw new ShellError('the download failed');
    }
    console.log(await shellOf());
  } catch (error) {
    console.log(`FAIL: ${error instanceof ShellError ? error.message : error.stack}`);
    process.exitCode = 1;
  }
}
