// The one class that React needs. Its two methods take what React gives them.
import { Component, type ReactNode } from 'react';
type Props = { readonly children: ReactNode; readonly tell: (error: unknown) => void }; type State = { readonly broken: boolean };
export class Boundary extends Component<Props, State> {
  override state: State = { broken: false };
  static getDerivedStateFromError(_error: unknown): State { return { broken: true }; }
  override componentDidCatch(error: unknown): void { this.props.tell(error); }
  override render(): ReactNode { return this.state.broken ? null : this.props.children; }
}
export class Wrong extends Component<Props> { override shouldComponentUpdate(next: Props): boolean { return next !== this.props; } override render(): ReactNode { return null; } } // expect: no-restricted-syntax
import { useReducer, useState, useSyncExternalStore } from 'react';
export const bag = { useState }; // expect: no-restricted-syntax, no-restricted-syntax
export const box = [useReducer] as const; // expect: no-restricted-syntax
export const useStore = (): typeof useSyncExternalStore => useSyncExternalStore; // expect: no-restricted-syntax, no-restricted-syntax
export const useOpen = (): readonly [boolean, () => void] => { const [open, set] = useState(false); const [, add] = useReducer((n: number) => n + 1, 0); return [open, () => { set(!open); add(); }]; };
import type { ComponentClass, ComponentState, ErrorInfo, GetDerivedStateFromError } from 'react'; import type { IssueKey } from '../../core/ids.ts'; // expect: @typescript-eslint/no-restricted-imports, no-restricted-syntax, no-restricted-syntax
class Quiet extends Component<Props, State> {
  override state: State = { broken: false };
  static getDerivedStateFromError(): State { return { broken: true }; }
  override componentDidCatch(error: Error, info: ErrorInfo): void { this.props.tell([error, info.componentStack]); }
  override render(): ReactNode { return this.state.broken ? null : this.props.children; }
}
export const legal = ({ children, tell }: Props) => <Quiet tell={tell}>{children}</Quiet>;
export class B1 extends Component<Props, State> { static getDerivedStateFromError(key: IssueKey): State { return { broken: key !== '' }; } override render(): ReactNode { return null; } } // expect: no-restricted-syntax
export class B2 extends Component<Props> { override componentDidCatch(error: TypeError): void { this.props.tell(error); } override render(): ReactNode { return null; } } // expect: no-restricted-syntax
export class B3 extends Component<Props, State> { static getDerivedStateFromError({ key }: { readonly key: IssueKey }): State { return { broken: key !== '' }; } override render(): ReactNode { return null; } } // expect: no-restricted-syntax
export const b4 = (made: ComponentClass<Props, State>, raw: string) => made.getDerivedStateFromError?.(raw); // expect: no-restricted-syntax
export const b5 = (made: ComponentClass<Props, State>) => { const { getDerivedStateFromError: run } = made; return run; }; // expect: no-restricted-syntax
export type B6 = GetDerivedStateFromError<Props, State>; export type B7 = ComponentState; // expect: no-restricted-syntax
export const b8 = () => { class Inner extends Component { override render(): ReactNode { return null; } } return Inner; }; // expect: no-restricted-syntax
export class B9 extends Quiet {} // expect: no-restricted-syntax
export class B11 extends Component<Props, State> { static get getDerivedStateFromError() { return (key: IssueKey): State => ({ broken: key !== '' }); } override render(): ReactNode { return null; } } // expect: no-restricted-syntax
export class B12 extends Component<Props> { static defaultProps = { tell: 1 }; override render(): ReactNode { return null; } } // expect: no-restricted-syntax
