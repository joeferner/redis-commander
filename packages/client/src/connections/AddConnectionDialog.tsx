import {
  Alert,
  Anchor,
  Button,
  Checkbox,
  Divider,
  Group,
  Modal,
  NumberInput,
  PasswordInput,
  Radio,
  SegmentedControl,
  Stack,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { useQueryClient } from '@tanstack/react-query';
import type { Connection } from '../api/api.gen';
import { queryKeys, useConnectionsAddConnection, useConnectionsDetectDatabases } from '../api/api.hooks.gen';
import { errorMessage } from '../api/errors';
import { useUiConfig } from '../shell/UiConfigContext';
import {
  initialConnectionValues,
  toNewConnection,
  validateConnection,
  type ConnectionFormValues,
} from './connectionForm';
import { problemFieldErrors } from './problemErrors';
import { TlsFields } from './TlsFields';

/**
 * Adds a connection to a Redis server, a socket, a sentinel group or a cluster. The server connects before it adds
 * the connection and saves it in its config. "Find databases" asks the server which databases hold keys.
 */
export function AddConnectionDialog(props: {
  opened: boolean;
  onClose: () => void;
  onAdded: (connection: Connection) => void;
}) {
  const config = useUiConfig();
  const queryClient = useQueryClient();
  const form = useForm<ConnectionFormValues>({
    initialValues: initialConnectionValues(config.defaultSentinelGroup),
    validate: validateConnection,
  });
  const detect = useConnectionsDetectDatabases();
  const add = useConnectionsAddConnection({
    onSuccess: async (connection) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.connections.all });
      props.onAdded(connection);
      close();
    },
    onError: (error) => {
      // the errors of fields the dialog has show at the field, the others in the alert
      for (const { path, message } of problemFieldErrors(error)) {
        if (path in form.values) form.setFieldError(path, message);
      }
    },
  });

  // passwords and keys do not stay in the dialog
  function close() {
    form.reset();
    detect.reset();
    add.reset();
    props.onClose();
  }

  const { type } = form.values;
  const findDatabases = () => {
    // the database is not needed: the server reads the databases of database 0
    const errors = form.validate().errors;
    if (Object.keys(errors).some((field) => field !== 'db')) return;
    form.clearFieldError('db');
    detect.mutate({ body: toNewConnection({ ...form.values, db: 0 }) });
  };
  const otherErrors = problemFieldErrors(add.error).filter(({ path }) => !(path in form.values));

  return (
    <Modal opened={props.opened} onClose={close} title="Add connection" size="lg">
      <form onSubmit={form.onSubmit((values) => add.mutate({ body: toNewConnection(values) }))}>
        <Stack>
          <SegmentedControl
            aria-label="Type of the connection"
            data={[
              { value: 'standalone', label: 'Server' },
              { value: 'socket', label: 'Unix socket' },
              { value: 'sentinel', label: 'Sentinel' },
              { value: 'cluster', label: 'Cluster' },
            ]}
            {...form.getInputProps('type')}
            onChange={(value) => {
              form.setFieldValue('type', value as ConnectionFormValues['type']);
              detect.reset();
            }}
          />
          <TextInput
            label="Name"
            description="Shown in Redis Commander; the address if empty"
            {...form.getInputProps('label')}
          />

          {type === 'standalone' && (
            <Group grow align="flex-start">
              <TextInput label="Host" withAsterisk {...form.getInputProps('host')} />
              <NumberInput
                label="Port"
                withAsterisk
                min={1}
                max={65535}
                allowDecimal={false}
                maw={120}
                {...form.getInputProps('port')}
              />
            </Group>
          )}
          {type === 'socket' && (
            <TextInput
              label="Path of the socket"
              placeholder="/run/redis/redis.sock"
              withAsterisk
              {...form.getInputProps('path')}
            />
          )}
          {type === 'sentinel' && (
            <>
              <Textarea
                label="Sentinels"
                description="host:port, separated by commas or new lines; the port is 26379 if left out"
                withAsterisk
                autosize
                minRows={1}
                {...form.getInputProps('sentinels')}
              />
              <TextInput
                label="Group name"
                description={`The name of the master at the sentinels; ${config.defaultSentinelGroup} if empty`}
                {...form.getInputProps('sentinelName')}
              />
            </>
          )}
          {type === 'cluster' && (
            <Textarea
              label="Nodes"
              description="Some nodes of the cluster: host:port, separated by commas or new lines; the port is 6379 if left out"
              withAsterisk
              autosize
              minRows={1}
              {...form.getInputProps('nodes')}
            />
          )}

          <Group grow align="flex-start">
            <TextInput label="Username" description="Redis ACL user" {...form.getInputProps('username')} />
            <PasswordInput label="Password" autoComplete="new-password" {...form.getInputProps('password')} />
          </Group>

          {type === 'sentinel' && (
            <>
              <Radio.Group label="Password of the sentinels" {...form.getInputProps('sentinelPasswordMode')}>
                <Group mt="xs">
                  <Radio value="none" label="None" />
                  <Radio value="redis" label="The Redis password" />
                  <Radio value="own" label="Its own" />
                </Group>
              </Radio.Group>
              {form.values.sentinelPasswordMode === 'own' && (
                <PasswordInput
                  label="Sentinel password"
                  autoComplete="new-password"
                  withAsterisk
                  {...form.getInputProps('sentinelPassword')}
                />
              )}
            </>
          )}

          {type !== 'cluster' && (
            <Stack gap={4}>
              <Group align="flex-end">
                <NumberInput
                  label="Database"
                  withAsterisk
                  min={0}
                  max={detect.data ? detect.data.max - 1 : undefined}
                  allowDecimal={false}
                  w={120}
                  {...form.getInputProps('db')}
                />
                <Button variant="default" loading={detect.isPending} onClick={findDatabases}>
                  Find databases
                </Button>
              </Group>
              {detect.isError && (
                <Text c="red" size="sm" role="alert">
                  {errorMessage(detect.error)}
                </Text>
              )}
              {detect.data && (
                <Text size="sm" aria-live="polite">
                  {detect.data.databases.length === 0 && `No database of ${detect.data.server} holds keys.`}
                  {detect.data.databases.length > 0 && `With keys (choose one): `}
                  {detect.data.databases.map(({ db, keys }, index) => (
                    <span key={db}>
                      {index > 0 && ', '}
                      <Anchor component="button" type="button" size="sm" onClick={() => form.setFieldValue('db', db)}>
                        {`db ${db}`}
                      </Anchor>{' '}
                      <Text span c="dimmed" size="sm">
                        ({keys.toLocaleString()} {keys === 1 ? 'key' : 'keys'})
                      </Text>
                    </span>
                  ))}
                </Text>
              )}
            </Stack>
          )}

          <Divider />
          <TlsFields form={form} field="tls" label="TLS to Redis" />
          {type === 'cluster' && form.values.tls.mode !== 'off' && (
            <Checkbox
              label="Do not check the certificates of the nodes (e.g. AWS ElastiCache)"
              {...form.getInputProps('tlsNoValidation', { type: 'checkbox' })}
            />
          )}
          {type === 'sentinel' && <TlsFields form={form} field="sentinelTls" label="TLS to the sentinels" />}

          {add.isError && (
            <Alert color="red" title="The connection was not added">
              {errorMessage(add.error)}
              {otherErrors.map(({ path, message }) => (
                <Text key={`${path}:${message}`} size="sm">
                  {path ? `${path}: ` : ''}
                  {message}
                </Text>
              ))}
            </Alert>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" loading={add.isPending}>
              Connect
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
