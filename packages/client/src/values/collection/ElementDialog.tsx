import { Alert, Button, Group, Input, Modal, SegmentedControl, Stack, Text } from '@mantine/core';
import { useMemo, useState, type ReactNode } from 'react';
import type { Encoding, JsonViewType } from '../../api/api.gen';
import { escapeBytes, toBytes } from '../../api/bytes';
import { errorMessage } from '../../api/errors';
import { JsonTree } from '../../components/JsonTree';
import { LazyCodeEditor } from '../../components/LazyCodeEditor';
import { useUiConfig } from '../../shell/UiConfigContext';
import { DecodedValue, DecodeSelect } from '../decode/DecodeAs';
import type { DecodeKind } from '../decode/decode';
import { HexView } from '../HexView';
import { defaultStringMode, MAX_AUTO_JSON_LENGTH, parseJsonDocument, type StringMode } from '../stringView';

export interface ElementValue {
  text: string;
  encoding: Encoding;
}

/**
 * Shows, adds or changes an element of a list, set, sorted set or hash: its value in the editor, other fields (score,
 * position, field name) as `fields`. An element shown opens as text, as JSON tree or as hex dump like a string value
 * (ui.jsonViewAsDefault for the type of the key, ui.binaryAsHex). A binary value (not UTF-8) is shown with \xNN
 * escapes and not edited: Save then sends null as the value, so the other fields can still change. Delete asks first.
 * "Decode as" shows the stored value decoded (gzip, base64, …) below it.
 */
export function ElementDialog(props: {
  title: string;
  /** the type of the key, for ui.jsonViewAsDefault */
  type: JsonViewType;
  /** the element, or null for a new one */
  value: ElementValue | null;
  readOnly: boolean;
  fields?: ReactNode;
  /** shows the other fields above the value (a hash field name) instead of below */
  fieldsFirst?: boolean;
  /** false while the other fields are not valid */
  fieldsValid?: boolean;
  /** false if a new element may have an empty value (a hash field), default true */
  requireValue?: boolean;
  onSave: (text: string | null) => void;
  onDelete?: () => void;
  pending: boolean;
  error: unknown;
  onClose: () => void;
}) {
  const config = useUiConfig();
  const binary = props.value?.encoding === 'base64';
  const [text, setText] = useState(props.value && !binary ? props.value.text : '');
  const [mode, setMode] = useState<StringMode | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [decodeAs, setDecodeAs] = useState<DecodeKind | null>(null);
  // "Decode as" decodes the stored value, not the text being edited
  const rawBytes = useMemo(() => props.value && toBytes(props.value.text, props.value.encoding), [props.value]);
  const bytes = useMemo(() => (binary && rawBytes ? rawBytes : toBytes(text, 'utf8')), [binary, rawBytes, text]);
  const shown = binary && rawBytes ? escapeBytes(rawBytes) : text;
  const parsedSaved = useMemo(
    () =>
      props.value && !binary && props.value.text.length <= MAX_AUTO_JSON_LENGTH
        ? parseJsonDocument(props.value.text)
        : undefined,
    [props.value, binary],
  );
  // the JSON tree shows the text in the editor
  const parsed = useMemo(
    () => (binary || text.length > MAX_AUTO_JSON_LENGTH ? undefined : parseJsonDocument(text)),
    [binary, text],
  );
  // a new element is typed in the editor; an element shown opens in the mode of its value
  const showing: StringMode =
    props.value === null ? 'text' : (mode ?? defaultStringMode(binary, parsedSaved !== undefined, config, props.type));

  return (
    <Modal opened onClose={props.onClose} title={props.title} size="xl">
      <Stack>
        {props.fieldsFirst && props.fields}
        {props.value !== null ? (
          <Group gap="xs">
            {props.fieldsFirst && <Input.Label mr="auto">Value</Input.Label>}
            <SegmentedControl
              size="xs"
              aria-label="Show the value as"
              value={showing === 'json' && parsed === undefined ? 'text' : showing}
              onChange={setMode}
              data={[
                { value: 'text', label: 'Text' },
                { value: 'json', label: 'JSON', disabled: parsed === undefined },
                { value: 'hex', label: 'Hex' },
              ]}
            />
            <DecodeSelect value={decodeAs} onChange={setDecodeAs} />
          </Group>
        ) : (
          props.fieldsFirst && <Input.Label mb={-12}>Value</Input.Label>
        )}
        {(showing === 'text' || (showing === 'json' && parsed === undefined)) && (
          <LazyCodeEditor
            label="Value"
            value={shown}
            language={parsed === undefined ? 'text' : 'json'}
            readOnly={props.readOnly || binary}
            onChange={setText}
            maxHeight="50vh"
          />
        )}
        {showing === 'json' && parsed !== undefined && <JsonTree data={parsed} label="Value as JSON" />}
        {showing === 'hex' && <HexView bytes={bytes} label="Value as hex dump" />}
        {binary && (
          <Text size="xs" c="dimmed">
            The value is not UTF-8 text: it is shown with \xNN escapes or as hex dump and cannot be edited as text.
          </Text>
        )}
        {rawBytes && decodeAs !== null && <DecodedValue bytes={rawBytes} kind={decodeAs} />}
        {!props.fieldsFirst && props.fields}
        {props.error !== null && props.error !== undefined && (
          <Alert color="red" title="Not saved">
            {errorMessage(props.error)}
          </Alert>
        )}
        <Group justify="space-between">
          <Group>
            {props.onDelete && !props.readOnly && !confirmDelete && (
              <Button color="red" variant="subtle" onClick={() => setConfirmDelete(true)}>
                Delete
              </Button>
            )}
            {props.onDelete && confirmDelete && (
              <>
                <Text size="sm">Delete this element?</Text>
                <Button color="red" loading={props.pending} onClick={props.onDelete}>
                  Yes, delete
                </Button>
                <Button variant="default" onClick={() => setConfirmDelete(false)}>
                  No
                </Button>
              </>
            )}
          </Group>
          <Group>
            <Button variant="default" onClick={props.onClose}>
              {props.readOnly ? 'Close' : 'Cancel'}
            </Button>
            {!props.readOnly && (
              <Button
                loading={props.pending && !confirmDelete}
                disabled={
                  props.fieldsValid === false || (props.value === null && props.requireValue !== false && text === '')
                }
                onClick={() => props.onSave(binary ? null : text)}
              >
                {props.value === null ? 'Add' : 'Save'}
              </Button>
            )}
          </Group>
        </Group>
      </Stack>
    </Modal>
  );
}
