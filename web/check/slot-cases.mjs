// scripts/slot.mjs with real processes and the real browser: ends each process of a gate at many moments, and looks who is next and what is left.
//   node web/check/slot-cases.mjs [--shell <module with launch()>] [case ...]
// Every case has a home folder of its own, so it never waits for the slots of this machine.
// Exit code 75: nothing is surely wrong, but something took too long while this computer had more to do than it has cores. Run those cases again.
import { execFile, spawn } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { availableParallelism, loadavg, tmpdir } from 'node:os';
import path from 'node:path';
import { setImmediate as immediate, setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';

import { folderOf } from '../scripts/shell.mjs';
const [me, SLOT_LOCK] = ['', '../../harness/bin/slot-lock.mjs'].map((file) => fileURLToPath(new URL(file, import.meta.url)));
const [mode, given] = process.argv.slice(2);
const own = mode === 'gate' || mode === 'part' ? JSON.parse(given) : null;
const log = (event) =>
  appendFileSync(path.join(own.dir, 'log'), `${JSON.stringify({ name: own.name, event, at: Date.now(), pid: process.pid })}\n`);

if (mode === 'gate') {
  const { inSlot } = await import(
    process.env.CK_SCRIPTS === undefined ? '../scripts/slot.mjs' : path.join(process.env.CK_SCRIPTS, 'slot.mjs')
  );
  const home = path.join(own.dir, `home-${own.name}`);
  mkdirSync(home);
  log('gate');
  const env = { HOME: home, PATH: own.path ?? process.env.PATH, TMPDIR: home, PLAYWRIGHT_BROWSERS_PATH: own.browsers };
  const { code, text } = await inSlot('browser', me, ['part', given], { env, wait: own.wait, limit: own.limit });
  console.log(text);
  process.exitCode = code;
} else if (mode === 'part') {
  log('begins');
  const { launch } = await import(own.shell);
  const browser = await launch({ args: [`--ck-case=${path.basename(own.dir)}-${own.name}`] });
  log('open');
  if (own.page === 'busy') {
    const tab = await browser.newPage();
    tab
      .evaluate(() => {
        for (;;);
      })
      .catch(() => {});
    await delay(100);
    log('busy');
  }
  if (own.page === 'blocked') for (;;);
  await delay(own.life);
  await browser.close();
  log('ends');
  process.exitCode = own.code;
} else await main();

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { shell: { type: 'string' } } });
  const shell = values.shell === undefined ? new URL('../scripts/shell.mjs', import.meta.url).href : path.resolve(values.shell);
  /** What only took too long. It says nothing about the code when this computer has more to do than it has cores, or was slow just before. */
  const late = (text, isSlow = false) => {
    const [load] = loadavg();
    return `${isSlow || load > availableParallelism() ? 'late' : 'WRONG'} at loadavg ${load.toFixed(2)}: ${text}`;
  };
  class TooLong extends Error {}
  const readTable = promisify(execFile);
  let next = null;
  let last = Promise.resolve();
  /** Every live process: no zombie, and on macOS (`E`) none that is about to be gone. All who ask before `ps` starts get the same answer. */
  const table = () => {
    next ??= last.then(async () => {
      next = null;
      const { stdout } = await readTable('ps', ['-A', '-ww', '-o', 'pid=,ppid=,pgid=,stat=,command='], { maxBuffer: 2 ** 28 });
      return stdout
        .split('\n')
        .map((line) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+([^\sEZ]+)\s+(.*)$/.exec(line))
        .filter((row) => row !== null)
        .map(([, pid, parent, group, , command]) => ({ pid: Number(pid), parent: Number(parent), group: Number(group), command }));
    });
    last = next;
    return last;
  };

  /** One case: a home folder, a log that all its processes write, and everything that was started for it. */
  const worldOf = () => {
    const home = realpathSync(mkdtempSync(path.join(tmpdir(), 'slot-cases-')));
    const file = path.join(home, 'log');
    writeFileSync(file, '');
    const id = path.basename(home);
    const { SLOT_LOCK_DIR, SLOT_LOCK_HELD, ...env } = process.env;
    const [groups, started, common] = [new Map(), [], {}];
    let most = 0;
    const events = () =>
      readFileSync(file, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line));
    const seen = (name, event) => events().find((one) => one.name === name && one.event === event);
    /** `gate`: whose part it is. When that has ended nothing is late any more. */
    const until = async (test, what, gate) => {
      const texts = () => started.map(({ text }) => text.trim()).join(' | ');
      for (const end = performance.now() + 20_000; performance.now() < end; await delay(25)) {
        const code = gate?.exitCode ?? gate?.signalCode ?? null;
        const got = await test();
        if (got) return got;
        if (code !== null) throw new Error(`${what} did not happen, its gate ended with ${code}: ${texts()}`);
      }
      throw new TooLong(`${what} did not happen in 20 s: ${texts()}`);
    };
    /** The live processes of the browser of one gate, or of all. The helpers have no mark of their own, so the group is remembered. */
    const browsers = async (name) => {
      const all = await table();
      for (const { group, command } of all) {
        const mark = command.split(' ').find((word) => word.startsWith(`--ck-case=${id}-`));
        if (mark !== undefined && !command.startsWith(process.execPath)) groups.set(group, mark.slice(`--ck-case=${id}-`.length));
      }
      const live = all.filter(({ group }) => groups.has(group));
      most = Math.max(most, new Set(live.map(({ group }) => groups.get(group)).filter((one) => !one.startsWith('other'))).size);
      return live.filter(({ group }) => name === undefined || groups.get(group) === name);
    };
    /** `home`: the home folder of the gate, `slots`: its SLOT_LOCK_DIR, `path`: the PATH of its part. `common` is for all gates of a case. */
    const gate = (name, options = {}) => {
      const config = {
        name,
        dir: home,
        shell,
        browsers: folderOf(),
        page: 'idle',
        life: 200,
        wait: 60,
        limit: 60,
        code: 0,
        ...common,
        ...options,
      };
      const child = spawn(process.execPath, [me, 'gate', JSON.stringify(config)], {
        env: { ...env, HOME: config.home ?? home, ...(config.slots && { SLOT_LOCK_DIR: config.slots }) },
        stdio: ['ignore', 'pipe', 'inherit'],
      });
      started.push(child);
      child.text = '';
      child.stdout.on('data', (some) => (child.text += some));
      const closed = new Promise((resolve) => child.once('close', (code, signal) => resolve(code ?? signal)));
      const tooLong = async () => {
        await delay(30_000, null, { ref: false });
        throw new TooLong(`${name} did not end in 30 s`);
      };
      child.over = Promise.race([closed, tooLong()]);
      // The case may have stopped before.
      child.over.catch(() => {});
      return child;
    };
    /** Everything of this case that is not a browser: gates, slot-lock, parts. */
    const programs = async () => (await table()).filter(({ command }) => command.includes(home) && command.startsWith(process.execPath));
    const clean = async () => {
      for (const { pid } of [...(await programs()), ...(await browsers())])
        try {
          process.kill(pid, 'SIGKILL');
        } catch {}
      rmSync(home, { recursive: true, force: true });
    };
    return { home, env: { ...env, HOME: home }, common, events, seen, until, browsers, gate, programs, clean, most: () => most };
  };

  /** Normally a part begins a third of a second after its gate. */
  const SLOW = 1000;
  /** The exit codes of these gates, and whether all of them have ended. */
  const watch = (gates) => {
    const all = { isOver: false, codes: Promise.all(gates.map(({ over }) => over)) };
    const end = () => (all.isOver = true);
    all.codes.then(end, end);
    return all;
  };
  /** Something of gate `a` is ended while gate `b` waits. Then `b` has its turn at once, alone, and nothing is left. */
  const ended =
    ({ who, when, page = 'idle', signal = 'SIGKILL', soon = 2000, options = {} }) =>
    async (world) => {
      const a = world.gate('a', { life: 1e8, page, ...options });
      const begins = await world.until(() => world.seen('a', 'begins'), 'the part of a', a);
      const isSlow = begins.at - world.seen('a', 'gate').at > SLOW;
      const b = world.gate('b');
      if (typeof when === 'number') await delay(when);
      else await world.until(() => world.seen('a', when) ?? (options.limit && a.exitCode === 75), `a: ${when}`, a);
      if (options.limit && !world.seen('a', when)) {
        await b.over;
        return { problems: [late('the time of a was over before its browser was open', isSlow)], note: '' };
      }
      await world.browsers();
      const lock = (await table()).find(({ parent, command }) => parent === a.pid && command.includes('slot-lock.mjs'))?.pid;
      const pids = { gate: a.pid, lock, part: begins.pid };
      const at = Date.now();
      for (const one of who)
        try {
          process.kill(pids[one], signal);
        } catch (error) {
          if (error.code !== 'ESRCH') throw error;
        }
      let left = 0;
      const turn = await world.until(
        async () => {
          const now = world.seen('b', 'begins');
          // In this order: whatever is in the table then was there when b had begun. `ps` takes up to 0.3 s on a busy machine.
          const live = await world.browsers('a');
          if (now !== undefined) left = live.filter(({ pid, group }) => pid === group).length;
          return now;
        },
        'the turn of b',
        b,
      );
      const codes = [await a.over, await b.over];
      const problems = [];
      if (turn.at - at > soon) problems.push(late(`b began after ${turn.at - at} ms`, isSlow));
      if (left > 0) problems.push('WRONG: the browser of a was still there when b began');
      if (codes[1] !== 0) problems.push(`WRONG: b ended with ${codes[1]}: ${b.text.trim()}`);
      if (!options.limit && (codes[0] === 0 || codes[0] === 75)) problems.push(`WRONG: a ended with ${codes[0]}`);
      if (options.limit && (codes[0] !== 75 || !/loadavg [\d.]+/.test(a.text)))
        problems.push(`WRONG: a ended with ${codes[0]}: ${a.text.trim()}`);
      return { problems, note: `b after ${turn.at - at} ms` };
    };

  /**
   * slot-lock takes the slot, starts its command and only then writes down the group of it. Whoever kills it in between sees the slot free while the
   * command begins. The gate closes the pipe then, so the part ends before it has a browser.
   */
  const early = async (world) => {
    const slot = path.join(world.home, '.local/state/slot-lock/browser/0');
    for (let round = 0; round < 10; round += 1) {
      const gates = [`a${round}`, `b${round}`].map((name) => world.gate(name));
      const all = watch(gates);
      let killed = null;
      while (killed === null && !all.isOver) {
        let names = [];
        try {
          names = readdirSync(slot);
        } catch {}
        const owner = names.find((name) => name.split('-').length === 3);
        if (owner !== undefined) {
          killed = Number(owner.split('-')[0]);
          process.kill(killed, 'SIGKILL');
        } else await immediate();
      }
      while (!all.isOver) await world.browsers();
      const both = (await all.codes).toSorted((x, y) => x - y);
      const isRight = both[0] === 0 && (killed === null ? both[1] === 0 : both[1] !== 0 && both[1] !== 75);
      if (!isRight) return { problems: [`WRONG: ended with ${both}: ${gates.map(({ text }) => text.trim()).join(' ')}`], note: '' };
      if (killed !== null) return { problems: [], note: `the other one passes, round ${round + 1}` };
    }
    return { problems: ['late: slot-lock was never seen in that moment'], note: '' };
  };

  /** The browser of gate `a` is stopped, so it does not end with its part. Gate `b` names it and does not begin. */
  const stuck =
    (optionsOf = () => [{}, {}]) =>
    async (world) => {
      const [first, second] = optionsOf(world);
      const a = world.gate('a', { life: 1e8, ...first });
      const { pid } = await world.until(() => world.seen('a', 'open'), 'the browser of a', a);
      const main = (await world.browsers('a')).find((one) => one.pid === one.group);
      process.kill(main.pid, 'SIGSTOP');
      process.kill(pid, 'SIGKILL');
      await a.over;
      const b = world.gate('b', second);
      const code = await b.over;
      await world.browsers();
      const problems = code === 75 && b.text.includes(String(main.pid)) ? [] : [`WRONG: b ended with ${code}: ${b.text.trim()}`];
      if (world.seen('b', 'begins') !== undefined) problems.push('WRONG: the part of b began');
      process.kill(-main.pid, 'SIGKILL');
      if ((await world.gate('c', second).over) !== 0) problems.push('WRONG: c did not pass after that');
      return { problems, note: 'b names it' };
    };
  /** Two folders of slots have nothing to do with each other, so gate `a` passes while the other browser is open. */
  const apart = (optionsOf, run) => async (world) => {
    const [first, second] = optionsOf(world);
    const other = world.gate('other', { life: 1e8, ...first });
    await world.until(() => world.seen('other', 'open'), 'the other browser', other);
    Object.assign(world.common, second);
    const { problems, note } = await run(world);
    if ((await world.browsers('other')).length === 0) problems.push('WRONG: the other browser is gone');
    other.kill('SIGKILL');
    await other.over;
    return { problems, note };
  };
  const passes = async (world) => {
    const a = world.gate('a');
    const code = await a.over;
    return { problems: code === 0 ? [] : [`WRONG: a ended with ${code}: ${a.text.trim()}`], note: 'a passes' };
  };
  /** A home folder and a longer one. In base64 the name of the first is the beginning of the second. */
  const homes = ({ home }) => {
    const short = path.join(home, 'u'.repeat(3 - ((Buffer.byteLength(home) + 1) % 3)));
    return [{ home: `${short}2` }, { home: short }];
  };

  const cases = {
    // The long ones first.
    'too slow and blocked': ended({ who: [], when: 'open', page: 'blocked', options: { limit: 3 }, soon: 10_000 }),
    'too slow': ended({ who: [], when: 'open', options: { limit: 3 }, soon: 5000 }),
    'four gates at once': async (world) => {
      const gates = ['a', 'b', 'c', 'd'].map((name) => world.gate(name));
      const all = watch(gates);
      while (!all.isOver) await world.browsers();
      const codes = await all.codes;
      const times = ['a', 'b', 'c', 'd']
        .map((name) => [world.seen(name, 'begins')?.at, world.seen(name, 'ends')?.at])
        .sort(([x], [y]) => x - y);
      const problems = codes.some((code) => code !== 0) ? [`WRONG: ended with ${codes}`] : [];
      if (times.some(([begins], i) => i > 0 && begins < times[i - 1][1])) problems.push('WRONG: two parts at once');
      return { problems, note: `${times.at(-1)[1] - times[0][0]} ms for all` };
    },
    'a browser that does not end': stuck(),
    'two home folders with the same slots': stuck(({ home }) =>
      ['one', 'two'].map((name) => ({ home: path.join(home, name), slots: path.join(home, 'slots') })),
    ),
    'the same slots by another name': stuck(({ home }) => {
      const [slots, link] = ['slots', 'link'].map((name) => path.join(home, name));
      mkdirSync(slots);
      symlinkSync(slots, link);
      return [{ slots }, { slots: link }];
    }),
    'the folder of the slots is gone': async (world) => {
      const a = world.gate('a', { life: 1e8 });
      await world.until(() => world.seen('a', 'open'), 'the browser of a', a);
      rmSync(path.join(world.home, '.local'), { recursive: true });
      const b = world.gate('b');
      const code = await b.over;
      const problems = code === 75 ? [] : [`WRONG: b ended with ${code}: ${b.text.trim()}`];
      if (world.seen('b', 'begins') !== undefined) problems.push('WRONG: the part of b began');
      a.kill('SIGKILL');
      await a.over;
      return { problems, note: 'b does not begin' };
    },
    'one home folder with two folders of slots': apart(
      ({ home }) => ['one', 'two'].map((name) => ({ slots: path.join(home, name) })),
      passes,
    ),
    'a home folder whose name goes on': apart(homes, passes),
    'a part without a PATH': (world) => {
      world.common.path = '/nonexistent';
      return passes(world);
    },
    'the slots of the command line': async (world) => {
      // Somebody else has the slot, and slot-lock itself says where the slots of this home folder are.
      // The command itself leaves the time of its end: this script may hear of it late.
      const ended = path.join(world.home, 'ended');
      spawn(process.execPath, [SLOT_LOCK, '--pool', 'browser', '--', '/bin/sh', '-c', 'sleep 2; touch "$0"', ended], {
        env: world.env,
        stdio: 'ignore',
      });
      const slot = path.join(world.home, '.local/state/slot-lock/browser/0');
      await world.until(() => {
        try {
          return readdirSync(slot).length > 0;
        } catch {
          return false;
        }
      }, 'the slot of slot-lock');
      const { problems, note } = await passes(world);
      if (!existsSync(ended) || world.seen('a', 'begins').at < statSync(ended).mtimeMs)
        problems.push('WRONG: a began while somebody else had the slot');
      return { problems, note };
    },
    'no slot in time': async (world) => {
      const a = world.gate('a', { life: 1e8 });
      await world.until(() => world.seen('a', 'open'), 'the browser of a', a);
      const at = Date.now();
      const b = world.gate('b', { wait: 1 });
      const code = await b.over;
      const took = Date.now() - at;
      const problems = code === 75 && /loadavg [\d.]+/.test(b.text) ? [] : [`WRONG: b ended with ${code}: ${b.text.trim()}`];
      if (world.seen('b', 'begins') !== undefined) problems.push('WRONG: the part of b began');
      if (took > 3000) problems.push(late(`b gave up after ${took} ms`));
      if ((await world.browsers('a')).length === 0) problems.push('WRONG: the browser of a is gone');
      a.kill('SIGKILL');
      await a.over;
      return { problems, note: `gave up after ${took} ms` };
    },
    'the exit code of the part': async (world) => {
      const code = await world.gate('a', { code: 3 }).over;
      return { problems: code === 3 ? [] : [`WRONG: ${code}`], note: '3' };
    },
    'the browser of somebody else': apart(homes, ended({ who: ['gate', 'lock', 'part'], when: 'open' })),
    ...Object.fromEntries([1, 2, 3, 4].map((i) => [`kill lock before it knows its command, ${i}`, early])),
    'a busy page': ended({ who: ['gate', 'lock', 'part'], when: 'busy', page: 'busy' }),
  };
  for (const who of ['gate', 'lock', 'part', 'gate lock', 'gate lock part'])
    for (const when of [0, 60, 120]) cases[`kill ${who}, ${when} ms after its start`] = ended({ who: who.split(' '), when });
  for (const who of ['gate', 'lock', 'part', 'gate lock', 'gate part', 'lock part', 'gate lock part'])
    cases[`kill ${who}, with a browser`] = ended({ who: who.split(' '), when: 'open' });
  // Playwright answers SIGTERM and SIGHUP by closing its browser, and the part goes on. After 5 s slot-lock kills it.
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'])
    for (const [who, soon] of [
      ['gate', 2000],
      ['lock', 7000],
    ])
      cases[`${signal} to ${who}`] = ended({ who: [who], when: 'open', signal, soon });

  /** A whole name means this case alone, and a part of a name every case that has it. */
  const isAsked = (name) => positionals.some((part) => (Object.hasOwn(cases, part) ? name === part : name.includes(part)));
  const names = Object.keys(cases).filter((name) => positionals.length === 0 || isAsked(name));
  const start = performance.now();
  let wrong = 0;
  const slow = [];
  const work = async (queue) => {
    for (let name = queue.shift(); name !== undefined; name = queue.shift()) {
      const world = worldOf();
      let result;
      try {
        result = await cases[name](world);
        const rest = async () => [...(await world.browsers()), ...(await world.programs())];
        await world
          .until(async () => (await rest()).length === 0, 'the end')
          .catch(async () => {
            for (const { pid, parent, command } of await rest())
              result.problems.push(late(`still there: ${pid} of ${parent}: ${command.slice(0, 200)}`));
          });
      } catch (error) {
        result = { problems: [error instanceof TooLong ? late(error.message) : `WRONG: ${error.message}`], note: '' };
      }
      if (world.most() > 1) result.problems.push(`WRONG: ${world.most()} browsers at once`);
      await world.clean();
      const word = result.problems.some((one) => one.startsWith('WRONG')) ? 'WRONG' : result.problems.length > 0 ? 'slow' : 'ok';
      if (word === 'WRONG') wrong += 1;
      if (word === 'slow') slow.push(name);
      console.log(`${word.padEnd(5)} ${name}: ${[...result.problems, result.note].filter(Boolean).join('; ')}`);
    }
  };
  const queue = [...names];
  await Promise.all(Array.from({ length: Math.max(2, Math.floor(availableParallelism() / 2)) }, () => work(queue)));
  // The other cases were a part of the load. So what was late runs once more, alone.
  if (names.length > 1) await work(slow.splice(0));
  if (slow.length > 0)
    console.log(
      `run again when it is quiet (loadavg ${loadavg()
        .map((value) => value.toFixed(2))
        .join(' ')} on ${availableParallelism()} cores): ${slow.map((name) => `'${name}'`).join(' ')}`,
    );
  console.log(
    `${wrong > 0 || names.length === 0 ? 'FAIL' : slow.length > 0 ? 'NO RESULT' : 'ok'} ${names.length} cases, ${wrong} wrong, ${slow.length} too slow to say, ${((performance.now() - start) / 1000).toFixed(1)} s`,
  );
  process.exitCode = wrong > 0 || names.length === 0 ? 1 : slow.length > 0 ? 75 : 0;
}
