import { Alert, Button, Group, Modal, Stack, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import type { Connection } from '../api/api.gen';
import { queryKeys, useConnectionsRemoveConnection } from '../api/api.hooks.gen';
import { errorMessage } from '../api/errors';
import { connectionAddress, connectionName } from './connectionName';

/** Asks before it removes a connection: the server closes it and removes it from its saved config */
export function RemoveConnectionDialog(props: { connection: Connection | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const remove = useConnectionsRemoveConnection({
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.connections.all });
      close();
    },
  });
  const close = () => {
    remove.reset();
    props.onClose();
  };
  const { connection } = props;

  return (
    <Modal opened={connection !== null} onClose={close} title="Remove connection">
      {connection && (
        <Stack>
          <Text>
            Remove the connection <b>{connectionName(connection)}</b> ({connectionAddress(connection)})? It is removed
            from the saved configuration too. The data in Redis stays.
          </Text>
          {remove.isError && (
            <Alert color="red" title="The connection was not removed">
              {errorMessage(remove.error)}
            </Alert>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={close}>
              Cancel
            </Button>
            <Button
              color="red"
              loading={remove.isPending}
              onClick={() => remove.mutate({ params: { connectionId: connection.id } })}
            >
              Remove
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}
