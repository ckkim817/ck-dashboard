// The rules believe Error and ErrorInfo in the methods of a boundary, so its file may not give these names to something else.
import { Component, type ErrorInfo as Info, type ReactNode } from 'react';
import type { IssueKey as Error, Ticket } from '../../core/ids.ts'; // expect: no-restricted-syntax
import type { ErrorInfo } from '../../state/forge-names.ts'; // expect: no-restricted-syntax
type Props = { readonly children: ReactNode }; type State = { readonly key: Error | ErrorInfo | null; readonly more?: Ticket | Info };
export class Broken extends Component<Props, State> {
  override state: State = { key: null };
  static getDerivedStateFromError(error: Error): State { return { key: error }; }
  override render(): ReactNode { return this.props.children; }
}
export const inside = <Error,>(error: Error) => error; // expect: no-restricted-syntax
export const type = (error: number) => { type Error = number; const same: Error = error; return same; }; // expect: no-restricted-syntax
