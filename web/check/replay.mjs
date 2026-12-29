// node web/check/replay.mjs <file>   Runs again what `ckTrace()` has written down.
// Exit 1 when an event breaks a promise, 2 when nothing breaks but the end is another one: then the trace comes from another version of the page.
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { update as theUpdate } from '../src/state/page.ts';
import { broken as thePromises } from '../src/state/promises.ts';

/** The values that stand in several places are one value again, because the promises compare some of them by identity. */
export function unpack(text) {
  const { v, build, run, shared } = JSON.parse(text);
  if (v !== 1) throw new Error(`this file has version ${v}, and only 1 is known`);
  const empty = (value) => (Array.isArray(value) ? [] : '$map' in value ? new Map() : {});
  const all = shared.map(empty);
  const back = (value) => {
    if (typeof value !== 'object' || value === null) return value;
    return '$shared' in value ? all[value.$shared] : fill(empty(value), value);
  };
  function fill(made, value) {
    if (Array.isArray(value)) made.push(...value.map(back));
    else if ('$map' in value) for (const [key, part] of value.$map) made.set(key, back(part));
    else for (const [name, part] of Object.entries(value)) made[name] = back(part);
    return made;
  }
  for (const [place, value] of shared.entries()) fill(all[place], value);
  return { build, run: back(run) };
}

export function replay({ start, events, end }, update = theUpdate, promises = thePromises) {
  let state = start;
  let first = null;
  for (const [index, { ms, event }] of events.entries()) {
    const step = update(state, event);
    const promise = promises(state, event, step);
    if (promise !== null) first ??= { promise, event: event.type, index, ms };
    state = step[0];
  }
  return { first, isSame: isDeepStrictEqual(state, end) };
}

if (import.meta.main) {
  const { build, run } = unpack(readFileSync(process.argv[2] ?? 0, 'utf8'));
  const { first, isSame } = replay(run);
  console.log(`${run.events.length} events of build ${build}`);
  console.log(
    first === null ? 'no promise is broken' : `${first.promise}: broken by event ${first.index}, ${first.event}, after ${first.ms} ms`,
  );
  console.log(`the end is ${isSame ? 'the recorded one' : 'another one'}`);
  process.exit(first !== null ? 1 : isSame ? 0 : 2);
}
