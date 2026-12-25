// The five worlds, in the order of the keys 1 to 5. A world is loaded when it is first shown.

export const WORLDS = [
  { id: 'sentence', name: '문장', load: () => import('./sentence/index.mjs') },
  { id: 'press', name: '눌림', load: () => import('./press/index.mjs') },
  { id: 'dial', name: '합', load: () => import('./dial/index.mjs') },
  { id: 'paddy', name: '물꼬', load: () => import('./paddy/index.mjs') },
  { id: 'sun', name: '볕', load: () => import('./sun/index.mjs') },
];
