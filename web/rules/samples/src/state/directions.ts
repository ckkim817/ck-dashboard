// Every direction that the layers forbid. One more exception in a zone has to show here.
export const d1 = () => import('../transport/more.ts'); // expect: import/no-restricted-paths
export const d2 = () => import('../ui/plain.ts'); // expect: import/no-restricted-paths
export const d3 = () => import('../main.tsx'); // expect: import/no-restricted-paths
export const d4 = () => import('../../check/more.ts'); // expect: import/no-restricted-paths
export const d5 = (): Promise<unknown> => import('react'); // expect: import/no-restricted-paths, no-restricted-syntax
