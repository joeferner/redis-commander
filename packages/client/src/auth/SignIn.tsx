import { Alert, Button, Center, Paper, PasswordInput, Stack, Text, TextInput, Title } from '@mantine/core';
import { useState, type SubmitEvent } from 'react';
import { useAuthSignIn } from '../api/api.hooks.gen';
import { errorMessage } from '../api/errors';
import { isUnauthorized } from '../api/queryClient';
import type { SessionStore } from '../api/session';

/**
 * The sign-in with username and password of the http auth; starts the session in the store. `ssoError`: why the
 * sign-in with the identity provider failed, shown above.
 */
export function SignIn(props: { store: SessionStore; sessionHeader: string; ssoError?: unknown }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const signIn = useAuthSignIn({
    onSuccess: (tokens) => props.store.set({ headerName: props.sessionHeader, tokens }),
  });

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    signIn.mutate({ body: { username, password } });
  };

  return (
    <Center mih="100vh" p="md">
      <Paper component="form" withBorder shadow="sm" p="xl" w={360} onSubmit={submit}>
        <Stack>
          <div>
            <Title order={1} size="h2">
              Redis Commander
            </Title>
            <Text c="dimmed">Sign in to continue</Text>
          </div>
          {props.ssoError !== undefined && !signIn.isError && (
            <Alert color="red" role="alert" title="The sign-in with your identity provider failed">
              {errorMessage(props.ssoError)}
            </Alert>
          )}
          {signIn.isError && (
            <Alert color="red" role="alert">
              {isUnauthorized(signIn.error) ? 'Wrong username or password' : errorMessage(signIn.error)}
            </Alert>
          )}
          <TextInput
            label="Username"
            autoComplete="username"
            autoFocus
            value={username}
            onChange={(event) => setUsername(event.currentTarget.value)}
          />
          <PasswordInput
            label="Password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.currentTarget.value)}
          />
          <Button type="submit" loading={signIn.isPending}>
            Sign in
          </Button>
        </Stack>
      </Paper>
    </Center>
  );
}
