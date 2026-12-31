// Stands in for the `claude` command line, so that no test calls a model. It prints the same event stream.
// installFakeAgents(dir, plan) puts it on a PATH folder. `plan.auth` replaces what `claude auth status` says.
// `plan.answers[arm][case]` lists what each run gets: a text, or a fault { api, key, overage, loaded, skill, exit, hang, tool, denied, garbage, silent, usd, delayMs, text }. The last entry repeats.
import { spawn } from 'node:child_process';
import { appendFileSync, chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export function installFakeAgents(dir, plan) {
  mkdirSync(path.join(dir, 'seen'), { recursive: true });
  writeFileSync(path.join(dir, 'plan.json'), JSON.stringify(plan));
  const file = path.join(dir, 'claude');
  writeFileSync(file, `#!/bin/sh\nexec '${process.execPath}' '${import.meta.filename}' '${dir}' "$@"\n`);
  chmodSync(file, 0o755);
  return dir;
}
/** Every call so far. The log can be read while a call writes to it, so only whole lines count. */
export const callsOf = (dir) => (existsSync(path.join(dir, 'log.jsonl')) ? readFileSync(path.join(dir, 'log.jsonl'), 'utf8').split('\n').slice(0, -1).map((line) => JSON.parse(line)) : []);

/** Which run of this question it is. Creating the file fails when another process was first. */
function runNumber(dir, name) {
  for (let run = 0; ; run += 1) {
    try {
      closeSync(openSync(path.join(dir, 'seen', `${name}.${run}`), 'wx'));
      return run;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
}

function main([dir, ...args]) {
  const plan = JSON.parse(readFileSync(path.join(dir, 'plan.json'), 'utf8'));
  if (args[0] === 'auth') {
    process.stdout.write(`${JSON.stringify(plan.auth ?? { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty' }, null, 2)}\n`);
    return;
  }
  const prompt = args[args.indexOf('-p') + 1];
  const id = /\[(\w+)\]/.exec(prompt)[1];
  const arm = prompt.includes(plan.newMark) ? 'new' : 'old';
  const run = runNumber(dir, `${arm}-${id}`);
  const list = plan.answers[arm]?.[id] ?? plan.answers[arm]?.['*'] ?? ['YES'];
  const entry = list[Math.min(run, list.length - 1)];
  const { text = 'YES', usd = 0.01, delayMs = 0, ...fault } = typeof entry === 'string' ? { text: entry } : entry;
  appendFileSync(path.join(dir, 'log.jsonl'), `${JSON.stringify({ id, arm, run, args, pid: process.pid, cwd: process.cwd(), env: Object.keys(process.env).sort(), at: Date.now() })}\n`);
  const print = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);
  if (fault.hang) {
    // A helper that keeps the pipe open, and a child that ignores the polite signal.
    spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: ['ignore', 'inherit', 'ignore'] });
    process.on('SIGTERM', () => {});
    setTimeout(() => {}, 60_000);
    return;
  }
  setTimeout(() => {
    appendFileSync(path.join(dir, 'done.jsonl'), `${JSON.stringify({ arm, id, run, at: Date.now() })}\n`);
    if (fault.garbage) { process.stdout.write('Welcome! Please sign in.\n'); return; }
    print({ type: 'system', subtype: 'init', apiKeySource: fault.key ?? 'none', tools: fault.loaded ? [fault.loaded] : [], skills: fault.skill ? [fault.skill] : [] });
    if (fault.tool) print({ type: 'assistant', message: { content: [{ type: 'tool_use', name: fault.tool, input: {} }] } });
    print({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
    print({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', isUsingOverage: Boolean(fault.overage) } });
    if (!fault.silent) {
      print({ type: 'result', subtype: fault.subtype ?? 'success', is_error: Boolean(fault.api), result: fault.api ? `API Error: 529 Overloaded. ${text}` : text,
        ...(usd === null ? {} : { total_cost_usd: usd }), permission_denials: fault.denied ? [{ tool_name: fault.denied }] : [] });
    }
    if (fault.exit) { process.stderr.write('boom\n'); process.exitCode = fault.exit; }
  }, delayMs);
}

if (process.argv[1] === import.meta.filename) main(process.argv.slice(2));
