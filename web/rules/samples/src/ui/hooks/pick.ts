import { Select } from '@base-ui/react'; // expect: @typescript-eslint/no-restricted-imports
import { Select as Deep } from '@base-ui/react/select'; // expect: @typescript-eslint/no-restricted-imports
export const both: readonly unknown[] = [Select, Deep];
