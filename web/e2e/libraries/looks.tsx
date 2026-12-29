// Tailwind, the pictures of lucide-react and both fonts under the real rules of the server.
import { Check, CircleAlert } from 'lucide-react';
import type { ReactElement } from 'react';
import { createRoot } from 'react-dom/client';

const Page = (): ReactElement => (
  <main className="grid gap-3 bg-page p-4 font-sans text-ink">
    <p className="flex items-center gap-2 font-semibold text-accent">
      <Check aria-hidden="true" className="size-5" />
      저장했습니다.
    </p>
    <p className="flex items-center gap-2">
      <CircleAlert aria-hidden="true" className="size-5" strokeWidth={1.5} />
      확인하세요.
    </p>
    <p className="font-mono">DEMO-1</p>
  </main>
);
const element = document.getElementById('app');
if (element !== null) createRoot(element).render(<Page />);
