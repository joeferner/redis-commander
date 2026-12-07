import { json } from '@codemirror/lang-json';
import { EditorView } from '@codemirror/view';
import { useComputedColorScheme } from '@mantine/core';
import CodeMirror from '@uiw/react-codemirror';
import { useMemo } from 'react';

export interface CodeEditorProps {
  value: string;
  onChange?: (value: string) => void;
  /** json: highlighting and folding of JSON */
  language?: 'json' | 'text';
  readOnly?: boolean;
  /** name of the editor for screen readers */
  label: string;
  minHeight?: string;
  maxHeight?: string;
}

/**
 * The text editor of the app (CodeMirror 6): renders only the visible lines, so large values stay fast. Loaded on
 * demand: import it with React.lazy, it is a large part of the bundle.
 */
export default function CodeEditor(props: CodeEditorProps) {
  const scheme = useComputedColorScheme('light');
  const { label, language } = props;
  const extensions = useMemo(
    () => [
      EditorView.lineWrapping,
      EditorView.contentAttributes.of({ 'aria-label': label }),
      ...(language === 'json' ? [json()] : []),
    ],
    [label, language],
  );

  return (
    <CodeMirror
      value={props.value}
      {...(props.onChange && { onChange: props.onChange })}
      editable={!props.readOnly}
      readOnly={props.readOnly ?? false}
      theme={scheme}
      extensions={extensions}
      minHeight={props.minHeight ?? '120px'}
      maxHeight={props.maxHeight ?? '60vh'}
      basicSetup={{ highlightActiveLine: !props.readOnly, highlightActiveLineGutter: !props.readOnly }}
    />
  );
}
