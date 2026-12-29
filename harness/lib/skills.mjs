// Checks a folder of agent skills and installs it for every agent on this machine.
// `checkSkills` reads only. `planSync` reads and decides, `applySync` writes exactly that plan.
// This module starts no process: whatever needs git comes in from the caller.

import { createHash } from 'node:crypto';
import {
  chmodSync, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync,
  renameSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs';
import path from 'node:path';

export class SkillsError extends Error {
  constructor(code, message, data) {
    super(message);
    this.name = 'SkillsError';
    this.code = code;
    this.data = data;
  }
}

// ---------------------------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------------------------

export const BUDGETS = {
  default: { lines: 100, bytes: 6000 },
  'worker-rules': { lines: 50, bytes: 4700 },
};
export const DESCRIPTION = { min: 60, max: 280, total: 1500 };

/** Skills that ship with Orca, so a skill may refer to them although they are not in the folder. */
export const ORCA_SKILLS = ['orca-cli', 'orca-linear', 'orca-computer-use', 'orchestration'];

/** Text that must never reach a public repository. */
export const GUARDS = {
  home_path: /(?:\/(?:Users|home)\/|[A-Za-z]:\\Users\\)[A-Za-z0-9._-]+/,
  linear_workspace: /linear\.app\/[A-Za-z0-9-]+/,
  uuid: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i,
  // RFC 2606 reserves .invalid, .test and .example for nobody. Only the last label counts, so x.test.com is still an address.
  email: /\b(?!git@)[\w.+-]+@(?!example\.(?:com|org)\b|[\w.-]+\.(?:invalid|test|example)(?![\w-]|\.\w))[\w-]+\.[A-Za-z]{2,}/,
  secret: /\b(?:gh[pousr]_|github_pat_|lin_(?:api|oauth)_|sk-ant-|xox[abp]-|AKIA)[A-Za-z0-9_-]{8,}|-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  issue_key: /\b(?!(?:DEMO|UTF|SHA|ISO|RFC)-)[A-Z][A-Z0-9]{1,9}-\d+\b/,
  github_owner: /github\.com[/:](?!cursor\/plugins\b)[A-Za-z0-9][\w.-]*\//,
  orca_runtime_id: /\borca_session_id:|\b(?:task|ctx|run|term|msg)_[0-9a-f]{8,}\b/,
};

/** Names that only make sense in one agent product, and model names, which belong to lib/routing.mjs. */
export const VENDOR = /\.mdc\b|\.cursor\/|cursor-team-kit|subagent_type|generalPurpose|AskQuestion|AskUserQuestion|TodoWrite|\bTask tool\b|\bBugbot\b|\bGraphite\b|control-(?:ui|cli)\b|\/deslop\b|\bpoteto\b|\bbenny\b|disable-model-invocation|\bmcp__|\b(?:claude|gemini|gpt)-[a-z]*-?\d/;

/** Em dash, middle dot and two look-alikes. */
export const BANNED_PUNCT = /[\u2014\u00b7\u318d\u30fb]/;

const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const VERIFY_HEADINGS = ['Launch', 'Doctor', 'Drive', 'Evidence', 'Cleanup'];
const FEATURE_HEADINGS = ['Reach', 'Drive', 'Expected', 'Gotchas'];

// ---------------------------------------------------------------------------------------------
// File helpers
// ---------------------------------------------------------------------------------------------

const MARKER = '.skills-ctl.json';
const JUNK = '.DS_Store';
const byCodePoint = (a, b) => (a < b ? -1 : Number(a > b));

function lstatOrNull(file) {
  try {
    return lstatSync(file);
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw error;
  }
}

/** Every entry below a folder that is not a folder itself, as sorted relative paths. Symlinks are not followed. */
function listEntries(directory, prefix = '') {
  return readdirSync(path.join(directory, prefix), { withFileTypes: true })
    .flatMap((entry) => {
      const relative = path.posix.join(prefix, entry.name);
      return entry.isDirectory() ? listEntries(directory, relative) : [{ relative, isFile: entry.isFile() }];
    })
    .filter(({ relative, isFile }) => !(isFile && path.posix.basename(relative) === JUNK))
    .sort((a, b) => byCodePoint(a.relative, b.relative));
}

/**
 * Where a path leads once every symlink on the way is followed. Unlike `realpath`, this also answers for a target
 * that does not exist yet. `null` means the links form a loop.
 */
export function locate(file, hops = 0) {
  if (hops > 40) return null;
  const parent = path.dirname(file);
  if (parent === file) return file;
  const directory = locate(parent, hops);
  if (directory === null) return null;
  const here = path.join(directory, path.basename(file));
  if (!lstatOrNull(here)?.isSymbolicLink()) return here;
  return locate(path.resolve(directory, readlinkSync(here)), hops + 1);
}

// ---------------------------------------------------------------------------------------------
// check
// ---------------------------------------------------------------------------------------------

/** Lines with code fences blanked out, so that examples do not count as content. */
function linesOutsideFences(text) {
  let fence = null;
  return text.split('\n').map((line) => {
    const mark = /^ *(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && mark[2].trim() === '') fence = null;
      return '';
    }
    if (mark && !(mark[1][0] === '`' && mark[2].includes('`'))) {
      [, fence] = mark;
      return '';
    }
    return line;
  });
}

const headingsOf = (text) => new Set(linesOutsideFences(text)
  .map((line) => /^##\s+(.+?)\s*#*\s*$/.exec(line)?.[1])
  .filter(Boolean));

function checkFrontmatter(text, folder, report) {
  const [open, name, description, close] = text.split('\n');
  if (open !== '---' || close !== '---') {
    report('frontmatter', open === '---' ? 4 : 1, 'frontmatter must be exactly a name line and a description line between --- lines');
    return '';
  }
  if (name !== `name: ${folder}` || !SKILL_NAME.test(folder)) {
    report('frontmatter', 2, `expected "name: ${folder}", in lower-case kebab-case`);
  }
  let value;
  try {
    value = JSON.parse(/^description: (".*")$/.exec(description)[1]);
  } catch {
    report('frontmatter', 3, 'description must be a one-line double-quoted JSON string');
    return '';
  }
  const { length } = [...value];
  if (length < DESCRIPTION.min) report('frontmatter', 3, `description has ${length} characters, the minimum is ${DESCRIPTION.min}`);
  if (length > DESCRIPTION.max) report('budget', 3, `description has ${length} characters, the limit is ${DESCRIPTION.max}`);
  if (!value.includes('Use when')) report('frontmatter', 3, 'description must say when to load the skill, with "Use when"');
  return value;
}

function checkLinks(text, file, boundary, report) {
  linesOutsideFences(text).forEach((line, index) => {
    const prose = line.replace(/(`+).*?\1/g, (code) => ' '.repeat(code.length));
    const targets = [
      ...prose.matchAll(/\]\(\s*(<[^>]*>|[^)\s]+)/g),
      ...prose.matchAll(/^ {0,3}\[[^\]]+\]:\s*(<[^>]*>|\S+)/g),
    ].map((match) => match[1].replace(/^<|>$/g, ''));
    for (const target of targets) {
      const relative = target.replace(/[?#].*$/, '');
      if (relative === '' || /^[a-z][a-z0-9+.-]*:/i.test(target)) continue;
      let resolved;
      try {
        resolved = path.resolve(path.dirname(file), decodeURIComponent(relative));
      } catch {
        resolved = path.resolve(path.dirname(file), relative);
      }
      const outside = boundary !== null && resolved !== boundary && !resolved.startsWith(boundary + path.sep);
      if (outside) report('broken_link', index + 1, `${target} leaves the skill folder`);
      else if (!existsSync(resolved)) report('broken_link', index + 1, `${target} does not exist`);
    }
  });
}

function checkSkillNames(text, known, report) {
  for (const match of text.matchAll(/\bthe\s+`([^`\n]+)`\s+skill\b/gi)) {
    if (!known.has(match[1])) {
      report('unknown_skill', text.slice(0, match.index).split('\n').length, `there is no skill named ${match[1]}`);
    }
  }
}

function checkForbiddenText(text, { owner, vendor }, report) {
  const ownerPattern = owner ? new RegExp(`\\b${RegExp.escape(owner)}\\b`, 'i') : null;
  text.split('\n').forEach((line, index) => {
    for (const [name, pattern] of Object.entries(GUARDS)) {
      if (pattern.test(line)) report('public_guard', index + 1, `${name}: private data must not be in a public repository`);
    }
    if (ownerPattern?.test(line)) report('public_guard', index + 1, 'origin_owner: the account that owns the origin remote is named here');
    if (vendor && VENDOR.test(line)) report('vendor_term', index + 1, `${VENDOR.exec(line)[0]} is tied to one agent product or model`);
    if (BANNED_PUNCT.test(line)) report('banned_punct', index + 1, 'use a comma, slash, colon, parentheses or a new sentence instead');
  });
}

function checkVerifyContract(directory, report) {
  const missing = (file, wanted) => {
    const found = headingsOf(readFileSync(path.join(directory, file), 'utf8'));
    return wanted.filter((heading) => !found.has(heading));
  };
  const requireHeadings = (file, wanted) => {
    const absent = missing(file, wanted);
    if (absent.length) report(file, 'verify_contract', 1, `missing "##" headings: ${absent.join(', ')}`);
  };
  requireHeadings('SKILL.md', VERIFY_HEADINGS);
  const files = listEntries(directory).filter((entry) => entry.isFile).map((entry) => entry.relative);
  if (!files.includes('features/README.md')) report('features/README.md', 'verify_contract', 1, 'the feature index is missing');
  const features = files.filter((file) => /^features\/[^/]+\.md$/.test(file) && file !== 'features/README.md');
  if (!features.length) report('features', 'verify_contract', 1, 'at least one feature file is needed');
  for (const file of features) requireHeadings(file, FEATURE_HEADINGS);
}

/**
 * Checks every skill below `dir` and collects all problems. `owner` is the account behind the origin remote, or null
 * when unknown. `notices` are extra files that get the public-repository checks only.
 */
export function checkSkills({ dir, owner = null, notices = [] }) {
  if (!lstatOrNull(dir) || !statSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
    throw new SkillsError('invalid_dir', `${dir} is not a folder`);
  }
  const top = readdirSync(dir, { withFileTypes: true }).sort((a, b) => byCodePoint(a.name, b.name));
  const folders = top.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  if (!folders.length) throw new SkillsError('invalid_dir', `${dir} contains no skills`);

  const problems = [];
  const reporter = (file) => (code, line, message) => problems.push({ code, file, line, message });
  const known = new Set([...folders, ...ORCA_SKILLS]);
  const skills = [];

  for (const { relative, isFile } of listEntries(dir)) {
    const report = reporter(relative);
    const file = path.join(dir, relative);
    if (!isFile) {
      report('unsafe_file', 1, 'only regular files can be installed, not symlinks or special files');
      continue;
    }
    const content = readFileSync(file);
    if (content.includes(0)) continue;
    const text = content.toString('utf8');
    checkForbiddenText(text, { owner, vendor: true }, report);
    checkSkillNames(text, known, report);
    const [folder, ...rest] = relative.split('/');
    if (relative.endsWith('.md')) checkLinks(text, file, rest.length ? path.join(dir, folder) : null, report);
  }

  for (const name of folders) {
    const file = path.join(dir, name, 'SKILL.md');
    const report = reporter(`${name}/SKILL.md`);
    if (!lstatOrNull(file)?.isFile()) {
      report('frontmatter', 1, 'SKILL.md is missing');
      continue;
    }
    const content = readFileSync(file);
    const text = content.toString('utf8');
    const description = checkFrontmatter(text, name, report);
    const lines = text.replace(/\n$/, '').split('\n').length;
    const budget = Object.hasOwn(BUDGETS, name) ? BUDGETS[name] : BUDGETS.default;
    if (lines > budget.lines) report('budget', budget.lines + 1, `${lines} lines, the limit is ${budget.lines}`);
    if (content.length > budget.bytes) report('budget', 1, `${content.length} bytes, the limit is ${budget.bytes}`);
    if (name.startsWith('verify-')) {
      checkVerifyContract(path.join(dir, name), (relative, ...problem) => reporter(`${name}/${relative}`)(...problem));
    }
    skills.push({ name, lines, bytes: content.length, descriptionLength: [...description].length });
  }

  const totalDescriptionLength = skills.reduce((sum, skill) => sum + skill.descriptionLength, 0);
  if (totalDescriptionLength > DESCRIPTION.total) {
    reporter('.')('budget', 1, `descriptions have ${totalDescriptionLength} characters together, the limit is ${DESCRIPTION.total}`);
  }
  for (const notice of notices) {
    checkForbiddenText(readFileSync(notice, 'utf8'), { owner, vendor: false }, reporter(path.basename(notice)));
  }

  problems.sort((a, b) => byCodePoint(a.file, b.file) || a.line - b.line || byCodePoint(a.code, b.code));
  return { dir, skills, totalDescriptionLength, problems };
}

// ---------------------------------------------------------------------------------------------
// sync: reading the current state
// ---------------------------------------------------------------------------------------------

/** Hash of names, executable bits and contents. `null` when the folder holds anything but regular files. */
function digestFolder(directory) {
  const hash = createHash('sha256');
  for (const { relative, isFile } of listEntries(directory)) {
    if (!isFile) return null;
    if (relative === MARKER) continue;
    const file = path.join(directory, relative);
    const executable = (statSync(file).mode & 0o100) !== 0;
    const content = createHash('sha256').update(readFileSync(file)).digest('hex');
    hash.update(`${JSON.stringify([relative, executable, content])}\n`);
  }
  return hash.digest('hex');
}

/** Digest recorded at install time, or null when the marker is missing or damaged. */
function readMarker(directory) {
  const file = path.join(directory, MARKER);
  if (!lstatOrNull(file)?.isFile()) return null;
  try {
    const { schemaVersion, name, digest } = JSON.parse(readFileSync(file, 'utf8'));
    return schemaVersion === 1 && name === path.basename(directory) && typeof digest === 'string' ? digest : null;
  } catch {
    return null;
  }
}

const markerText = (name, digest) => `${JSON.stringify({ schemaVersion: 1, name, digest })}\n`;

/** `absent` or `folder` can be used as they are. Anything else on the way there is `blocked`. */
function parentState(directory) {
  const ancestors = [directory];
  while (path.dirname(ancestors[0]) !== ancestors[0]) ancestors.unshift(path.dirname(ancestors[0]));
  for (const ancestor of ancestors) {
    if (!lstatOrNull(ancestor)) return 'absent';
    try {
      if (!statSync(ancestor).isDirectory()) return 'blocked';
    } catch (error) {
      if (!['ENOENT', 'ENOTDIR', 'ELOOP'].includes(error.code)) throw error;
      return 'blocked';
    }
  }
  return 'folder';
}

export const AGENTS = ['claude', 'antigravity'];

function agentFolders(home, claudeConfigDir) {
  const config = { claude: claudeConfigDir ?? path.join(home, '.claude'), antigravity: path.join(home, '.gemini', 'config') };
  return AGENTS.map((agent) => ({ agent, config: config[agent], folder: path.join(config[agent], 'skills') }));
}

// ---------------------------------------------------------------------------------------------
// sync: deciding
// ---------------------------------------------------------------------------------------------

/**
 * Compares the skills in `dir` with what is installed under `home`. Writes nothing. The result carries the public
 * report (`skills`, `links`, `blocked`, `warnings`), whether anything conflicts, and the steps for `applySync`.
 */
export function planSync({ dir, home, claudeConfigDir, agents, force = false, prune = false }) {
  const root = path.join(home, '.agents');
  const store = path.join(root, 'skills');
  const storePath = locate(store);
  const storeBlocked = parentState(store) === 'blocked';
  const backups = path.join(root, '.skills-ctl-backups');

  const skills = [];
  const links = [];
  const blocked = [];
  const warnings = [];
  const steps = { store: [], links: [], pruneLinks: [], pruneStore: [] };

  const taken = new Set();
  const backupPath = (label) => {
    for (let n = 1; ; n += 1) {
      const candidate = path.join(backups, `${label}-${n}`);
      if (taken.has(candidate) || lstatOrNull(candidate)) continue;
      taken.add(candidate);
      return candidate;
    }
  };
  /** How to get an unwanted entry out of the way: a symlink is only noted, everything else is backed up. */
  const displace = (file, stat, label) => (stat.isSymbolicLink()
    ? { previousTarget: readlinkSync(file) } : { backup: backupPath(label) });

  if (storeBlocked) blocked.push({ path: store, message: 'this path cannot be used as a folder' });

  // Skills in the source, see table (2) of the spec.
  const sources = readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory())
    .map((entry) => entry.name).sort(byCodePoint);
  for (const name of sources) {
    const source = path.join(dir, name);
    const target = path.join(store, name);
    const digest = digestFolder(source);
    const entry = { name, action: 'conflict', path: target, digest };
    skills.push(entry);
    if (storeBlocked) continue;

    const stat = lstatOrNull(target);
    const installed = stat?.isDirectory() ? digestFolder(target) : null;
    const marker = stat?.isDirectory() ? readMarker(target) : null;
    // A folder in the place of the marker is not part of the digest, and no marker can be written over it.
    const markerBlocked = stat?.isDirectory() && lstatOrNull(path.join(target, MARKER))?.isDirectory();
    if (!stat) entry.action = 'create';
    else if (installed !== null && installed === digest && !markerBlocked) entry.action = marker === digest ? 'unchanged' : 'adopt';
    else if (installed !== null && installed === marker) entry.action = 'update';
    else if (force) Object.assign(entry, { action: 'replace' }, displace(target, stat, name));
    if (!['unchanged', 'conflict'].includes(entry.action)) steps.store.push({ ...entry, source });
  }

  // Installed skills that the source no longer has, see table (3).
  const installedNames = !storeBlocked && storePath && lstatOrNull(storePath) ? readdirSync(store).sort(byCodePoint) : [];
  for (const name of installedNames.filter((candidate) => !sources.includes(candidate))) {
    const target = path.join(store, name);
    const stat = lstatOrNull(target);
    if (!stat?.isDirectory() || !lstatOrNull(path.join(target, MARKER))) continue;
    const entry = { name, action: 'stale', path: target, digest: null };
    skills.push(entry);
    if (!prune) {
      warnings.push({ code: 'stale', message: `${name} is installed but no longer in the source; --prune removes it`, path: target });
      continue;
    }
    const installed = digestFolder(target);
    const clean = installed !== null && installed === readMarker(target);
    entry.action = clean || force ? 'remove' : 'conflict';
    if (!clean && force) entry.backup = backupPath(name);
    if (entry.action === 'remove') steps.pruneStore.push(entry);
  }
  skills.sort((a, b) => byCodePoint(a.name, b.name));
  const removed = steps.pruneStore.map((entry) => entry.name);

  // Agent folders and links, see tables (1), (4) and (5).
  const seen = new Map();
  for (const { agent, config, folder } of agentFolders(home, claudeConfigDir)) {
    const selected = agents ? agents.includes(agent) : lstatOrNull(config) !== null;
    const folderPath = locate(folder);
    const shared = folderPath !== null && folderPath === storePath;
    const unusable = !shared && parentState(folder) === 'blocked';
    if (unusable && selected) blocked.push({ path: folder, message: 'this path cannot be used as a folder' });
    if (unusable && !selected && removed.length) {
      warnings.push({ code: 'agent_unreadable', message: `links for ${agent} were not checked, because this path is not a folder`, path: folder });
    }

    const visit = (name, decide) => {
      const file = path.join(folder, name);
      const physical = folderPath && path.join(folderPath, name);
      // Two agents can share one folder. Then the link exists once and must be handled once.
      const known = physical && seen.get(physical);
      const decided = known ?? decide(file, lstatOrNull(file));
      if (!decided) return;
      if (physical) seen.set(physical, decided);
      const { step, ...report } = decided;
      links.push({ agent, name, path: file, ...report });
      if (step && !known) steps[step].push({ agent, name, path: file, ...report, folder, target: path.join(storePath, name) });
    };
    const isOurs = (file, stat, name) => stat.isSymbolicLink() && locate(file) === path.join(storePath, name);

    if (selected) {
      for (const name of sources) {
        if (shared) links.push({ agent, name, path: path.join(folder, name), action: 'unchanged' });
        else if (unusable || storePath === null) links.push({ agent, name, path: path.join(folder, name), action: 'conflict' });
        else {
          visit(name, (file, stat) => {
            if (!stat) return { action: 'create', step: 'links' };
            if (isOurs(file, stat, name)) return { action: 'unchanged' };
            return force ? { action: 'replace', ...displace(file, stat, `${agent}-${name}`), step: 'links' } : { action: 'conflict' };
          });
        }
      }
    }
    // Both agents are always looked at here, so that removing a skill leaves no dangling link behind.
    if (!shared && !unusable) {
      for (const name of removed) {
        visit(name, (file, stat) => {
          if (!stat) return null;
          if (isOurs(file, stat, name)) return { action: 'remove', step: 'pruneLinks' };
          warnings.push({ code: 'foreign_link', message: `${name} for ${agent} was not installed by this tool and stays`, path: file });
          return { action: 'keep' };
        });
      }
    }
  }

  return {
    skills,
    links,
    blocked,
    warnings,
    conflict: blocked.length > 0 || [...skills, ...links].some((entry) => entry.action === 'conflict'),
    root,
    store,
    // Install a skill before its links and remove links before their skill, so no link ever dangles.
    steps: [...steps.store, ...steps.links, ...steps.pruneLinks, ...steps.pruneStore],
  };
}

// ---------------------------------------------------------------------------------------------
// sync: writing
// ---------------------------------------------------------------------------------------------

const SCRATCH = '.skills-ctl-tmp-';

function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

/** Deletes a scratch folder. It can hold a copy of a read-only folder, whose entries could not be deleted as it is. */
function removeScratch(directory) {
  const unlock = (folder) => {
    chmodSync(folder, 0o700);
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (entry.isDirectory()) unlock(path.join(folder, entry.name));
    }
  };
  if (lstatOrNull(directory)?.isDirectory()) unlock(directory);
  rmSync(directory, { recursive: true, force: true });
}

/**
 * Scratch folders of runs that died. They hold copies of source files, and at most a copy of a user's entry whose
 * original is still in its place.
 */
function removeAbandonedScratch(root) {
  if (!lstatOrNull(root)) return;
  for (const name of readdirSync(root).filter((entry) => entry.startsWith(SCRATCH))) {
    const pid = Number.parseInt(name.slice(SCRATCH.length), 10);
    // This run has no scratch folder yet, so its own pid can only come from an older process.
    if (!(pid > 0) || pid === process.pid || !isRunning(pid)) removeScratch(path.join(root, name));
  }
}

function copySkill(source, target, name, digest) {
  for (const { relative } of listEntries(source)) {
    const file = path.join(target, relative);
    mkdirSync(path.dirname(file), { recursive: true });
    copyFileSync(path.join(source, relative), file);
    chmodSync(file, statSync(path.join(source, relative)).mode & 0o100 ? 0o755 : 0o644);
  }
  if (digestFolder(target) !== digest) throw new Error(`${name} changed while it was being copied`);
  writeFileSync(path.join(target, MARKER), markerText(name, digest));
}

/**
 * Copies a user's entry as it is, and fills the gaps when part of it is still there. `force: false` cannot do that:
 * it stops at the first symlink that is left.
 */
const COPY_MISSING = {
  recursive: true,
  verbatimSymlinks: true,
  preserveTimestamps: true,
  filter: (_, target) => lstatOrNull(target)?.isDirectory() ?? true,
};

/**
 * Carries out a plan without conflicts. Every visible change is one rename, unlink or new symlink, or the removal of
 * an entry that is already backed up, so a run that dies at any point can simply be repeated. `onStep` is called
 * around each of them and exists for tests.
 */
export function applySync(plan, { onStep = () => {} } = {}) {
  if (plan.conflict) throw new SkillsError('sync_conflict', 'a plan with conflicts cannot be applied');
  removeAbandonedScratch(plan.root);
  if (!plan.steps.length) return;

  const change = (action) => {
    onStep();
    action();
    onStep();
  };
  /** Clears `step.path` and returns how to undo that. The old entry goes to its backup or `spare`; a symlink is only noted. */
  const clear = (step, spare) => {
    if (lstatOrNull(step.path)?.isSymbolicLink()) {
      const target = readlinkSync(step.path);
      change(() => unlinkSync(step.path));
      return () => symlinkSync(target, step.path);
    }
    const away = step.backup ?? spare;
    if (step.backup) mkdirSync(path.dirname(step.backup), { recursive: true });
    try {
      change(() => renameSync(step.path, away));
      return () => renameSync(away, step.path);
    } catch (error) {
      if (!step.agent || error.code !== 'EXDEV') throw error;
    }
    // The agent's folder is on another file system. The copy gets its final name only once it is complete.
    cpSync(step.path, spare, COPY_MISSING);
    change(() => renameSync(spare, away));
    const restore = () => cpSync(away, step.path, COPY_MISSING);
    try {
      change(() => rmSync(step.path, { recursive: true }));
    } catch (error) {
      restore();
      throw error;
    }
    return restore;
  };
  /** Runs `put` in the place of the old entry, which comes back if that fails. */
  const replace = (step, spare, put) => {
    const restore = clear(step, spare);
    try {
      change(put);
    } catch (error) {
      restore();
      throw error;
    }
  };

  let scratch;
  try {
    mkdirSync(plan.root, { recursive: true });
    scratch = mkdtempSync(path.join(plan.root, `${SCRATCH}${process.pid}-`));
    plan.steps.forEach((step, index) => {
      const staged = path.join(scratch, `new-${index}`);
      const spare = path.join(scratch, `old-${index}`);
      if (step.action === 'remove') {
        if (step.agent) change(() => unlinkSync(step.path));
        else {
          if (step.backup) mkdirSync(path.dirname(step.backup), { recursive: true });
          change(() => renameSync(step.path, step.backup ?? spare));
        }
        return;
      }
      if (step.action === 'adopt') {
        writeFileSync(staged, markerText(step.name, step.digest));
        change(() => renameSync(staged, path.join(step.path, MARKER)));
        return;
      }
      let put;
      if (step.agent) {
        mkdirSync(step.folder, { recursive: true });
        const content = path.relative(locate(step.folder), step.target);
        put = () => symlinkSync(content, step.path);
      } else {
        mkdirSync(plan.store, { recursive: true });
        mkdirSync(staged);
        copySkill(step.source, staged, step.name, step.digest);
        put = () => renameSync(staged, step.path);
      }
      if (step.action === 'create') change(put);
      else replace(step, spare, put);
    });
  } catch (error) {
    throw new SkillsError('sync_failed', `The sync stopped: ${error.message}. Run it again to finish`, { path: error.path ?? null });
  } finally {
    if (scratch) removeScratch(scratch);
  }
}
