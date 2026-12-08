import {
  Alert,
  Button,
  Checkbox,
  FileInput,
  Group,
  List,
  Modal,
  Radio,
  SegmentedControl,
  Stack,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { ExportType, ImportResult } from '../../api/api.gen';
import { useImportExportImportKeys } from '../../api/api.hooks.gen';
import { errorMessage } from '../../api/errors';
import { urlPrefix } from '../../api/urlPrefix';
import { useAuth } from '../../auth/AuthContext';
import { useUiConfig } from '../../shell/UiConfigContext';
import { invalidateConnection } from '../keyTreeQueries';

const EXPORT_TYPES: { value: ExportType; label: string; description: string }[] = [
  {
    value: 'redis',
    label: 'Redis commands',
    description: 'SET, RPUSH, HSET, … one per line, readable; Import takes it back',
  },
  {
    value: 'dump-base64',
    label: 'Redis commands with DUMP',
    description:
      'RESTORE of each key in its binary DUMP format (base64): exact, also for modules; Import takes it back',
  },
  { value: 'json', label: 'JSON', description: 'The keys and values as JSON, for other tools; Import cannot read it' },
];

/** The url of an export the browser downloads; the token authorizes it when a sign-in is required */
export function exportUrl(
  connectionId: string,
  type: ExportType,
  keyPrefix: string,
  token: string | undefined,
  prefix = urlPrefix(),
): string {
  const query = new URLSearchParams({ connectionId, type, keyPrefix });
  if (token !== undefined) query.set('token', token);
  return `${prefix}/api/v3/export?${query.toString()}`;
}

/** Starts the download of a url in the browser (streamed to a file, not kept in the page) */
function download(url: string): void {
  const link = document.createElement('a');
  link.href = url;
  link.download = '';
  document.body.append(link);
  link.click();
  link.remove();
}

/** Exports the keys of the connection (those starting with the prefix) as a file download */
export function ExportDialog(props: { connectionId: string; prefix: string; onClose: () => void }) {
  const auth = useAuth();
  const [type, setType] = useState<ExportType>('redis');
  const [prefix, setPrefix] = useState(props.prefix);
  const [error, setError] = useState<unknown>(null);
  const [starting, setStarting] = useState(false);

  const start = async () => {
    setStarting(true);
    setError(null);
    try {
      download(exportUrl(props.connectionId, type, prefix, await auth.downloadToken()));
      props.onClose();
    } catch (failure) {
      setError(failure);
    } finally {
      setStarting(false);
    }
  };

  return (
    <Modal opened onClose={props.onClose} title="Export keys" size="lg">
      <Stack>
        <Radio.Group label="Format" value={type} onChange={setType}>
          <Stack gap="xs" mt="xs">
            {EXPORT_TYPES.map((option) => (
              <Radio key={option.value} value={option.value} label={option.label} description={option.description} />
            ))}
          </Stack>
        </Radio.Group>
        <TextInput
          label="Keys starting with"
          description="Empty: all keys of the database"
          value={prefix}
          onChange={(event) => setPrefix(event.currentTarget.value)}
        />
        <Text size="xs" c="dimmed">
          The keys are read with SCAN while others may change them: a key changed during the export can be missing or in
          an older state.
        </Text>
        {error !== null && (
          <Alert color="red" title="The export did not start">
            {errorMessage(error)}
          </Alert>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={props.onClose}>
            Cancel
          </Button>
          <Button loading={starting} onClick={() => void start()}>
            Download
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/**
 * Runs the commands of an exported file (types "redis" and "dump-base64") on the connection, or commands pasted as
 * text (sent as a file too)
 */
export function ImportDialog(props: { connectionId: string; onDone: () => void; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [source, setSource] = useState<'file' | 'text'>('file');
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState('');
  // checked at start by redis.flushOnImport, like the import form of the old UI
  const [clear, setClear] = useState(useUiConfig().flushOnImport);
  const [result, setResult] = useState<ImportResult | null>(null);
  const importKeys = useImportExportImportKeys({
    onSuccess: async (data) => {
      setResult(data);
      await invalidateConnection(queryClient, props.connectionId);
    },
  });
  const close = result ? props.onDone : props.onClose;
  const upload =
    source === 'file' ? file : text.trim() === '' ? null : new File([text], 'commands.redis', { type: 'text/plain' });

  return (
    <Modal opened onClose={close} title="Import keys" size="lg">
      <Stack>
        {result ? (
          <ImportReport result={result} />
        ) : (
          <>
            <SegmentedControl
              aria-label="Import from"
              value={source}
              onChange={setSource}
              data={[
                { value: 'file', label: 'File' },
                { value: 'text', label: 'Text' },
              ]}
            />
            {source === 'file' ? (
              <FileInput
                label="File"
                description='A file of the export formats "Redis commands" or "Redis commands with DUMP"'
                placeholder="Choose a file"
                clearable
                value={file}
                onChange={setFile}
              />
            ) : (
              <Textarea
                label="Commands"
                description='One command per line, quoted like redis-cli, e.g. SET greeting "hello world"'
                autosize
                minRows={6}
                maxRows={16}
                styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
                value={text}
                onChange={(event) => setText(event.currentTarget.value)}
              />
            )}
            <Checkbox
              label="Delete all keys of the database first"
              color="red"
              checked={clear}
              onChange={(event) => setClear(event.currentTarget.checked)}
            />
            {clear && (
              <Alert color="red" p="xs">
                All keys of the database are deleted before the import, also those not in the file.
              </Alert>
            )}
          </>
        )}
        {importKeys.isError && (
          <Alert color="red" title="The import failed">
            {errorMessage(importKeys.error)}
          </Alert>
        )}
        <Group justify="flex-end">
          {result ? (
            <Button onClick={close}>Close</Button>
          ) : (
            <>
              <Button variant="default" onClick={props.onClose}>
                Cancel
              </Button>
              <Button
                {...(clear && { color: 'red' })}
                disabled={upload === null}
                loading={importKeys.isPending}
                onClick={() =>
                  upload &&
                  importKeys.mutate({
                    // form fields are strings; typed unknown in the generated client (covenix#97)
                    body: { connectionId: props.connectionId, file: upload, clear: clear ? 'true' : 'false' },
                  })
                }
              >
                {clear ? 'Delete all and import' : 'Import'}
              </Button>
            </>
          )}
        </Group>
      </Stack>
    </Modal>
  );
}

function ImportReport({ result }: { result: ImportResult }) {
  return (
    <Stack gap="xs">
      <Text>
        {result.imported.toLocaleString()} {result.imported === 1 ? 'command' : 'commands'} ran
        {result.failed > 0 && `, ${result.failed.toLocaleString()} failed`}.
      </Text>
      {result.errors.length > 0 && (
        <Alert color="orange" title={result.failed > result.errors.length ? 'The first errors' : 'Errors'} p="xs">
          <List size="xs" ff="monospace" style={{ maxHeight: '30vh', overflow: 'auto' }}>
            {result.errors.map((message, index) => (
              <List.Item key={index}>{message}</List.Item>
            ))}
          </List>
        </Alert>
      )}
    </Stack>
  );
}
