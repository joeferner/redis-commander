// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { takeSsoToken } from './ssoToken';

describe('takeSsoToken', () => {
  it('takes the token out of the fragment of the url', () => {
    window.history.replaceState(null, '', '/rc/?x=1#sso_token=a.b%2Bc');
    expect(takeSsoToken()).toBe('a.b+c');
    expect(window.location.href).toMatch(/\/rc\/\?x=1$/);
    expect(takeSsoToken()).toBeUndefined();
  });

  it('leaves other fragments alone', () => {
    window.history.replaceState(null, '', '/#other');
    expect(takeSsoToken()).toBeUndefined();
    expect(window.location.hash).toBe('#other');
  });
});
