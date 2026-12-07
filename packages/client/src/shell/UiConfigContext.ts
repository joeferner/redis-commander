import { createContext, useContext } from 'react';
import type { UiConfig } from '../api/api.gen';

export const UiConfigContext = createContext<UiConfig | null>(null);

/** The settings of the web UI from the server (config endpoint); available inside the Shell */
export function useUiConfig(): UiConfig {
  const config = useContext(UiConfigContext);
  if (!config) throw new Error('useUiConfig() needs the Shell above it');
  return config;
}

/** true in read-only mode (redis.readOnly): components hide or disable every action that changes data */
export function useReadOnly(): boolean {
  return useUiConfig().readOnly;
}
