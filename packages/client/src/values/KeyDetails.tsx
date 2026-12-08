import { Alert, Badge, Button, Group, Stack, Text, Title } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import type { KeyName, KeyRef } from '../api/api.gen';
import { useKeysGetKeyInfo } from '../api/api.hooks.gen';
import { errorMessage, hasStatus } from '../api/errors';
import type { KeyAction } from '../keys/actions/KeyActionDialog';
import { displayName } from '../keys/keyNames';
import { useReadOnly } from '../shell/UiConfigContext';
import { formatTtl } from './format';
import { invalidateKey } from './keyQueries';
import { HashValueView } from './collection/HashValueView';
import { ListValueView } from './collection/ListValueView';
import { SetValueView } from './collection/SetValueView';
import { StreamValueView } from './collection/StreamValueView';
import { ZSetValueView } from './collection/ZSetValueView';
import { ReJsonValueView } from './ReJsonValueView';
import { StringValueView } from './StringValueView';

/** The selected key: its name, type, time to live and size, actions on it, and the view of its value */
export function KeyDetails(props: {
  connectionId: string;
  name: KeyName;
  /** rename, delete, TTL: left out (or read-only mode) for none */
  onAction?: (action: KeyAction) => void;
}) {
  const queryClient = useQueryClient();
  const readOnly = useReadOnly();
  const onAction = readOnly ? undefined : props.onAction;
  const keyRef: KeyRef = { connectionId: props.connectionId, key: props.name.key, keyEncoding: props.name.keyEncoding };
  const info = useKeysGetKeyInfo({ query: keyRef }, { refetchOnWindowFocus: false });

  return (
    <Stack gap="sm">
      <Group justify="space-between" align="flex-start" wrap="nowrap">
        <Title order={2} size="h4" ff="monospace" style={{ wordBreak: 'break-all' }}>
          {displayName(props.name)}
        </Title>
        <Group gap={4} wrap="nowrap">
          {onAction && info.data && (
            <>
              <Button
                variant="subtle"
                size="compact-sm"
                color="gray"
                onClick={() => onAction({ kind: 'ttl', name: props.name, ttl: info.data.ttl })}
              >
                TTL…
              </Button>
              <Button
                variant="subtle"
                size="compact-sm"
                color="gray"
                onClick={() => onAction({ kind: 'rename', name: props.name })}
              >
                Rename…
              </Button>
              <Button
                variant="subtle"
                size="compact-sm"
                color="red"
                onClick={() => onAction({ kind: 'delete', name: props.name })}
              >
                Delete…
              </Button>
            </>
          )}
          <Button
            variant="subtle"
            size="compact-sm"
            color="gray"
            onClick={() => void invalidateKey(queryClient, keyRef)}
          >
            Refresh
          </Button>
        </Group>
      </Group>
      {info.isPending && <Text c="dimmed">Loading…</Text>}
      {info.isError && (
        <Alert
          color="red"
          title={hasStatus(info.error, 404) ? 'The key does not exist' : 'The key could not be loaded'}
        >
          {hasStatus(info.error, 404)
            ? 'It may have expired or been deleted. Refresh the key tree.'
            : errorMessage(info.error)}
        </Alert>
      )}
      {info.data && (
        <>
          <Group gap="xs">
            <Badge variant="light">{info.data.type}</Badge>
            <Text size="sm" c="dimmed">
              TTL {formatTtl(info.data.ttl)}
            </Text>
            {info.data.size !== undefined && (
              <Text size="sm" c="dimmed">
                · {info.data.size.toLocaleString()} {info.data.size === 1 ? 'element' : 'elements'}
              </Text>
            )}
          </Group>
          <ValueView type={info.data.type} keyRef={keyRef} />
        </>
      )}
    </Stack>
  );
}

/** The view of the value of a key by its type */
function ValueView({ type, keyRef }: { type: string; keyRef: KeyRef }) {
  switch (type) {
    case 'string':
      return <StringValueView keyRef={keyRef} />;
    case 'list':
      return <ListValueView keyRef={keyRef} />;
    case 'set':
      return <SetValueView keyRef={keyRef} />;
    case 'zset':
      return <ZSetValueView keyRef={keyRef} />;
    case 'hash':
      return <HashValueView keyRef={keyRef} />;
    case 'stream':
      return <StreamValueView keyRef={keyRef} />;
    case 'ReJSON-RL':
      return <ReJsonValueView keyRef={keyRef} />;
    default:
      // types of other modules (e.g. TimeSeries, Bloom filters)
      return <Text c="dimmed">Values of type {type} cannot be shown.</Text>;
  }
}
