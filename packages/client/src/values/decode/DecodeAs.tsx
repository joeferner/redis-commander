import { Alert, Group, Paper, Select, Stack, Text } from '@mantine/core';
import { useEffect, useMemo, useState } from 'react';
import { LazyCodeEditor } from '../../components/LazyCodeEditor';
import { formatBytes } from '../format';
import { HexView } from '../HexView';
import { parseJsonDocument } from '../stringView';
import { decode, decodeLabel, decodeOptions, MAX_DECODED_BYTES, type DecodeKind, type Decoded } from './decode';

/** Decodings of decodings shown at most (e.g. base64, then gzip, then …) */
const MAX_DEPTH = 3;

export type DecodeResult =
  { status: 'pending' } | { status: 'error'; message: string } | ({ status: 'done' } & Decoded);

/** The bytes decoded as `kind` (null: not decoded); `bytes` must keep its identity between renders (useMemo) */
export function useDecoded(bytes: Uint8Array, kind: DecodeKind | null): DecodeResult {
  const [state, setState] = useState<{ bytes: Uint8Array; kind: DecodeKind; result: DecodeResult } | null>(null);
  useEffect(() => {
    if (kind === null) return;
    let cancelled = false;
    decode(bytes, kind).then(
      (decoded) => !cancelled && setState({ bytes, kind, result: { status: 'done', ...decoded } }),
      (error: unknown) =>
        !cancelled &&
        setState({ bytes, kind, result: { status: 'error', message: error instanceof Error ? error.message : '?' } }),
    );
    return () => {
      cancelled = true;
    };
  }, [bytes, kind]);
  return state && state.bytes === bytes && state.kind === kind ? state.result : { status: 'pending' };
}

/** The select of the format to decode a value as; empty: the value is not decoded */
export function DecodeSelect(props: {
  value: DecodeKind | null;
  onChange: (kind: DecodeKind | null) => void;
  label?: string;
}) {
  return (
    <Select
      size="xs"
      w={170}
      aria-label={props.label ?? 'Decode as'}
      placeholder="Decode as…"
      clearable
      allowDeselect
      data={decodeOptions()}
      value={props.value}
      onChange={(next) => props.onChange(next)}
    />
  );
}

const utf8 = new TextDecoder('utf-8', { fatal: true });

/** The text of the bytes if they are UTF-8, else undefined */
function utf8Text(bytes: Uint8Array): string | undefined {
  try {
    return utf8.decode(bytes);
  } catch {
    return undefined;
  }
}

/**
 * A value decoded as `kind`, read-only, below its raw value: as text if the result is UTF-8, else as hex dump. The
 * result can be decoded again (base64, then gzip).
 */
export function DecodedValue(props: { bytes: Uint8Array; kind: DecodeKind; depth?: number }) {
  const depth = props.depth ?? 1;
  const result = useDecoded(props.bytes, props.kind);
  const [next, setNext] = useState<DecodeKind | null>(null);
  const label = depth === 1 ? 'Decoded value' : `Decoded value ${depth}`;

  return (
    <Paper withBorder p="xs" role="region" aria-label={label}>
      <Stack gap="xs">
        {result.status === 'pending' && (
          <Text size="sm" c="dimmed">
            Decoding…
          </Text>
        )}
        {result.status === 'error' && (
          <Alert color="red" title={`Not decoded as ${decodeLabel(props.kind)}`}>
            {result.message}
          </Alert>
        )}
        {result.status === 'done' && <DecodedBytes {...result} label={label} kind={props.kind} />}
        {result.status === 'done' && depth < MAX_DEPTH && (
          <>
            <Group>
              <DecodeSelect value={next} onChange={setNext} label={`Decode the ${label.toLowerCase()} as`} />
            </Group>
            {next !== null && <DecodedValue bytes={result.bytes} kind={next} depth={depth + 1} />}
          </>
        )}
      </Stack>
    </Paper>
  );
}

function DecodedBytes(props: Decoded & { label: string; kind: DecodeKind }) {
  const text = useMemo(() => utf8Text(props.bytes), [props.bytes]);
  const json = useMemo(() => text !== undefined && parseJsonDocument(text) !== undefined, [text]);
  return (
    <>
      <Text size="sm" c="dimmed">
        {decodeLabel(props.kind)}: {formatBytes(props.bytes.length)}
        {text === undefined && ' · binary'}
      </Text>
      {props.truncated && (
        <Text size="xs" c="orange">
          The decoded value is larger: only its first {formatBytes(MAX_DECODED_BYTES)} are shown.
        </Text>
      )}
      {text === undefined ? (
        <HexView bytes={props.bytes} label={`${props.label} as hex dump`} />
      ) : (
        <LazyCodeEditor label={props.label} value={text} language={json ? 'json' : 'text'} readOnly maxHeight="40vh" />
      )}
    </>
  );
}
