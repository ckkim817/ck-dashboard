// The counterpart of the other pages: a component that brings its own <style>, as many libraries do. The CSP blocks it, and the page has to say so.
import { createRoot } from 'react-dom/client';

const element = document.getElementById('app');
if (element !== null)
  createRoot(element).render(
    <main>
      <style>{'p { color: rgb(200 0 0) }'}</style>
      <p>붉은 글</p>
    </main>,
  );
