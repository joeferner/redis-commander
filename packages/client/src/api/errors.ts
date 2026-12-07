import { CovenixClientError, CovenixClientValidationError } from './api.gen';

/** A message for the user of a failed request: the detail of the problem the server answered, else a general text */
export function errorMessage(error: unknown): string {
  if (error instanceof CovenixClientError) {
    const body = error.body as { title?: unknown; detail?: unknown } | null | undefined;
    const text = body?.detail ?? body?.title;
    return typeof text === 'string' && text !== '' ? text : `The server answered with status ${error.status}`;
  }
  if (error instanceof CovenixClientValidationError) {
    return 'The answer of the server does not match this version of the app: reload the page';
  }
  if (error instanceof TypeError) {
    return 'The server is not reachable';
  }
  return error instanceof Error ? error.message : String(error);
}

/** true if the server answered the request with the status */
export function hasStatus(error: unknown, status: number): boolean {
  return error instanceof CovenixClientError && error.status === status;
}
