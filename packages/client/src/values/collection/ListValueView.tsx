import { Alert, Button, Group, SegmentedControl, Text } from '@mantine/core';
import { useState } from 'react';
import type { KeyRef } from '../../api/api.gen';
import {
  useValuesAddListItem,
  useValuesDeleteListItem,
  useValuesGetListInfinite,
  useValuesSetListItem,
} from '../../api/api.hooks.gen';
import { errorMessage } from '../../api/errors';
import { listPaging } from '../../api/paging';
import { useReadOnly } from '../../shell/UiConfigContext';
import { ElementDialog, type ElementValue } from './ElementDialog';
import { ElementList } from './ElementList';
import { previewText } from './preview';
import { useElementChanges } from './useElementChanges';

/** Elements per request of lists, sets and sorted sets */
export const PAGE_SIZE = 200;

interface ListItem extends ElementValue {
  index: number;
}

/** The elements of a list by index; elements are added at the head or the tail, changed and removed by index */
export function ListValueView({ keyRef }: { keyRef: KeyRef }) {
  const readOnly = useReadOnly();
  const list = useValuesGetListInfinite(
    { query: { ...keyRef, count: PAGE_SIZE } },
    { ...listPaging, refetchOnWindowFocus: false },
  );
  const [open, setOpen] = useState<ListItem | 'new' | null>(null);
  const close = () => setOpen(null);

  if (list.isPending) return <Text c="dimmed">Loading the elements…</Text>;
  if (list.isError) {
    return (
      <Alert color="red" title="The elements could not be loaded">
        {errorMessage(list.error)}
      </Alert>
    );
  }
  const total = list.data.pages.at(-1)?.length ?? 0;
  const items: ListItem[] = list.data.pages.flatMap((page) =>
    page.items.map((item, offset) => ({ index: page.start + offset, text: item.value, encoding: item.valueEncoding })),
  );

  return (
    <>
      {!readOnly && (
        <Group>
          <Button size="xs" onClick={() => setOpen('new')}>
            Add element
          </Button>
        </Group>
      )}
      <ElementList
        label="Elements of the list"
        items={items}
        total={total}
        itemKey={(item) => String(item.index)}
        itemLabel={(item) => `Element ${item.index}`}
        columns={[
          { header: 'Index', width: '80px', render: (item) => item.index },
          { header: 'Value', width: '1fr', render: (item) => previewText(item.text, item.encoding) },
        ]}
        onOpen={setOpen}
        hasMore={list.hasNextPage}
        loadingMore={list.isFetchingNextPage}
        onLoadMore={() => void list.fetchNextPage()}
      />
      {open === 'new' && <AddListItemDialog keyRef={keyRef} onClose={close} />}
      {open !== null && open !== 'new' && (
        <ListItemDialog keyRef={keyRef} item={open} last={total === 1} readOnly={readOnly} onClose={close} />
      )}
    </>
  );
}

function AddListItemDialog(props: { keyRef: KeyRef; onClose: () => void }) {
  const [position, setPosition] = useState<'head' | 'tail'>('tail');
  const changes = useElementChanges(props.keyRef, props.onClose);
  const add = useValuesAddListItem({ onSuccess: changes.saved });
  return (
    <ElementDialog
      type="list"
      title="Add element"
      value={null}
      readOnly={false}
      fields={
        <SegmentedControl
          aria-label="Add at"
          value={position}
          onChange={(value) => setPosition(value === 'head' ? 'head' : 'tail')}
          data={[
            { value: 'head', label: 'At the head (index 0)' },
            { value: 'tail', label: 'At the tail' },
          ]}
        />
      }
      onSave={(text) => add.mutate({ body: { ...props.keyRef, value: text ?? '', valueEncoding: 'utf8', position } })}
      pending={add.isPending}
      error={add.error}
      onClose={props.onClose}
    />
  );
}

function ListItemDialog(props: {
  keyRef: KeyRef;
  item: ListItem;
  last: boolean;
  readOnly: boolean;
  onClose: () => void;
}) {
  const { keyRef, item } = props;
  const changes = useElementChanges(keyRef, props.onClose);
  const set = useValuesSetListItem({ onSuccess: changes.saved });
  const remove = useValuesDeleteListItem({ onSuccess: () => changes.deleted(props.last) });
  return (
    <ElementDialog
      type="list"
      title={`Element ${item.index}`}
      value={item}
      readOnly={props.readOnly}
      onSave={(text) =>
        text === null || text === item.text
          ? props.onClose()
          : set.mutate({ body: { ...keyRef, index: item.index, value: text, valueEncoding: 'utf8' } })
      }
      onDelete={() => remove.mutate({ query: { ...keyRef, index: item.index } })}
      pending={set.isPending || remove.isPending}
      error={set.error ?? remove.error}
      onClose={props.onClose}
    />
  );
}
