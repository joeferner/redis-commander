// Export of the data of a connection as a file download and import of a file of Redis commands. Replaces
// GET /tools/export and POST /tools/import (formats: see services/importExport.ts).

import {
  Body,
  BodyParam,
  Description,
  File,
  FileResponse,
  Get,
  Post,
  Query,
  QueryParam,
  Returns,
  ReturnsFile,
  ReturnsProblem,
  Route,
  Summary,
  Tags,
} from 'covenix';
import { Readable } from 'node:stream';
import type { ConnectionWrapper } from '../../connections.js';
import * as importExport from '../../services/importExport.js';
import { RedisConnections } from '../params.js';
import { connectionById, redisCommand } from '../redis.js';
import { ExportQuery, ImportRequest, ImportResult } from '../schemas/index.js';
import { Authenticated, Downloadable, Writes } from '../security.js';

// method names are the operationIds, unique in the API
@Route('')
@Tags('import-export')
export class ImportExportController {
  @Get('export')
  @Summary('Export the keys of a connection as a file')
  @Description(
    'A download: with http auth a browser sends the single use token (queryToken) in the query parameter "token", ' +
      'other clients may send the session token in the header. Keys are read with SCAN, keys changed meanwhile may ' +
      'be missing or in the state of another time.',
  )
  @Downloadable()
  @Query(ExportQuery)
  @ReturnsFile(200, { contentType: 'application/octet-stream', description: 'The export' })
  @ReturnsProblem(404, { description: 'No connection with this id' })
  @ReturnsProblem(422, { description: 'Redis refused a command of the export' })
  async exportKeys(
    @QueryParam() query: ExportQuery,
    @RedisConnections() connections: ConnectionWrapper,
  ): Promise<FileResponse> {
    const redis = connectionById(connections, query.connectionId);
    const chunks = importExport.exportData(redis, { type: query.type, keyPrefix: query.keyPrefix });
    // the first chunk before the response: an error up to here is a Problem Details response, not a broken download
    const first = await redisCommand(chunks.next());
    async function* all(): AsyncGenerator<string> {
      if (first.done) return;
      yield first.value;
      yield* chunks;
    }
    const json = query.type === 'json';
    return new FileResponse(Readable.from(all()), {
      contentType: json ? 'application/json' : 'text/plain; charset=utf-8',
      filename: `db.${Date.now()}.${json ? 'json' : 'redis'}`,
    });
  }

  @Post('import')
  @Summary('Import a file of Redis commands')
  @Description(
    'Runs the commands of a file as written by the export types "redis" and "dump-base64", only commands writing ' +
      'data are allowed. A failed command is counted and reported, the others still run. The file may have at most ' +
      'server.clientMaxBodySize bytes.',
  )
  @Authenticated()
  @Writes()
  @Body(ImportRequest)
  @Returns(200, ImportResult)
  @ReturnsProblem(404, { description: 'No connection with this id' })
  @ReturnsProblem(413, { description: 'The file is larger than server.clientMaxBodySize' })
  @ReturnsProblem(422, { description: 'Invalid request, e.g. no file' })
  async importKeys(
    @BodyParam() body: ImportRequest,
    @File('file') file: globalThis.File,
    @RedisConnections() connections: ConnectionWrapper,
  ): Promise<ImportResult> {
    const redis = connectionById(connections, body.connectionId);
    const report = await redisCommand(importExport.importData(redis, await file.text(), { clear: body.clear }));
    return { imported: report.inserted, failed: report.errors, errors: report.errorMsgs };
  }
}
