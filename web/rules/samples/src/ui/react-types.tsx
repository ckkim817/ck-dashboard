// JSX has the type ReactElement<any>, so it fits whatever somebody says about its props. ElementType takes any props.
import type { ElementType, JSX, ReactElement } from 'react'; // expect: @typescript-eslint/no-restricted-imports
import type { ReactElement as Made } from 'react'; // expect: no-restricted-syntax
export type R1 = ReactElement<{ readonly id: string }>; // expect: no-restricted-syntax
export interface R2 extends ReactElement<{ readonly id: string }> { readonly at: 1 } // expect: no-restricted-syntax
export type R3 = JSX.ElementType; export type R4 = [ElementType, Made]; // expect: no-restricted-syntax
export type Legal = ReactElement | JSX.Element;
export const Slot = ({ trigger }: { readonly trigger: ReactElement }) => <p>{trigger}</p>;
