import { CSPProvider } from '@base-ui/react/csp-provider';
import type { Event, State } from '../state/page.ts';
import { clockText } from './time.ts';

type Props = {
  readonly state: State;
  readonly send: (event: Event) => void;
  /** Milliseconds. Only `main` reads the clock and the zone. */
  readonly now: number;
  readonly zone: string;
};

export function App({ state, now, zone }: Props) {
  return (
    <CSPProvider disableStyleElements>
      <main data-place={state.place.at}>
        <h1>로드맵</h1>
        <p>{clockText(now, zone)}</p>
      </main>
    </CSPProvider>
  );
}
