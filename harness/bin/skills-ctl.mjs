#!/usr/bin/env node
// Checks the agent skills of this repository and installs them for the agents on this machine.

import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { AGENTS, SkillsError, applySync, checkSkills, planSync } from '../lib/skills.mjs';

const DEFAULT_DIR = path.join(import.meta.dirname, '..', 'skills');
const NOTICES = path.join(import.meta.dirname, '..', '..', 'THIRD_PARTY_NOTICES.md');

const USAGE = `Usage:
  skills-ctl check [--dir <skills-root>] [--json]
  skills-ctl sync  [--dir <skills-root>] [--home <dir>] [--agents <claude,antigravity>]
                   [--dry-run] [--force] [--prune] [--json]
  skills-ctl --help

check reports every problem in the skills. sync checks first, then copies the skills to
<home>/.agents/skills and links them into the skills folder of each agent.

  --dir      folder with one folder per skill. Default: harness/skills of the checkout
             that this command is linked to
  --home     home folder to install into. Default: your home folder
  --agents   default: every agent that has a config folder
  --dry-run  show the plan and change nothing
  --force    replace what is in the way. Files and folders are moved to
             <home>/.agents/.skills-ctl-backups first
  --prune    remove installed skills that are gone from --dir

Exit codes: 0 success, 1 failure, 2 usage error, 3 refused because of a conflict`;

const EXIT_CODES = { usage: 2, invalid_dir: 2, sync_conflict: 3 };
const usageError = (message) => new SkillsError('usage', message);

const text = { type: 'string' };
const flag = { type: 'boolean' };
const COMMANDS = {
  check: { options: { dir: text }, run: check },
  sync: { options: { dir: text, home: text, agents: text, 'dry-run': flag, force: flag, prune: flag }, run: sync },
};

// ---------------------------------------------------------------------------------------------
// git
// ---------------------------------------------------------------------------------------------

/** Runs git inside `dir`, whatever repository the caller's environment points to. `null` means it failed. */
function gitIn(dir, env) {
  const clean = Object.fromEntries(Object.entries(env).filter(([name]) => !name.startsWith('GIT_')));
  return (...args) => {
    const { status, stdout } = spawnSync('git', ['-C', dir, ...args], {
      env: { ...clean, GIT_OPTIONAL_LOCKS: '0' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    });
    return { status, output: status === 0 ? stdout.trim() : null };
  };
}

/** Account part of `https://host/owner/repo` or `git@host:owner/repo`. */
function ownerOf(url) {
  const match = /^(?:[a-z][a-z0-9+.-]*:\/\/[^/]+\/|(?:[^@/\s]+@)?[^/:\s]+:)([^/\s]+)\/[^/]/i.exec(url ?? '');
  return match ? match[1] : null;
}

function originOwner(git, warnings) {
  const owner = ownerOf(git('remote', 'get-url', 'origin').output);
  if (!owner) {
    warnings.push({ code: 'source_unknown', message: 'the origin remote has no known owner, so the owner name was not searched for' });
  }
  return owner;
}

/** Warns when the skills to install are not what is on origin/main. */
function reviewState(git, warnings) {
  const unreviewed = (message) => warnings.push({ code: 'source_unreviewed', message });
  const changes = git('status', '--porcelain', '--', '.').output;
  if (changes) unreviewed('the skills folder has uncommitted changes');
  const { status } = git('merge-base', '--is-ancestor', 'HEAD', 'refs/remotes/origin/main');
  if (status === 1) unreviewed('HEAD is not on origin/main yet');
  if (changes === null || (status !== 0 && status !== 1)) {
    warnings.push({ code: 'source_unknown', message: 'the skills could not be compared with origin/main' });
  }
}

// ---------------------------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------------------------

function pathOption(values, name) {
  if (values[name] === '') throw usageError(`--${name} needs a path`);
  return values[name] === undefined ? undefined : path.resolve(values[name]);
}

function checked(values, env) {
  const dir = pathOption(values, 'dir') ?? DEFAULT_DIR;
  const git = gitIn(dir, env);
  const warnings = [];
  const isDefault = path.relative(DEFAULT_DIR, dir) === '';
  const { problems, ...result } = checkSkills({
    dir, owner: existsSync(dir) ? originOwner(git, warnings) : null, notices: isDefault ? [NOTICES] : [],
  });
  if (problems.length) {
    const count = problems.length === 1 ? '1 problem' : `${problems.length} problems`;
    throw new SkillsError('skills_invalid', `${count} in ${dir}`, { dir, problems });
  }
  return { result: { ...result, warnings }, git };
}

function check(values, { env }) {
  const { result } = checked(values, env);
  const lines = result.skills.map((skill) => `ok  ${skill.name}  ${skill.lines} lines, ${skill.bytes} bytes`);
  return { result, output: lines.join('\n') };
}

function parseAgents(value) {
  if (value === undefined) return undefined;
  const agents = value.split(',').map((agent) => agent.trim());
  const unknown = agents.find((agent) => !AGENTS.includes(agent));
  if (unknown !== undefined) throw usageError(`unknown agent ${JSON.stringify(unknown)}; known: ${AGENTS.join(', ')}`);
  return agents;
}

function describePlan({ skills, links, blocked }) {
  const line = ({ action, agent, name, path: file, backup, previousTarget }) => [
    action.padEnd(9), agent ? `${name} (${agent})` : name, file,
    backup && `backup: ${backup}`, previousTarget && `was a link to ${previousTarget}`,
  ].filter(Boolean).join('  ');
  return [...skills, ...links].map(line).concat(blocked.map((entry) => `blocked    ${entry.path}  ${entry.message}`)).join('\n');
}

function sync(values, { env, homedir }) {
  const agents = parseAgents(values.agents);
  const home = pathOption(values, 'home') ?? homedir();
  if (!statSync(home, { throwIfNoEntry: false })?.isDirectory()) throw usageError(`the home folder ${home} does not exist`);
  const { result: { dir, warnings }, git } = checked(values, env);
  reviewState(git, warnings);

  const claudeConfigDir = values.home === undefined && env.CLAUDE_CONFIG_DIR ? path.resolve(env.CLAUDE_CONFIG_DIR) : undefined;
  const plan = planSync({ dir, home, claudeConfigDir, agents, force: values.force, prune: values.prune });
  const dryRun = values['dry-run'] === true;
  const result = { dryRun, dir, skills: plan.skills, links: plan.links, warnings: [...warnings, ...plan.warnings] };
  if (plan.conflict) {
    throw new SkillsError('sync_conflict', 'nothing was changed, because something is in the way. --force replaces "conflict" '
      + 'entries and keeps a backup; blocked paths must be fixed by hand', { ...result, blocked: plan.blocked });
  }
  if (!dryRun) applySync(plan);
  return { result, output: `${describePlan(plan)}${dryRun ? '\nDry run: nothing was changed' : ''}` };
}

// ---------------------------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------------------------

function runCommand(argv, ctx) {
  if (argv.includes('--help') || argv[0] === '-h') return { result: { usage: USAGE }, output: USAGE };
  const [name, ...args] = argv;
  if (!Object.hasOwn(COMMANDS, name ?? '')) throw usageError(name ? `unknown command: ${name}` : 'a command is required; see --help');
  const { options, run } = COMMANDS[name];
  let values;
  try {
    ({ values } = parseArgs({ args, options: { ...options, json: flag }, strict: true }));
  } catch (error) {
    throw usageError(error.message);
  }
  return run(values, ctx);
}

/** Runs one command and returns its exit code. */
export function main(argv, { env = process.env, homedir = os.homedir, stdout = process.stdout, stderr = process.stderr } = {}) {
  const json = argv.includes('--json');
  const warnAll = (warnings = []) => warnings.forEach(({ code, message }) => stderr.write(`warning: ${message} [${code}]\n`));
  try {
    const { result, output } = runCommand(argv, { env, homedir });
    warnAll(result.warnings);
    stdout.write(`${json ? JSON.stringify({ ok: true, result }) : output}\n`);
    return 0;
  } catch (error) {
    const code = error instanceof SkillsError ? error.code : 'internal';
    const { message, data } = error;
    warnAll(data?.warnings);
    if (json) stdout.write(`${JSON.stringify({ ok: false, error: { code, message, ...(data && { data }) } })}\n`);
    stderr.write(`skills-ctl: ${message} [${code}]\n`);
    if (code === 'sync_conflict') stderr.write(`${describePlan(data)}\n`);
    for (const problem of data?.problems ?? []) stderr.write(`${problem.file}:${problem.line}: ${problem.message} [${problem.code}]\n`);
    return EXIT_CODES[code] ?? 1;
  }
}

if (import.meta.main) {
  // A closed pipe (`skills-ctl check | head`) is not an error.
  process.stdout.on('error', (error) => { if (error.code !== 'EPIPE') throw error; });
  process.exitCode = main(process.argv.slice(2));
}
