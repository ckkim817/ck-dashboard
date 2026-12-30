// From what the server sent to what the page keeps. Pure, so that the same snapshot always gives the same board.
import type { LiveScope, SampleScope } from '../core/ids.ts';
import type { Overview, Snapshot } from '../core/schema.ts';
import type { Grid } from '../core/layout.ts';
import type { Card, LiveBoard, Roadmap, SampleBoard } from './page.ts';

const cardsOf = ({ issues }: Snapshot): readonly Card[] =>
  issues.map(({ identifier, title, meta }) => ({
    key: identifier,
    title,
    meta: typeof meta['summary'] === 'string' ? meta['summary'] : '',
  }));

/** Only what `core/layout.ts` reads, so that a change of anything else leaves the drawing alone. */
const gridOf = ({ dag, lanes, issues, edges }: Snapshot): Grid => ({
  dag: { columns: dag.columns, tentativeCol: dag.tentativeCol },
  lanes: lanes.map(({ name, index, rows, issues: held }) => ({ name, index, rows, issues: held })),
  issues: issues.map(({ identifier, laneIndex, col, row }) => ({ identifier, laneIndex, col, row })),
  edges: edges.map(({ id, from, to, kind, directed }) => ({ id, from, to, kind, directed })),
});

/** The place by the names that the server uses, whatever way the address was written: `demo-1`, the name of a project, or no workspace. */
function scopeOf(asked: LiveScope, { workspace, team, parent, project }: Snapshot['scope']): LiveScope {
  const id = asked.kind === 'parent' ? parent : asked.kind === 'team' ? team?.key : project?.id;
  return { kind: asked.kind, id: id || asked.id, workspace: workspace?.id ?? asked.workspace };
}
export const toBoard = (asked: LiveScope, snapshot: Snapshot): LiveBoard => ({
  kind: 'live',
  scope: scopeOf(asked, snapshot.scope),
  cards: cardsOf(snapshot),
  grid: gridOf(snapshot),
  parents: (snapshot.roadmap === null ? snapshot.roadmaps : [snapshot.roadmap]).map(({ identifier }) => identifier),
});
export const toSample = (scope: SampleScope, snapshot: Snapshot): SampleBoard => ({
  kind: 'sample',
  scope,
  cards: cardsOf(snapshot),
  grid: gridOf(snapshot),
});
export const toRoadmaps = ({ roadmaps }: Overview): readonly Roadmap[] =>
  roadmaps.map(({ identifier, title, workspaceId }) => ({ workspace: workspaceId, key: identifier, title }));
/** The only workspace that is connected, or null. With more than one of them nobody can say which one a create without a name goes to, so the page names the only one right away. */
export const toHome = ({ workspaces }: Overview): string | null => (workspaces.length === 1 ? workspaces[0]?.id || null : null);
