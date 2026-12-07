import { Alert, Button } from '@mantine/core';
import { errorMessage } from '../api/errors';

/** A failed request: the message of the error and, if given, a button to try again */
export function ApiErrorAlert(props: { title: string; error: unknown; onRetry?: () => void }) {
  return (
    <Alert color="red" title={props.title}>
      {errorMessage(props.error)}
      {props.onRetry && (
        <Button variant="light" color="red" size="xs" mt="sm" display="block" onClick={props.onRetry}>
          Try again
        </Button>
      )}
    </Alert>
  );
}
