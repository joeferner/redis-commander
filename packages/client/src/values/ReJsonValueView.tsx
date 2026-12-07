import { Alert, Button, Group, SegmentedControl, Stack, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import type { JsonValue, KeyRef } from '../api/api.gen';
import { useValuesGetJson, useValuesSetJson } from '../api/api.hooks.gen';
import { errorMessage } from '../api/errors';
import { JsonTree } from '../components/JsonTree';
import { LazyCodeEditor } from '../components/LazyCodeEditor';
import { useReadOnly } from '../shell/UiConfigContext';
import { invalidateKey } from './keyQueries';

/** The text of a JSON value, or undefined if the text is not JSON */
export function parseJson(text: string): { value: JsonValue } | undefined {
  try {
    return { value: JSON.parse(text) as JsonValue };
  } catch {
    return undefined;
  }
}

/**
 * The document of a JSON key (RedisJSON): as tree, or as text in the editor where it is changed. Save replaces the
 * whole document and is only possible while the text is valid JSON.
 */
export function ReJsonValueView({ keyRef }: { keyRef: KeyRef }) {
  const readOnly = useReadOnly();
  const queryClient = useQueryClient();
  // not reloaded on window focus: it would replace the document while it is edited
  const value = useValuesGetJson({ query: keyRef }, { refetchOnWindowFocus: false });
  const [draft, setDraft] = useState<string | null>(null);
  const [mode, setMode] = useState<'tree' | 'text' | null>(null);
  const save = useValuesSetJson({
    onSuccess: async () => {
      setDraft(null);
      await invalidateKey(queryClient, keyRef);
    },
  });

  const saved = useMemo(() => (value.data ? JSON.stringify(value.data.value, null, 2) : ''), [value.data]);
  const text = draft ?? saved;
  const parsed = useMemo(
    () => (draft === null ? value.data && { value: value.data.value } : parseJson(draft)),
    [draft, value.data],
  );

  if (value.isPending) return <Text c="dimmed">Loading the document…</Text>;
  if (value.isError) {
    return (
      <Alert color="red" title="The document could not be loaded">
        {errorMessage(value.error)}
      </Alert>
    );
  }

  // the tree shows objects and arrays; a number, string, boolean or null is shown as text
  const tree = parsed !== undefined && typeof parsed.value === 'object' && parsed.value !== null;
  const shown = mode === 'text' || !tree ? 'text' : (mode ?? 'tree');
  const dirty = draft !== null && draft !== saved;

  return (
    <Stack gap="xs">
      <Group>
        <SegmentedControl
          size="xs"
          aria-label="Show the document as"
          value={shown}
          onChange={(next) => setMode(next === 'tree' ? 'tree' : 'text')}
          data={[
            { value: 'tree', label: 'Tree', disabled: !tree },
            { value: 'text', label: 'Text' },
          ]}
        />
      </Group>

      {shown === 'text' && (
        <LazyCodeEditor label="Document" value={text} language="json" readOnly={readOnly} onChange={setDraft} />
      )}
      {shown === 'tree' && tree && <JsonTree data={parsed.value as object} label="Document as JSON tree" />}

      {draft !== null && parsed === undefined && (
        <Text size="xs" c="red">
          The text is not valid JSON.
        </Text>
      )}
      {save.isError && (
        <Alert color="red" title="The document was not saved">
          {errorMessage(save.error)}
        </Alert>
      )}
      {!readOnly && (
        <Group>
          <Button
            size="xs"
            disabled={!dirty || parsed === undefined}
            loading={save.isPending}
            onClick={() => parsed && save.mutate({ body: { ...keyRef, value: parsed.value } })}
          >
            Save
          </Button>
          <Button size="xs" variant="default" disabled={!dirty} onClick={() => setDraft(null)}>
            Revert
          </Button>
          {shown === 'text' && parsed !== undefined && (
            <Button size="xs" variant="subtle" onClick={() => setDraft(JSON.stringify(parsed.value, null, 2))}>
              Format JSON
            </Button>
          )}
        </Group>
      )}
    </Stack>
  );
}
