// Takes one rule out of scripts/slot.mjs or scripts/part.mjs at a time. check/slot-cases.mjs has to notice.
//   node web/check/plant-slot.mjs [--shell <module with launch()>] [name ...]
// Exit code 75: this machine was too slow to say it about some of them. Run those again.
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { availableParallelism, loadavg, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { shell: { type: 'string', default: fileURLToPath(new URL('../scripts/shell.mjs', import.meta.url)) } },
});
const scripts = fileURLToPath(new URL('../scripts/', import.meta.url));
const [SLOT, PART] = ['slot.mjs', 'part.mjs'];
/** The file, what goes wrong, the place, what stands there instead, and the case that has to notice. */
const plants = [
  [
    SLOT,
    'there is no lock',
    "spawn(process.execPath, [SLOT_LOCK, '--pool', pool, '--wait', String(wait), '--', ...part, ...args]",
    'spawn(part[0], [...part.slice(1), ...args]',
    'four gates at once',
  ],
  [SLOT, 'every gate has slots of its own', 'SLOT_LOCK_DIR: folder', 'SLOT_LOCK_DIR: `${folder}-${process.pid}`', 'four gates at once'],
  [SLOT, 'the slots are not those of slot-lock', '.local/state/slot-lock', '.local/state/slots', 'the slots of the command line'],
  [SLOT, 'the mark knows only the home folder', 'realpathSync.native(folder)', 'homedir()', 'two home folders with the same slots'],
  [SLOT, 'a link to the slots counts as other slots', 'realpathSync.native(folder)', 'folder', 'the same slots by another name'],
  [SLOT, 'a gate whose lock is killed passes', 'number ?? 1', 'number ?? 0', 'kill lock, with a browser'],
  [SLOT, 'a part has all the time of the world', 'limit * 1000', '2 ** 30', 'too slow'],
  [SLOT, 'a part that is blocked stays', '    child.kill();\n', '', 'too slow and blocked'],
  [SLOT, 'no slot counts as a failure', 'return { code, text }', 'return { code: Math.min(code, 1), text }', 'no slot in time'],
  [PART, 'the part does not see that its gate is gone', '() => process.exit(1)', '() => {}', 'kill gate, with a browser'],
  [PART, 'the part does not look for an old browser', 'if (pids.length === 0) break;', 'break;', 'a browser that does not end'],
  [
    PART,
    'every browser counts as an old one',
    'words.includes(mark)',
    "words.join(' ').includes('--ck-slot=')",
    'one home folder with two folders of slots',
  ],
  [PART, 'the part needs a PATH', "spawnSync('/bin/ps'", "spawnSync('ps'", 'a part without a PATH'],
  [PART, 'the part waits for an old browser for ever', 'tries === 50', 'tries === -1', 'a browser that does not end'],
];
const chosen = plants.filter(([, name]) => positionals.length === 0 || positionals.some((part) => name.includes(part)));
const folder = mkdtempSync(path.join(tmpdir(), 'plant-slot-'));
const start = performance.now();
const [found, wrong, broken, slow] = [[], [], [], []];
/** One case with the scripts of a folder. What was late runs once more, so the last answer counts. */
const run = async (folder, name) => {
  const args = [fileURLToPath(new URL('slot-cases.mjs', import.meta.url)), '--shell', values.shell, name];
  const child = spawn(process.execPath, args, { env: { ...process.env, CK_SCRIPTS: folder }, stdio: ['ignore', 'pipe', 'inherit'] });
  let text = '';
  child.stdout.on('data', (some) => (text += some));
  const code = await new Promise((resolve) => child.once('close', resolve));
  return {
    code,
    text: (text.split('\n').findLast((line) => line.startsWith(`WRONG ${name}: `) || line.startsWith(`slow  ${name}: `)) ?? '').slice(
      0,
      200,
    ),
  };
};
const real = (notices) => async () => {
  const { code, text } = await run(scripts, notices);
  if (code === 75) slow.push(notices);
  else if (code !== 0) broken.push(`WRONG the real scripts already fail: ${notices} (exit ${code}) ${text}`);
};
const bug =
  ([i, [file, name, from, to, notices]]) =>
  async () => {
    const parts = readFileSync(path.join(scripts, file), 'utf8').split(from);
    if (parts.length !== 2) {
      wrong.push(`WRONG ${name}: ${file} has ${parts.length - 1} times: ${from}`);
      return;
    }
    const copy = path.join(folder, String(i), 'web/scripts');
    cpSync(scripts, copy, { recursive: true });
    symlinkSync(path.resolve(scripts, '../../harness'), path.join(folder, String(i), 'harness'));
    writeFileSync(path.join(copy, file), parts.join(to));
    const { code, text } = await run(copy, notices);
    // On a busy computer something that never happens is only late. When the real scripts pass now, it was the bug.
    const isNever = code === 75 && /did not (happen|end) in \d+ s/.test(text) && (await run(scripts, notices)).code === 0;
    if (isNever || (code === 1 && text.startsWith(`WRONG ${notices}: `))) found.push(`found ${name}: ${notices}`);
    else if (code === 75) slow.push(name);
    else wrong.push(`WRONG ${name}: ${notices} does not notice it (exit ${code}) ${text}`);
  };
// A case that fails without a bug would find every one of them, so the real scripts run too.
const queue = [...[...new Set(chosen.map(([, , , , notices]) => notices))].map(real), ...[...chosen.entries()].map(bug)];
const lane = async () => {
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) await next();
};
await Promise.all(Array.from({ length: Math.max(2, Math.floor(availableParallelism() / 3)) }, lane));
rmSync(folder, { recursive: true, force: true });
const bad = broken.length > 0 ? broken : wrong;
console.log((broken.length > 0 ? broken : [...found, ...wrong]).join('\n'));
const code = bad.length > 0 || chosen.length === 0 ? 1 : slow.length > 0 ? 75 : 0;
console.log(
  code === 75
    ? `too slow to say, loadavg ${loadavg()[0].toFixed(2)} on ${availableParallelism()} cores: ${slow.map((name) => `'${name}'`).join(' ')}`
    : `${code === 0 ? 'ok' : 'FAIL'} ${chosen.length} planted, ${bad.length} wrong, ${((performance.now() - start) / 1000).toFixed(1)} s`,
);
process.exitCode = code;
