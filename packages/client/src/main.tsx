import '@mantine/core/styles.css';
import { MantineProvider } from '@mantine/core';
import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { CovenixClientProvider } from './api/api.hooks.gen';
import { api } from './api/client';
import { createQueryClient } from './api/queryClient';
import { App } from './App';
import { theme } from './theme';

const root = document.getElementById('root');
if (!root) {
  throw new Error('index.html has no #root element');
}
createRoot(root).render(
  <StrictMode>
    <MantineProvider theme={theme} defaultColorScheme="auto">
      <QueryClientProvider client={createQueryClient()}>
        <CovenixClientProvider client={api}>
          <App />
        </CovenixClientProvider>
      </QueryClientProvider>
    </MantineProvider>
  </StrictMode>,
);
