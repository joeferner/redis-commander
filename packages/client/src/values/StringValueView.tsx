import { Alert, Button, Group, SegmentedControl, Stack, Text, useComputedColorScheme } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { allExpanded, darkStyles, defaultStyles, JsonView } from 'react-json-view-lite';
import 'react-json-view-lite/dist/index.css';
import type { KeyRef } from '../api/api.gen';
import { useValuesGetString, useValuesSetString } from '../api/api.hooks.gen';
import { escapeBytes, toBytes } from '../api/bytes';
import { errorMessage } from '../api/errors';
import { LazyCodeEditor } from '../components/LazyCodeEditor';
import { useReadOnly, useUiConfig } from '../shell/UiConfigContext';
import { DecodedValue, DecodeSelect } from './decode/DecodeAs';
import type { DecodeKind } from './decode/decode';
import { formatBytes } from './format';
import { HexView } from './HexView';
import classes from './StringValueView.module.css';
import { invalidateKey } from './keyQueries';
import { defaultStringMode, MAX_AUTO_JSON_LENGTH, parseJsonDocument, type StringMode } from './stringView';

/**
 * The value of a string key: as text in the editor, as JSON tree (objects and arrays) or as hex dump. Text values
 * are edited in the editor and saved with "Save"; binary values (not UTF-8) are shown only, as hex dump or as text
 * with escapes: editing them as text would change their bytes.
 */
export function StringValueView({ keyRef }: { keyRef: KeyRef }) {
  const config = useUiConfig();
  const readOnly = useReadOnly();
  const queryClient = useQueryClient();
  const scheme = useComputedColorScheme('light');
  // not reloaded on window focus: it would replace the value while it is edited
  const value = useValuesGetString({ query: keyRef }, { refetchOnWindowFocus: false });
  const [draft, setDraft] = useState<string | null>(null);
  const [mode, setMode] = useState<StringMode | null>(null);
  const [decodeAs, setDecodeAs] = useState<DecodeKind | null>(null);
  const save = useValuesSetString({
    onSuccess: async () => {
      setDraft(null);
      await invalidateKey(queryClient, keyRef);
    },
  });

  const data = value.data;
  const binary = data?.valueEncoding === 'base64';
  const saved = data && !binary ? data.value : '';
  const text = draft ?? saved;
  const bytes = useMemo(
    () =>
      data ? (draft === null ? toBytes(data.value, data.valueEncoding) : toBytes(draft, 'utf8')) : new Uint8Array(),
    [data, draft],
  );
  // "Decode as" decodes the saved value, not the text being edited
  const savedBytes = useMemo(() => (data ? toBytes(data.value, data.valueEncoding) : new Uint8Array()), [data]);
  const parsedSaved = useMemo(
    () => (data && !binary && data.value.length <= MAX_AUTO_JSON_LENGTH ? parseJsonDocument(data.value) : undefined),
    [data, binary],
  );
  // the JSON tree shows the text in the editor
  const parsed = draft === null ? parsedSaved : parseJsonDocument(draft);

  if (value.isPending) return <Text c="dimmed">Loading the value…</Text>;
  if (value.isError) {
    return (
      <Alert color="red" title="The value could not be loaded">
        {errorMessage(value.error)}
      </Alert>
    );
  }

  const shown = mode ?? defaultStringMode(binary, parsedSaved !== undefined, config);
  const dirty = draft !== null && draft !== saved;

  return (
    <Stack gap="xs">
      <Group>
        <SegmentedControl
          size="xs"
          aria-label="Show the value as"
          value={shown}
          onChange={(next) => setMode(next)}
          data={[
            { value: 'text', label: 'Text' },
            { value: 'json', label: 'JSON', disabled: parsed === undefined },
            { value: 'hex', label: 'Hex' },
          ]}
        />
        <DecodeSelect value={decodeAs} onChange={setDecodeAs} />
        <Text size="sm" c="dimmed" ml="auto">
          {formatBytes(bytes.length)}
          {binary && ' · binary'}
        </Text>
      </Group>

      {shown === 'text' &&
        (binary ? (
          <LazyCodeEditor label="Value" value={escapeBytes(bytes)} readOnly />
        ) : (
          <LazyCodeEditor
            label="Value"
            value={text}
            language={parsed === undefined ? 'text' : 'json'}
            readOnly={readOnly}
            onChange={setDraft}
          />
        ))}
      {shown === 'json' && parsed !== undefined && (
        <JsonView
          data={parsed}
          shouldExpandNode={allExpanded}
          aria-label="Value as JSON"
          style={{ ...(scheme === 'dark' ? darkStyles : defaultStyles), container: classes.json ?? '' }}
        />
      )}
      {shown === 'hex' && <HexView bytes={bytes} label="Value as hex dump" />}
      {decodeAs !== null && <DecodedValue bytes={savedBytes} kind={decodeAs} />}

      {binary && (
        <Text size="xs" c="dimmed">
          The value is not UTF-8 text: it is shown with \xNN escapes and cannot be edited as text.
        </Text>
      )}
      {save.isError && (
        <Alert color="red" title="The value was not saved">
          {errorMessage(save.error)}
        </Alert>
      )}
      {!readOnly && !binary && (
        <Group>
          <Button
            size="xs"
            disabled={!dirty}
            loading={save.isPending}
            onClick={() => save.mutate({ body: { ...keyRef, value: text, valueEncoding: 'utf8' } })}
          >
            Save
          </Button>
          <Button size="xs" variant="default" disabled={!dirty} onClick={() => setDraft(null)}>
            Revert
          </Button>
          {parsed !== undefined && (
            <Button size="xs" variant="subtle" onClick={() => setDraft(JSON.stringify(parsed, null, 2))}>
              Format JSON
            </Button>
          )}
        </Group>
      )}
    </Stack>
  );
}
