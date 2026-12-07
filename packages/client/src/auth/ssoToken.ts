/** the parameter of the url fragment the server's /sso route puts the token of the identity provider in */
const SSO_TOKEN_PARAM = 'sso_token';

/**
 * The token of the identity provider (SSO) in the fragment of the url ("#sso_token=..."), removed from the url so
 * that it is not kept in the history or a bookmark; undefined without one. Read once when the app starts.
 */
export function takeSsoToken(
  location: Location = window.location,
  history: History = window.history,
): string | undefined {
  const params = new URLSearchParams(location.hash.slice(1));
  const token = params.get(SSO_TOKEN_PARAM);
  if (token === null) return undefined;
  history.replaceState(history.state, '', `${location.pathname}${location.search}`);
  return token === '' ? undefined : token;
}
