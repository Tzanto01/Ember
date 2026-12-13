import { describe, expect, test } from 'bun:test';
import { checkTarget, normalizeAllowOrigin } from './guard';

const allowed = new Set([normalizeAllowOrigin('http://127.0.0.1:5081'), normalizeAllowOrigin('https://staging-box.example/')]);

describe('checkTarget', () => {
  test('accepts exactly the listed origins', () => {
    expect(checkTarget('--base-url', 'http://127.0.0.1:5081', allowed)).toBe('http://127.0.0.1:5081');
    expect(checkTarget('--base-url', 'http://127.0.0.1:5081/', allowed)).toBe('http://127.0.0.1:5081');
    expect(checkTarget('--base-url', 'https://staging-box.example', allowed)).toBe('https://staging-box.example');
  });

  test.each([
    ['loopback on another port, such as a production API on the same host', 'http://127.0.0.1:5080'],
    ['loopback that is not listed', 'http://localhost:5081'],
    ['the listed host over the other scheme', 'http://staging-box.example'],
    ['the listed host on another port', 'https://staging-box.example:8443'],
    ['a longer name that contains the listed host', 'https://staging-box.example.evil.com'],
    ['a subdomain of the listed host', 'https://api.staging-box.example'],
    ['a name that resolves to loopback', 'http://127.0.0.1.nip.io:5081'],
  ])('refuses %s', (_, raw) => {
    expect(() => checkTarget('--base-url', raw, allowed)).toThrow(/not listed|refusing/);
  });

  test('refuses userinfo, also in front of a listed origin', () => {
    expect(() => checkTarget('--base-url', 'http://someone@127.0.0.1:5081', allowed)).toThrow(/user name or password/);
    expect(() => checkTarget('--base-url', 'http://127.0.0.1@evil.com', allowed)).toThrow();
  });

  test('refuses other schemes, paths and things that are not URLs', () => {
    expect(() => checkTarget('--base-url', 'ftp://127.0.0.1:5081', allowed)).toThrow(/http or https/);
    expect(() => checkTarget('--base-url', 'http://127.0.0.1:5081/api', allowed)).toThrow(/origin/);
    expect(() => checkTarget('--base-url', 'http://127.0.0.1:5081/?x=1', allowed)).toThrow(/origin/);
    expect(() => checkTarget('--base-url', 'http://evil.com\\@127.0.0.1:5081', allowed)).toThrow(/origin/);
    expect(() => checkTarget('--base-url', '127.0.0.1:5081', allowed)).toThrow();
  });
});

describe('normalizeAllowOrigin', () => {
  test.each([
    ['a bare host', 'staging-box.example'],
    ['a path', 'http://127.0.0.1:5081/api'],
    ['userinfo', 'http://someone@127.0.0.1:5081'],
    ['upper case, which the parsed origin lowers', 'http://LOCALHOST:5081'],
    ['a default port written out', 'http://127.0.0.1:80'],
    ['another scheme', 'ftp://127.0.0.1:21'],
    ['two trailing slashes', 'http://127.0.0.1:5081//'],
    ['an empty value', ''],
  ])('refuses %s', (_, value) => {
    expect(() => normalizeAllowOrigin(value)).toThrow();
  });
});
