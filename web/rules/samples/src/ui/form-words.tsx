// Without the Form of Base UI in the file, Form is a word like any other.
import type * as Kit from '@base-ui/react/form';
import type { Form as FormTypes } from '@base-ui/react/form';
import { Form } from './own-form.tsx';
type View = 'List' | 'Form'; type Labels = { readonly Form: string };
const NAMES: Labels = { Form: 'x' }; const parts = { Form };
export const legal = ({ view }: { readonly view: View }) => (view === 'Form' ? <Form action="create" /> : <parts.Form action="edit" {...{}} />);
export const legalTypes = (all: Pick<Kit.Form.Props, 'id'>, more: Pick<FormTypes.Props, 'id'>): string => `${NAMES.Form}${all.id ?? ''}${more.id ?? ''}`;
