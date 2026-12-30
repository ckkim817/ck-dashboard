// Real answers of the engine and the server: every board that its own tests know, 200 random ones, and a few odd ones for what those never show.
const block = (...lines) => ['## 목표', '', '* x', '', '```roadmap-meta', ...lines, '```'].join('\n');
export async function samples(server) {
  const {
    snapshotOf,
    richDemo,
    cycleDemo,
    emptyDemo,
    bigDemo,
    randomDemo,
    buildDemo,
    readGolden,
    loadDemo,
    createFakeOrca,
    fetchRoadmapSnapshot,
    fetchWorkspaceOverview,
    now,
    demoSnapshot,
    FakeOrcaError,
    PARENT,
    createDashboardServer,
    setState,
    addIssue,
    relate,
  } = server;
  const odd = () => {
    const lane = (...lines) => block('lane: A', ...lines);
    const demo = buildDemo({
      lanes: ['A'],
      outside: [
        { key: 'DEMO-30', title: 'out 1', state: 'Canceled' },
        { key: 'DEMO-31', title: 'out 2', state: 'Done' },
        { key: 'DEMO-32', title: 'out 3' },
      ],
      live: ['DEMO-2'],
      issues: [
        { key: 'DEMO-2', description: `${lane()}\n\n${lane('code: H1')}` },
        { key: 'DEMO-3' },
        { key: 'DEMO-4', description: lane('soft_deps: [nope]') },
        { key: 'DEMO-5', description: lane('phase: implementing') },
        { key: 'DEMO-6', description: block('lane: B') },
        { key: 'DEMO-7', description: 'no block' },
        {
          key: 'DEMO-8',
          description: lane(
            'phase: my-own-phase',
            'complexity: mega',
            'size: 5',
            'flag: true',
            'parts: [1, "two", true]',
            'nothing: null',
            'mixed: [null]',
          ),
        },
        { key: 'DEMO-9', description: lane('soft_deps: [DEMO-10]') },
        { key: 'DEMO-10', description: lane('soft_deps: [DEMO-9]') },
        { key: 'DEMO-11', description: lane() },
        { key: 'DEMO-12', state: 'Canceled', description: lane() },
        { key: 'DEMO-13', description: lane('phase: proposed') },
        { key: 'DEMO-14', description: lane() },
        {
          key: 'DEMO-15',
          state: 'Backlog',
          priority: 1,
          estimate: 2.5,
          dueDate: '2026-02-01',
          labels: [],
          who: null,
          description: lane('phase: reviewing'),
        },
        { key: 'DEMO-16', state: 'In Progress', description: lane('phase: verifying') },
        { key: 'DEMO-17', description: block('lane: A', 'lane: A') },
      ].map((issue) => ({ title: `odd ${issue.key}`, ...issue })),
      links: [
        ['DEMO-12', 'blocks', 'DEMO-11'],
        ['DEMO-30', 'blocks', 'DEMO-11'],
        ['DEMO-31', 'blocks', 'DEMO-11'],
        ['DEMO-32', 'blocks', 'DEMO-11'],
        ['DEMO-13', 'blocks', 'DEMO-14'],
        ['DEMO-14', 'blocks', 'DEMO-17'],
      ],
    });
    const relation = (id, fields) => ({ id, relatedIssue: { id: 'x', identifier: 'DEMO-3', title: 't', url: 'u' }, ...fields });
    demo.relations['DEMO-2'] = [
      relation('r1', { type: 'blocks', relatedIssue: { id: 'x', identifier: 'DEMO-2' } }),
      relation('r2', { type: 'blocks' }),
      relation('r3', {
        type: 'blocks',
        direction: 'outbound',
        relationship: 'blockedBy',
        relatedIssue: { identifier: 'DEMO-4', title: 't', url: 'u' },
      }),
      relation('r4', { type: 'duplicate' }),
      relation('r5', { type: 'blocks', direction: 'inbound', relationship: 'blockedBy', relatedIssue: { identifier: 'FAR-1' } }),
    ];
    const at = (key) => demo.issues.find(({ identifier }) => identifier === key);
    Object.assign(at('DEMO-3'), {
      id: undefined,
      description: undefined,
      branchName: undefined,
      createdAt: undefined,
      updatedAt: undefined,
      priority: undefined,
      priorityLabel: undefined,
      project: { id: 'p1', name: 'Project' },
    });
    at('DEMO-7').title = 'x';
    Object.assign(at('DEMO-1'), { description: '```roadmap-meta\nroadmap: true\nlanes: [A]\n```' });
    demo.comments['DEMO-2'] = [
      { id: 'c1', body: 'b', user: { displayName: 'Haru Demo' }, createdAt: '2026-01-05T09:00:00.000Z' },
      { id: 'c2', body: 'b', createdAt: '2026-01-05T09:00:00.000Z', parentId: 'c1' },
      {},
    ];
    demo.attachments['DEMO-2'] = [{ id: 'a1', title: 'PR', url: 'https://example.com' }, {}];
    return demo;
  };
  const sessions = () => {
    const demo = richDemo();
    const [first] = demo.worktrees;
    demo.worktrees = [
      { ...first, id: 'w1', linkedLinearIssue: 'DEMO-7', branch: 'refs/heads/x' },
      {
        ...first,
        id: 'w2',
        branch: 'refs/heads/y',
        path: '/workspace/demo-9-more',
        displayName: 'demo-9-more',
        workspaceStatus: undefined,
        lastActivityAt: undefined,
      },
      { ...first, id: 'w3', branch: undefined, path: '/workspace/demo-8-x', displayName: 'x' },
    ];
    demo.workers.run_demo = [
      { dispatchId: 'd1', taskId: 't1', workspace: 'w1', state: 'ready', liveness: 'live' },
      { dispatchId: 'd3', taskId: 't3', state: 'ready' },
      {
        dispatchId: 'd2',
        taskId: 't2',
        state: 'stopped',
        outcome: 'succeeded',
        liveness: 'exited',
        terminalState: 'released',
        agent: 'codex',
      },
    ];
    demo.tasks.run_demo = [{ id: 't1' }, { id: 't3', title: 'DEMO-6 Stage 1' }, { id: 't2', title: 'DEMO-8 Stage 1' }];
    return demo;
  };
  const team = () => {
    const demo = loadDemo();
    addIssue(demo, 'DEMO-40', {
      parent: null,
      description: '```roadmap-meta\nroadmap: true\nlanes: [X]\nrepo: demo-library\nsummary: "둘째 로드맵"\n```',
    });
    addIssue(demo, 'DEMO-41', { parent: null, project: { id: 'p1', name: 'Project' } });
    demo.projects = [
      { id: 'p1', name: 'Project', url: 'https://linear.app/demo/project/p1', workspace: demo.teams[0].workspace },
      { id: 'p2', name: 'Other' },
    ];
    demo.issues.find(({ identifier }) => identifier === 'DEMO-41').parent = undefined;
    return demo;
  };
  const twoTeams = () => {
    const demo = team();
    demo.teams = [...demo.teams, { ...demo.teams[0], id: 'team-2', key: 'MORE', name: 'More' }];
    addIssue(demo, 'MORE-1', { parent: null, team: { id: 'team-2', key: 'MORE', name: 'More' }, project: { id: 'p1', name: 'Project' } });
    return demo;
  };
  const roadmapIn = (state, description = '```roadmap-meta\nroadmap: true\n```') => {
    const demo = buildDemo({ lanes: [], issues: [] });
    const it = demo.issues[0];
    const found = demo.states.find(({ name }) => name === state);
    it.state = { id: found.id, name: found.name, type: found.type, color: found.color };
    it.description = description;
    return demo;
  };
  const broken = (names) =>
    Object.fromEntries(
      names.map((name) => [
        name,
        () => {
          throw new FakeOrcaError('runtime_unavailable');
        },
      ]),
    );
  const read = (demo, options = {}, overrides = {}) => fetchRoadmapSnapshot({ orca: createFakeOrca(demo, overrides), now, ...options });
  const snapshots = await Promise.all(
    [
      ['golden', readGolden()],
      ['/api/demo', demoSnapshot()],
      ['rich', snapshotOf(richDemo())],
      ['cycle', snapshotOf(cycleDemo())],
      ['empty', snapshotOf(emptyDemo())],
      ['big', snapshotOf(bigDemo())],
      ['odd', snapshotOf(odd(), { includeComments: true, includeAttachments: true })],
      ['sessions', snapshotOf(sessions())],
      ['no descriptions', snapshotOf(richDemo(), { includeDescriptions: false })],
      ['with comments', read(loadDemo(), { parent: PARENT, includeComments: true, includeAttachments: true })],
      ['a team', read(team(), { team: 'DEMO' })],
      ['a project', read(team(), { project: 'Project', team: 'DEMO' })],
      ['a project of two teams', read(twoTeams(), { project: 'Project' })],
      ['few issues', snapshotOf(richDemo(), { maxIssues: 3 })],
      ['a roadmap that is done', snapshotOf(roadmapIn('Done'))],
      ['a canceled one', snapshotOf(roadmapIn('Canceled'))],
      ['a new one', snapshotOf(roadmapIn('Todo'))],
      ['one without a block', snapshotOf(roadmapIn('Todo', ''))],
      [
        'an unknown workspace',
        read(
          richDemo(),
          { parent: 'DEMO-1' },
          {
            getIssue: (id, options, original) => ({ ...original(id, options), meta: {} }),
            listTeams: (options, original) => original(options).map((one) => ({ ...one, workspace: undefined })),
          },
        ),
      ],
      ...['Done', 'Canceled', 'Todo'].map((state) => [
        `a team with a roadmap in ${state}`,
        (() => {
          const demo = team();
          setState(demo, 'DEMO-40', state);
          demo.issues.find(({ identifier }) => identifier === 'DEMO-40').description = '```roadmap-meta\nroadmap: true\n```';
          return read(demo, { team: 'DEMO' });
        })(),
      ]),
      [
        'many runs',
        (() => {
          const demo = richDemo();
          demo.runs.push({ id: 'run_2' });
          return snapshotOf(demo, { maxRuns: 1 });
        })(),
      ],
      ['no Orca', read(richDemo(), { parent: 'DEMO-1' }, broken(['listWorktrees']))],
      [
        'unreadable issue',
        read(
          richDemo(),
          { parent: 'DEMO-1' },
          {
            getIssue: (id, options, original) => {
              if (id === 'DEMO-4') throw new FakeOrcaError('linear_timeout');
              return original(id, options);
            },
          },
        ),
      ],
      ...Array.from({ length: 200 }, (_, seed) => [
        `random ${seed}`,
        snapshotOf(randomDemo({ seed: seed + 1, count: 1 + (seed % 14), links: seed % 9, lanes: 1 + (seed % 4) })),
      ]),
    ].map(async ([name, value]) => [name, await value]),
  );
  const overviews = await Promise.all(
    [
      ['one roadmap', fetchWorkspaceOverview({ orca: createFakeOrca(loadDemo()), now })],
      ['a team', fetchWorkspaceOverview({ orca: createFakeOrca(team()), now })],
      [
        'all done',
        (() => {
          const demo = loadDemo();
          setState(demo, PARENT, 'Done');
          for (const key of demo.children[PARENT]) setState(demo, key, 'Canceled');
          return fetchWorkspaceOverview({ orca: createFakeOrca(demo), now });
        })(),
      ],
      [
        'canceled',
        (() => {
          const demo = loadDemo();
          setState(demo, PARENT, 'Canceled');
          const roadmap = demo.issues.find(({ identifier }) => identifier === PARENT);
          roadmap.description = '```roadmap-meta\nroadmap: true\n```';
          roadmap.updatedAt = undefined;
          return fetchWorkspaceOverview({ orca: createFakeOrca(demo), now });
        })(),
      ],
      [
        'planned',
        (() => {
          const demo = loadDemo();
          setState(demo, PARENT, 'Todo');
          demo.repos = [{ id: 'r', displayName: 'r', path: '/r' }];
          demo.teams = demo.teams.map((one) => ({ ...one, url: undefined }));
          return fetchWorkspaceOverview({ orca: createFakeOrca(demo), now });
        })(),
      ],
      ['no Orca', fetchWorkspaceOverview({ orca: createFakeOrca(loadDemo(), broken(['listRepos'])), now })],
      [
        'a bot without a name',
        (() => {
          const demo = loadDemo();
          demo.bots = [{ id: null, name: null }];
          return fetchWorkspaceOverview({ orca: createFakeOrca(demo), now });
        })(),
      ],
      [
        'many runs',
        (() => {
          const demo = loadDemo();
          demo.runs = Array.from({ length: 12 }, (_, i) => ({ id: `run_${i}` }));
          return fetchWorkspaceOverview({ orca: createFakeOrca(demo), now });
        })(),
      ],
      [
        'nothing',
        (() => {
          const demo = loadDemo();
          demo.teams = [];
          return fetchWorkspaceOverview({ orca: createFakeOrca(demo), now });
        })(),
      ],
      [
        'no workspace',
        (() => {
          const demo = loadDemo();
          demo.teams = demo.teams.map((one) => ({ ...one, workspace: undefined }));
          return fetchWorkspaceOverview({ orca: createFakeOrca({ ...demo, teams: demo.teams }), now });
        })(),
      ],
    ].map(async ([name, value]) => [name, await value]),
  );
  // The contract writes null for whatever Linear or Orca left out, so one gap must never cost the board. Every field of the raw data is left out once, and wherever the engine still answers, that is a real answer too.
  const dense = () => {
    const demo = buildDemo({
      lanes: ['A'],
      live: ['DEMO-2'],
      outside: [{ key: 'DEMO-30', title: 'out' }],
      links: [['DEMO-30', 'blocks', 'DEMO-2']],
      issues: [
        { key: 'DEMO-2', title: 'a', who: 'haru', estimate: 2, dueDate: '2026-02-01' },
        { key: 'DEMO-3', title: 'b' },
      ],
    });
    const project = { id: 'p1', name: 'Project' };
    Object.assign(demo.issues[1], { project, labels: [{ id: 'l1', name: 'backend', color: '#5e6ad2' }] });
    demo.projects = [{ ...project, url: 'https://linear.app/demo/project/p1', workspace: demo.teams[0].workspace }];
    demo.comments['DEMO-2'] = [
      { id: 'c1', body: 'b', user: { displayName: 'Haru Demo' }, createdAt: '2026-01-05T09:00:00.000Z', parentId: 'c0' },
    ];
    demo.attachments['DEMO-2'] = [{ id: 'a1', title: 'PR', url: 'https://example.com' }];
    return demo;
  };
  const fields = (value, at = []) =>
    value === null || typeof value !== 'object'
      ? []
      : Object.entries(value).flatMap(([key, inner]) => [...(Array.isArray(value) ? [] : [[...at, key]]), ...fields(inner, [...at, key])]);
  const gaps = async (ask) => {
    const seen = new Map();
    const out = [];
    await Promise.all(
      fields(dense()).map(async (at) => {
        const kind = at.map((step) => (/^([A-Z]+-)?\d+$/.test(step) ? '*' : step)).join('.');
        seen.set(kind, (seen.get(kind) ?? 0) + 1);
        if (seen.get(kind) > 4) return;
        const demo = dense();
        delete at.slice(0, -1).reduce((one, step) => one[step], demo)[at.at(-1)];
        try {
          out.push(JSON.parse(JSON.stringify(await ask(createFakeOrca(demo)))));
        } catch {
          /* then nobody gets an answer */
        }
      }),
    );
    return out;
  };
  const [snapshotGaps, overviewGaps] = [
    (
      await Promise.all(
        [
          { parent: 'DEMO-1', includeComments: true, includeAttachments: true },
          { team: 'DEMO' },
          { project: 'Project' },
          { project: 'p1' },
        ].map((ask) => gaps((orca) => fetchRoadmapSnapshot({ orca, now, ...ask }))),
      )
    ).flat(),
    await gaps((orca) => fetchWorkspaceOverview({ orca, now })),
  ];
  // Writes go through the real server, because it decides what a client gets.
  const writes = { CreatedRoadmap: [], CreatedIssue: [], SavedMeta: [], ChangedLink: [], Partial: [] };
  const demo = richDemo();
  let fail = false;
  let bare = false;
  const orca = createFakeOrca(demo, {
    saveIssue: (...args) => {
      const saved = args.at(-1)(...args.slice(0, -1));
      return bare ? { issue: { identifier: saved.issue.identifier } } : saved;
    },
    addRelation: (...args) => {
      if (fail) throw new FakeOrcaError('linear_timeout');
      return args.at(-1)(...args.slice(0, -1));
    },
  });
  const http = createDashboardServer({ orca, env: {}, log: () => {} });
  await new Promise((done) => {
    http.listen(0, '127.0.0.1', done);
  });
  const call = async (method, url, body) =>
    (
      await fetch(`http://127.0.0.1:${http.address().port}${url}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
    ).json();
  try {
    for (bare of [true, false]) writes.CreatedRoadmap.push((await call('POST', '/api/roadmaps', { title: 'r', team: 'DEMO' })).result);
    for (const meta of [{ lane: '인프라' }, { lane: 'nowhere' }])
      writes.CreatedIssue.push((await call('POST', '/api/issues', { parent: 'DEMO-1', title: 't', meta })).result);
    for (const meta of [{ code: 'Z1' }, { code: 'Z1' }, { size: 5, flag: true, parts: ['a', 1, false] }])
      writes.SavedMeta.push((await call('PATCH', '/api/issues/DEMO-4/meta', { meta })).result);
    for (const method of ['POST', 'POST', 'DELETE'])
      writes.ChangedLink.push((await call(method, '/api/issues/DEMO-4/deps', { kind: 'related', other: 'DEMO-9' })).result);
    bare = true;
    writes.CreatedIssue.push((await call('POST', '/api/issues', { parent: 'DEMO-1', title: 't' })).result);
    fail = true;
    for (const links of [{ blockedBy: ['DEMO-4'] }, { blocks: ['DEMO-4', 'DEMO-9'] }]) {
      bare = 'blocks' in links;
      writes.Partial.push((await call('POST', '/api/issues', { parent: 'DEMO-1', title: 't', ...links })).error?.data);
    }
  } finally {
    http.closeAllConnections();
    await new Promise((done) => {
      http.close(done);
    });
  }
  return {
    Snapshot: [...snapshots.map(([, value]) => value), ...snapshotGaps],
    Overview: [...overviews.map(([, value]) => value), ...overviewGaps],
    ...writes,
  };
}
