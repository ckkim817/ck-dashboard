import { toIssueKey, type IssueKey } from '../core/ids.ts';
export const open = (text: string): IssueKey | null => toIssueKey(text);
