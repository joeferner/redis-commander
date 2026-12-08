import { createTheme } from '@mantine/core';

// Mantine theme of the client. The color scheme follows the operating system (light or dark, see main.tsx);
// components take their colors from the theme, never fixed values, so both schemes work.
export const theme = createTheme({
  primaryColor: 'red',
  defaultRadius: 'sm',
  // monospace for keys, values and the CLI
  fontFamilyMonospace: 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
});
