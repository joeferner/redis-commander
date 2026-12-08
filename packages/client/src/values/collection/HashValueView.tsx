import { Alert, Button, Group, Loader, Modal, Text, TextInput } from '@mantine/core';
import { useMemo, useState } from 'react';
import type { Encoding, KeyRef } from '../../api/api.gen';
import {
  useValuesAddHashField,
  useValuesDeleteHashField,
  useValuesGetHashField,
  useValuesGetHashInfinite,
  useValuesUpdateHashField,
} from '../../api/api.hooks.gen';
import { escapeBytes, toBytes } from '../../api/bytes';
import { errorMessage } from '../../api/errors';
import { useReadOnly } from '../../shell/UiConfigContext';
import { formatBytes } from '../format';
import { ElementDialog, type ElementValue } from './ElementDialog';
import { ElementList } from './ElementList';
import { PAGE_SIZE } from './ListValueView';
import { elementId, previewText } from './preview';
import { useElementChanges } from './useElementChanges';

interface HashItem {
  field: ElementValue;
  /** the value, or undefined if the server left it out (ui.maxHashFieldSize): it is loaded when the field opens */
  value: ElementValue | undefined;
  valueLength: number;
}

/**
 * The fields of a hash, read with HSCAN a page at a time (no order). Values from ui.maxHashFieldSize bytes on are not
 * in the pages: the row shows their size and the dialog loads them. Fields are added, renamed, changed and removed.
 */
export function HashValueView({ keyRef }: { keyRef: KeyRef }) {
  const readOnly = useReadOnly();
  const hash = useValuesGetHashInfinite({ query: { ...keyRef, count: PAGE_SIZE } }, { refetchOnWindowFocus: false });
  const [open, setOpen] = useState<HashItem | 'new' | null>(null);
  const close = () => setOpen(null);

  if (hash.isPending) return <Text c="dimmed">Loading the fields…</Text>;
  if (hash.isError) {
    return (
      <Alert color="red" title="The fields could not be loaded">
        {errorMessage(hash.error)}
      </Alert>
    );
  }
  const total = hash.data.pages.at(-1)?.length ?? 0;
  // HSCAN may return a field more than once if the hash changes meanwhile
  const fields = new Map<string, HashItem>();
  for (const page of hash.data.pages) {
    for (const { field, fieldEncoding, value, valueEncoding, valueLength } of page.fields) {
      fields.set(elementId(field, fieldEncoding), {
        field: { text: field, encoding: fieldEncoding },
        value: value === undefined ? undefined : { text: value, encoding: valueEncoding ?? 'utf8' },
        valueLength,
      });
    }
  }
  const items = [...fields.values()];
  const valuePreview = (item: HashItem) =>
    item.value ? previewText(item.value.text, item.value.encoding) : `(${formatBytes(item.valueLength)}, not loaded)`;

  return (
    <>
      {!readOnly && (
        <Group>
          <Button size="xs" onClick={() => setOpen('new')}>
            Add field
          </Button>
        </Group>
      )}
      <ElementList
        label="Fields of the hash"
        items={items}
        total={total}
        itemKey={(item) => elementId(item.field.text, item.field.encoding)}
        itemLabel={(item) => `${previewText(item.field.text, item.field.encoding)}: ${valuePreview(item)}`}
        columns={[
          {
            header: 'Field',
            width: 'minmax(120px, 2fr)',
            render: (item) => previewText(item.field.text, item.field.encoding),
          },
          { header: 'Value', width: '3fr', render: valuePreview },
        ]}
        onOpen={setOpen}
        hasMore={hash.hasNextPage}
        loadingMore={hash.isFetchingNextPage}
        onLoadMore={() => void hash.fetchNextPage()}
      />
      {open === 'new' && <HashFieldDialog keyRef={keyRef} field={null} last={false} readOnly={false} onClose={close} />}
      {open !== null && open !== 'new' && (
        <OpenHashField keyRef={keyRef} item={open} last={total === 1} readOnly={readOnly} onClose={close} />
      )}
    </>
  );
}

/** Loads the value of a field first if the page left it out */
function OpenHashField(props: {
  keyRef: KeyRef;
  item: HashItem;
  last: boolean;
  readOnly: boolean;
  onClose: () => void;
}) {
  const { item } = props;
  const loaded = useValuesGetHashField(
    { query: { ...props.keyRef, field: item.field.text, fieldEncoding: item.field.encoding } },
    { enabled: item.value === undefined, refetchOnWindowFocus: false },
  );
  // kept between renders: the dialog decodes it ("Decode as") and must not start again on each render
  const value: ElementValue | undefined = useMemo(
    () => item.value ?? (loaded.data && { text: loaded.data.value, encoding: loaded.data.valueEncoding }),
    [item.value, loaded.data],
  );
  if (value === undefined) {
    return (
      <Modal opened onClose={props.onClose} title="Field" size="xl">
        {loaded.isError ? (
          <Alert color="red" title="The value could not be loaded">
            {errorMessage(loaded.error)}
          </Alert>
        ) : (
          <Group gap="xs">
            <Loader size="xs" />
            <Text c="dimmed">Loading the value ({formatBytes(item.valueLength)})…</Text>
          </Group>
        )}
      </Modal>
    );
  }
  return (
    <HashFieldDialog
      keyRef={props.keyRef}
      field={{ name: item.field, value }}
      last={props.last}
      readOnly={props.readOnly}
      onClose={props.onClose}
    />
  );
}

/** Adds a field (field null), or renames a field and changes its value */
function HashFieldDialog(props: {
  keyRef: KeyRef;
  field: { name: ElementValue; value: ElementValue } | null;
  last: boolean;
  readOnly: boolean;
  onClose: () => void;
}) {
  const { keyRef, field } = props;
  // a binary name (not UTF-8) is shown with \xNN escapes and kept
  const binaryName = field?.name.encoding === 'base64';
  const [name, setName] = useState(
    field ? (binaryName ? escapeBytes(toBytes(field.name.text, 'base64')) : field.name.text) : '',
  );
  const changes = useElementChanges(keyRef, props.onClose);
  const add = useValuesAddHashField({ onSuccess: changes.saved });
  const update = useValuesUpdateHashField({ onSuccess: changes.saved });
  const remove = useValuesDeleteHashField({ onSuccess: () => changes.deleted(props.last) });
  const nameValid = name !== '';

  const save = (text: string | null) => {
    if (!field) {
      add.mutate({ body: { ...keyRef, field: name, fieldEncoding: 'utf8', value: text ?? '', valueEncoding: 'utf8' } });
      return;
    }
    const renamed = !binaryName && name !== field.name.text;
    // a binary value is not edited (text null): it is sent back as it was
    const value: { value: string; valueEncoding: Encoding } =
      text === null
        ? { value: field.value.text, valueEncoding: field.value.encoding }
        : { value: text, valueEncoding: 'utf8' };
    if (!renamed && (text === null || (text === field.value.text && field.value.encoding === 'utf8'))) {
      props.onClose();
      return;
    }
    update.mutate({
      body: {
        ...keyRef,
        field: field.name.text,
        fieldEncoding: field.name.encoding,
        ...(renamed && { newField: name }),
        newFieldEncoding: 'utf8',
        ...value,
      },
    });
  };

  return (
    <ElementDialog
      type="hash"
      title={field ? 'Field' : 'Add field'}
      value={field?.value ?? null}
      readOnly={props.readOnly}
      requireValue={false}
      fieldsFirst
      fields={
        <TextInput
          label="Field"
          value={name}
          readOnly={props.readOnly || binaryName}
          data-autofocus={field ? undefined : true}
          description={binaryName ? 'The name is not UTF-8 text: it is shown with \\xNN escapes and kept.' : undefined}
          onChange={(event) => setName(event.currentTarget.value)}
        />
      }
      fieldsValid={nameValid}
      onSave={save}
      {...(field && {
        onDelete: () =>
          remove.mutate({ query: { ...keyRef, field: field.name.text, fieldEncoding: field.name.encoding } }),
      })}
      pending={add.isPending || update.isPending || remove.isPending}
      error={add.error ?? update.error ?? remove.error}
      onClose={props.onClose}
    />
  );
}
