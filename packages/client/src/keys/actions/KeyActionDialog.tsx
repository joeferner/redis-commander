import {
  Alert,
  Button,
  Checkbox,
  Group,
  Modal,
  NumberInput,
  Select,
  Stack,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { KeyName, KeyRef } from '../../api/api.gen';
import {
  useKeysCreateKey,
  useKeysDeleteKey,
  useKeysDeleteKeysWithPrefix,
  useKeysRenameKey,
  useKeysSetKeyTtl,
} from '../../api/api.hooks.gen';
import { errorMessage, hasStatus } from '../../api/errors';
import { formatTtl } from '../../values/format';
import { invalidateKey, removeKey } from '../../values/keyQueries';
import { displayName } from '../keyNames';
import { invalidateKeyTree } from '../keyTreeQueries';
import { ExportDialog, ImportDialog } from './ImportExportDialogs';
import { EMPTY_NEW_KEY, KEY_TYPES, parseTtl, toNewKeyValue, validateNewKey, type NewKeyForm } from './newKey';

/** An action on the keys of a connection, from the key tree or the key details */
export type KeyAction =
  /** prefix: the name starts with it (a folder of the tree), empty for none */
  | { kind: 'add'; prefix: string }
  | { kind: 'rename'; name: KeyName }
  /** ttl: the current time to live in seconds, -1 for none, undefined if not known */
  | { kind: 'ttl'; name: KeyName; ttl?: number | undefined }
  | { kind: 'delete'; name: KeyName }
  | { kind: 'deletePrefix'; prefix: KeyName }
  /** prefix: of the keys to export, empty for all */
  | { kind: 'export'; prefix: string }
  | { kind: 'import' };

/** What changed, for the selection of the shell */
export type KeyActionResult =
  | { kind: 'created'; name: KeyName }
  | { kind: 'renamed'; from: KeyName; to: KeyName }
  | { kind: 'deleted'; name: KeyName }
  | { kind: 'deletedPrefix'; prefix: KeyName }
  | { kind: 'changed' };

export function KeyActionDialog(props: {
  connectionId: string;
  action: KeyAction;
  onDone: (result: KeyActionResult) => void;
  onClose: () => void;
}) {
  const { action } = props;
  switch (action.kind) {
    case 'add':
      return <AddKeyDialog {...props} prefix={action.prefix} />;
    case 'rename':
      return <RenameKeyDialog {...props} name={action.name} />;
    case 'ttl':
      return <TtlDialog {...props} name={action.name} ttl={action.ttl} />;
    case 'delete':
      return <DeleteKeyDialog {...props} name={action.name} />;
    case 'deletePrefix':
      return <DeletePrefixDialog {...props} prefix={action.prefix} />;
    case 'export':
      return <ExportDialog connectionId={props.connectionId} prefix={action.prefix} onClose={props.onClose} />;
    case 'import':
      return <ImportDialog {...props} onDone={() => props.onDone({ kind: 'changed' })} />;
  }
}

interface DialogProps {
  connectionId: string;
  onDone: (result: KeyActionResult) => void;
  onClose: () => void;
}

function refOf(connectionId: string, name: KeyName): KeyRef {
  return { connectionId, key: name.key, keyEncoding: name.keyEncoding };
}

function ErrorAlert(props: { title: string; error: unknown }) {
  if (props.error === null || props.error === undefined) return null;
  return (
    <Alert color="red" title={props.title}>
      {errorMessage(props.error)}
    </Alert>
  );
}

const VALUE_LABELS: Record<NewKeyForm['type'], string> = {
  string: 'Value',
  list: 'First element',
  set: 'First member',
  zset: 'First member',
  hash: 'Value',
  stream: 'Value',
  'ReJSON-RL': 'Document (JSON)',
};

function AddKeyDialog(props: DialogProps & { prefix: string }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<NewKeyForm>({ ...EMPTY_NEW_KEY, name: props.prefix });
  const [touched, setTouched] = useState(false);
  const errors = validateNewKey(form);
  const valid = Object.keys(errors).length === 0;
  const create = useKeysCreateKey({
    onSuccess: async (info) => {
      await invalidateKeyTree(queryClient, props.connectionId);
      props.onDone({ kind: 'created', name: { key: info.key, keyEncoding: info.keyEncoding } });
    },
  });
  const set = (changes: Partial<NewKeyForm>) => setForm((current) => ({ ...current, ...changes }));
  const shown = (field: keyof NewKeyForm) => (touched || field !== 'name' ? errors[field] : undefined);
  const { type } = form;

  const submit = () => {
    setTouched(true);
    if (!valid) return;
    const ttl = parseTtl(form.ttl);
    create.mutate({
      body: {
        connectionId: props.connectionId,
        key: form.name,
        value: toNewKeyValue(form),
        ...(ttl !== undefined && { ttl }),
      },
    });
  };

  return (
    <Modal opened onClose={props.onClose} title="Add key" size="lg">
      <Stack>
        <TextInput
          label="Name"
          data-autofocus
          value={form.name}
          error={shown('name')}
          onChange={(event) => set({ name: event.currentTarget.value })}
        />
        <Select
          label="Type"
          data={KEY_TYPES}
          value={type}
          allowDeselect={false}
          onChange={(next) => next && set({ type: next })}
        />
        {(type === 'hash' || type === 'stream') && (
          <Group align="flex-start" grow>
            {type === 'stream' && (
              <TextInput
                label="ID of the first entry"
                description="* lets Redis make one"
                value={form.id}
                error={errors.id}
                onChange={(event) => set({ id: event.currentTarget.value })}
              />
            )}
            <TextInput
              label={type === 'hash' ? 'First field' : 'Field name'}
              value={form.field}
              error={touched ? errors.field : undefined}
              onChange={(event) => set({ field: event.currentTarget.value })}
            />
          </Group>
        )}
        <Textarea
          label={VALUE_LABELS[type]}
          autosize
          minRows={3}
          maxRows={12}
          styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
          value={form.value}
          error={touched || form.value !== '' ? errors.value : undefined}
          onChange={(event) => set({ value: event.currentTarget.value })}
        />
        {type === 'zset' && (
          <TextInput
            label="Score"
            description="A number, inf or -inf"
            w={240}
            value={form.score}
            error={errors.score}
            onChange={(event) => set({ score: event.currentTarget.value })}
          />
        )}
        <TextInput
          label="TTL in seconds"
          description="Empty: no expiry"
          w={240}
          value={form.ttl}
          error={errors.ttl}
          onChange={(event) => set({ ttl: event.currentTarget.value })}
        />
        <ErrorAlert title="The key was not created" error={create.error} />
        <Group justify="flex-end">
          <Button variant="default" onClick={props.onClose}>
            Cancel
          </Button>
          <Button loading={create.isPending} disabled={touched && !valid} onClick={submit}>
            Add
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function RenameKeyDialog(props: DialogProps & { name: KeyName }) {
  const queryClient = useQueryClient();
  const binary = props.name.keyEncoding !== 'utf8';
  const [newName, setNewName] = useState(binary ? '' : props.name.key);
  const [overwrite, setOverwrite] = useState(false);
  const rename = useKeysRenameKey({
    onSuccess: async () => {
      const to: KeyName = { key: newName, keyEncoding: 'utf8' };
      removeKey(queryClient, refOf(props.connectionId, props.name));
      if (overwrite) removeKey(queryClient, refOf(props.connectionId, to));
      await invalidateKeyTree(queryClient, props.connectionId);
      props.onDone({ kind: 'renamed', from: props.name, to });
    },
  });
  const unchanged = !binary && newName === props.name.key;
  const exists = hasStatus(rename.error, 409);

  return (
    <Modal opened onClose={props.onClose} title="Rename key" size="lg">
      <Stack>
        <Text size="sm">
          Rename <b style={{ wordBreak: 'break-all' }}>{displayName(props.name)}</b> to:
        </Text>
        <TextInput
          label="New name"
          data-autofocus
          value={newName}
          description={binary ? 'The name is not UTF-8 text: type the new name in full.' : undefined}
          onChange={(event) => {
            setNewName(event.currentTarget.value);
            rename.reset();
          }}
        />
        <Checkbox
          label="Replace a key that has the new name"
          checked={overwrite}
          onChange={(event) => setOverwrite(event.currentTarget.checked)}
        />
        {exists && !overwrite ? (
          <Alert color="orange" title="A key with this name exists">
            Choose another name, or check "Replace a key that has the new name".
          </Alert>
        ) : (
          <ErrorAlert title="The key was not renamed" error={rename.error} />
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={props.onClose}>
            Cancel
          </Button>
          <Button
            loading={rename.isPending}
            disabled={newName === '' || unchanged}
            onClick={() =>
              rename.mutate({ body: { ...refOf(props.connectionId, props.name), newKey: newName, overwrite } })
            }
          >
            Rename
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

const UNITS = [
  { value: '1', label: 'seconds' },
  { value: '60', label: 'minutes' },
  { value: '3600', label: 'hours' },
  { value: '86400', label: 'days' },
];

function TtlDialog(props: DialogProps & { name: KeyName; ttl: number | undefined }) {
  const queryClient = useQueryClient();
  const [amount, setAmount] = useState<number | string>(props.ttl !== undefined && props.ttl > 0 ? props.ttl : '');
  const [unit, setUnit] = useState('1');
  const keyRef = refOf(props.connectionId, props.name);
  const setTtl = useKeysSetKeyTtl({
    onSuccess: async () => {
      await Promise.all([invalidateKey(queryClient, keyRef), invalidateKeyTree(queryClient, props.connectionId)]);
      props.onDone({ kind: 'changed' });
    },
  });
  const seconds = typeof amount === 'number' ? amount * Number(unit) : undefined;
  const valid = seconds !== undefined && Number.isSafeInteger(seconds) && seconds >= 1;

  return (
    <Modal opened onClose={props.onClose} title="Time to live" size="md">
      <Stack>
        <Text size="sm">
          <b style={{ wordBreak: 'break-all' }}>{displayName(props.name)}</b>
          {props.ttl !== undefined && <> · now {formatTtl(props.ttl)}</>}
        </Text>
        <Group align="flex-end" wrap="nowrap">
          <NumberInput
            label="Expires in"
            data-autofocus
            min={1}
            allowDecimal={false}
            allowNegative={false}
            value={amount}
            onChange={setAmount}
          />
          <Select
            aria-label="Unit"
            w={120}
            data={UNITS}
            value={unit}
            allowDeselect={false}
            onChange={(next) => next && setUnit(next)}
          />
        </Group>
        <ErrorAlert title="The time to live was not changed" error={setTtl.error} />
        <Group justify="space-between">
          {props.ttl === -1 ? (
            <span />
          ) : (
            <Button
              variant="subtle"
              loading={setTtl.isPending && setTtl.variables.body.ttl === null}
              onClick={() => setTtl.mutate({ body: { ...keyRef, ttl: null } })}
            >
              Remove the expiry
            </Button>
          )}
          <Group>
            <Button variant="default" onClick={props.onClose}>
              Cancel
            </Button>
            <Button
              disabled={!valid}
              loading={setTtl.isPending && setTtl.variables.body.ttl !== null}
              onClick={() => seconds !== undefined && setTtl.mutate({ body: { ...keyRef, ttl: seconds } })}
            >
              Set
            </Button>
          </Group>
        </Group>
      </Stack>
    </Modal>
  );
}

function DeleteKeyDialog(props: DialogProps & { name: KeyName }) {
  const queryClient = useQueryClient();
  const keyRef = refOf(props.connectionId, props.name);
  const remove = useKeysDeleteKey({
    onSuccess: async () => {
      removeKey(queryClient, keyRef);
      await invalidateKeyTree(queryClient, props.connectionId);
      props.onDone({ kind: 'deleted', name: props.name });
    },
  });

  return (
    <Modal opened onClose={props.onClose} title="Delete key" size="md">
      <Stack>
        <Text>
          Delete the key <b style={{ wordBreak: 'break-all' }}>{displayName(props.name)}</b> and its value?
        </Text>
        <ErrorAlert title="The key was not deleted" error={remove.error} />
        <Group justify="flex-end">
          <Button variant="default" onClick={props.onClose}>
            Cancel
          </Button>
          <Button color="red" loading={remove.isPending} onClick={() => remove.mutate({ query: keyRef })}>
            Delete
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function DeletePrefixDialog(props: DialogProps & { prefix: KeyName }) {
  const queryClient = useQueryClient();
  const remove = useKeysDeleteKeysWithPrefix({
    onSuccess: async () => {
      // the queries of the deleted keys are not known one by one: they answer 404 if shown again
      await invalidateKeyTree(queryClient, props.connectionId);
    },
  });

  // after the delete, closing tells the shell (the selected key may be gone)
  const close = remove.isSuccess ? () => props.onDone({ kind: 'deletedPrefix', prefix: props.prefix }) : props.onClose;

  return (
    <Modal opened onClose={close} title="Delete folder" size="md">
      <Stack>
        {remove.isSuccess ? (
          <Text>
            {remove.data.deleted.toLocaleString()} {remove.data.deleted === 1 ? 'key was' : 'keys were'} deleted.
          </Text>
        ) : (
          <Text>
            Delete <b>all keys</b> whose names start with{' '}
            <b style={{ wordBreak: 'break-all' }}>{displayName(props.prefix)}</b>? This cannot be undone.
          </Text>
        )}
        <ErrorAlert title="The keys were not deleted" error={remove.error} />
        <Group justify="flex-end">
          {remove.isSuccess ? (
            <Button onClick={close}>Close</Button>
          ) : (
            <>
              <Button variant="default" onClick={props.onClose}>
                Cancel
              </Button>
              <Button
                color="red"
                loading={remove.isPending}
                onClick={() =>
                  remove.mutate({
                    body: {
                      connectionId: props.connectionId,
                      prefix: props.prefix.key,
                      prefixEncoding: props.prefix.keyEncoding,
                    },
                  })
                }
              >
                Delete all
              </Button>
            </>
          )}
        </Group>
      </Stack>
    </Modal>
  );
}
