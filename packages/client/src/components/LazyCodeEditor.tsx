import { Center, Loader } from '@mantine/core';
import { lazy, Suspense } from 'react';
import type { CodeEditorProps } from './CodeEditor';

const CodeEditor = lazy(() => import('./CodeEditor'));

/** The CodeEditor, loaded when it is first shown */
export function LazyCodeEditor(props: CodeEditorProps) {
  return (
    <Suspense
      fallback={
        <Center mih={props.minHeight ?? '120px'}>
          <Loader size="sm" aria-label="Loading the editor" />
        </Center>
      }
    >
      <CodeEditor {...props} />
    </Suspense>
  );
}
