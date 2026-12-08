import { Select, Stack, Text } from '@mantine/core';
import type { Connection } from '../api/api.gen';
import { connectionAddress, connectionName } from '../connections/connectionName';

/** Picks the connection the key tree, the values and the CLI work on */
export function ConnectionSelect(props: {
  connections: Connection[];
  value: Connection | undefined;
  onChange: (connection: Connection) => void;
}) {
  const data = props.connections.map((connection) => ({
    value: connection.id,
    label: connectionName(connection),
  }));
  const addresses = new Map(props.connections.map((connection) => [connection.id, connectionAddress(connection)]));

  return (
    <Select
      aria-label="Connection"
      placeholder="No connection"
      data={data}
      value={props.value?.id ?? null}
      allowDeselect={false}
      searchable={props.connections.length > 8}
      nothingFoundMessage="No connection found"
      disabled={props.connections.length === 0}
      title={props.value ? connectionAddress(props.value) : undefined}
      w={280}
      // the address too: labels need not be unique
      renderOption={({ option }) => (
        <Stack gap={0}>
          <Text size="sm">{option.label}</Text>
          {addresses.get(option.value) !== option.label && (
            <Text size="xs" c="dimmed">
              {addresses.get(option.value)}
            </Text>
          )}
        </Stack>
      )}
      onChange={(id) => {
        const connection = props.connections.find((item) => item.id === id);
        if (connection) props.onChange(connection);
      }}
    />
  );
}
