import { z } from 'zod';

/** sign-in with the username and password of the http auth (server.httpAuth) */
export const SignInRequest = z
  .object({
    username: z.string().max(1024),
    password: z.string().max(1024),
  })
  .meta({ id: 'SignInRequest', description: 'Username and password of the http auth' });
export type SignInRequest = z.infer<typeof SignInRequest>;

/** sign-in with the JSON Web Token of the identity provider (SSO) */
export const SsoSignInRequest = z
  .object({
    accessToken: z.string().min(1).max(16384).meta({ description: 'JSON Web Token of the identity provider' }),
  })
  .meta({ id: 'SsoSignInRequest', description: 'Token of the identity provider, each token can be used once' });
export type SsoSignInRequest = z.infer<typeof SsoSignInRequest>;

/** the session tokens of a sign-in or a renewal */
export const SessionTokens = z
  .object({
    bearerToken: z.string().meta({
      description: 'Session token, valid for 60 seconds: send it as "Bearer <token>", renew it before it expires',
    }),
    queryToken: z.string().meta({
      description: 'Single use token for urls that cannot send a header, e.g. downloads; valid for 60 seconds',
    }),
  })
  .meta({ id: 'SessionTokens', description: 'Session tokens of the http auth' });
export type SessionTokens = z.infer<typeof SessionTokens>;

/** what the client needs to know before the sign-in */
export const AuthStatus = z
  .object({
    signInRequired: z.boolean().meta({ description: 'true if http auth is configured' }),
    ssoEnabled: z.boolean().meta({ description: 'true if the sign-in with an identity provider (SSO) is enabled' }),
    passwordSignInEnabled: z.boolean().meta({
      description:
        'true if the sign-in with username and password is configured; false with SSO only, the sign-in then starts at the identity provider',
    }),
    authenticated: z.boolean().meta({ description: 'true if the request has a valid session token' }),
    sessionHeader: z
      .string()
      .meta({ description: 'Header to send the session token in, as "Bearer <token>" (server.httpAuthHeaderName)' }),
  })
  .meta({ id: 'AuthStatus', description: 'Authentication settings and state of the request' });
export type AuthStatus = z.infer<typeof AuthStatus>;
