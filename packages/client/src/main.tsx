import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { CovenixClientProvider } from './api/api.hooks.gen';
import { api } from './api/client';
import { createQueryClient } from './api/queryClient';
import { App } from './App';

const root = document.getElementById('root');
if (!root) {
  throw new Error('index.html has no #root element');
}
createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={createQueryClient()}>
      <CovenixClientProvider client={api}>
        <App />
      </CovenixClientProvider>
    </QueryClientProvider>
  </StrictMode>,
);
