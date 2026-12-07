import type { KeyName, KeyTreeNode, KeyTreePage } from '../api/api.gen';
import { displayName, joinName, nameBytes, nameId, nameOf, ROOT } from './keyNames';

/** What is loaded of a level of the tree (the keys of a prefix): its pages in order, undefined while loading */
export interface LevelState {
  pages: (KeyTreePage | undefined)[];
  /** the first error of its pages */
  error: unknown;
}

interface RowBase {
  /** unique in the tree, stable while the tree changes */
  id: string;
  /** 1 for the top level */
  level: number;
  /** id of the level the row belongs to (the prefix of its folder) */
  levelId: string;
}

export interface NodeRow extends RowBase {
  kind: 'folder' | 'key';
  /** the whole name of the key, or the prefix of the folder (ends with the folding char) */
  name: KeyName;
  label: string;
  node: KeyTreeNode;
  expanded: boolean;
  /** position in its level, from 1, and the size of the level (aria-posinset, aria-setsize) */
  position: number;
  size: number;
}

export interface StatusRow extends RowBase {
  kind: 'loading' | 'error' | 'more';
  error?: unknown;
  /** more: entries loaded and in the level */
  loaded?: number;
  total?: number;
}

export type TreeRow = NodeRow | StatusRow;

/** The id of the level of a prefix (the top level: the empty prefix) */
export function levelId(prefix: KeyName): string {
  return `f:${nameId(prefix)}`;
}

export const ROOT_LEVEL = levelId(ROOT);

/** The label of a node: its part of the name, without the folding char at the end of folders */
export function nodeLabel(node: KeyTreeNode, foldingChar: string): string {
  const part = { key: node.name, keyEncoding: node.nameEncoding };
  if (!node.folder || foldingChar === '') return displayName(part);
  const bytes = nameBytes(part);
  const fold = new TextEncoder().encode(foldingChar);
  const endsWithFold = fold.every((byte, index) => bytes[bytes.length - fold.length + index] === byte);
  return displayName(endsWithFold ? nameOf(bytes.slice(0, bytes.length - fold.length)) : part);
}

/**
 * The rows of the tree for the virtual list: the nodes of the top level and, below each expanded folder, the nodes
 * of its level; a row while a level or its next page loads, a row for an error and a row to load more.
 */
export function buildRows(
  levelOf: (id: string) => LevelState | undefined,
  expanded: ReadonlySet<string>,
  foldingChar: string,
): TreeRow[] {
  const rows: TreeRow[] = [];

  const addLevel = (prefix: KeyName, id: string, level: number) => {
    const state = levelOf(id);
    const pages = state?.pages ?? [undefined];
    const loadedPages = pages.filter((page): page is KeyTreePage => page !== undefined);
    const total = loadedPages.at(-1)?.total ?? 0;
    let position = 0;
    for (const page of loadedPages) {
      for (const node of page.nodes) {
        position++;
        const name = joinName(prefix, { key: node.name, keyEncoding: node.nameEncoding });
        const childLevel = levelId(name);
        const isExpanded = node.folder && expanded.has(childLevel);
        rows.push({
          kind: node.folder ? 'folder' : 'key',
          id: node.folder ? childLevel : `k:${nameId(name)}`,
          level,
          levelId: id,
          name,
          label: nodeLabel(node, foldingChar),
          node,
          expanded: isExpanded,
          position,
          size: total,
        });
        if (isExpanded) addLevel(name, childLevel, level + 1);
      }
    }
    if (state?.error) {
      rows.push({ kind: 'error', id: `${id}#error`, level, levelId: id, error: state.error });
    } else if (pages.includes(undefined)) {
      rows.push({ kind: 'loading', id: `${id}#loading`, level, levelId: id });
    } else if (position < total && loadedPages.at(-1)?.nodes.length) {
      rows.push({ kind: 'more', id: `${id}#more`, level, levelId: id, loaded: position, total });
    }
  };

  addLevel(ROOT, ROOT_LEVEL, 1);
  return rows;
}
