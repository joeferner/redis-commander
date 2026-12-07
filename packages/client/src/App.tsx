import { Alert, Container, Text, Title } from '@mantine/core';
import { useAuthGetAuthStatus } from './api/api.hooks.gen';

// Placeholder until the app shell: shows that the client reaches the API v3
export function App() {
  const status = useAuthGetAuthStatus();

  return (
    <Container component="main" py="md">
      <Title order={1}>Redis Commander</Title>
      {status.isError && (
        <Alert color="red" title="API not reachable" mt="md">
          {String(status.error)}
        </Alert>
      )}
      {status.data && (
        <Text mt="md">API v3 reachable, sign-in {status.data.signInRequired ? 'required' : 'not required'}.</Text>
      )}
    </Container>
  );
}
