// A component of our own may be called Form and may have an action of its own. What it does with it is checked here, in its own file.
import { memo } from 'react';
type Props = { readonly action?: 'create' | 'edit' };
export function Form({ action = 'edit' }: Props) { return <b>{action}</b>; }
export const Small = memo(function Form() { return <b>x</b>; });
export const legal = (props: Props) => [<Form action="create" key="a" />, <Form key="b" {...props} />];
