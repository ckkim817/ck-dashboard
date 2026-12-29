// A hook with state must not leave this folder under a new name.
export { useState } from 'react'; // expect: no-restricted-syntax, no-restricted-syntax, no-restricted-syntax
export * from 'valibot'; // expect: import/no-restricted-paths, no-restricted-syntax
import { createContext, useReducer, useState } from 'react'; // expect: unicorn/prefer-export-from, unicorn/prefer-export-from, unicorn/prefer-export-from
export { useReducer }; // expect: no-restricted-syntax, no-restricted-syntax, no-restricted-syntax
export { createContext as make }; // expect: no-restricted-syntax
export const keep = useState; // expect: no-restricted-syntax
