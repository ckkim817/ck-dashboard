import type { ReactElement } from 'react';

/** One line of text. What is shown is always what the state holds. */
export function Field({
  label,
  value,
  onText,
}: {
  readonly label: string;
  readonly value: string;
  readonly onText: (text: string) => void;
}): ReactElement {
  return (
    <label className="grid gap-1">
      {label}
      <input
        className="w-full rounded border border-line bg-page px-2 py-1"
        value={value}
        onChange={(event) => onText(event.currentTarget.value)}
        onKeyDown={(event) => {
          // This Enter ends the composition of a Korean letter. It is not meant for the form.
          if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault();
        }}
      />
    </label>
  );
}
