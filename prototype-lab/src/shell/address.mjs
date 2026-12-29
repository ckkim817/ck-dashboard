// The address is the state: the same address always shows the same scene, and the tools drive the lab through it.
//   /?w=1..5&data=demo|live|cycle|rich|busy&parent=<key>&done=<key,key>&inspect=<key>&from=<first criterion>&poll=<seconds>

import { DATA } from '../model/load.mjs';

const KEY = /^[A-Za-z][A-Za-z0-9]*-\d+$/;
const LAST = 5;

const keyOf = (text) => (KEY.test(text ?? '') ? text.toUpperCase() : null);
const whole = (text) => (/^\d+$/.test(text ?? '') ? Number(text) : 0);

/** Anything that is missing or wrong becomes the default, so that every address shows something. */
export function parseAddress(search) {
  const query = new URLSearchParams(search);
  const world = whole(query.get('w'));
  const data = query.get('data');
  return {
    world: world >= 1 && world <= LAST ? world : 1,
    data: DATA.includes(data) ? data : 'demo',
    parent: keyOf(query.get('parent')),
    done: (query.get('done') ?? '').split(',').map(keyOf).filter(Boolean),
    inspect: keyOf(query.get('inspect')),
    from: whole(query.get('from')),
    poll: whole(query.get('poll')) || null,
  };
}

export function formatAddress({ world, data, parent, done, inspect, from, poll }) {
  const parts = [`w=${world}`, `data=${data}`];
  if (parent) parts.push(`parent=${parent}`);
  if (done.length) parts.push(`done=${done.join(',')}`);
  if (inspect) parts.push(`inspect=${inspect}`);
  if (inspect && from) parts.push(`from=${from}`);
  if (poll) parts.push(`poll=${poll}`);
  return `?${parts.join('&')}`;
}
