// A type may be called Form, and an action of our own is not the one of a form.
export type Form = { readonly at: 'closed' } | { readonly at: 'open'; readonly action: string };
export const opened = (form: Form): string => (form.at === 'open' ? form.action : '');
export namespace Shapes { export type Form = 1 } export type Named = Shapes.Form; // expect: no-restricted-syntax
