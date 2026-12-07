import {
  ActionIcon,
  Alert,
  Button,
  Group,
  Modal,
  SegmentedControl,
  Stack,
  Table,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import { useMemo, useState } from 'react';
import type { Encoding, KeyRef, StreamEntry } from '../../api/api.gen';
import {
  useValuesAddStreamEntry,
  useValuesDeleteStreamEntry,
  useValuesGetStreamInfinite,
} from '../../api/api.hooks.gen';
import { escapeBytes, fromBytes, toBytes } from '../../api/bytes';
import { errorMessage } from '../../api/errors';
import { JsonTree } from '../../components/JsonTree';
import { useReadOnly, useUiConfig } from '../../shell/UiConfigContext';
import { DecodeSelect, useDecoded } from '../decode/DecodeAs';
import type { DecodeKind } from '../decode/decode';
import { formatBytes } from '../format';
import { MAX_AUTO_JSON_LENGTH, parseJsonDocument } from '../stringView';
import classes from './StreamValueView.module.css';
import { ElementList } from './ElementList';
import { PAGE_SIZE } from './ListValueView';
import { previewText, STREAM_ID_PATTERN } from './preview';
import { useElementChanges } from './useElementChanges';

/** The name=value pairs of an entry on one line */
function entryPreview(entry: StreamEntry): string {
  return entry.fields
    .map((field) => `${previewText(field.name, field.nameEncoding)}=${previewText(field.value, field.valueEncoding)}`)
    .join(' ');
}

/**
 * The entries of a stream from the oldest on, read with XRANGE a page at a time. Entries cannot change: they are
 * shown (their values also decoded, "Decode as"), added and deleted.
 */
export function StreamValueView({ keyRef }: { keyRef: KeyRef }) {
  const readOnly = useReadOnly();
  const stream = useValuesGetStreamInfinite(
    { query: { ...keyRef, count: PAGE_SIZE } },
    { refetchOnWindowFocus: false },
  );
  const [open, setOpen] = useState<StreamEntry | 'new' | null>(null);
  const close = () => setOpen(null);

  if (stream.isPending) return <Text c="dimmed">Loading the entries…</Text>;
  if (stream.isError) {
    return (
      <Alert color="red" title="The entries could not be loaded">
        {errorMessage(stream.error)}
      </Alert>
    );
  }
  const total = stream.data.pages.at(-1)?.length ?? 0;
  const items = stream.data.pages.flatMap((page) => page.entries);

  return (
    <>
      {!readOnly && (
        <Group>
          <Button size="xs" onClick={() => setOpen('new')}>
            Add entry
          </Button>
        </Group>
      )}
      <ElementList
        label="Entries of the stream"
        items={items}
        total={total}
        itemKey={(entry) => entry.id}
        itemLabel={(entry) => `${entry.id}: ${entryPreview(entry)}`}
        columns={[
          { header: 'ID', width: 'minmax(120px, 220px)', render: (entry) => entry.id },
          { header: 'Fields', width: '1fr', render: entryPreview },
        ]}
        onOpen={setOpen}
        hasMore={stream.hasNextPage}
        loadingMore={stream.isFetchingNextPage}
        onLoadMore={() => void stream.fetchNextPage()}
      />
      {open === 'new' && <AddStreamEntryDialog keyRef={keyRef} onClose={close} />}
      {open !== null && open !== 'new' && (
        <StreamEntryDialog keyRef={keyRef} entry={open} last={total === 1} readOnly={readOnly} onClose={close} />
      )}
    </>
  );
}

/** A name or value in full: text as it is, binary bytes with \xNN escapes */
function fullText(text: string, encoding: Encoding): string {
  return encoding === 'base64' ? escapeBytes(toBytes(text, encoding)) : text;
}

function StreamEntryDialog(props: {
  keyRef: KeyRef;
  entry: StreamEntry;
  last: boolean;
  readOnly: boolean;
  onClose: () => void;
}) {
  const { keyRef, entry } = props;
  const changes = useElementChanges(keyRef, props.onClose);
  const remove = useValuesDeleteStreamEntry({ onSuccess: () => changes.deleted(props.last) });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [decodeAs, setDecodeAs] = useState<DecodeKind | null>(null);
  const config = useUiConfig();
  // the values that are JSON objects or arrays, by position
  const json = useMemo(
    () =>
      entry.fields.map((field) =>
        field.valueEncoding === 'utf8' && field.value.length <= MAX_AUTO_JSON_LENGTH
          ? parseJsonDocument(field.value)
          : undefined,
      ),
    [entry],
  );
  const hasJson = json.some((value) => value !== undefined);
  const [asJson, setAsJson] = useState(config.jsonViewAsDefault.includes('stream'));

  return (
    <Modal opened onClose={props.onClose} title={`Entry ${entry.id}`} size="xl">
      <Stack>
        <Group>
          {hasJson && (
            <SegmentedControl
              size="xs"
              aria-label="Show the values as"
              value={asJson ? 'json' : 'text'}
              onChange={(next) => setAsJson(next === 'json')}
              data={[
                { value: 'text', label: 'Text' },
                { value: 'json', label: 'JSON' },
              ]}
            />
          )}
          <DecodeSelect value={decodeAs} onChange={setDecodeAs} label="Decode the values as" />
        </Group>
        <Table.ScrollContainer minWidth={400} mah="60vh">
          <Table aria-label="Fields of the entry" verticalSpacing={4} className={classes.entry}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Name</Table.Th>
                <Table.Th>Value</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {entry.fields.map((field, index) => (
                // names can repeat: the position is the key
                <Table.Tr key={index}>
                  <Table.Td>{fullText(field.name, field.nameEncoding)}</Table.Td>
                  <Table.Td>
                    {decodeAs !== null ? (
                      <DecodedCell text={field.value} encoding={field.valueEncoding} kind={decodeAs} />
                    ) : asJson && json[index] !== undefined ? (
                      <JsonTree
                        data={json[index]}
                        label={`Value of ${previewText(field.name, field.nameEncoding)} as JSON`}
                      />
                    ) : (
                      fullText(field.value, field.valueEncoding)
                    )}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
        {remove.isError && (
          <Alert color="red" title="Not deleted">
            {errorMessage(remove.error)}
          </Alert>
        )}
        <Group justify="space-between">
          <Group>
            {!props.readOnly && !confirmDelete && (
              <Button color="red" variant="subtle" onClick={() => setConfirmDelete(true)}>
                Delete
              </Button>
            )}
            {confirmDelete && (
              <>
                <Text size="sm">Delete this entry?</Text>
                <Button
                  color="red"
                  loading={remove.isPending}
                  onClick={() => remove.mutate({ query: { ...keyRef, id: entry.id } })}
                >
                  Yes, delete
                </Button>
                <Button variant="default" onClick={() => setConfirmDelete(false)}>
                  No
                </Button>
              </>
            )}
          </Group>
          <Button variant="default" onClick={props.onClose}>
            Close
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/** A value of an entry decoded (as text, or with \xNN escapes if binary), or why it is not */
function DecodedCell(props: { text: string; encoding: Encoding; kind: DecodeKind }) {
  const bytes = useMemo(() => toBytes(props.text, props.encoding), [props.text, props.encoding]);
  const result = useDecoded(bytes, props.kind);
  if (result.status === 'pending')
    return (
      <Text span c="dimmed">
        Decoding…
      </Text>
    );
  if (result.status === 'error')
    return (
      <Text span c="red">
        {result.message}
      </Text>
    );
  const { text, encoding } = fromBytes(result.bytes);
  return (
    <>
      {fullText(text, encoding)}
      {result.truncated && (
        <Text span c="orange">
          {' '}
          … (only the first {formatBytes(result.bytes.length)})
        </Text>
      )}
    </>
  );
}

interface FieldDraft {
  /** a React key: rows are added and removed */
  key: number;
  name: string;
  value: string;
}

function AddStreamEntryDialog(props: { keyRef: KeyRef; onClose: () => void }) {
  const changes = useElementChanges(props.keyRef, props.onClose);
  const add = useValuesAddStreamEntry({ onSuccess: changes.saved });
  const [id, setId] = useState('*');
  const [fields, setFields] = useState<FieldDraft[]>([{ key: 0, name: '', value: '' }]);
  const idValid = STREAM_ID_PATTERN.test(id.trim());
  const fieldsValid = fields.every((field) => field.name !== '');
  const change = (key: number, next: Partial<FieldDraft>) =>
    setFields((current) => current.map((field) => (field.key === key ? { ...field, ...next } : field)));

  return (
    <Modal opened onClose={props.onClose} title="Add entry" size="xl">
      <Stack>
        <TextInput
          label="ID"
          description="* lets Redis make one; or a time in ms, time-sequence or time-*"
          w={440}
          value={id}
          error={idValid ? undefined : 'Not an entry ID'}
          onChange={(event) => setId(event.currentTarget.value)}
        />
        {fields.map((field, index) => (
          <Group key={field.key} align="flex-start" wrap="nowrap">
            <TextInput
              label={`Name ${index + 1}`}
              w={200}
              value={field.name}
              onChange={(event) => change(field.key, { name: event.currentTarget.value })}
            />
            <Textarea
              label={`Value ${index + 1}`}
              flex={1}
              autosize
              maxRows={6}
              value={field.value}
              onChange={(event) => change(field.key, { value: event.currentTarget.value })}
            />
            <ActionIcon
              variant="subtle"
              color="gray"
              mt={26}
              aria-label={`Remove field ${index + 1}`}
              disabled={fields.length === 1}
              onClick={() => setFields((current) => current.filter((other) => other.key !== field.key))}
            >
              ×
            </ActionIcon>
          </Group>
        ))}
        <Group>
          <Button
            size="xs"
            variant="default"
            onClick={() =>
              setFields((current) => [
                ...current,
                { key: Math.max(...current.map((other) => other.key)) + 1, name: '', value: '' },
              ])
            }
          >
            Add field
          </Button>
        </Group>
        {add.isError && (
          <Alert color="red" title="Not saved">
            {errorMessage(add.error)}
          </Alert>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={props.onClose}>
            Cancel
          </Button>
          <Button
            loading={add.isPending}
            disabled={!idValid || !fieldsValid}
            onClick={() =>
              add.mutate({
                body: {
                  ...props.keyRef,
                  id: id.trim(),
                  fields: fields.map((field) => ({
                    name: field.name,
                    nameEncoding: 'utf8',
                    value: field.value,
                    valueEncoding: 'utf8',
                  })),
                },
              })
            }
          >
            Add
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
