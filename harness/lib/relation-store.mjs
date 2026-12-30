// Relations that were read before, kept as files so that a snapshot reads only the issues that changed. Orca has no command that lists the
// relations of many issues, and one read per issue is most of the time of a snapshot. Every file can be deleted: the next read writes it again.
//
//   <state>/relations/issues/<workspace>/<KEY>.json   the record of one issue
//   <state>/relations/generations/<KEY>               a random value, replaced around every write of a relation of that issue
//   <state>/relations/generations/all                 the same for every issue
//
// A record holds the generation from before its read. So a read that overlaps a write, even one of another process, may save old relations
// afterwards, but nobody uses them. A record names issues by key and id only, never by title.

import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ISSUE_KEY_RE } from './roadmap-meta.mjs';

const VERSION = 1;
/** Linear sets `updatedAt` a moment before a relation can be read, and its clock is not ours. */
const SETTLE_MS = 60_000;
const WORKSPACE_RE = /^[A-Za-z0-9-]+$/;

/** Same-directory temp file plus rename. The random name keeps two saves of one process apart. */
async function writeAtomic(file, content) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, content, { mode: 0o600, flag: 'wx' });
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

const isRecord = (record) => record?.version === VERSION && Array.isArray(record.relations)
  && record.relations.every((relation) => ISSUE_KEY_RE.test(relation?.relatedIssue?.identifier));

/** No method throws: a store that does not work is the same as an empty one. */
export function createRelationStore({ env = process.env, homedir = os.homedir } = {}) {
  let usable = true;

  const inRoot = (...names) => path.join(
    env.ROADMAP_HARNESS_STATE_DIR || path.join(homedir(), '.local', 'state', 'roadmap-harness'), 'relations', ...names);
  const makeFolder = (folder) => mkdir(folder, { recursive: true, mode: 0o700 });

  /** Null when the names cannot be part of a path. */
  function recordFile(workspaceId, key) {
    if (typeof workspaceId !== 'string' || !WORKSPACE_RE.test(workspaceId) || !ISSUE_KEY_RE.test(key)) return null;
    return inRoot('issues', workspaceId, `${key.toUpperCase()}.json`);
  }

  /** Only a missing file means "never written". Any other error has to stop the caller, because it can hide a write. */
  async function readGeneration(key) {
    const parts = await Promise.all(['all', key.toUpperCase()].map((name) => (
      readFile(inRoot('generations', name), 'utf8').catch((error) => {
        if (error.code === 'ENOENT') return '';
        throw error;
      }))));
    return parts.join('/');
  }

  return {
    /** The relations of a listed issue, or null when they have to be read. */
    async get(workspaceId, issue) {
      const file = recordFile(workspaceId, issue.identifier);
      if (!usable || !file) return null;
      try {
        const [generation, record] = await Promise.all([readGeneration(issue.identifier), readFile(file, 'utf8').then(JSON.parse)]);
        const isCurrent = isRecord(record) && record.generation === generation
          && record.id === issue.id && record.updatedAt === issue.updatedAt;
        return isCurrent ? record.relations : null;
      } catch {
        return null;
      }
    },

    /** Call it right before the relations are read, and give the answer to `put`. Null: they cannot be kept. */
    async begin(key) {
      if (!usable || !ISSUE_KEY_RE.test(key)) return null;
      try {
        // First the folder, then the generation: `forget` takes a missing folder as proof that no read has begun.
        await makeFolder(inRoot('generations'));
        return await readGeneration(key);
      } catch {
        return null;
      }
    },

    /** Keeps a complete list. `issue` comes from the same answer as the relations, `startedAt` is in milliseconds. */
    async put(workspaceId, issue, relations, { generation, startedAt }) {
      const file = recordFile(workspaceId, issue.identifier);
      const isSettled = startedAt - Date.parse(issue.updatedAt) >= SETTLE_MS; // false for a date that cannot be read
      if (!usable || !file || generation === null || !isSettled) return;
      try {
        const record = {
          version: VERSION,
          generation,
          id: issue.id,
          updatedAt: issue.updatedAt,
          relations: relations.map(({ id, type, direction, relationship, relatedIssue }) => ({
            id, type, direction, relationship, relatedIssue: { id: relatedIssue?.id, identifier: relatedIssue?.identifier },
          })),
        };
        await makeFolder(path.dirname(file));
        await writeAtomic(file, JSON.stringify(record));
      } catch { /* the next snapshot reads this issue again */ }
    },

    /** Call it before and after a write of a relation. `refs` are keys; anything else, such as a UUID, stands for every issue. */
    async forget(refs) {
      const names = refs.every((ref) => ISSUE_KEY_RE.test(ref)) ? refs.map((ref) => ref.toUpperCase()) : ['all'];
      const results = await Promise.allSettled(names.map((name) => writeAtomic(inRoot('generations', name), randomUUID())));
      if (results.some(({ reason }) => reason && reason.code !== 'ENOENT')) usable = false;
    },
  };
}
