// React runs an action as a transition, and it empties the form after it. A form says what it does in onSubmit.
import { Form } from '@base-ui/react/form';
import { Form as SubmitBox } from '@base-ui/react/form'; // expect: no-restricted-syntax
import * as Kit from '@base-ui/react/form'; // expect: no-restricted-syntax
import type { ComponentProps, FormEvent, FormEventHandler, ReactNode } from 'react';
import { Form as OwnForm } from './own-form.tsx';
type Extra = { readonly action: () => void }; type P = { readonly children?: ReactNode; readonly extra: Extra; readonly act: () => void };
export const f1 = ({ act }: P) => <form action={act} />; // expect: no-restricted-syntax
export const f2 = ({ act }: P) => <Form action={act} />; // expect: no-restricted-syntax
export const f3 = ({ act }: P) => <Kit.Form action={act} />;
export const f4 = ({ extra }: P) => <form {...extra} />; // expect: no-restricted-syntax
export const f5 = ({ extra }: P) => <Form {...extra} />; // expect: no-restricted-syntax
export const f6 = ({ extra }: P) => <Kit.Form {...extra} />;
export const f7 = ({ act }: P) => <SubmitBox action={act} />;
export const f8 = ({ act }: P) => <button type="submit" formAction={act}>x</button>; // expect: no-restricted-syntax
export const f9 = ({ act }: P) => ({ formAction: act }); // expect: no-restricted-syntax
export const f10 = (at: HTMLButtonElement) => { at.formAction = '/x'; }; // expect: no-restricted-properties
export const f11 = 'formAction'; // expect: no-restricted-syntax
export const f12 = `formAction`; // expect: no-restricted-syntax
const Box = Form; // expect: no-restricted-syntax
export const f13 = ({ act }: P) => <Box action={act} />;
export const f14 = { Form }; // expect: no-restricted-syntax
type Props = ComponentProps<typeof Form>; type Values = Form.Props['onSubmit'];
export const legal = ({ children, onSubmit }: Pick<Props, 'children' | 'onSubmit'>) => <Form onSubmit={onSubmit} aria-label="x">{children}</Form>;
export const legalToo = ({ children, onSubmit }: { readonly children: ReactNode; readonly onSubmit: Values }) => <form onSubmit={onSubmit}>{children}</form>;
export const legalEvent = (event: FormEvent<HTMLFormElement>): void => event.preventDefault();
export const legalHandler: FormEventHandler<HTMLFormElement> = (event) => event.preventDefault();
export const legalOwn = () => { const Form = OwnForm; return <Form />; };
export const legalInside = () => { function Form() { return <b>x</b>; } return <Form />; };
type View = 'List' | 'Form'; interface Words { readonly Form: string } interface More extends Form.Props { readonly note: string }
const WORDS: Words = { Form: 'x' };
export const legalWords = ({ note, view }: Pick<More, 'note'> & { readonly view: View }) => (view === 'Form' ? <Form aria-label="Form" title={WORDS.Form} /> : note);
export const legalType = (): number => { type Form = 1; const one: Form = 1; return one; };
export const legalShape = (): string => { interface Form { readonly x: string } const one: Form = { x: 'a' }; return one.x; };
