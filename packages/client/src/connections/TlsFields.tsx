import { Group, SegmentedControl, Stack, Text, Textarea, TextInput } from '@mantine/core';
import type { UseFormReturnType } from '@mantine/form';
import type { ConnectionFormValues } from './connectionForm';

/** The TLS settings of the Redis server (tls) or of the sentinels (sentinelTls) */
export function TlsFields(props: {
  form: UseFormReturnType<ConnectionFormValues>;
  field: 'tls' | 'sentinelTls';
  label: string;
}) {
  const { form, field } = props;
  const pem = (name: 'ca' | 'cert' | 'key', label: string) => (
    <Textarea
      label={label}
      placeholder="-----BEGIN ...-----"
      autosize
      minRows={2}
      maxRows={6}
      styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
      {...form.getInputProps(`${field}.${name}`)}
    />
  );

  return (
    <Stack gap="xs">
      <Group justify="space-between">
        <Text size="sm" fw={500} id={`${field}-label`}>
          {props.label}
        </Text>
        <SegmentedControl
          size="xs"
          aria-labelledby={`${field}-label`}
          data={[
            { value: 'off', label: 'Off' },
            { value: 'system', label: 'System CAs' },
            { value: 'custom', label: 'Custom' },
          ]}
          {...form.getInputProps(`${field}.mode`)}
        />
      </Group>
      {form.values[field].mode === 'custom' && (
        <>
          {pem('ca', 'CA certificate (PEM)')}
          {pem('cert', 'Client certificate (PEM)')}
          {pem('key', 'Private key of the client certificate (PEM)')}
          <TextInput
            label="Server name"
            description="For SNI and the certificate check: a host name, not an IP address"
            {...form.getInputProps(`${field}.servername`)}
          />
        </>
      )}
    </Stack>
  );
}
