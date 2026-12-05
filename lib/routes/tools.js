/**
 * Tools as export, import, flush ...
 *
 * @author Dmitriy Yurchenko <feedback@evildev.ru>
 */

'use strict';

module.exports = function () {
  const config = require('config');
  const express = require('express');
  const router = express.Router();
  const { once } = require('events');
  const redisDump = require('../redisDump');
  const middlewares = require('../express/middlewares');

  let _findConnection = function (req, res, next) {
    let connectionId = req.query.connection || req.body.connection;
    if (!connectionId) return res.status(422).end('ConnectionId missing');
    middlewares.findConnection(req, res, next, connectionId);
  };

  /** wait until the response can take more data or is closed */
  async function waitForDrain(res) {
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
  router.get('/export', _findConnection, async function (req, res) {
    const exportType = req.query.type || 'redis';
    if (!redisDump.EXPORT_TYPES.includes(exportType)) {
      return res.status(400).end(`Unknown export type "${exportType}"`);
    }
    const chunks = redisDump.exportData(res.locals.connection, {
      type: exportType,
      keyPrefix: typeof req.query.keyPrefix === 'string' ? req.query.keyPrefix : '',
    });
    const writeHeaders = () => {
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
      if (res.headersSent) res.destroy(e);
      else res.status(500).end('Error on export: ' + e.message);
    }
  });

  /**
   * Import redis commands (as written by the export types redis and dump-base64).
   */
  router.post('/import', middlewares.checkReadOnlyMode, _findConnection, async function (req, res) {
    if (typeof req.body.data !== 'string') {
      return res.status(400).json({ inserted: 0, errors: 1, errorMsgs: ['Missing "data"'], status: 'FAIL' });
    }
    try {
      const report = await redisDump.importData(res.locals.connection, req.body.data, {
        clear: [true, '1', 'true', 'on'].includes(req.body.clear),
      });
      res.json({ ...report, status: report.errors ? 'FAIL' : 'OK' });
    } catch (e) {
      console.error('Could not import redis data!', e);
      res.status(500).json({ inserted: 0, errors: 1, errorMsgs: [e.message], status: 'FAIL' });
    }
  });

  /**
   * Export form.
   *
   * connections - list of all redis connections for drop-down
   */
  router.get('/forms/export', function (req, res) {
    res.render('tools/exportData.ejs', {
      connections: req.app.locals.redisConnections.convertConnectionsInfoForUI(),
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
      connections: req.app.locals.redisConnections.convertConnectionsInfoForUI(),
      flushOnImport: config.get('redis.flushOnImport') ? 'checked' : '',
      layout: false,
    });
  });

  return router;
};
