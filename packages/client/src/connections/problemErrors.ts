import { CovenixClientError } from '../api/api.gen';

/** The field errors of a 422 answer (RFC 9457 problem with "errors"), by the first segment of their path */
export function problemFieldErrors(error: unknown): { path: string; message: string }[] {
  if (!(error instanceof CovenixClientError) || error.status !== 422) return [];
  const body = error.body as { errors?: { path?: (string | number)[]; message?: unknown }[] } | null;
  return (body?.errors ?? []).flatMap((item) =>
    typeof item.message === 'string' ? [{ path: String(item.path?.[0] ?? ''), message: item.message }] : [],
  );
}
