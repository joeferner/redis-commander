import type { UiConfig } from '../api/api.gen';

/** Settings of the web UI for tests: the defaults of the server */
export const TEST_UI_CONFIG: UiConfig = {
  sidebarWidth: 250,
  locked: false,
  cliHeight: 320,
  cliOpen: false,
  foldingChar: ':',
  jsonViewAsDefault: [],
  binaryAsHex: true,
  maxHashFieldSize: 0,
  readOnly: false,
  defaultSentinelGroup: 'mymaster',
  flushOnImport: false,
};
