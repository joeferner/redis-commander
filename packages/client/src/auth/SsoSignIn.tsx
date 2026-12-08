import { Center, Loader, Stack, Text } from '@mantine/core';
import { useEffect, useRef } from 'react';
import { useAuthSsoSignIn } from '../api/api.hooks.gen';
import type { SessionStore } from '../api/session';

/**
 * The sign-in with the token of an identity provider (SSO), which redirected to /sso: starts the session in the store.
 * `onDone` tells that the token was used, with the error if it was not accepted.
 */
export function SsoSignIn(props: {
  store: SessionStore;
  sessionHeader: string;
  token: string;
  onDone: (error?: unknown) => void;
}) {
  const signIn = useAuthSsoSignIn({
    onSuccess: (tokens) => {
      props.store.set({ headerName: props.sessionHeader, tokens });
      props.onDone();
    },
    onError: (error) => props.onDone(error),
  });
  // a token works once: sent once, also when React runs the effect twice (StrictMode)
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    signIn.mutate({ body: { accessToken: props.token } });
  }, [signIn, props.token]);

  return (
    <Center mih="100vh">
      <Stack align="center">
        <Loader aria-label="Signing in" />
        <Text c="dimmed">Signing in with your identity provider…</Text>
      </Stack>
    </Center>
  );
}
