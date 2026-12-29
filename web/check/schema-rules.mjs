// What the width check cannot know by itself, each with its reason. An entry that nothing needs any more is reported, so this list can only shrink.
const LINEAR = 'a word of Linear: a workspace may have others';
const ORCA = 'a word of Orca: the page shows it and decides nothing by it';
const PERSON = 'a person writes it';
const POLICY = 'the routing table of harness/lib/routing.mjs changes without a new contract';
export const RULES = {
  Snapshot: {
    /** Any key and any value may stand here. */
    open: { 'issues[].meta': PERSON, 'roadmap.meta': PERSON, 'roadmaps[].meta': PERSON },
    /** Text on purpose, although the answers only show a few words. */
    free: {
      'scope.workspace.name': LINEAR,
      'scope.team.key': LINEAR,
      'scope.project.*': LINEAR,
      '*.state.type': LINEAR,
      'states[].*': LINEAR,
      'issues[].priorityLabel': LINEAR,
      'issues[].labels[].name': LINEAR,
      'issues[].project.*': LINEAR,
      'issues[].attachments[].*': LINEAR,
      'issues[].phase': 'the engine passes on any kebab-case word',
      'issues[].domain': PERSON,
      '*.repo': PERSON,
      'issues[].orcaSession.worktrees[].workspaceStatus': ORCA,
      'issues[].orcaSession.workers[].runId': ORCA,
      'issues[].orcaSession.workers[].state': ORCA,
      'issues[].orcaSession.workers[].outcome': ORCA,
      'issues[].orcaSession.workers[].liveness': ORCA,
      'issues[].orcaSession.workers[].terminalState': ORCA,
      'issues[].routing.*': POLICY,
    },
    /** A wrong value that the answers cannot tell. */
    wrong: { 'issues[].phase': 'no phase' },
    /** The contract has it, and today's engine never does it. */
    unused: { 'issues[].routing.*.effortCapped true': POLICY },
  },
  Overview: {
    free: {
      'workspaces[].name': LINEAR,
      'teams[].key': LINEAR,
      'roadmaps[].teamKey': LINEAR,
      'projects[].*': LINEAR,
      'roadmaps[].repo': PERSON,
      'orca.repos[].*': ORCA,
      'orca.bots[]': ORCA,
    },
  },
  SavedMeta: { open: { meta: PERSON } },
  Partial: { free: { 'failed[].code': 'the code of whatever went wrong below: Linear, Orca or the engine' } },
};
