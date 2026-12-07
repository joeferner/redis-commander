import { describe, expect, it } from 'vitest';
import { previewText, SCORE_PATTERN } from './preview';

describe('previewText', () => {
  it('shows one line of text, cut after 200 characters', () => {
    expect(previewText('a\nb\r\nc\td', 'utf8')).toBe('a⏎b⏎c⇥d');
    expect(previewText('x'.repeat(250), 'utf8')).toBe(`${'x'.repeat(200)}…`);
  });

  it('shows binary values with escapes', () => {
    expect(previewText(btoa('A\xff'), 'base64')).toBe('A\\xff');
    expect(previewText(btoa('\xff'.repeat(201)), 'base64')).toBe(`${'\\xff'.repeat(200)}…`);
  });
});

describe('SCORE_PATTERN', () => {
  it('accepts the scores of Redis', () => {
    expect(['1', '-2.5', '+3', '.5', '1e10', '2.5E-3', 'inf', '-inf', '+inf'].every((s) => SCORE_PATTERN.test(s))).toBe(
      true,
    );
    expect(['', 'abc', '1,5', 'nan', '1e'].some((s) => SCORE_PATTERN.test(s))).toBe(false);
  });
});
