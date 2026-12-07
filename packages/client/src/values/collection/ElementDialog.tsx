import { Alert, Button, Group, Modal, Stack, Text } from '@mantine/core';
import { useState, type ReactNode } from 'react';
import type { Encoding } from '../../api/api.gen';
import { escapeBytes, toBytes } from '../../api/bytes';
import { errorMessage } from '../../api/errors';
import { LazyCodeEditor } from '../../components/LazyCodeEditor';
import { parseJsonDocument } from '../stringView';

export interface ElementValue {
  text: string;
  encoding: Encoding;
}

/**
 * Shows, adds or changes an element of a list, set or sorted set: its value in the editor, other fields (score,
 * position) as `fields`. A binary value (not UTF-8) is shown with \xNN escapes and not edited: Save then sends null
 * as the value, so the other fields can still change. Delete asks first.
 */
export function ElementDialog(props: {
  title: string;
  /** the element, or null for a new one */
  value: ElementValue | null;
  readOnly: boolean;
  fields?: ReactNode;
  /** false while the other fields are not valid */
  fieldsValid?: boolean;
  onSave: (text: string | null) => void;
  onDelete?: () => void;
  pending: boolean;
  error: unknown;
  onClose: () => void;
}) {
  const binary = props.value?.encoding === 'base64';
  const [text, setText] = useState(props.value && !binary ? props.value.text : '');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const shown = binary && props.value ? escapeBytes(toBytes(props.value.text, 'base64')) : text;

  return (
    <Modal opened onClose={props.onClose} title={props.title} size="xl">
      <Stack>
        <LazyCodeEditor
          label="Value"
          value={shown}
          language={parseJsonDocument(shown) === undefined ? 'text' : 'json'}
          readOnly={props.readOnly || binary}
          onChange={setText}
          maxHeight="50vh"
        />
        {binary && (
          <Text size="xs" c="dimmed">
            The value is not UTF-8 text: it is shown with \xNN escapes and cannot be edited as text.
          </Text>
        )}
        {props.fields}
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
                disabled={props.fieldsValid === false || (props.value === null && text === '')}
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
