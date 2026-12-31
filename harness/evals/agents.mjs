// Puts one question to Claude Code, on the subscription of this computer and without tools, and returns the answer, or why there is none.
// The child gets a small, fixed environment, so it reports nothing to Orca and inherits no session settings.
import { spawn } from 'node:child_process';

const KEEP = ['HOME', 'PATH', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'LANG', 'LC_ALL', 'TERM'];
const cleanEnv = () => Object.fromEntries(KEEP.filter((name) => process.env[name]).map((name) => [name, process.env[name]]));

const running = new Set();
/** Kills a call with everything it started. False when nothing of it is left. */
function kill(child) {
  try {
    process.kill(-child.pid, 'SIGKILL');
    return true;
  } catch (error) {
    if (error.code !== 'ESRCH' && error.code !== 'EPERM') throw error;
    return false;
  }
}
/** A helper that is just being started misses a signal to its group, so the signal is repeated until nothing is left. */
function end(child) {
  if (kill(child)) setTimeout(end, 20, child);
}
/** Ends every call that is still running. For the exit of the process, where no timer runs any more. */
export function killAll() {
  const clock = new Int32Array(new SharedArrayBuffer(4));
  for (let i = 0; i < 200 && [...running].filter(kill).length > 0; i += 1) Atomics.wait(clock, 0, 0, 5);
}

function run(command, args, { cwd, timeoutMs }) {
  return new Promise((resolve) => {
    // Its own process group, so that a helper it started cannot outlive the call or keep the pipe open.
    const child = spawn(command, args, { cwd, env: cleanEnv(), stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    const [out, err] = [[], []];
    let late = false;
    child.stdout.on('data', (chunk) => out.push(chunk));
    child.stderr.on('data', (chunk) => err.push(chunk));
    const timer = setTimeout(() => { late = true; kill(child); }, timeoutMs);
    const finish = (code, signal, failure) => {
      clearTimeout(timer);
      running.delete(child);
      resolve({ code, signal, late, failure, stdout: Buffer.concat(out).toString(), stderr: Buffer.concat(err).toString() });
    };
    child.on('spawn', () => running.add(child));
    child.on('error', (error) => finish(null, null, error.message));
    child.on('exit', () => end(child));
    child.on('close', (code, signal) => finish(code, signal));
  });
}

const events = (stdout) => stdout.split('\n').flatMap((line) => {
  try {
    return [JSON.parse(line)];
  } catch {
    return [];
  }
});

/** The first reason not to take the answer. An API error ends with subtype `success` and only `is_error` tells. */
function reasonOf({ code, signal, late, failure, stderr }, reported, tools) {
  if (failure) return `cannot start: ${failure}`;
  if (late) return 'time limit';
  if (code !== 0) return `exit ${code ?? signal}: ${stderr.trim().slice(-200)}`;
  if (reported) return reported;
  return tools.length > 0 ? `had or used a tool or skill: ${tools.join(', ')}` : null;
}

export const MODEL = 'claude-opus-5-6';
/** What a running call counts for, in dollars. A call that costs more stops the run: the CLI does not hold a limit for a single answer. */
export const RESERVE = 0.1;

/** Why the calls would not run on the Claude subscription of this computer, or null. Asks no model. The calls get the same environment. */
export async function authProblem(cwd) {
  const { stdout, failure } = await run('claude', ['auth', 'status', '--json'], { cwd, timeoutMs: 30_000 });
  if (failure) return `cannot start claude: ${failure}`;
  const [status] = events(stdout.replaceAll('\n', ' '));
  const { loggedIn, authMethod, apiProvider } = status ?? {};
  return loggedIn === true && authMethod === 'claude.ai' && apiProvider === 'firstParty' ? null
    : `claude must be logged in with a Claude subscription, not ${authMethod ?? 'nothing'} (${apiProvider ?? 'no provider'}): claude auth login`;
}

export async function ask(prompt, { cwd, effort, timeoutMs }) {
  const raw = await run('claude', ['-p', prompt, '--output-format', 'stream-json', '--verbose', '--model', MODEL, '--effort', effort,
    '--no-session-persistence', '--strict-mcp-config', '--no-chrome', '--safe-mode', '--disable-slash-commands', '--tools', ''], { cwd, timeoutMs });
  const list = events(raw.stdout);
  const init = list.find((event) => event.type === 'system' && event.subtype === 'init');
  const result = list.findLast((event) => event.type === 'result');
  const usd = Number.isFinite(result?.total_cost_usd) ? result.total_cost_usd : null;
  const tools = [
    ...(init?.tools ?? []), ...(init?.skills ?? []),
    ...list.filter((event) => event.type === 'assistant').flatMap((event) => event.message?.content ?? []).filter((part) => part.type === 'tool_use').map(({ name }) => name),
    ...(result?.permission_denials ?? []).map((one) => one.tool_name ?? 'denied tool'),
  ];
  const reported = !result ? 'no result'
    : result.is_error !== false || result.subtype !== 'success' ? `${result.subtype}: ${String(result.result ?? '').slice(0, 200)}`
      : init?.apiKeySource !== 'none' ? `paid with an API key: ${init?.apiKeySource ?? 'unknown'}`
        : list.some((event) => event.rate_limit_info?.isUsingOverage === true) ? 'the subscription is used up and extra usage is billed'
          : usd > RESERVE ? `one call cost ${usd} usd, more than ${RESERVE}` : null;
  return { error: reasonOf(raw, reported, tools), text: String(result?.result ?? ''), usd };
}
