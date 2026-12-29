// Every other file takes the wrapper.
import { Select } from '@base-ui/react'; // expect: @typescript-eslint/no-restricted-imports
import { Select as Direct } from '@base-ui/react/select'; // expect: @typescript-eslint/no-restricted-imports
export const all: readonly unknown[] = [Select, Direct];
