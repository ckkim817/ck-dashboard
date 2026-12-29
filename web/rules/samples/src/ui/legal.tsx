import { toIssueKey } from '../core/ids.ts';
import { open } from '../state/open.ts';
import { mount } from './plain.ts';
export const Legal = () => <p>{[toIssueKey('DEMO-1'), open('DEMO-2'), mount(3)].join(', ')}</p>;
