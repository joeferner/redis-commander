import { z } from 'zod';

/** types of values shown as JSON by default */
export const JsonViewType = z
  .enum(['string', 'list', 'hash', 'set', 'zset', 'stream'])
  .meta({ id: 'JsonViewType', description: 'Type of values that can be shown as JSON' });
export type JsonViewType = z.infer<typeof JsonViewType>;

/** the settings of the web UI (config keys ui.*, redis.readOnly, redis.defaultSentinelGroup, redis.flushOnImport) */
export const UiConfig = z
  .object({
    sidebarWidth: z.number().int().min(1).meta({ description: 'Width of the key tree in pixels (ui.sidebarWidth)' }),
    locked: z.boolean().meta({
      description: 'The CLI keeps its height: a command run in the collapsed CLI does not open it (ui.locked)',
    }),
    cliHeight: z.number().int().min(1).meta({ description: 'Height of the CLI in pixels (ui.cliHeight)' }),
    cliOpen: z.boolean().meta({ description: 'The CLI is open at start (ui.cliOpen)' }),
    foldingChar: z
      .string()
      .meta({ description: 'Default separator of the key names for the key tree (ui.foldingChar)' }),
    jsonViewAsDefault: z
      .array(JsonViewType)
      .meta({ description: 'Types of values shown as JSON by default (ui.jsonViewAsDefault)' }),
    binaryAsHex: z.boolean().meta({ description: 'Show binary values as hex dump (ui.binaryAsHex)' }),
    maxHashFieldSize: z.number().int().min(0).meta({
      description: 'Hash fields larger than this are not loaded with the hash, 0: no limit (ui.maxHashFieldSize)',
    }),
    readOnly: z.boolean().meta({ description: 'Read-only mode: data cannot be changed (redis.readOnly)' }),
    defaultSentinelGroup: z
      .string()
      .meta({ description: 'Default group (master) name of new sentinel connections (redis.defaultSentinelGroup)' }),
    flushOnImport: z.boolean().meta({
      description: 'The import deletes all keys of the database first by default (redis.flushOnImport)',
    }),
  })
  .meta({ id: 'UiConfig', description: 'Settings of the web UI' });
export type UiConfig = z.infer<typeof UiConfig>;
