type Write = { readonly at: 'idle' } | { readonly at: 'sending' } | { readonly at: 'unsure' };
export function label(write: Write): string { let text = ''; switch (write.at) { case 'idle': text = 'a'; break; case 'sending': text = 'b'; break; } return text; } // X1 missing case expect: @typescript-eslint/switch-exhaustiveness-check
