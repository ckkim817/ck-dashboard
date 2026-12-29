// A check that had too little time has no result: it has neither failed nor passed. It ends with exit 75, as slot-lock does, and says how busy the computer was. Run that check again when less is running.
import { availableParallelism, loadavg } from 'node:os';
export const BUSY = 75;
export class BusyError extends Error {
  constructor(text) {
    super(`${text} (no result, load ${loadavg()[0].toFixed(1)} on ${availableParallelism()} cores)`);
  }
}
/** The exit code that belongs to an error: a failure is 1. */
export const exitOf = (error) => (error instanceof BusyError ? BUSY : 1);
