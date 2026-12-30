// node web/check/schemas.mjs [harness]: is every schema exactly as wide as the real answers?
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import * as v from 'valibot';
import { loadServer } from './contract.mjs';
import { samples } from './samples.mjs';
import { RULES } from './schema-rules.mjs';
import { judge, ways } from './shape.mjs';
export const answers = async (harness) => samples(await loadServer(harness));
/** Every reader is a schema as a function: the same value for a real answer, and the first wrong place for one that the schema refuses. */
const READS = {
  readSnapshot: 'Snapshot',
  readOverview: 'Overview',
  readCreated: 'CreatedRoadmap',
  readSaved: 'SavedMeta',
  readPartial: 'Partial',
};
const readers = (schemas, all) =>
  Object.entries(READS).flatMap(([reader, name]) =>
    [...all[name].slice(0, 3), ...Object.keys(all[name][0]).map((key) => ({ ...all[name][0], [key]: undefined })), undefined]
      .filter((one) => {
        const { success, output, issues } = v.safeParse(schemas[name], one);
        const { why: _why, ...read } = schemas[reader](reader === 'readPartial' ? one : { ok: true, result: one });
        return !isDeepStrictEqual(read, success ? { ok: true, value: output } : { ok: false, at: v.getDotPath(issues[0]) ?? '' });
      })
      .map((one) => [reader, `not what its schema says about ${JSON.stringify(one)?.slice(0, 80)}`]),
  );
/** All that is wrong with the schemas and the reader, as [name, text]. `all` is what `answers` returned. */
export const widths = (schemas, all) => [
  ...Object.entries(all).flatMap(([name, list]) => judge(schemas[name], list, RULES[name]).map((text) => [name, text])),
  ...readers(schemas, all),
];
if (import.meta.main) {
  const schemas = await import('../src/core/schema.ts');
  const all = await answers(process.argv[2] ? path.resolve(process.argv[2]) : path.join(import.meta.dirname, '../../harness'));
  const wrong = widths(schemas, all);
  for (const [name, text] of wrong) console.log(`WRONG ${name}: ${text}`);
  for (const [name, list] of Object.entries(all))
    console.log(
      `${name}: ${list.length} real answers, ${ways(schemas[name]).size} ways, ${wrong.filter(([one]) => one === name).length} wrong`,
    );
  process.exitCode = wrong.length ? 1 : 0;
}
