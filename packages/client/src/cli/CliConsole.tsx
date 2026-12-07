import { Alert, Box, Button, Combobox, Group, Text, TextInput, useCombobox } from '@mantine/core';
import { keepPreviousData, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { Connection } from '../api/api.gen';
import { useCliExecCommand, useKeysSearchKeys, useServerListCommands } from '../api/api.hooks.gen';
import { errorMessage } from '../api/errors';
import { connectionName } from '../connections/connectionName';
import { invalidateConnection } from '../keys/keyTreeQueries';
import classes from './CliConsole.module.css';
import {
  commandName,
  completeKey,
  entryName,
  formatReply,
  keyArgument,
  keyPrefixPattern,
  riskOf,
  suggestions,
  syntaxOf,
} from './cli';
import { useCommandHistory } from './useCommandHistory';

interface Entry {
  id: number;
  /** the connection the command ran on */
  prompt: string;
  command: string;
  /** the reply as redis-cli prints it; undefined while it runs */
  output?: string;
  error?: boolean;
}

/** Entries kept in the output at most */
const MAX_ENTRIES = 500;
/** Key names suggested at most */
const MAX_KEY_SUGGESTIONS = 20;

/**
 * The CLI: runs command lines on the selected connection like redis-cli and prints the replies. Up and down walk
 * through the history, the command names complete while the first words are typed and key names where the syntax of
 * the command has a key (tab completes), and the syntax of the command shows below the line. Commands that change or block the connection all users share ask first. The key
 * tree and the key details reload after each command.
 */
export function CliConsole(props: { connection: Connection; active: boolean }) {
  const { connection } = props;
  const queryClient = useQueryClient();
  const commandList = useServerListCommands(undefined, { staleTime: Infinity });
  const commands = useMemo(() => [...new Set(commandList.data ?? [])], [commandList.data]);
  const history = useCommandHistory();
  const exec = useCliExecCommand();
  const [line, setLine] = useState('');
  const [entries, setEntries] = useState<Entry[]>([]);
  const [confirm, setConfirm] = useState<{ line: string; reason: string } | null>(null);
  const nextId = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const outputRef = useRef<HTMLDivElement>(null);
  const combobox = useCombobox({ onDropdownClose: () => combobox.resetSelectedOption() });
  // a key name being typed: the keys starting with it (SCAN MATCH), text names only
  const keyPartial = keyArgument(commands, line);
  const keySearch = useKeysSearchKeys(
    { query: { connectionId: connection.id, pattern: keyPrefixPattern(keyPartial ?? ''), limit: MAX_KEY_SUGGESTIONS } },
    { enabled: keyPartial !== undefined, staleTime: 5000, placeholderData: keepPreviousData },
  );
  const keyOptions = useMemo(
    () =>
      keyPartial === undefined
        ? []
        : (keySearch.data?.keys ?? [])
            .filter((name) => name.keyEncoding === 'utf8' && name.key.startsWith(keyPartial))
            .map((name) => name.key)
            .sort(),
    [keyPartial, keySearch.data],
  );
  const options = keyPartial === undefined ? suggestions(commands, line) : keyOptions;
  const syntax = syntaxOf(commands, line);
  const prompt = connectionName(connection);

  useEffect(() => {
    if (props.active) inputRef.current?.focus();
  }, [props.active]);
  useEffect(() => {
    const output = outputRef.current;
    if (output) output.scrollTop = output.scrollHeight;
  }, [entries]);

  const update = (id: number, changes: Partial<Entry>) =>
    setEntries((current) => current.map((entry) => (entry.id === id ? { ...entry, ...changes } : entry)));

  const execute = async (command: string) => {
    const id = nextId.current++;
    setEntries((current) => [...current, { id, prompt, command }].slice(-MAX_ENTRIES));
    if (commandName(command) === 'REFRESH') {
      // a command of the CLI of the old UI: reloads the key tree
      await invalidateConnection(queryClient, connection.id);
      update(id, { output: 'OK' });
      return;
    }
    try {
      const reply = await exec.mutateAsync({ body: { connectionId: connection.id, command } });
      update(id, { output: formatReply(reply), error: reply.type === 'error' });
    } catch (error) {
      update(id, { output: errorMessage(error), error: true });
    }
    await invalidateConnection(queryClient, connection.id);
  };

  const run = () => {
    const command = line.trim();
    if (command === '') return;
    history.add(command);
    setLine('');
    combobox.closeDropdown();
    const reason = riskOf(command);
    if (reason) setConfirm({ line: command, reason });
    else void execute(command);
  };

  const complete = (option: string) => {
    setLine(keyPartial === undefined ? `${entryName(option)} ` : completeKey(line, option));
    combobox.closeDropdown();
    inputRef.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const choosing = combobox.dropdownOpened && options.length > 0;
    if (choosing && combobox.getSelectedOptionIndex() !== -1 && ['Enter', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
      return; // the list of suggestions handles them
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      run();
    } else if (event.key === 'ArrowUp' && !choosing) {
      event.preventDefault();
      const previous = history.previous(line);
      if (previous !== undefined) setLine(previous);
    } else if (event.key === 'ArrowDown' && !choosing) {
      event.preventDefault();
      const next = history.next();
      if (next !== undefined) setLine(next);
    } else if (event.key === 'Tab' && options.length > 0) {
      event.preventDefault();
      if (keyPartial === undefined) {
        setLine(`${commonPrefix(options.map(entryName))}${options.length === 1 ? ' ' : ''}`);
      } else if (options.length === 1) {
        setLine(completeKey(line, options[0] ?? ''));
      } else {
        setLine(line.replace(/\S+$/, commonPrefix(options)));
      }
      combobox.openDropdown();
    } else if (event.key === 'Escape') {
      if (combobox.dropdownOpened) combobox.closeDropdown();
      else setLine('');
    } else if (event.key === 'l' && event.ctrlKey) {
      event.preventDefault();
      setEntries([]);
    }
  };

  return (
    <Box className={classes.root}>
      <div ref={outputRef} className={classes.output} role="log" aria-label="CLI output">
        {entries.length === 0 && (
          <Text size="sm" c="dimmed">
            Commands run on the selected connection, like redis-cli. Up and down: history, tab: complete, ctrl+L: clear.
          </Text>
        )}
        {entries.map((entry) => (
          <div key={entry.id} className={classes.entry}>
            <div className={classes.command}>
              <span className={classes.prompt}>{entry.prompt}&gt; </span>
              {entry.command}
            </div>
            {entry.output === undefined ? (
              <div className={classes.pending}>…</div>
            ) : (
              <div className={entry.error ? classes.error : undefined}>{entry.output}</div>
            )}
          </div>
        ))}
      </div>
      {confirm && (
        <Alert color="orange" p="xs" className={classes.confirm}>
          <Group justify="space-between" wrap="nowrap">
            <Text size="sm">
              <b>{commandName(confirm.line)}</b> {confirm.reason}. Run it?
            </Text>
            <Group gap="xs" wrap="nowrap">
              <Button
                size="compact-sm"
                color="orange"
                onClick={() => {
                  setConfirm(null);
                  void execute(confirm.line);
                  inputRef.current?.focus();
                }}
              >
                Run
              </Button>
              <Button
                size="compact-sm"
                variant="default"
                onClick={() => {
                  setConfirm(null);
                  inputRef.current?.focus();
                }}
              >
                Cancel
              </Button>
            </Group>
          </Group>
        </Alert>
      )}
      <Combobox store={combobox} onOptionSubmit={complete} position="top-start">
        <Combobox.Target>
          <TextInput
            ref={inputRef}
            className={classes.input}
            aria-label="Command"
            placeholder={`${prompt}> command`}
            leftSection={<span className={classes.prompt}>&gt;</span>}
            autoComplete="off"
            spellCheck={false}
            value={line}
            disabled={confirm !== null}
            onChange={(event) => {
              setLine(event.currentTarget.value);
              history.reset();
              combobox.openDropdown();
              combobox.updateSelectedOptionIndex();
            }}
            onBlur={() => combobox.closeDropdown()}
            onKeyDown={onKeyDown}
          />
        </Combobox.Target>
        <Combobox.Dropdown hidden={options.length === 0}>
          <Combobox.Options aria-label={keyPartial === undefined ? 'Commands' : 'Keys'}>
            {options.map((option) => (
              <Combobox.Option value={option} key={option} className={classes.option}>
                {option}
              </Combobox.Option>
            ))}
          </Combobox.Options>
        </Combobox.Dropdown>
      </Combobox>
      <Text size="xs" c="dimmed" className={classes.syntax} aria-live="polite">
        {syntax ?? ' '}
      </Text>
    </Box>
  );
}

function commonPrefix(words: string[]): string {
  let prefix = words[0] ?? '';
  for (const word of words) {
    while (!word.startsWith(prefix)) prefix = prefix.slice(0, -1);
  }
  return prefix;
}
