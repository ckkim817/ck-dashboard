// React's own doors to the DOM, to forms and to code. Only two names of react-dom are allowed.
import ReactDOM from 'react-dom'; // expect: @typescript-eslint/no-restricted-imports
import * as All from 'react-dom'; // expect: @typescript-eslint/no-restricted-imports
import { useFormState } from 'react-dom'; // expect: @typescript-eslint/no-restricted-imports
import { preinit } from 'react-dom'; // expect: @typescript-eslint/no-restricted-imports
import { createElement } from 'react'; // expect: @typescript-eslint/no-restricted-imports
import { cloneElement } from 'react'; // expect: @typescript-eslint/no-restricted-imports
import { jsx } from 'react/jsx-runtime'; // expect: @typescript-eslint/no-restricted-imports
import { renderToString } from 'react-dom/server'; // expect: @typescript-eslint/no-restricted-imports
import { createRoot } from 'react-dom/client'; // expect: @typescript-eslint/no-restricted-imports
import { createPortal, flushSync } from 'react-dom';
export const used: readonly unknown[] = [ReactDOM, All, useFormState, preinit, createElement, cloneElement, jsx, renderToString, createRoot];
export const Legal = () => createPortal(<b>x</b>, document.body);
export const legal = (run: () => void) => { flushSync(run); };
export const Late = ({ save }: { readonly save: () => Promise<void> }) => <button type="button" onClick={async () => { await save(); }}>x</button>; // expect: @typescript-eslint/no-misused-promises
export const late1: () => void = async () => { await Promise.resolve(); }; // expect: @typescript-eslint/no-misused-promises
export const late2: { readonly run: () => void } = { run: async () => { await Promise.resolve(); } }; // expect: @typescript-eslint/no-misused-promises
export const late3 = (): (() => void) => { return async () => { await Promise.resolve(); }; }; // expect: @typescript-eslint/no-misused-promises
export const LegalSave = ({ save }: { readonly save: () => Promise<void> }) => <button type="button" onClick={() => { void save(); }}>x</button>;
