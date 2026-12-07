// Export and import of the data of a connection (formats: see services/importExport.ts)

import { z } from 'zod';
import { ConnectionId } from './connection.js';

/** the export formats */
export const ExportType = z.enum(['redis', 'dump-base64', 'json']).meta({
  id: 'ExportType',
  description:
    '"redis": one Redis command per line; "dump-base64": one RESTOREB64 line per key (DUMP as base64); ' +
    '"json": an object of key name to value (export only, keys of module types other than ReJSON left out)',
});

/** an export, in the query string: unnamed, covenix documents no parameters of a named @Query schema
 *  TODO: name it once fixed: https://github.com/joeferner/covenix/issues/64
 */
export const ExportQuery = z.object({
  connectionId: ConnectionId,
  type: ExportType.default('redis'),
  keyPrefix: z.string().default('').meta({ description: 'Export only the keys starting with this prefix' }),
});
export type ExportQuery = z.infer<typeof ExportQuery>;

/** an import: a file with Redis commands */
export const ImportRequest = z
  .object({
    connectionId: ConnectionId,
    file: z.file().meta({ description: 'The commands, as written by the export types "redis" and "dump-base64"' }),
    // form fields are strings
    clear: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true')
      .meta({ description: 'Delete all keys of the database before the import' }),
  })
  .meta({ id: 'ImportRequest' });
export type ImportRequest = z.infer<typeof ImportRequest>;

/** the result of an import */
export const ImportResult = z
  .object({
    imported: z.number().int().min(0).meta({ description: 'Number of commands run' }),
    failed: z.number().int().min(0).meta({ description: 'Number of commands that failed or were refused' }),
    errors: z.array(z.string()).meta({ description: 'Messages of the failed commands with their line, the first 100' }),
  })
  .meta({ id: 'ImportResult' });
export type ImportResult = z.infer<typeof ImportResult>;
