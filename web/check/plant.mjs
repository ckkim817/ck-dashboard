import { readFileSync } from 'node:fs';
import { bench } from './bench.mjs';
import { explore } from './explore.ts';
import { SMALL } from './worlds.ts';
const source = readFileSync(new URL('../src/state/page.ts', import.meta.url), 'utf8');
const only = process.argv[2];
const part = process.argv[3]?.split('/').map(Number);
/** The source with one bug. A bug is [name, from, to, from, to, ...], and every place to change must be there exactly once. */
export const planted = (text, [name, ...pairs]) => {
  for (let i = 0; i < pairs.length; i += 2) {
    const places = text.split(pairs[i]).length - 1;
    if (places !== 1) throw new Error(`${name}: ${places} places for change ${i / 2 + 1}`);
    text = text.replace(pairs[i], () => pairs[i + 1]);
  }
  return text;
};
export const PLANTS = [
  [
    'U4 back while loading is forgotten',
    "      if (place.at === 'opening' || place.at === 'failed') return [{ ...state, form: CLOSED, place: { ...place, wanted: card } }, []];\n",
    "      if (place.at === 'opening' || place.at === 'failed') return stay;\n",
  ],
  [
    'U7 a card counts as a scope',
    '      return card === null || has(place.board, card)\n        ? [{ ...state, form: CLOSED, place: { ...place, open: card, show: null } }, []]\n        : open(state, scope, card);\n',
    '      return open(state, scope, card);\n',
  ],
  [
    'U2 a form without parents',
    "      return parent === undefined ? stay : [{ ...state, form: { at: 'issue', parent } }, []];\n",
    "      return [{ ...state, form: { at: 'issue', parent: parent as never } }, []];\n",
  ],
  [
    'U6 drafts leak into the sample',
    "  place.at === 'showing' && place.board.kind === 'live' && place.open !== null\n    ? (drafts.get(draftKey(place.board.scope, place.open)) ?? null)\n",
    "  place.at === 'showing' && place.open !== null\n    ? (drafts.get(\n        draftKey(\n          (place.board.kind === 'live' ? place.board.scope : { kind: 'parent', id: 'DEMO-1', workspace: 'W1' }) as never,\n          place.open,\n        ),\n      ) ?? null)\n",
  ],
  [
    'N1 success clears what was typed later (issue)',
    '      const same = cleanTitle(inputs.issue) === command.title;\n',
    '      const same = true;\n',
  ],
  [
    'N1 success clears what was typed later (roadmap)',
    '      const same = cleanTitle(inputs.roadmap) === command.title;\n',
    '      const same = true;\n',
  ],
  [
    'N1 success clears what was typed later (meta)',
    '      if (left.get(key) === command.text) left.delete(key);\n',
    '      left.delete(key);\n',
  ],
  [
    'late answer is accepted',
    "      if (place.at === 'showing' && place.read?.ticket === event.ticket) {\n",
    "      if (place.at === 'showing') {\n",
    '            show: null,\n            fresh: place.read.fresh,\n',
    '            show: null,\n            fresh: true,\n',
  ],
  [
    'late answer changes the scope',
    "      if (place.at === 'opening' && place.read.ticket === event.ticket) {\n",
    "      if (place.at === 'opening') {\n",
  ],
  [
    'two writes at once',
    "      return write.at === 'idle' && text !== null && place.at === 'showing' && place.open !== null && place.board.kind === 'live'\n",
    "      return text !== null && place.at === 'showing' && place.open !== null && place.board.kind === 'live'\n",
  ],
  ['busy forever after a refusal', "          return say(state, 'refused', write.command);\n", '          return stay;\n'],
  [
    'N5 decides with the board on the screen',
    '        const card = event.entries.find(({ key }) => key === command.key);\n',
    "        const card = (place.at === 'showing' ? place.board.cards : []).find(({ key }) => key === command.key);\n",
  ],
  [
    'create is sent again by itself after no answer',
    '          return answer.retryAfter === null ? look(next, command) : pause(next, command);\n',
    "          return command.kind !== 'meta' ? send(next, command) : answer.retryAfter === null ? look(next, command) : pause(next, command);\n",
  ],
  [
    'a person may repeat a create without a look',
    "      return write.at === 'unsure' && listOf(write)?.length === 0 ? look(state, write.command, true) : stay;\n",
    "      return write.at === 'unsure' ? look(state, write.command, true) : stay;\n",
  ],
  [
    'a repeat trusts the old look',
    "      return write.at === 'unsure' && listOf(write)?.length === 0 ? look(state, write.command, true) : stay;\n",
    "      return write.at === 'unsure' && listOf(write)?.length === 0 ? send(state, write.command) : stay;\n",
  ],
  [
    'a repeat is sent although the last look found it',
    "      return write.again && found.length === 0 ? send(state, command) : [{ ...state, write: { at: 'unsure', command, found } }, []];\n",
    "      return write.again ? send(state, command) : [{ ...state, write: { at: 'unsure', command, found } }, []];\n",
  ],
  [
    'repeat uses the new board',
    "      return write.again && found.length === 0 ? send(state, command) : [{ ...state, write: { at: 'unsure', command, found } }, []];\n",
    "      return write.again && found.length === 0\n        ? send(\n            state,\n            place.at === 'showing' && place.board.kind === 'live' && command.kind === 'issue'\n              ? { ...command, origin: place.board.scope }\n              : command,\n          )\n        : [{ ...state, write: { at: 'unsure', command, found } }, []];\n",
  ],
  [
    'no answer counts as success',
    '          return answer.retryAfter === null ? look(next, command) : pause(next, command);\n',
    '          return finish(next, command, null);\n',
  ],
  [
    'no answer counts as refused',
    '          return answer.retryAfter === null ? look(next, command) : pause(next, command);\n',
    "          return say(next, 'refused', command);\n",
  ],
  [
    'no way out when the look fails',
    "      return write.at === 'unsure' && listOf(write) === null ? look(state, write.command) : stay;\n",
    '      return stay;\n',
  ],
  [
    'navigation drops a running write',
    "        { ...state, form: CLOSED, next, place: { at: 'opening', scope, wanted, read } },\n",
    "        { ...state, write: IDLE, form: CLOSED, next, place: { at: 'opening', scope, wanted, read } },\n",
  ],
  [
    'success drags the person back',
    '      const same = cleanTitle(inputs.issue) === command.title;\n',
    '      const same = cleanTitle(inputs.issue) === command.title;\n      if (!isSameScope(addressOf(state).scope, command.origin))\n        return open({ ...state, write: IDLE, notice }, command.origin, created, true);\n',
  ],
  [
    'new card opens over another board',
    "  const show =\n    created !== null && place.open === null && command.kind === 'issue' && isSameScope(scope, command.from) ? created : place.show;\n",
    "  const show = created !== null && place.open === null && command.kind === 'issue' ? created : place.show;\n",
  ],
  [
    'only the origin is read again',
    "  if (scope.kind === 'sample') return [state, []];\n",
    "  if (scope.kind === 'sample' || (command.kind !== 'roadmap' && !isSameScope(scope, command.origin))) return [state, []];\n",
  ],
  [
    'a read older than the write counts',
    "  if (place.at === 'opening') return [{ ...state, next, place: { ...place, read } }, effects];\n",
    "  if (place.at === 'opening') return [state, []];\n",
  ],
  [
    'a failed refresh never ends',
    "      if (place.at === 'showing' && place.read?.ticket === event.ticket)\n        return [{ ...state, place: { ...place, read: null, show: null, fresh: false } }, []];\n",
    "      if (place.at === 'showing' && place.read?.ticket === event.ticket) return stay;\n",
  ],
  [
    'N5 on a create: looks at the board on the screen',
    '      const found = refsOf(event.entries.filter((entry) => cleanTitle(entry.title) === command.title && !isIn(command.known, entry)));\n',
    "      const found = refsOf(\n        (command.kind === 'issue' && place.at === 'showing' && place.board.kind === 'live'\n          ? place.board.cards.map((card) => ({ ...card, workspace: command.origin.workspace }))\n          : event.entries\n        ).filter((entry) => cleanTitle(entry.title) === command.title && !isIn(command.known, entry)),\n      );\n",
  ],
  [
    'an old card with the same title counts as new',
    '      const found = refsOf(event.entries.filter((entry) => cleanTitle(entry.title) === command.title && !isIn(command.known, entry)));\n',
    '      const found = refsOf(event.entries.filter((entry) => cleanTitle(entry.title) === command.title));\n',
  ],
  [
    'an unread list counts as an empty one',
    "                known: place.at === 'choosing' && place.fresh ? refsOf(place.roadmaps) : null,\n",
    "                known: place.at === 'choosing' && place.fresh ? refsOf(place.roadmaps) : [],\n",
  ],
  [
    'navigation forgets the open question',
    '      if (!isSameScope(scope, addressOf(state).scope)) return open(state, scope, card);\n',
    "      if (!isSameScope(scope, addressOf(state).scope)) return open(write.at === 'unsure' ? { ...state, write: IDLE } : state, scope, card);\n",
  ],
  [
    'the save button works on the sample',
    "      return write.at === 'idle' && text !== null && place.at === 'showing' && place.open !== null && place.board.kind === 'live'\n        ? send(state, { kind: 'meta', origin: place.board.scope, key: place.open, text })\n",
    "      return write.at === 'idle' && place.at === 'showing' && place.open !== null && (text !== null || place.board.kind === 'sample')\n        ? send(state, {\n            kind: 'meta',\n            origin: place.board.kind === 'live' ? place.board.scope : { kind: 'parent', id: 'DEMO-1', workspace: 'W1' },\n            key: place.open,\n            text: text ?? '',\n          })\n",
  ],
  [
    'the sample can be written',
    "      return place.at === 'showing' && place.open !== null && place.board.kind === 'live'\n        ? [{ ...state, drafts: new Map(state.drafts).set(draftKey(place.board.scope, place.open), event.text) }, []]\n",
    "      return place.at === 'showing' && place.open !== null\n        ? [{ ...state, drafts: new Map(state.drafts).set(draftKey(place.board.scope as never, place.open), event.text) }, []]\n",
  ],
  [
    'the card button does nothing',
    "      return place.at === 'showing' && has(place.board, event.key)\n        ? [{ ...state, place: { ...place, open: event.key, show: null } }, []]\n        : stay;\n",
    "      return place.at === 'showing' && has(place.board, null) ? [{ ...state, place: { ...place, open: event.key, show: null } }, []] : stay;\n",
  ],
  [
    'what is typed as a title is dropped',
    "      return state.form.at === 'closed' ? stay : [{ ...state, inputs: { ...state.inputs, [state.form.at]: event.title } }, []];\n",
    "      return state.form.at === 'closed' || event.title\n        ? stay\n        : [{ ...state, inputs: { ...state.inputs, [state.form.at]: event.title } }, []];\n",
  ],
  [
    'an old timer lights up a card',
    "      return place.at === 'showing' && place.hover.at === 'waiting' && place.hover.timer === event.timer\n",
    "      return place.at === 'showing' && place.hover.at === 'waiting' && place.hover.timer !== null\n",
  ],
  [
    'another board does not enter the history',
    '      return open(state, event.scope, null, true);\n',
    '      return open(state, event.scope, null);\n',
  ],
  [
    'the drawer stays open on a card that a read no longer has',
    '          place: {\n            ...place,\n            board: renewed(place.board, event.board),\n            generatedAt: event.generatedAt,\n            open: has(event.board, card) ? card : null,\n            hover: NONE,\n            read: null,\n            show: null,\n            fresh: place.read.fresh,\n          },\n',
    '          place: { ...place, board: renewed(place.board, event.board), generatedAt: event.generatedAt, open: card, hover: NONE, read: null, show: null, fresh: place.read.fresh },\n',
  ],
  [
    'a link to an unknown card opens an empty drawer',
    "            place: {\n              at: 'showing',\n              board: event.board,\n              generatedAt: event.generatedAt,\n              open: has(event.board, place.wanted) ? place.wanted : null,\n              hover: NONE,\n              read: null,\n              show: null,\n              fresh: place.read.fresh,\n            },\n",
    "            place: { at: 'showing', board: event.board, generatedAt: event.generatedAt, open: place.wanted, hover: NONE, read: null, show: null, fresh: place.read.fresh },\n",
  ],
  [
    'back to a deleted card opens an empty drawer',
    '      return card === null || has(place.board, card)\n',
    '      return card === null || card !== null\n',
  ],
  [
    'back to a deleted card does nothing',
    '      return card === null || has(place.board, card)\n        ? [{ ...state, form: CLOSED, place: { ...place, open: card, show: null } }, []]\n        : open(state, scope, card);\n',
    '      return card === null || has(place.board, card) ? [{ ...state, form: CLOSED, place: { ...place, open: card, show: null } }, []] : stay;\n',
  ],
  [
    'the hover stays on a deleted card',
    '            open: has(event.board, card) ? card : null,\n            hover: NONE,\n',
    '            open: has(event.board, card) ? card : null,\n            hover: place.hover,\n',
  ],
  [
    'a deleted roadmap counts as one that could not be read',
    "      return doubtful(state, write.command, event.type === 'lookGone' ? 'gone' : null);\n",
    '      return doubtful(state, write.command, null);\n',
  ],
  [
    'a deleted roadmap counts as an empty one',
    "      return doubtful(state, write.command, event.type === 'lookGone' ? 'gone' : null);\n",
    "      return event.type === 'lookGone' && write.command.kind !== 'meta'\n        ? [{ ...state, write: { at: 'unsure', command: write.command, found: [] } }, []]\n        : doubtful(state, write.command, null);\n",
  ],
  [
    'the retry button on the failed screen does nothing',
    "      if (place.at === 'failed' || place.at === 'choosing') {\n",
    "      if (place.at === 'choosing') {\n",
  ],
  [
    'submit does nothing while a card is open',
    "          if (place.at !== 'showing' || place.board.kind !== 'live' || title === '') return stay;\n",
    "          if (place.at !== 'showing' || place.open !== null || place.board.kind !== 'live' || title === '') return stay;\n",
  ],
  [
    'the old notice stays while a new write runs',
    "  return [\n    { ...state, notice: null, write: { at: 'sending', command, ticket }, next: nextTicket(ticket) },\n    [{ do: 'send', command, ticket }],\n  ];\n",
    "  return [{ ...state, write: { at: 'sending', command, ticket }, next: nextTicket(ticket) }, [{ do: 'send', command, ticket }]];\n",
  ],
  [
    'a saved text is told as a created card',
    "    say: command.kind === 'meta' ? 'saved' : missing.length ? 'partly' : 'created',\n",
    "    say: command.kind !== 'meta' ? 'saved' : missing.length ? 'partly' : 'created',\n",
  ],
  [
    'a submit without a title closes the dialog',
    "          if (place.at !== 'showing' || place.board.kind !== 'live' || title === '') return stay;\n",
    "          if (title === '') return [{ ...state, form: CLOSED }, []];\n          if (place.at !== 'showing' || place.board.kind !== 'live') return stay;\n",
  ],
  [
    'the dialog stays open after its own success',
    "        {\n          ...state,\n          write: IDLE,\n          notice,\n          doubts: settled(state, command, made),\n          inputs: same ? { ...inputs, issue: '' } : inputs,\n          form: same && form.at === 'issue' ? CLOSED : form,\n        },\n",
    "        { ...state, write: IDLE, notice, doubts: settled(state, command, made), inputs: same ? { ...inputs, issue: '' } : inputs, form },\n",
  ],
  [
    'a created card does not open for somebody at home',
    "    created !== null && place.open === null && command.kind === 'issue' && isSameScope(scope, command.from) ? created : place.show;\n",
    "    created !== null && place.open === null && command.kind === 'issue' && isSameScope(scope, command.from) ? place.show : place.show;\n",
  ],
  [
    'a refresh by a person is old from the start',
    '        { ...state, next: nextTicket(state.next), place: { ...place, read: { ticket: state.next, fresh: true } } },\n',
    '        { ...state, next: nextTicket(state.next), place: { ...place, read: { ticket: state.next, fresh: false } } },\n',
  ],
  ['a board that was read stays marked as old', '              fresh: place.read.fresh,\n', '              fresh: false,\n'],
  [
    'a failed read forgets which card the link names',
    "        return [{ ...state, place: { at: 'failed', scope: place.scope, wanted: place.wanted } }, []];\n",
    "        return [{ ...state, place: { at: 'failed', scope: place.scope, wanted: null } }, []];\n",
  ],
  [
    'the text of a found card stays in the field',
    "      const inputs = cleanTitle(state.inputs[command.kind]) === command.title ? { ...state.inputs, [command.kind]: '' } : state.inputs;\n",
    '      const { inputs } = state;\n',
  ],
  [
    'L1-F1 a project is asked for its new issue',
    "          const origin: RoadmapScope = { kind: 'parent', id: state.form.parent, workspace };\n",
    "          const origin = (from.kind === 'project' ? from : { kind: 'parent', id: state.form.parent, workspace }) as RoadmapScope;\n",
  ],
  [
    'L1-F1 the cards of a project count as the list of its roadmap',
    '            known: place.fresh && isSameScope(from, origin) ? cards.map(({ key }) => ({ workspace, key })) : null,\n',
    "            known:\n              place.fresh && (from.kind === 'project' || isSameScope(from, origin)) ? cards.map(({ key }) => ({ workspace, key })) : null,\n",
  ],
  [
    'L1-F1 a board that may be old counts as the list from before',
    '            known: place.fresh && isSameScope(from, origin) ? cards.map(({ key }) => ({ workspace, key })) : null,\n',
    '            known: isSameScope(from, origin) ? cards.map(({ key }) => ({ workspace, key })) : null,\n',
  ],
  [
    'L1-F1 a title is looked up with the space around it',
    '          const title = cleanTitle(state.inputs.issue);\n',
    '          const title = state.inputs.issue;\n',
  ],
  [
    'L1-F2 the dialog stays open on a deleted roadmap',
    "        return form.at !== 'issue' || (event.board.kind === 'live' && event.board.parents.includes(form.parent))\n",
    "        return form.at !== 'issue' || form.parent\n",
  ],
  [
    'L1-F2 the dialog moves to another roadmap by itself',
    "          : [{ ...next, form: CLOSED, notice: { say: 'parentGone', parent: form.parent } }, []];\n",
    "          : [\n              {\n                ...next,\n                form: event.board.kind === 'live' && event.board.parents[0] ? { at: 'issue', parent: event.board.parents[0] } : CLOSED,\n                notice: { say: 'parentGone', parent: form.parent },\n              },\n              [],\n            ];\n",
  ],
  [
    'L1-F2 the dialog closes without a word',
    "          : [{ ...next, form: CLOSED, notice: { say: 'parentGone', parent: form.parent } }, []];\n",
    '          : [{ ...next, form: CLOSED }, []];\n',
  ],
  [
    'L1-F2 the title is lost with the dialog',
    "          : [{ ...next, form: CLOSED, notice: { say: 'parentGone', parent: form.parent } }, []];\n",
    "          : [{ ...next, inputs: { ...next.inputs, issue: '' }, form: CLOSED, notice: { say: 'parentGone', parent: form.parent } }, []];\n",
  ],
  [
    'L1-F3 no way out while nobody answers',
    "      if (write.at !== 'unsure') return stay;\n",
    "      if (write.at !== 'unsure' || write.found === null) return stay;\n",
  ],
  [
    'L1-F3 a create in doubt is sent again without a look',
    '  if (doubts.length === 0) return send(state, command);\n',
    '  if (doubts.length >= 0) return send(state, command);\n',
  ],
  [
    'L1-F3 leaving the question forgets the doubt',
    '      return [{ ...learned(state, write.command, listOf(write) ?? []), write: IDLE }, []];\n',
    '      return [\n        {\n          ...learned(state, write.command, listOf(write) ?? []),\n          ...(listOf(write) === null ? { doubts: without(state.doubts, write.command) } : {}),\n          write: IDLE,\n        },\n        [],\n      ];\n',
  ],
  [
    'L1-F3 what the person has seen is asked again',
    '      return [{ ...learned(state, write.command, listOf(write) ?? []), write: IDLE }, []];\n',
    '      return [{ ...state, write: IDLE }, []];\n',
  ],
  [
    'L1-F3 a refused repeat forgets the first try',
    "          return say(state, 'refused', write.command);\n",
    "          return say(\n            write.command.kind === 'meta' ? state : { ...state, doubts: without(state.doubts, write.command) },\n            'refused',\n            write.command,\n          );\n",
  ],
  ['L1-F3 a created card stays in doubt', '          doubts: settled(state, command, made),\n', ''],
  [
    'L1-F3 a lost create is sent once more by the page itself',
    '          return answer.retryAfter === null ? look(next, command) : pause(next, command);\n',
    "          return answer.retryAfter === null ? look(next, command, command.kind !== 'meta') : pause(next, command);\n",
  ],
  [
    'L1-F3 the page looks although Linear asked for a pause',
    '          return answer.retryAfter === null ? look(next, command) : pause(next, command);\n',
    '          return look(next, command);\n',
  ],
  [
    'L1-F3 a board from before the write counts as new after a pause',
    "      return place.board.kind === 'sample' ? place : { ...place, read: place.read && { ...place.read, fresh: false }, fresh: false };\n",
    "      return place.board.kind === 'sample' ? place : { ...place, read: place.read && { ...place.read, fresh: false } };\n",
  ],
  ['L1-F3 the list of roadmaps from before the write counts as new', '      return { ...place, fresh: false };\n', '      return place;\n'],
  [
    'L1-F3 a read from before the write counts after a pause',
    "      return place.board.kind === 'sample' ? place : { ...place, read: place.read && { ...place.read, fresh: false }, fresh: false };\n",
    "      return place.board.kind === 'sample' ? place : { ...place, fresh: false };\n",
  ],
  ['a card that has left the board lights up', '      if (!has(place.board, event.key)) return stay;\n', '\n'],
  [
    'a new roadmap does not reach the board of its team',
    "  if (scope.kind === 'sample') return [state, []];\n",
    "  if (scope.kind === 'sample' || command.kind === 'roadmap') return [state, []];\n",
  ],
  [
    'a deleted issue is told as unchanged',
    "          ? say(state, 'unknown', command)\n",
    "          ? say(state, 'unchanged', command)\n",
  ],
  [
    'the refresh of the roadmap list does nothing',
    "      if (place.at === 'failed' || place.at === 'choosing') {\n",
    "      if (place.at === 'failed') {\n",
  ],
  [
    'L1-F3 another title in the same roadmap counts as the same create',
    "  a.title === b.title && (a.kind === 'issue' ? b.kind === 'issue' && a.origin.id === b.origin.id : b.kind === 'roadmap');\n",
    "  a.kind === 'issue' ? b.kind === 'issue' && a.origin.id === b.origin.id : b.kind === 'roadmap';\n",
  ],
  [
    'L1-F3 a repeat that a person asked for is never sent',
    "      return write.again && found.length === 0 ? send(state, command) : [{ ...state, write: { at: 'unsure', command, found } }, []];\n",
    "      return [{ ...state, write: { at: 'unsure', command, found } }, []];\n",
  ],
  [
    'L1-F1 the list from before is left out',
    "          return submit(state, {\n            kind: 'issue',\n            origin,\n            from,\n            title,\n            known: place.fresh && isSameScope(from, origin) ? cards.map(({ key }) => ({ workspace, key })) : null,\n          });\n",
    "          return submit(state, { kind: 'issue', origin, from, title, known: null });\n",
  ],
  [
    'a text that is there is told as unknown',
    '        const card = event.entries.find(({ key }) => key === command.key);\n',
    '        const card = event.entries.find(({ key }) => key !== command.key);\n',
  ],
  [
    'a create without its relations is told as complete',
    "  const notice: Notice = {\n    say: command.kind === 'meta' ? 'saved' : missing.length ? 'partly' : 'created',\n    about: command,\n    created,\n    missing,\n  };\n",
    "  const notice: Notice = { say: command.kind === 'meta' ? 'saved' : 'created', about: command, created, missing };\n",
  ],
  [
    'a found roadmap opens as a card of its own board',
    "      if (command.kind === 'roadmap') return open(next, { kind: 'parent', id: key, workspace }, null, true);\n",
    "      if (command.kind === 'roadmap') return open(next, { kind: 'parent', id: key, workspace }, key, true);\n",
  ],
  [
    'the dialog stays when the person goes back',
    '        ? [{ ...state, form: CLOSED, place: { ...place, open: card, show: null } }, []]\n',
    '        ? [{ ...state, place: { ...place, open: card, show: null } }, []]\n',
  ],
  [
    'a title of blanks is sent',
    "          return title === ''\n            ? stay\n            : submit(state, {\n                kind: 'roadmap',\n                origin,\n                title,\n                known: place.at === 'choosing' && place.fresh ? refsOf(place.roadmaps) : null,\n              });\n",
    "          return submit(state, {\n            kind: 'roadmap',\n            origin,\n            title,\n            known: place.at === 'choosing' && place.fresh ? refsOf(place.roadmaps) : null,\n          });\n",
  ],
  [
    'a list of roadmaps that was read stays marked as old',
    "        ? [{ ...state, home: event.home, place: { at: 'choosing', roadmaps: event.roadmaps, fresh: place.read.fresh } }, []]\n",
    "        ? [{ ...state, home: event.home, place: { at: 'choosing', roadmaps: event.roadmaps, fresh: false } }, []]\n",
  ],
  [
    'the refresh button is answered from the cache',
    "        [{ do: 'readSnapshot', scope: place.board.scope, refresh: true, ticket: state.next }],\n",
    "        [{ do: 'readSnapshot', scope: place.board.scope, refresh: false, ticket: state.next }],\n",
  ],
  [
    'the refresh of the roadmap list is answered from the cache',
    '        const [next, effects] = open(state, scope, card, false, true);\n',
    '        const [next, effects] = open(state, scope, card);\n',
  ],
  [
    'a list of roadmaps older than the write counts',
    "  if (place.at === 'choosing' || place.at === 'locating')\n",
    "  if (place.at === 'locating') return [state, []];\n  if (place.at === 'choosing')\n",
  ],
  [
    'a refresh closes the dialog',
    '        return [{ ...next, form: state.form }, effects]; // nobody has moved, so an open dialog stays\n',
    '        return [next, effects]; // nobody has moved, so an open dialog stays\n',
  ],
  [
    'a card does nothing while a refusal is shown',
    "      return place.at === 'showing' && has(place.board, event.key)\n",
    "      return place.at === 'showing' && has(place.board, event.key) && state.notice?.say !== 'refused'\n",
  ],
  [
    'a refusal stays while the text is saved again',
    "      return write.at === 'idle' && text !== null && place.at === 'showing' && place.open !== null && place.board.kind === 'live'\n        ? send(state, { kind: 'meta', origin: place.board.scope, key: place.open, text })\n        : stay;\n",
    "      if (write.at === 'idle' && text !== null && place.at === 'showing' && place.open !== null && place.board.kind === 'live') {\n        const [ns, eff] = send(state, { kind: 'meta', origin: place.board.scope, key: place.open, text });\n        return [\n          state.notice?.say === 'refused' && state.inputs.issue === '' && state.inputs.roadmap === '' && place.read === null\n            ? { ...ns, notice: state.notice }\n            : ns,\n          eff,\n        ];\n      }\n      return stay;\n",
  ],
  [
    'a field inside the form changes what is sent',
    "type Form = { readonly at: 'closed' } | { readonly at: 'issue'; readonly parent: IssueKey } | { readonly at: 'roadmap' };\n",
    "type Form =\n  { readonly at: 'closed' } | { readonly at: 'issue'; readonly parent: IssueKey; readonly dirty?: boolean } | { readonly at: 'roadmap' };\n",
    "      return state.form.at === 'closed' ? stay : [{ ...state, inputs: { ...state.inputs, [state.form.at]: event.title } }, []];\n",
    "      return state.form.at === 'closed'\n        ? stay\n        : [\n            {\n              ...state,\n              form: state.form.at === 'issue' && state.inputs.issue === event.title ? { ...state.form, dirty: true } : state.form,\n              inputs: { ...state.inputs, [state.form.at]: event.title },\n            },\n            [],\n          ];\n",
    '            from,\n            title,\n',
    "            from,\n            title: state.form.dirty ? 'CORRUPTED' : title,\n",
  ],
  [
    'a deleted roadmap closes the board that somebody else looks at',
    "    case 'lookFailed': {\n      if (write.at !== 'checking' || write.ticket !== event.ticket) return stay;\n",
    "    case 'lookFailed': {\n      if (write.at !== 'checking' || write.ticket !== event.ticket) return stay;\n      if (event.type === 'lookGone' && place.at === 'showing' && place.board.scope.kind !== 'parent')\n        return [{ ...state, place: { at: 'failed', scope: null, wanted: null }, write: IDLE }, []];\n",
  ],
  [
    'an emptied board counts as fresh after a write',
    '  return [{ ...state, next, place: { ...place, read, show, fresh: false } }, effects];\n',
    '  return [{ ...state, next, place: { ...place, read, show, fresh: place.board.cards.length === 0 } }, effects];\n',
  ],
  [
    'a read that lacks the deleted card is ignored',
    '            ...place,\n            board: renewed(place.board, event.board),\n',
    '            ...place,\n            board: event.board.cards.length < place.board.cards.length ? place.board : event.board,\n',
  ],
  [
    'a failed list of roadmaps loads forever',
    "      if (place.at === 'locating' && place.read.ticket === event.ticket)\n        return [{ ...state, place: { at: 'failed', scope: null, wanted: null } }, []];\n",
    '\n',
  ],
  [
    'a refusal closes the dialog',
    "          return say(state, 'refused', write.command);\n",
    "          return say({ ...state, form: CLOSED }, 'refused', write.command);\n",
  ],
  [
    'two reads get one number',
    '  return [{ ...state, next, place: { ...place, read, show, fresh: false } }, effects];\n',
    '  return [{ ...state, place: { ...place, read, show, fresh: false } }, effects];\n',
  ],
  [
    'the answer to another write ends this one',
    "      if (write.at !== 'sending' || write.ticket !== event.ticket) return stay;\n",
    "      if (write.at !== 'sending') return stay;\n",
  ],
  [
    'an empty title is sent',
    "          if (place.at !== 'showing' || place.board.kind !== 'live' || title === '') return stay;\n",
    "          if (place.at !== 'showing' || place.board.kind !== 'live') return stay;\n",
  ],
  [
    'the new card takes the place of the one opened meanwhile',
    "      return place.at === 'showing' && has(place.board, event.key)\n        ? [{ ...state, place: { ...place, open: event.key, show: null } }, []]\n        : stay;\n",
    "      return place.at === 'showing' && has(place.board, event.key) ? [{ ...state, place: { ...place, open: event.key } }, []] : stay;\n",
  ],
  [
    'after a failed read the new card still opens later',
    '        return [{ ...state, place: { ...place, read: null, show: null, fresh: false } }, []];\n',
    '        return [{ ...state, place: { ...place, read: null, fresh: false } }, []];\n',
  ],
  [
    'a create goes to another roadmap than the chosen one',
    "          const origin: RoadmapScope = { kind: 'parent', id: state.form.parent, workspace };\n",
    "          const origin: RoadmapScope = { kind: 'parent', id: place.board.parents.at(-1) ?? state.form.parent, workspace };\n",
  ],
  [
    'the same title in another roadmap counts as the same create',
    "  a.title === b.title && (a.kind === 'issue' ? b.kind === 'issue' && a.origin.id === b.origin.id : b.kind === 'roadmap');\n",
    "  a.title === b.title && (a.kind === 'issue' ? b.kind === 'issue' : b.kind === 'roadmap');\n",
  ],
  [
    'an old list of roadmaps counts as what was there before',
    "            : submit(state, {\n                kind: 'roadmap',\n                origin,\n                title,\n                known: place.at === 'choosing' && place.fresh ? refsOf(place.roadmaps) : null,\n              });\n",
    "            : submit(state, { kind: 'roadmap', origin, title, known: place.at === 'choosing' ? refsOf(place.roadmaps) : null });\n",
  ],
  [
    'L1-R2-F1 a board on its way is asked for again during the pause',
    'const pause = (state: State, command: Command): Step => doubtful({ ...state, place: aged(state.place) }, command, null);\n',
    "function pause(state: State, command: Command): Step {\n  const [next, effects] =\n    state.place.at === 'opening' ? reread(state, command, null) : ([{ ...state, place: aged(state.place) }, []] as const);\n  const [after] = doubtful(next, command, null);\n  return [after, effects];\n}\n",
  ],
  [
    'L1-R2-F1 a list on its way is asked for again during the pause',
    'const pause = (state: State, command: Command): Step => doubtful({ ...state, place: aged(state.place) }, command, null);\n',
    "function pause(state: State, command: Command): Step {\n  const [next, effects] =\n    state.place.at === 'locating' ? reread(state, command, null) : ([{ ...state, place: aged(state.place) }, []] as const);\n  const [after] = doubtful(next, command, null);\n  return [after, effects];\n}\n",
  ],
  [
    'L1-R2-F1 the page looks during the pause and leaves the screen alone',
    'const pause = (state: State, command: Command): Step => doubtful({ ...state, place: aged(state.place) }, command, null);\n',
    "const pause = (state: State, command: Command): Step => [\n  {\n    ...state,\n    place: aged(state.place),\n    write: { at: 'checking', command, ticket: state.next, again: false },\n    next: nextTicket(state.next),\n  },\n  [{ do: 'look', where: command.origin, ticket: state.next }],\n];\n",
  ],
  [
    'L1-R2-F1 a board on its way from before the write counts as new',
    "      return place.scope.kind === 'sample' ? place : { ...place, read: { ...place.read, fresh: false } };\n",
    '      return place;\n',
  ],
  [
    'L1-R2-F1 a list on its way from before the write counts as new',
    '      return { ...place, read: { ...place.read, fresh: false } };\n',
    '      return place;\n',
  ],
  [
    'L1-R2-F1 the pause stops the read under way',
    "      return place.board.kind === 'sample' ? place : { ...place, read: place.read && { ...place.read, fresh: false }, fresh: false };\n",
    "      return place.board.kind === 'sample' ? place : { ...place, read: null, fresh: false };\n",
  ],
  [
    'L1-R2-F1 an old board is read again as soon as it is there',
    '              read: null,\n',
    '              read: place.read.fresh ? null : { ticket: state.next, fresh: true },\n',
    '            },\n',
    '            },\n            next: place.read.fresh ? state.next : nextTicket(state.next),\n',
    '          [],\n',
    "          place.read.fresh ? [] : [{ do: 'readSnapshot', scope: place.scope, refresh: true, ticket: state.next }],\n",
  ],
  [
    'L1-R2-F1 a look that fails starts the next one by itself',
    "      return doubtful(state, write.command, event.type === 'lookGone' ? 'gone' : null);\n",
    "      return event.type === 'lookGone' ? doubtful(state, write.command, 'gone') : look(state, write.command, write.again);\n",
  ],
  [
    'L1-R2-F1 a board that was asked for before the write is new when it comes',
    '              fresh: place.read.fresh,\n',
    '              fresh: true,\n',
  ],
  [
    'L1-R2-F1 a refresh that was asked for before the write is new when it comes',
    '            show: null,\n            fresh: place.read.fresh,\n',
    '            show: null,\n            fresh: true,\n',
  ],
  [
    'L1-R2-F1 a list that was asked for before the write is new when it comes',
    "        ? [{ ...state, home: event.home, place: { at: 'choosing', roadmaps: event.roadmaps, fresh: place.read.fresh } }, []]\n",
    "        ? [{ ...state, home: event.home, place: { at: 'choosing', roadmaps: event.roadmaps, fresh: true } }, []]\n",
  ],
  [
    'L1-R2-F2 the page looks at the board where the create was asked for',
    "  return [after, [{ do: 'look', where: command.origin, ticket }, ...effects]];\n",
    "  return [after, [{ do: 'look', where: command.kind === 'issue' ? (command.from as never) : command.origin, ticket }, ...effects]];\n",
  ],
  [
    'L1-R2-F2 a team is asked for its new issue',
    "          const origin: RoadmapScope = { kind: 'parent', id: state.form.parent, workspace };\n",
    "          const origin = (from.kind === 'team' ? from : { kind: 'parent', id: state.form.parent, workspace }) as RoadmapScope;\n",
  ],
  [
    'L1-R2-F2 the cards of a team count as the list of its roadmap',
    '            known: place.fresh && isSameScope(from, origin) ? cards.map(({ key }) => ({ workspace, key })) : null,\n',
    "            known: place.fresh && (from.kind === 'team' || isSameScope(from, origin)) ? cards.map(({ key }) => ({ workspace, key })) : null,\n",
  ],
  [
    'L1-R2-F2 the new card opens only on the board of its roadmap',
    "    created !== null && place.open === null && command.kind === 'issue' && isSameScope(scope, command.from) ? created : place.show;\n",
    "    created !== null && place.open === null && command.kind === 'issue' && isSameScope(scope, command.origin) ? created : place.show;\n",
  ],
  [
    'L1-R2-F2 a found card that is on the screen moves the person',
    "      return place.at === 'showing' && place.board.kind === 'live' && place.board.scope.workspace === workspace && has(place.board, key)\n",
    '      return place === null\n',
  ],
  [
    'L1-R2-F2 a found card opens on the board of another workspace',
    "      return place.at === 'showing' && place.board.kind === 'live' && place.board.scope.workspace === workspace && has(place.board, key)\n",
    "      return place.at === 'showing' && place.board.kind === 'live' && has(place.board, key)\n",
  ],
  [
    'L1-R2-F2 a new issue goes to the default workspace',
    "          const origin: RoadmapScope = { kind: 'parent', id: state.form.parent, workspace };\n",
    "          const origin: RoadmapScope = { kind: 'parent', id: state.form.parent, workspace: null };\n",
  ],
  [
    'L1-R2-F2 a new roadmap goes to the default workspace',
    "          const origin: RoadmapList = {\n            kind: 'roadmaps',\n            workspace: (scope === null || scope.kind === 'sample' ? null : scope.workspace) ?? state.home,\n          };\n",
    "          const origin: RoadmapList = { kind: 'roadmaps', workspace: null };\n",
  ],
  [
    'L1-R2-F2 a value is saved in the default workspace',
    "        ? send(state, { kind: 'meta', origin: place.board.scope, key: place.open, text })\n",
    "        ? send(state, { kind: 'meta', origin: { ...place.board.scope, workspace: null }, key: place.open, text })\n",
  ],
  [
    'L1-R2-F2 a new roadmap opens without its workspace',
    "        ? open(done, { kind: 'parent', id: created, workspace: command.origin.workspace }, null, true)\n",
    "        ? open(done, { kind: 'parent', id: created, workspace: null }, null, true)\n",
  ],
  [
    'L1-R2-F2 a found roadmap opens without its workspace',
    "      if (command.kind === 'roadmap') return open(next, { kind: 'parent', id: key, workspace }, null, true);\n",
    "      if (command.kind === 'roadmap') return open(next, { kind: 'parent', id: key, workspace: null }, null, true);\n",
  ],
  [
    'L1-R2-F2 two workspaces share one unsaved text',
    '  draftKey,\n',
    '',
    'export type Step = readonly [State, readonly Effect[]];\n\n',
    'export type Step = readonly [State, readonly Effect[]];\n\nconst draftKey = (_: LiveScope, key: IssueKey): DraftKey => key as never;\n',
  ],
  [
    'L1-R2-F2 a link to the other workspace changes nothing',
    '  isSameScope,\n',
    '',
    'export type Step = readonly [State, readonly Effect[]];\n\n',
    "export type Step = readonly [State, readonly Effect[]];\n\nconst isSameScope = (a: Scope | null, b: Scope | null): boolean =>\n  a === null || b === null ? a === b : a.kind === b.kind && (a.kind === 'sample' || b.kind === 'sample' || a.id === b.id);\n",
  ],
  [
    'L1-R2-F2 the same title in another workspace counts as the same create',
    'export const isSameCreate = (a: Create, b: Create): boolean => isNamesake(a, b) && a.origin.workspace === b.origin.workspace;\n',
    'export const isSameCreate = (a: Create, b: Create): boolean => isNamesake(a, b);\n',
  ],
  [
    'L1-R2-F2 a create whose workspace the server chose is sent again without a look',
    '  const doubts = state.doubts.filter((doubt) => mayBeSame(doubt, command));\n',
    '  const doubts = state.doubts.filter((doubt) => isSameCreate(doubt, command));\n',
  ],
  [
    'L1-R2-F2 a namesake that is settled takes the doubt whose workspace the server chose with it',
    '  return command.origin.workspace === null ? doubts : without(doubts, command);\n',
    '  return command.origin.workspace === null ? doubts : doubts.filter((doubt) => !mayBeSame(doubt, command));\n',
  ],
  [
    'a repeat is looked up with the list of now',
    '  return look({ ...state, notice: null }, { ...command, known }, true);\n',
    '  return look({ ...state, notice: null }, command, true);\n',
  ],
  [
    'a pause makes the sample on the screen look old',
    "      return place.board.kind === 'sample' ? place : { ...place, read: place.read && { ...place.read, fresh: false }, fresh: false };\n",
    '      return { ...place, read: place.read && { ...place.read, fresh: false }, fresh: false };\n',
  ],
  [
    'a pause makes the sample on its way look old',
    "      return place.scope.kind === 'sample' ? place : { ...place, read: { ...place.read, fresh: false } };\n",
    '      return { ...place, read: { ...place.read, fresh: false } };\n',
  ],
  ['a write asks for the sample again', "  if (scope.kind === 'sample') return [state, []];\n", ''],
  [
    'the new card opens over the one that somebody went back to',
    '        ? [{ ...state, form: CLOSED, place: { ...place, open: card, show: null } }, []]\n',
    '        ? [{ ...state, form: CLOSED, place: { ...place, open: card } }, []]\n',
  ],
  [
    'a create that was found stays in doubt',
    '      const next: State = { ...state, write: IDLE, notice: null, doubts: settled(state, command, found), inputs };\n',
    '      const next: State = { ...state, write: IDLE, notice: null, inputs };\n',
  ],
  [
    'the board that is shown enters the history again',
    "  const extra: readonly Effect[] = push && !(isSameScope(old.scope, scope) && old.card === wanted) ? [{ do: 'pushAddress' }] : [];\n",
    "  const extra: readonly Effect[] = push ? [{ do: 'pushAddress' }] : [];\n",
  ],
  [
    'every card that opens enters the history',
    '        ? [{ ...state, place: { ...place, open: event.key, show: null } }, []]\n',
    "        ? [{ ...state, place: { ...place, open: event.key, show: null } }, event.key === place.open ? [] : [{ do: 'pushAddress' }]]\n",
  ],
  [
    'a refresh forgets every unsaved text',
    '        { ...state, next: nextTicket(state.next), place: { ...place, read: { ticket: state.next, fresh: true } } },\n',
    '        { ...state, drafts: new Map(), next: nextTicket(state.next), place: { ...place, read: { ticket: state.next, fresh: true } } },\n',
  ],
  [
    'another board forgets the typed title',
    '      return open(state, event.scope, null, true);\n',
    "      return open({ ...state, inputs: { issue: '', roadmap: '' } }, event.scope, null, true);\n",
  ],
  [
    'a dialog hides what the page has just said',
    "      return [{ ...state, form: { at: 'roadmap' } }, []];\n",
    "      return [{ ...state, notice: null, form: { at: 'roadmap' } }, []];\n",
  ],
  [
    'a board that arrives hides what the page has just said',
    '            ...state,\n',
    '            ...state,\n            notice: null,\n',
  ],
  [
    'a dialog that closes takes the card with it',
    '      return [{ ...state, form: CLOSED }, []];\n',
    "      return [{ ...state, form: CLOSED, place: place.at === 'showing' ? { ...place, open: null } : place }, []];\n",
  ],
  [
    'a retry after a failure forgets the card of the link',
    '        const [next, effects] = open(state, scope, card, false, true);\n',
    '        const [next, effects] = open(state, scope, null, false, true);\n',
  ],
  [
    'typing makes the board look old',
    '        ? [{ ...state, drafts: new Map(state.drafts).set(draftKey(place.board.scope, place.open), event.text) }, []]\n',
    '        ? [\n            {\n              ...state,\n              place: { ...place, fresh: false },\n              drafts: new Map(state.drafts).set(draftKey(place.board.scope, place.open), event.text),\n            },\n            [],\n          ]\n',
  ],
  [
    'another title goes out than the one that the page keeps in mind',
    "    [{ do: 'send', command, ticket }],\n",
    "    [{ do: 'send', command: command.kind === 'meta' ? command : { ...command, title: `${command.title}.` }, ticket }],\n",
  ],
  [
    'a look that fails says that the text was refused',
    "  command.kind === 'meta' ? say(state, 'unknown', command) : [{ ...state, write: { at: 'unsure', command, found } }, []];\n",
    "  command.kind === 'meta'\n    ? say(state, found === null && state.write.at === 'checking' ? 'refused' : 'unknown', command)\n    : [{ ...state, write: { at: 'unsure', command, found } }, []];\n",
  ],
  [
    'a pause says that the roadmap is gone',
    'const pause = (state: State, command: Command): Step => doubtful({ ...state, place: aged(state.place) }, command, null);\n',
    "const pause = (state: State, command: Command): Step => doubtful({ ...state, place: aged(state.place) }, command, 'gone');\n",
  ],
  [
    'a deleted roadmap makes the page forget the list from before',
    "      return doubtful(state, write.command, event.type === 'lookGone' ? 'gone' : null);\n",
    "      return doubtful(\n        state,\n        write.command.kind !== 'meta' && event.type === 'lookGone' ? { ...write.command, known: null } : write.command,\n        event.type === 'lookGone' ? 'gone' : null,\n      );\n",
  ],
  [
    'closing a card opens another one with the next read',
    "      return place.at === 'showing' ? [{ ...state, place: { ...place, open: null, show: null } }, []] : stay;\n",
    "      return place.at === 'showing'\n        ? [{ ...state, place: { ...place, open: null, show: place.read === null ? null : (place.board.cards[0]?.key ?? null) } }, []]\n        : stay;\n",
  ],
  [
    'a board without roadmaps opens the other dialog',
    "      return parent === undefined ? stay : [{ ...state, form: { at: 'issue', parent } }, []];\n",
    "      return parent === undefined ? [{ ...state, form: { at: 'roadmap' } }, []] : [{ ...state, form: { at: 'issue', parent } }, []];\n",
  ],
  [
    'a refusal names a card as if it were new',
    '  { ...state, write: IDLE, notice: { say: notice, about, created: null, missing: [] } },\n',
    "  { ...state, write: IDLE, notice: { say: notice, about, created: about.kind === 'meta' ? about.key : null, missing: [] } },\n",
  ],
  [
    'a create that names no workspace is sent again without a look',
    '  isNamesake(a, b) && (a.origin.workspace === null || b.origin.workspace === null || a.origin.workspace === b.origin.workspace);\n',
    '  isNamesake(a, b) && (a.origin.workspace === null || a.origin.workspace === b.origin.workspace);\n',
  ],
  [
    'the page waits for a look that it never sent',
    "  return [after, [{ do: 'look', where: command.origin, ticket }, ...effects]];\n",
    '  return [after, effects];\n',
  ],
  [
    'a saved text is told as refused',
    "    say: command.kind === 'meta' ? 'saved' : missing.length ? 'partly' : 'created',\n",
    "    say: command.kind === 'meta' ? 'refused' : missing.length ? 'partly' : 'created',\n",
  ],
  [
    'a write that ends says nothing on the list of roadmaps',
    "    return [{ ...state, next, place: { at: 'locating', read } }, [{ do: 'readRoadmaps', refresh: true, ticket }]];\n",
    "    return [{ ...state, notice: null, next, place: { at: 'locating', read } }, [{ do: 'readRoadmaps', refresh: true, ticket }]];\n",
  ],
  [
    'a saved text forgets the creates in doubt',
    '      return reread({ ...state, write: IDLE, notice, drafts: left }, command, null);\n',
    '      return reread({ ...state, write: IDLE, notice, drafts: left, doubts: [] }, command, null);\n',
  ],
  ['a new issue wipes every unsaved text', '          notice,\n', '          notice,\n          drafts: new Map(),\n'],
  [
    'a refused text is gone from the field',
    '  { ...state, write: IDLE, notice: { say: notice, about, created: null, missing: [] } },\n',
    "  {\n    ...state,\n    drafts: notice === 'refused' ? new Map() : state.drafts,\n    write: IDLE,\n    notice: { say: notice, about, created: null, missing: [] },\n  },\n",
  ],
  [
    'a saved text takes those of the other cards along',
    '      if (left.get(key) === command.text) left.delete(key);\n',
    '      if (left.get(key) === command.text) left.clear();\n',
  ],
  [
    'a new issue takes the title of the other dialog along',
    "          inputs: same ? { ...inputs, issue: '' } : inputs,\n",
    "          inputs: same ? { issue: '', roadmap: '' } : inputs,\n",
  ],
  ['a new issue forgets the other creates in doubt', '          doubts: settled(state, command, made),\n', '          doubts: [],\n'],
  [
    'a pause forgets the card that waits to open',
    "      return place.board.kind === 'sample' ? place : { ...place, read: place.read && { ...place.read, fresh: false }, fresh: false };\n",
    "      return place.board.kind === 'sample'\n        ? place\n        : { ...place, read: place.read && { ...place.read, fresh: false }, show: null, fresh: false };\n",
  ],
  [
    'a look that finds another text says that it was saved',
    "        return card === undefined\n          ? say(state, 'unknown', command)\n          : card.meta === command.text\n            ? finish(state, command, null)\n            : say(state, 'unchanged', command);\n",
    "        return card === undefined ? say(state, 'unknown', command) : finish(state, command, null);\n",
  ],
  [
    'a look that finds two shows one',
    '      const found = refsOf(event.entries.filter((entry) => cleanTitle(entry.title) === command.title && !isIn(command.known, entry)));\n',
    '      const found = refsOf(event.entries.filter((entry) => cleanTitle(entry.title) === command.title && !isIn(command.known, entry))).slice(\n        0,\n        1,\n      );\n',
  ],
  [
    'typing in one card wipes the texts of the others',
    '        ? [{ ...state, drafts: new Map(state.drafts).set(draftKey(place.board.scope, place.open), event.text) }, []]\n',
    '        ? [{ ...state, drafts: new Map().set(draftKey(place.board.scope, place.open), event.text) }, []]\n',
  ],
  [
    'a title typed in one dialog goes into the other too',
    "      return state.form.at === 'closed' ? stay : [{ ...state, inputs: { ...state.inputs, [state.form.at]: event.title } }, []];\n",
    "      return state.form.at === 'closed' ? stay : [{ ...state, inputs: { issue: event.title, roadmap: event.title } }, []];\n",
  ],
  [
    'a card that waits to open is forgotten when another write ends',
    "  const show =\n    created !== null && place.open === null && command.kind === 'issue' && isSameScope(scope, command.from) ? created : place.show;\n",
    "  const show = created !== null && place.open === null && command.kind === 'issue' && isSameScope(scope, command.from) ? created : null;\n",
  ],
  [
    'a new card that the board did not bring opens with a later read',
    '            read: null,\n            show: null,\n',
    '            read: null,\n            show: place.show,\n',
  ],
  [
    'a lost answer hides that the chosen roadmap is gone',
    "          const next: State = command.kind === 'meta' ? state : { ...state, doubts: [...without(state.doubts, command), command] };\n",
    "          const next: State =\n            command.kind === 'meta' ? state : { ...state, notice: null, doubts: [...without(state.doubts, command), command] };\n",
  ],
  [
    'blanks count as the title of an issue',
    "          if (place.at !== 'showing' || place.board.kind !== 'live' || title === '') return stay;\n",
    "          if (place.at !== 'showing' || place.board.kind !== 'live' || state.inputs.issue === '') return stay;\n",
  ],
  ['a new roadmap keeps the blanks around its title', '                title,\n', '                title: state.inputs.roadmap,\n'],
  [
    'the board that is chosen again to leave a card does not enter the history',
    "  const extra: readonly Effect[] = push && !(isSameScope(old.scope, scope) && old.card === wanted) ? [{ do: 'pushAddress' }] : [];\n",
    "  const extra: readonly Effect[] = push && !isSameScope(old.scope, scope) ? [{ do: 'pushAddress' }] : [];\n",
  ],
  [
    'Back puts one more entry into the history',
    '      if (!isSameScope(scope, addressOf(state).scope)) return open(state, scope, card);\n',
    '      if (!isSameScope(scope, addressOf(state).scope)) return open(state, scope, card, true);\n',
  ],
  ['a link that opens stands in the history twice', '    address.card,\n', '    address.card,\n    true,\n'],
  [
    'a card that opens asks for a list that nobody waits for',
    '        ? [{ ...state, place: { ...place, open: event.key, show: null } }, []]\n',
    "        ? [\n            { ...state, next: nextTicket(state.next), place: { ...place, open: event.key, show: null } },\n            [{ do: 'readRoadmaps', refresh: false, ticket: state.next }],\n          ]\n",
  ],
  [
    'a refresh asks for the same board twice',
    "        { ...state, next: nextTicket(state.next), place: { ...place, read: { ticket: state.next, fresh: true } } },\n        [{ do: 'readSnapshot', scope: place.board.scope, refresh: true, ticket: state.next }],\n",
    "        { ...state, next: nextTicket(nextTicket(state.next)), place: { ...place, read: { ticket: state.next, fresh: true } } },\n        [\n          { do: 'readSnapshot', scope: place.board.scope, refresh: true, ticket: state.next },\n          { do: 'readSnapshot', scope: place.board.scope, refresh: true, ticket: nextTicket(state.next) },\n        ],\n",
  ],
  [
    'the dialog closes when the pointer leaves the card that it covers',
    '      if (event.key === null) return [{ ...state, place: { ...place, hover: NONE } }, []];\n',
    '      if (event.key === null) return [{ ...state, form: CLOSED, place: { ...place, hover: NONE } }, []];\n',
  ],
  [
    'a pause takes the light off the card under the pointer',
    "      return place.board.kind === 'sample' ? place : { ...place, read: place.read && { ...place.read, fresh: false }, fresh: false };\n",
    "      return place.board.kind === 'sample'\n        ? place\n        : { ...place, read: place.read && { ...place.read, fresh: false }, fresh: false, hover: NONE };\n",
  ],
  [
    'the timer of the pointer forgets the card that waits to open',
    "        ? [{ ...state, place: { ...place, hover: { at: 'on', card: place.hover.card } } }, []]\n",
    "        ? [{ ...state, place: { ...place, show: null, hover: { at: 'on', card: place.hover.card } } }, []]\n",
  ],
  [
    'a found card that opens takes the light off the card under the pointer',
    '        ? [{ ...next, form: CLOSED, place: { ...place, open: key, show: null } }, []]\n',
    '        ? [{ ...next, form: CLOSED, place: { ...place, open: key, show: null, hover: NONE } }, []]\n',
  ],
  [
    'a pause hides that the chosen roadmap is gone',
    'const pause = (state: State, command: Command): Step => doubtful({ ...state, place: aged(state.place) }, command, null);\n',
    'const pause = (state: State, command: Command): Step => doubtful({ ...state, notice: null, place: aged(state.place) }, command, null);\n',
  ],
  [
    'the text of another card is saved',
    '      const text = draftShown(state);\n',
    '      const text = draftShown(state) === null ? null : [...state.drafts.values()][0];\n',
  ],
  [
    'a create in doubt that is typed again is only looked up',
    '  return look({ ...state, notice: null }, { ...command, known }, true);\n',
    '  return look({ ...state, notice: null }, { ...command, known });\n',
  ],
  [
    'the page keeps the roadmap in mind instead of the board where the issue was asked for',
    '            from,\n',
    '            from: origin,\n',
  ],
  [
    'the dialog closes and says that its roadmap is gone although it is there',
    "        return form.at !== 'issue' || (event.board.kind === 'live' && event.board.parents.includes(form.parent))\n",
    "        return form.at !== 'issue' || false\n",
  ],
  [
    'the page names another roadmap than the one that is gone',
    "          : [{ ...next, form: CLOSED, notice: { say: 'parentGone', parent: form.parent } }, []];\n",
    "          : [{ ...next, form: CLOSED, notice: { say: 'parentGone', parent: event.board.parents[0] ?? form.parent } }, []];\n",
  ],
  [
    'the title of a new issue stays in the field',
    "        {\n          ...state,\n          write: IDLE,\n          notice,\n          doubts: settled(state, command, made),\n          inputs: same ? { ...inputs, issue: '' } : inputs,\n          form: same && form.at === 'issue' ? CLOSED : form,\n        },\n",
    "        { ...state, write: IDLE, notice, doubts: settled(state, command, made), inputs, form: same && form.at === 'issue' ? CLOSED : form },\n",
  ],
  [
    'a new roadmap takes the title of the other dialog along',
    "        inputs: same ? { ...inputs, roadmap: '' } : inputs,\n",
    "        inputs: same ? { issue: '', roadmap: '' } : inputs,\n",
  ],
  [
    'a board whose refresh has failed still counts as new',
    '        return [{ ...state, place: { ...place, read: null, show: null, fresh: false } }, []];\n',
    '        return [{ ...state, place: { ...place, read: null, show: null } }, []];\n',
  ],
  [
    'an old notice stays when the found card opens',
    '      const next: State = { ...state, write: IDLE, notice: null, doubts: settled(state, command, found), inputs };\n',
    '      const next: State = { ...state, write: IDLE, doubts: settled(state, command, found), inputs };\n',
  ],
  [
    'a found card that is on the screen does not open',
    '        ? [{ ...next, form: CLOSED, place: { ...place, open: key, show: null } }, []]\n',
    '        ? [{ ...next, form: CLOSED, place: { ...place, show: null } }, []]\n',
  ],
  [
    'the roadmap of a found card opens without the card',
    '        : open(next, command.origin, key, true);\n',
    '        : open(next, command.origin, null, true);\n',
  ],
  [
    'the new card still opens for somebody who has closed a card',
    "      return place.at === 'showing' ? [{ ...state, place: { ...place, open: null, show: null } }, []] : stay;\n",
    "      return place.at === 'showing' ? [{ ...state, place: { ...place, open: null } }, []] : stay;\n",
  ],
  [
    'another new card still opens after the found one',
    '        ? [{ ...next, form: CLOSED, place: { ...place, open: key, show: null } }, []]\n',
    '        ? [{ ...next, form: CLOSED, place: { ...place, open: key } }, []]\n',
  ],
  [
    'a new roadmap opens as a card of its own board',
    "        ? open(done, { kind: 'parent', id: created, workspace: command.origin.workspace }, null, true)\n",
    "        ? open(done, { kind: 'parent', id: created, workspace: command.origin.workspace }, created, true)\n",
  ],
  [
    'a found card opens on the board where it was asked for',
    '        : open(next, command.origin, key, true);\n',
    '        : open(next, command.from, key, true);\n',
  ],
  [
    'a lost create forgets the list from before',
    "          const next: State = command.kind === 'meta' ? state : { ...state, doubts: [...without(state.doubts, command), command] };\n",
    "          const next: State =\n            command.kind === 'meta' ? state : { ...state, doubts: [...without(state.doubts, command), { ...command, known: null }] };\n",
  ],
  [
    'leaving the question forgets the list from before',
    '    : {\n        ...state,\n        doubts: state.doubts.map((doubt) => (mayBeSame(doubt, command) ? { ...doubt, known: union(doubt.known, refs) } : doubt)),\n      };\n',
    '    : { ...state, doubts: state.doubts.map((doubt) => (mayBeSame(doubt, command) ? { ...doubt, known: refs } : doubt)) };\n',
  ],
  [
    'leaving an unread question forgets the list from before',
    '      return [{ ...learned(state, write.command, listOf(write) ?? []), write: IDLE }, []];\n',
    '      return [\n        {\n          ...learned(state, write.command, listOf(write) ?? []),\n          ...(listOf(write) === null ? { doubts: state.doubts.map((doubt) => ({ ...doubt, known: null })) } : {}),\n          write: IDLE,\n        },\n        [],\n      ];\n',
  ],
  [
    'a create that ends halfway names only the first missing link',
    '          return finish(state, write.command, answer.created, answer.missing);\n',
    '          return finish(state, write.command, answer.created, answer.missing.slice(0, 1));\n',
  ],
  [
    'a create that ends halfway names other links than the missing ones',
    '          return finish(state, write.command, answer.created, answer.missing);\n',
    '          return finish(\n            state,\n            write.command,\n            answer.created,\n            answer.missing.map(() => answer.created),\n          );\n',
  ],
  [
    'a saved text is on the board before anybody has read it',
    "        case 'done':\n          return finish(state, write.command, answer.created);\n",
    "        case 'done': {\n          const [next, effects] = finish(state, write.command, answer.created);\n          const { command } = write;\n          if (command.kind !== 'meta' || answer.created !== null) return [next, effects];\n          if (next.place.at === 'showing' && next.place.board.kind === 'live')\n            return [\n              {\n                ...next,\n                place: {\n                  ...next.place,\n                  board: {\n                    ...next.place.board,\n                    cards: next.place.board.cards.map((card) => (card.key === command.key ? { ...card, meta: command.text } : card)),\n                  },\n                },\n              },\n              effects,\n            ];\n          return [next, effects];\n        }\n",
  ],
  [
    'a new roadmap can be chosen before anybody has read it',
    "        case 'done':\n          return finish(state, write.command, answer.created);\n",
    "        case 'done': {\n          const [next, effects] = finish(state, write.command, answer.created);\n          const { command } = write;\n          if (command.kind !== 'roadmap' || answer.created === null) return [next, effects];\n          if (next.place.at === 'showing' && next.place.board.kind === 'live')\n            return [\n              { ...next, place: { ...next.place, board: { ...next.place.board, parents: [...next.place.board.parents, answer.created] } } },\n              effects,\n            ];\n          return [next, effects];\n        }\n",
  ],
  [
    'a new roadmap goes on the list without a read',
    "        case 'done':\n          return finish(state, write.command, answer.created);\n",
    "        case 'done': {\n          const [next, effects] = finish(state, write.command, answer.created);\n          const { command } = write;\n          if (command.kind !== 'roadmap' || answer.created === null) return [next, effects];\n          if (place.at === 'choosing' && state.form.at === 'closed')\n            return [\n              {\n                ...next,\n                next: state.next,\n                place: {\n                  ...place,\n                  fresh: false,\n                  roadmaps: [...place.roadmaps, { workspace: 'W1', key: answer.created, title: command.title }],\n                },\n              },\n              [],\n            ];\n          return [next, effects];\n        }\n",
  ],
  [
    'the timer lights up another card than the one pointed at',
    "        ? [{ ...state, place: { ...place, hover: { at: 'on', card: place.hover.card } } }, []]\n",
    "        ? [{ ...state, place: { ...place, hover: { at: 'on', card: place.board.cards[0]?.key ?? place.hover.card } } }, []]\n",
  ],
  [
    'blanks around a text are lost while it is typed',
    '        ? [{ ...state, drafts: new Map(state.drafts).set(draftKey(place.board.scope, place.open), event.text) }, []]\n',
    '        ? [{ ...state, drafts: new Map(state.drafts).set(draftKey(place.board.scope, place.open), event.text.trim()) }, []]\n',
  ],
  [
    'an empty text is not saved',
    "      return write.at === 'idle' && text !== null && place.at === 'showing' && place.open !== null && place.board.kind === 'live'\n",
    "      return write.at === 'idle' && text && place.at === 'showing' && place.open !== null && place.board.kind === 'live'\n",
  ],
  [
    'a text that differs only in blanks counts as saved',
    '          : card.meta === command.text\n',
    '          : card.meta.trim() === command.text.trim()\n',
  ],
  [
    'a title goes out with the blanks inside it',
    '          const title = cleanTitle(state.inputs.issue);\n',
    '          const title = state.inputs.issue.trim();\n',
  ],
  [
    'a title that only begins like the new one counts as it',
    '      const found = refsOf(event.entries.filter((entry) => cleanTitle(entry.title) === command.title && !isIn(command.known, entry)));\n',
    '      const found = refsOf(\n        event.entries.filter((entry) => cleanTitle(entry.title).startsWith(command.title) && !isIn(command.known, entry)),\n      );\n',
  ],
  [
    'capitals make no difference when the page looks for the new one',
    '      const found = refsOf(event.entries.filter((entry) => cleanTitle(entry.title) === command.title && !isIn(command.known, entry)));\n',
    '      const found = refsOf(\n        event.entries.filter(\n          (entry) => cleanTitle(entry.title).toLowerCase() === command.title.toLowerCase() && !isIn(command.known, entry),\n        ),\n      );\n',
  ],
  [
    'a title that the server has with blanks is not found',
    '      const found = refsOf(event.entries.filter((entry) => cleanTitle(entry.title) === command.title && !isIn(command.known, entry)));\n',
    '      const found = refsOf(event.entries.filter((entry) => entry.title === command.title && !isIn(command.known, entry)));\n',
  ],
  [
    'two creates that differ in a capital count as one',
    "  a.title === b.title && (a.kind === 'issue' ? b.kind === 'issue' && a.origin.id === b.origin.id : b.kind === 'roadmap');\n",
    "  a.title.toLowerCase() === b.title.toLowerCase() &&\n  (a.kind === 'issue' ? b.kind === 'issue' && a.origin.id === b.origin.id : b.kind === 'roadmap');\n",
  ],
  [
    'L1-R3-F1 the first screen does not tell which workspace the server takes',
    "        ? [{ ...state, home: event.home, place: { at: 'choosing', roadmaps: event.roadmaps, fresh: place.read.fresh } }, []]\n",
    "        ? [{ ...state, place: { at: 'choosing', roadmaps: event.roadmaps, fresh: place.read.fresh } }, []]\n",
  ],
  [
    'L1-R3-F1 what the person has seen reaches only the doubt with the same workspace',
    '        doubts: state.doubts.map((doubt) => (mayBeSame(doubt, command) ? { ...doubt, known: union(doubt.known, refs) } : doubt)),\n',
    '        doubts: state.doubts.map((doubt) => (isSameCreate(doubt, command) ? { ...doubt, known: union(doubt.known, refs) } : doubt)),\n',
  ],
  [
    'L1-R3-F1 of several doubts only the list of the first one counts',
    '  const known = doubts.reduce<readonly Ref[] | null>((all, doubt) => (doubt.known === null ? all : union(all, doubt.known)), null);\n',
    '  const known = doubts[0]?.known ?? null;\n',
  ],
  [
    'L1-R3-F1 what was opened as found is asked again',
    '      const next: State = { ...state, write: IDLE, notice: null, doubts: settled(state, command, found), inputs };\n',
    '      const next: State = { ...state, write: IDLE, notice: null, doubts: without(state.doubts, command), inputs };\n',
  ],
  [
    'L1-R3-F1 a new roadmap is asked about as if somebody else had made it',
    '        notice,\n        doubts: settled(state, command, made),\n',
    '        notice,\n        doubts: without(state.doubts, command),\n',
  ],
  [
    'L1-R3-F1 a refused create forgets the others in doubt',
    "          return say(state, 'refused', write.command);\n",
    "          return say(\n            write.command.kind === 'meta'\n              ? state\n              : { ...state, doubts: without(state.doubts, write.command).length === 0 ? state.doubts : [] },\n            'refused',\n            write.command,\n          );\n",
  ],
  [
    'L1-R3-F1 the lists in doubt grow with every try',
    'const union = (known: readonly Ref[] | null, refs: readonly Ref[]): readonly Ref[] => [\n  ...(known ?? []),\n  ...refs.filter((ref) => !isIn(known, ref)),\n];\n',
    'const union = (known: readonly Ref[] | null, refs: readonly Ref[]): readonly Ref[] => [...(known ?? []), ...refs];\n',
  ],
  [
    'L1-R4-F1 a create outside of a board names no workspace although the page knows the only one',
    "          const origin: RoadmapList = {\n            kind: 'roadmaps',\n            workspace: (scope === null || scope.kind === 'sample' ? null : scope.workspace) ?? state.home,\n          };\n",
    "          const origin: RoadmapList = { kind: 'roadmaps', workspace: scope === null || scope.kind === 'sample' ? null : scope.workspace };\n",
  ],
  [
    'L1-R4-F1 a doubt without a workspace counts as the one of the only workspace',
    '  return command.origin.workspace === null ? doubts : without(doubts, command);\n',
    '  return command.origin.workspace === null\n    ? doubts\n    : doubts.filter((doubt) => !isNamesake(doubt, command) || (doubt.origin.workspace ?? state.home) !== command.origin.workspace);\n',
  ],
  [
    'L1-R4-F1 two creates without a workspace count as one',
    '  return command.origin.workspace === null ? doubts : without(doubts, command);\n',
    '  return without(doubts, command);\n',
  ],
  [
    'L1-R4-F1 a create without a workspace stands in doubt once for every lost try',
    "          const next: State = command.kind === 'meta' ? state : { ...state, doubts: [...without(state.doubts, command), command] };\n",
    "          const next: State =\n            command.kind === 'meta'\n              ? state\n              : { ...state, doubts: [...(command.origin.workspace === null ? state.doubts : without(state.doubts, command)), command] };\n",
  ],
  [
    'L1-R4-F1 a board gives way to the only workspace of the list',
    "            workspace: (scope === null || scope.kind === 'sample' ? null : scope.workspace) ?? state.home,\n",
    "            workspace: state.home ?? (scope === null || scope.kind === 'sample' ? null : scope.workspace),\n",
  ],
  [
    'the list of roadmaps from before misses its last one',
    "                known: place.at === 'choosing' && place.fresh ? refsOf(place.roadmaps) : null,\n",
    "                known: place.at === 'choosing' && place.fresh ? refsOf(place.roadmaps.slice(0, -1)) : null,\n",
  ],
  [
    'a saved text is written into the card in place',
    '      if (left.get(key) === command.text) left.delete(key);\n',
    "      if (left.get(key) === command.text) left.delete(key);\n      const put = (card: { meta: string }): void => {\n        card.meta = command.text;\n      };\n      if (state.place.at === 'showing') for (const card of state.place.board.cards) if (card.key === command.key) put(card);\n",
  ],
  [
    'a new title is written into the state in place',
    "    case 'titleTyped':\n",
    "    case 'titleTyped':\n      {\n        const put = (inputs: { issue: string }): void => {\n          inputs.issue = event.title;\n        };\n        if (state.form.at === 'issue') put(state.inputs);\n      }\n",
  ],
  [
    'a create that Linear has paused is forgotten',
    '          return answer.retryAfter === null ? look(next, command) : pause(next, command);\n',
    "          return answer.retryAfter === null\n            ? look(next, command)\n            : command.kind === 'meta'\n              ? pause(next, command)\n              : [{ ...pause(next, command)[0], write: IDLE }, []];\n",
  ],
  [
    'a board without its roadmaps is shown',
    '              board: event.board,\n',
    "              board:\n                event.board.kind === 'live' && event.board.parents.length > 1\n                  ? { ...event.board, parents: event.board.parents.slice(0, 1) }\n                  : event.board,\n",
  ],
  [
    'a board is shown before anybody has read it',
    "        { ...state, form: CLOSED, next, place: { at: 'opening', scope, wanted, read } },\n",
    "        {\n          ...state,\n          form: CLOSED,\n          next,\n          place:\n            scope.kind !== 'sample' && old.scope !== null && !isSameScope(old.scope, scope) && wanted === null\n              ? {\n                  at: 'showing',\n                  board: { kind: 'live', scope, cards: [], parents: [] },\n                  open: null,\n                  hover: NONE,\n                  read,\n                  show: null,\n                  fresh: false,\n                }\n              : { at: 'opening', scope, wanted, read },\n        },\n",
  ],
];
if (import.meta.main) {
  let missed = 0;
  const { put, remove } = bench();
  for (const [index, bug] of PLANTS.entries()) {
    const [name] = bug;
    if (only && !name.includes(only)) continue;
    if (part && index % part[1] !== part[0]) continue;
    const core = await import(put('state', 'page.ts', planted(source, bug)).url);
    let found = null;
    const began = performance.now();
    let states = 0;
    for (const [world, limits] of Object.entries(SMALL)) {
      const out = explore(core, limits);
      states += out.states;
      if (out.found) {
        found = [world, out];
        break;
      }
      if (!out.complete) {
        console.log('cut off', world);
      }
    }
    if (!found) missed += 1;
    console.log(
      `${found ? 'caught' : 'MISSED'}  ${name}: ${found ? `${found[1].found.invariant} in "${found[0]}" after ${found[1].states} states (${states} in all), ${found[1].found.path.length} steps, ${found[1].ms.toFixed(0)} ms` : `${states} states`}, ${(performance.now() - began).toFixed(0)} ms in all`,
    );
  }
  remove();
  console.log(`missed ${missed}`);
}
