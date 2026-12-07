/**
 * Tools as export, import, flush ...
 *
 * @author Dmitriy Yurchenko <feedback@evildev.ru>
 */

import config from 'config';
import express, { type NextFunction, type Request, type RequestHandler, type Response, type Router } from 'express';
import { once } from 'events';
import * as importExport from '../services/importExport.js';
import * as middlewares from '../express/middlewares.js';
import { errorMessage } from '../util.js';

/** @param deprecation middleware marking the export and import as deprecated (replaced by the API v3) */
export default function (deprecation: RequestHandler): Router {
  const router = express.Router();

  const _findConnection = function (req: Request, res: Response, next: NextFunction): void {
    const connectionId: unknown = req.query['connection'] || middlewares.bodyOf(req)['connection'];
    if (!connectionId) {
      res.status(422).end('ConnectionId missing');
      return;
    }
    // an id that is no string matches no connection
    middlewares.findConnection(req, res, next, typeof connectionId === 'string' ? connectionId : '');
  };

  /** wait until the response can take more data or is closed */
  async function waitForDrain(res: Response): Promise<void> {
    const ac = new AbortController();
    try {
      await Promise.race([once(res, 'drain', { signal: ac.signal }), once(res, 'close', { signal: ac.signal })]);
    } finally {
      ac.abort();
    }
  }

  /**
   * Export the keys of a database, optional only keys starting with keyPrefix.
   * Types: redis (commands), dump-base64 (RESTOREB64 commands), json
   */
  async function exportData(req: Request, res: Response): Promise<void> {
    const exportType: unknown = req.query['type'] || 'redis';
    if (typeof exportType !== 'string' || !importExport.EXPORT_TYPES.includes(exportType)) {
      res.status(400).end(`Unknown export type "${String(exportType)}"`);
      return;
    }
    const chunks = importExport.exportData(middlewares.connectionLocals(res).connection, {
      type: exportType,
      keyPrefix: middlewares.queryString(req, 'keyPrefix') ?? '',
    });
    const writeHeaders = (): void => {
      const extension = exportType === 'json' ? 'json' : 'redis';
      res.setHeader('Content-disposition', `attachment; filename=db.${Date.now()}.${extension}`);
      res.setHeader('Content-Type', 'application/octet-stream');
    };

    try {
      for await (const chunk of chunks) {
        if (!res.headersSent) writeHeaders();
        if (!res.write(chunk)) await waitForDrain(res);
        if (res.destroyed) return;
      }
      if (!res.headersSent) writeHeaders();
      res.end();
    } catch (e) {
      console.error('Could not export redis data!', e);
      if (res.headersSent) res.destroy(e instanceof Error ? e : new Error(String(e)));
      else res.status(500).end('Error on export: ' + errorMessage(e));
    }
  }

  /**
   * Import redis commands (as written by the export types redis and dump-base64).
   */
  async function importData(req: Request, res: Response): Promise<void> {
    const body = middlewares.bodyOf(req);
    if (typeof body['data'] !== 'string') {
      res.status(400).json({ inserted: 0, errors: 1, errorMsgs: ['Missing "data"'], status: 'FAIL' });
      return;
    }
    try {
      const report = await importExport.importData(middlewares.connectionLocals(res).connection, body['data'], {
        clear: [true, '1', 'true', 'on'].includes(body['clear'] as boolean | string),
      });
      res.json({ ...report, status: report.errors ? 'FAIL' : 'OK' });
    } catch (e) {
      console.error('Could not import redis data!', e);
      res.status(500).json({ inserted: 0, errors: 1, errorMsgs: [errorMessage(e)], status: 'FAIL' });
    }
  }

  router.get('/export', deprecation, _findConnection, exportData);
  router.post('/import', deprecation, middlewares.checkReadOnlyMode, _findConnection, importData);

  /**
   * Export form.
   *
   * connections - list of all redis connections for drop-down
   */
  router.get('/forms/export', function (req, res) {
    res.render('tools/exportData.ejs', {
      connections: middlewares.appLocals(req.app).redisConnections.convertConnectionsInfoForUI(),
      layout: false,
    });
  });

  /**
   * Import form.
   *
   * connections - list of all redis connections for drop-down
   * flushOnImport - default state of checkbox flushdb (either checked or nothing (=unchecked))
   */
  router.get('/forms/import', middlewares.checkReadOnlyMode, function (req, res) {
    res.render('tools/importData.ejs', {
      connections: middlewares.appLocals(req.app).redisConnections.convertConnectionsInfoForUI(),
      flushOnImport: config.get<boolean>('redis.flushOnImport') ? 'checked' : '',
      layout: false,
    });
  });

  return router;
}
