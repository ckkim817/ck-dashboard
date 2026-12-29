// The only file that may use every layer.
import { legal as core } from './core/reach.ts';
import { legal as state } from './state/legal.ts';
import { legal as transport } from './transport/legal.ts';
import { Legal as ui } from './ui/legal.tsx';
export const legal = [core, state, transport, ui];
