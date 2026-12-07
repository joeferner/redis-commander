# HowTo to add support for new Redis data types

This document gives a short overview of the steps needed to show, add and edit a new Redis data type, e.g. one of a
Redis module. The ReJSON support (type `ReJSON-RL`) is a complete example of each step.

Adding support for a new type is easiest if the Redis command `TYPE` returns a unique string for it, not one of the
types already supported. For types Redis does not tell apart (e.g. binary data has the type "string") the server must
tell them apart some other way.

This guide assumes Redis returns a new unique type.

### Server: the API v3

The server reads and writes values through services (`packages/server/lib/services/`) and offers them in the API v3
(`packages/server/lib/api/`), built with [covenix](https://github.com/joeferner/covenix).

1. Add a service with the Redis commands of the type, e.g. `lib/services/rejson.ts`.
2. Add the schemas of its requests and responses to `lib/api/schemas/` (`values.ts`, `valueRequests.ts`). Key names and
   values that may be binary travel base64 encoded with an encoding field, see `lib/api/schemas/encoding.ts`.
3. Add a controller to `lib/api/controllers/` (e.g. `rejson.ts`) and register it in `lib/api/index.ts`. Write requests
   check the read-only mode (`@ReadOnlyMode()`).
4. To create keys of the type with "Add key", add its initial value to `NewKeyValue` in `lib/api/schemas/values.ts` and
   to its conversion in `lib/api/controllers/keys.ts` and the creation in `lib/services/keys.ts`.
5. To export the type as Redis commands, add it to `lib/services/importExport.ts`; without that, keys of the type are
   exported as `RESTOREB64` (type "Redis commands with DUMP") only.
6. Add API tests to `packages/server/test/` (e.g. `testApiV3StringJson.js`).
7. Run `npm run generate:client`: it writes the typed client and the TanStack Query hooks of the web client
   (`packages/client/src/api/*.gen.ts`). CI fails if they are out of date.

### Web client

The web client (`packages/client`, React with Mantine) uses only the generated hooks, no hand-written requests.

1. Add a view of the value to `packages/client/src/values/` (e.g. `ReJsonValueView.tsx`); collections that are read in
   parts use the components of `values/collection/` (`ElementList`, `ElementDialog`).
2. Show it in `values/KeyDetails.tsx`: add a `case` for the type.
3. To create keys of the type, add it to `KEY_TYPES` and `toNewKeyValue()` in `keys/actions/newKey.ts`.
4. Add tests next to the view (Vitest with Testing Library, `*.test.tsx`), and an e2e test in `e2e/` if the type is
   available in the Redis of the tests.
