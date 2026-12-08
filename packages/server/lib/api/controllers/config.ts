// The settings of the web UI. Replaces GET /config and the settings rendered into the index page (read-only mode,
// default sentinel group); the auth settings are in GET /auth/status.

import config from 'config';
import { Get, Returns, Route, Summary, Tags } from 'covenix';
import { JsonViewType, UiConfig } from '../schemas/index.js';
import { Authenticated } from '../security.js';

/** the types of ui.jsonViewAsDefault: "none", "all" or a comma separated list of types */
/** a setting that should be a string, '' if it is not */
function stringSetting(key: string): string {
  const value = config.get<unknown>(key);
  return typeof value === 'string' ? value : '';
}

export function jsonViewTypes(setting: string): JsonViewType[] {
  const items = setting.split(',').map((item) => item.trim().toLowerCase());
  if (items.includes('all')) return [...JsonViewType.options];
  return JsonViewType.options.filter((type) => items.includes(type));
}

// method names are the operationIds, unique in the API
@Route('config')
@Tags('config')
@Authenticated()
export class ConfigController {
  @Get('')
  @Summary('Settings of the web UI')
  @Returns(200, UiConfig)
  getUiConfig(): UiConfig {
    return {
      sidebarWidth: config.get<number>('ui.sidebarWidth'),
      locked: config.get<boolean>('ui.locked'),
      cliHeight: config.get<number>('ui.cliHeight'),
      cliOpen: config.get<boolean>('ui.cliOpen'),
      foldingChar: config.get<string>('ui.foldingChar'),
      jsonViewAsDefault: jsonViewTypes(stringSetting('ui.jsonViewAsDefault')),
      binaryAsHex: config.get<boolean>('ui.binaryAsHex'),
      maxHashFieldSize: config.get<number>('ui.maxHashFieldSize'),
      readOnly: config.get<boolean>('redis.readOnly'),
      defaultSentinelGroup: config.get<string>('redis.defaultSentinelGroup'),
      flushOnImport: config.get<boolean>('redis.flushOnImport'),
    };
  }
}
