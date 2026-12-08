import { Alert, Button, Group, Text, TextInput } from '@mantine/core';
import { useState } from 'react';
import type { KeyRef } from '../../api/api.gen';
import {
  useValuesAddZSetMember,
  useValuesDeleteZSetMember,
  useValuesGetZSetInfinite,
  useValuesUpdateZSetMember,
} from '../../api/api.hooks.gen';
import { errorMessage } from '../../api/errors';
import { zsetPaging } from '../../api/paging';
import { useReadOnly } from '../../shell/UiConfigContext';
import { ElementDialog, type ElementValue } from './ElementDialog';
import { ElementList } from './ElementList';
import { PAGE_SIZE } from './ListValueView';
import { elementId, previewText, SCORE_PATTERN } from './preview';
import { useElementChanges } from './useElementChanges';

interface ZSetItem extends ElementValue {
  score: string;
}

/** The members of a sorted set with their scores, highest score first; members are added, changed and removed */
export function ZSetValueView({ keyRef }: { keyRef: KeyRef }) {
  const readOnly = useReadOnly();
  const zset = useValuesGetZSetInfinite(
    { query: { ...keyRef, count: PAGE_SIZE } },
    { ...zsetPaging, refetchOnWindowFocus: false },
  );
  const [open, setOpen] = useState<ZSetItem | 'new' | null>(null);
  const close = () => setOpen(null);

  if (zset.isPending) return <Text c="dimmed">Loading the members…</Text>;
  if (zset.isError) {
    return (
      <Alert color="red" title="The members could not be loaded">
        {errorMessage(zset.error)}
      </Alert>
    );
  }
  const total = zset.data.pages.at(-1)?.length ?? 0;
  const items: ZSetItem[] = zset.data.pages.flatMap((page) =>
    page.members.map(({ member, memberEncoding, score }) => ({ text: member, encoding: memberEncoding, score })),
  );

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
        label="Members of the sorted set"
        items={items}
        total={total}
        itemKey={(item) => elementId(item.text, item.encoding)}
        itemLabel={(item) => `${previewText(item.text, item.encoding)}, score ${item.score}`}
        columns={[
          { header: 'Score', width: 'minmax(80px, 160px)', render: (item) => item.score },
          { header: 'Member', width: '1fr', render: (item) => previewText(item.text, item.encoding) },
        ]}
        onOpen={setOpen}
        hasMore={zset.hasNextPage}
        loadingMore={zset.isFetchingNextPage}
        onLoadMore={() => void zset.fetchNextPage()}
      />
      {open !== null && (
        <ZSetMemberDialog
          keyRef={keyRef}
          member={open === 'new' ? null : open}
          last={total === 1}
          readOnly={readOnly}
          onClose={close}
        />
      )}
    </>
  );
}

/** Adds a member (member null) or changes the score and the name of one */
function ZSetMemberDialog(props: {
  keyRef: KeyRef;
  member: ZSetItem | null;
  last: boolean;
  readOnly: boolean;
  onClose: () => void;
}) {
  const { keyRef, member } = props;
  const [score, setScore] = useState(member?.score ?? '');
  const changes = useElementChanges(keyRef, props.onClose);
  const add = useValuesAddZSetMember({ onSuccess: changes.saved });
  const update = useValuesUpdateZSetMember({ onSuccess: changes.saved });
  const remove = useValuesDeleteZSetMember({ onSuccess: () => changes.deleted(props.last) });
  const scoreValid = SCORE_PATTERN.test(score.trim());

  const save = (text: string | null) => {
    if (!member) {
      add.mutate({ body: { ...keyRef, member: text ?? '', memberEncoding: 'utf8', score: score.trim() } });
      return;
    }
    update.mutate({
      body: {
        ...keyRef,
        member: member.text,
        memberEncoding: member.encoding,
        score: score.trim(),
        // a binary member keeps its name, only its score changes
        ...(text !== null && text !== member.text && { newMember: text, newMemberEncoding: 'utf8' as const }),
      },
    });
  };

  return (
    <ElementDialog
      type="zset"
      title={member ? 'Member' : 'Add member'}
      value={member}
      readOnly={props.readOnly}
      fields={
        <TextInput
          label="Score"
          description="A number, inf or -inf"
          w={240}
          value={score}
          readOnly={props.readOnly}
          error={score !== '' && !scoreValid ? 'Not a score' : undefined}
          onChange={(event) => setScore(event.currentTarget.value)}
        />
      }
      fieldsValid={scoreValid}
      onSave={save}
      {...(member && {
        onDelete: () => remove.mutate({ query: { ...keyRef, member: member.text, memberEncoding: member.encoding } }),
      })}
      pending={add.isPending || update.isPending || remove.isPending}
      error={add.error ?? update.error ?? remove.error}
      onClose={props.onClose}
    />
  );
}
