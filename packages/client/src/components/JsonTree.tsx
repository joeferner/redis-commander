import { useComputedColorScheme } from '@mantine/core';
import { allExpanded, darkStyles, defaultStyles, JsonView } from 'react-json-view-lite';
import 'react-json-view-lite/dist/index.css';
import classes from './JsonTree.module.css';

/** A JSON object or array as an expanded tree, in the colors (light, dark) and font of the app */
export function JsonTree({ data, label }: { data: object; label: string }) {
  const scheme = useComputedColorScheme('light');
  return (
    <JsonView
      data={data}
      shouldExpandNode={allExpanded}
      aria-label={label}
      style={{ ...(scheme === 'dark' ? darkStyles : defaultStyles), container: classes.json ?? '' }}
    />
  );
}
