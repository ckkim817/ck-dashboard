import { toIssueKey } from '../core/ids.ts';
import { open } from '../state/open.ts';
import { send } from './more.ts';
export const legal = () => [toIssueKey('DEMO-1'), open('DEMO-2'), send(1)];
