import { Alert, Button, Group, Text } from '@mantine/core';
import { useState } from 'react';
import type { KeyRef } from '../../api/api.gen';
import {
  useValuesAddSetMember,
  useValuesDeleteSetMember,
  useValuesGetSetInfinite,
  useValuesReplaceSetMember,
} from '../../api/api.hooks.gen';
import { errorMessage } from '../../api/errors';
import { useReadOnly } from '../../shell/UiConfigContext';
import { ElementDialog, type ElementValue } from './ElementDialog';
import { ElementList } from './ElementList';
import { PAGE_SIZE } from './ListValueView';
import { elementId, previewText } from './preview';
import { useElementChanges } from './useElementChanges';

/** The members of a set, read with SSCAN a page at a time (no order); members are added, replaced and removed */
export function SetValueView({ keyRef }: { keyRef: KeyRef }) {
  const readOnly = useReadOnly();
  const set = useValuesGetSetInfinite({ query: { ...keyRef, count: PAGE_SIZE } }, { refetchOnWindowFocus: false });
  const [open, setOpen] = useState<ElementValue | 'new' | null>(null);
  const close = () => setOpen(null);

  if (set.isPending) return <Text c="dimmed">Loading the members…</Text>;
  if (set.isError) {
    return (
      <Alert color="red" title="The members could not be loaded">
        {errorMessage(set.error)}
      </Alert>
    );
  }
  const total = set.data.pages.at(-1)?.length ?? 0;
  // SSCAN may return a member more than once if the set changes meanwhile
  const members = new Map<string, ElementValue>();
  for (const page of set.data.pages) {
    for (const { member, memberEncoding } of page.members) {
      members.set(elementId(member, memberEncoding), { text: member, encoding: memberEncoding });
    }
  }
  const items = [...members.values()];

  return (
    <>
      {!readOnly && (
        <Group>
          <Button size="xs" onClick={() => setOpen('new')}>
            Add member
          </Button>
        </Group>
      )}
      <ElementList
        label="Members of the set"
        items={items}
        total={total}
        itemKey={(item) => elementId(item.text, item.encoding)}
        itemLabel={(item) => previewText(item.text, item.encoding)}
        columns={[{ header: 'Member', width: '1fr', render: (item) => previewText(item.text, item.encoding) }]}
        onOpen={setOpen}
        hasMore={set.hasNextPage}
        loadingMore={set.isFetchingNextPage}
        onLoadMore={() => void set.fetchNextPage()}
      />
      {open === 'new' && <AddSetMemberDialog keyRef={keyRef} onClose={close} />}
      {open !== null && open !== 'new' && (
        <SetMemberDialog keyRef={keyRef} member={open} last={total === 1} readOnly={readOnly} onClose={close} />
      )}
    </>
  );
}

function AddSetMemberDialog(props: { keyRef: KeyRef; onClose: () => void }) {
  const changes = useElementChanges(props.keyRef, props.onClose);
  const add = useValuesAddSetMember({ onSuccess: changes.saved });
  return (
    <ElementDialog
      type="set"
      title="Add member"
      value={null}
      readOnly={false}
      onSave={(text) => add.mutate({ body: { ...props.keyRef, member: text ?? '', memberEncoding: 'utf8' } })}
      pending={add.isPending}
      error={add.error}
      onClose={props.onClose}
    />
  );
}

function SetMemberDialog(props: {
  keyRef: KeyRef;
  member: ElementValue;
  last: boolean;
  readOnly: boolean;
  onClose: () => void;
}) {
  const { keyRef, member } = props;
  const changes = useElementChanges(keyRef, props.onClose);
  const replace = useValuesReplaceSetMember({ onSuccess: changes.saved });
  const remove = useValuesDeleteSetMember({ onSuccess: () => changes.deleted(props.last) });
  return (
    <ElementDialog
      type="set"
      title="Member"
      value={member}
      readOnly={props.readOnly}
      onSave={(text) =>
        text === null || text === member.text
          ? props.onClose()
          : replace.mutate({
              body: {
                ...keyRef,
                member: member.text,
                memberEncoding: member.encoding,
                newMember: text,
                newMemberEncoding: 'utf8',
              },
            })
      }
      onDelete={() => remove.mutate({ query: { ...keyRef, member: member.text, memberEncoding: member.encoding } })}
      pending={replace.isPending || remove.isPending}
      error={replace.error ?? remove.error}
      onClose={props.onClose}
    />
  );
}
