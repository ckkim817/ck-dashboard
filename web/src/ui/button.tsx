import type { ReactElement } from 'react';

const LOOKS = {
  plain: 'rounded border border-line bg-card px-3 py-1 aria-disabled:border-dashed aria-disabled:text-dim',
  main: 'rounded border border-accent bg-accent px-3 py-1 text-on-accent aria-disabled:border-line aria-disabled:border-dashed aria-disabled:bg-card aria-disabled:text-dim',
} as const;

/** `isOff`: it would do nothing now. It says so and keeps the focus, which a `disabled` button loses. */
export function Button({
  label,
  look = 'plain',
  isOff = false,
  onPress,
}: {
  readonly label: string;
  readonly look?: keyof typeof LOOKS;
  readonly isOff?: boolean;
  /** Without it the button sends its form. */
  readonly onPress?: () => void;
}): ReactElement {
  return (
    <button type={onPress === undefined ? 'submit' : 'button'} className={LOOKS[look]} aria-disabled={isOff} onClick={onPress}>
      {label}
    </button>
  );
}
