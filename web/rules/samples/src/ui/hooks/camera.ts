import { useOptimistic } from 'react'; // expect: @typescript-eslint/no-restricted-imports
import { startTransition } from 'react'; // expect: @typescript-eslint/no-restricted-imports
import { useFormStatus } from 'react-dom'; // expect: @typescript-eslint/no-restricted-imports
import React from 'react'; // expect: @typescript-eslint/no-restricted-imports
import { isReady } from '../../../../harness/lib/dag.mjs'; // expect: import/no-restricted-paths, typescript/TS7016
import { useEffect, useState } from 'react';
export const all: readonly unknown[] = [useOptimistic, startTransition, useFormStatus, React.useState, isReady]; // expect: no-restricted-syntax
export function useWidth(): number {
  const [width, setWidth] = useState(0);
  useEffect(() => { const see = new ResizeObserver(([entry]) => { setWidth(entry?.contentRect.width ?? 0); }); see.observe(document.body); return () => { see.disconnect(); }; }, []);
  return width;
}
