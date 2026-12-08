import { useState } from 'react';

const STORAGE_KEY = 'redisCommander.cliHistory';
/** Command lines kept at most */
export const MAX_HISTORY = 200;

function load(storage: Storage | undefined): string[] {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function defaultStorage(): Storage | undefined {
  return typeof localStorage === 'undefined' ? undefined : localStorage;
}

/**
 * The command lines run in the CLI, oldest first, kept in the browser (localStorage) across reloads. Up and down walk
 * through them like a shell: `previous` and `next` take the line being typed and return the line to show.
 */
export function useCommandHistory(storage: Storage | undefined = defaultStorage()) {
  const [lines, setLines] = useState(() => load(storage));
  // the position while walking: lines.length is the line being typed
  const [position, setPosition] = useState<number | null>(null);
  const [draft, setDraft] = useState('');

  const add = (line: string) => {
    const next = lines.at(-1) === line ? lines : [...lines, line].slice(-MAX_HISTORY);
    setLines(next);
    setPosition(null);
    try {
      storage?.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // storage full or not allowed: the history stays for this page only
    }
  };

  const previous = (current: string): string | undefined => {
    const at = position ?? lines.length;
    if (at === 0) return undefined;
    if (position === null) setDraft(current);
    setPosition(at - 1);
    return lines[at - 1];
  };

  const next = (): string | undefined => {
    if (position === null) return undefined;
    if (position + 1 >= lines.length) {
      setPosition(null);
      return draft;
    }
    setPosition(position + 1);
    return lines[position + 1];
  };

  /** the user typed: walking starts again from the end */
  const reset = () => setPosition(null);

  return { lines, add, previous, next, reset };
}
