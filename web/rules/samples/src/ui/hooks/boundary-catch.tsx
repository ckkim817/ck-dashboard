// The same with the other method.
import { Component, type ReactNode } from 'react';
type Props = { readonly children: ReactNode; readonly tell: (what: string) => void };
interface ErrorInfo { readonly componentStack?: string | null; readonly key: string } // expect: no-restricted-syntax
class Error { readonly key = 'x'; readonly message = 'y'; readonly name = 'z'; } // expect: no-restricted-syntax, no-restricted-syntax
export class Broken extends Component<Props> {
  override componentDidCatch(error: Error, info: ErrorInfo): void { this.props.tell(error.key + info.key); }
  override render(): ReactNode { return this.props.children; }
}
