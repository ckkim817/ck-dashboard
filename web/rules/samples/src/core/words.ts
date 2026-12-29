// Here Form is a word like any other, and a port of our own may be called like a timer.
export type Kind = 'Board' | 'Table' | 'Form'; export interface Labels { readonly Form: string }
export const LABELS: Labels = { Form: '양식' };
export const isForm = (kind: Kind): boolean => kind === 'Form';
export const start = ({ setTimeout }: { readonly setTimeout: (run: () => void, ms: number) => number }): number => setTimeout(() => { /* later */ }, 1);
