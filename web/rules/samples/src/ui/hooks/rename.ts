// A hook keeps its name. Under another one the rules do not see it.
import { useEffect as run } from 'react'; // expect: no-restricted-syntax
import { useState as s } from 'react'; // expect: no-restricted-syntax
import { useState as useBox } from 'react'; // expect: no-restricted-syntax
import { useReducer as useStep } from 'react'; // expect: no-restricted-syntax
import { useSyncExternalStore as useWatch } from 'react'; // expect: no-restricted-syntax
import { useRef as useCell } from 'react';
export const used: readonly unknown[] = [run, s, useBox, useStep, useWatch, useCell];
import { 'useRef' as useSlot } from 'react'; // expect: no-restricted-syntax
export const quoted: unknown = useSlot;
