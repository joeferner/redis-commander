import { Center, Loader } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { useMemo, type ReactNode } from 'react';
import { queryKeys, useAuthGetAuthStatus, useCovenixClient } from '../api/api.hooks.gen';
import { useSession, type SessionStore } from '../api/session';
import { ApiErrorAlert } from '../components/ApiErrorAlert';
import { AuthContext, type Auth } from './AuthContext';
import { SignIn } from './SignIn';
import { useSessionRenewal } from './useSessionRenewal';

/**
 * Shows its children only to a signed in user: asks the server whether a sign-in is required and shows the sign-in
 * while there is no session. A session that expired ends with the first 401 answer (see main.tsx), which brings the
 * sign-in back. The sign-in with an identity provider (SSO) starts at the provider, which redirects to /sso.
 */
// TODO: SSO sign-in in the new client (Phase 5 item "SSO sign-in")
export function AuthGate(props: { store: SessionStore; children: ReactNode }) {
  const { store } = props;
  const queryClient = useQueryClient();
  const client = useCovenixClient();
  // the settings do not change while the server runs; `authenticated` is not used, the session store decides
  const status = useAuthGetAuthStatus(undefined, { staleTime: Infinity });
  const session = useSession(store);
  const signInRequired = status.data?.signInRequired ?? false;
  useSessionRenewal(store, signInRequired && session !== null);

  const auth = useMemo<Auth>(
    () => ({
      signInRequired,
      signOut: () => {
        store.clear();
        // no data of the session stays in the page; the auth status is no session data
        queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== queryKeys.auth.all[0] });
      },
      downloadToken: async () => {
        const current = store.get();
        if (!current) return undefined;
        // each single use token works once: a renewal gives a new one (and a new session token)
        const tokens = await client.auth.renewSession();
        if (store.get() === current) store.set({ headerName: current.headerName, tokens });
        return tokens.queryToken;
      },
    }),
    [signInRequired, store, queryClient, client],
  );

  if (status.isPending) {
    return (
      <Center mih="100vh">
        <Loader aria-label="Loading" />
      </Center>
    );
  }
  if (status.isError) {
    return (
      <Center mih="100vh" p="md">
        <ApiErrorAlert
          title="Redis Commander is not reachable"
          error={status.error}
          onRetry={() => void status.refetch()}
        />
      </Center>
    );
  }
  if (status.data.signInRequired && !session) {
    return <SignIn store={store} sessionHeader={status.data.sessionHeader} />;
  }
  return <AuthContext value={auth}>{props.children}</AuthContext>;
}
