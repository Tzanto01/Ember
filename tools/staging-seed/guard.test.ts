import { describe, expect, test } from 'bun:test';
import { checkTarget, normalizeAllowHost } from './guard';

const none = new Set<string>();

describe('checkTarget', () => {
  test.each([
    ['http://127.0.0.1:5000', 'http://127.0.0.1:5000'],
    ['http://localhost:8025/', 'http://localhost:8025'],
    ['http://LOCALHOST:8025', 'http://localhost:8025'],
    ['https://[::1]:5001', 'https://[::1]:5001'],
  ])('accepts loopback %s', (raw, origin) => {
    expect(checkTarget('--base-url', raw, none)).toBe(origin);
  });

  test('accepts a host named with --allow-host, and only that exact host', () => {
    const allowed = new Set([normalizeAllowHost('staging-box.example')]);
    expect(checkTarget('--base-url', 'https://staging-box.example', allowed)).toBe('https://staging-box.example');
    expect(() => checkTarget('--base-url', 'https://api.staging-box.example', allowed)).toThrow(/not loopback/);
    expect(() => checkTarget('--base-url', 'https://staging-box.example.evil.com', allowed)).toThrow(/not loopback/);
    expect(() => checkTarget('--base-url', 'https://xstaging-box.example', allowed)).toThrow(/not loopback/);
  });

  test.each([
    'https://beta.example.com',
    'http://127.0.0.1.nip.io:5000',
    'http://evil.com.127.0.0.1.nip.io',
    'http://localhost.evil.com',
    'http://localhost.:5000',
    'http://127.0.0.2:5000',
    'http://evil.com\\@127.0.0.1',
  ])('refuses %s', (raw) => {
    expect(() => checkTarget('--base-url', raw, none)).toThrow();
  });

  test('refuses userinfo, also when the host part is loopback', () => {
    expect(() => checkTarget('--base-url', 'http://someone@127.0.0.1:5000', none)).toThrow(/user name or password/);
    expect(() => checkTarget('--base-url', 'http://127.0.0.1@evil.com', none)).toThrow();
  });

  test('refuses other schemes, paths and things that are not URLs', () => {
    expect(() => checkTarget('--base-url', 'ftp://127.0.0.1', none)).toThrow(/http or https/);
    expect(() => checkTarget('--base-url', 'file:///etc/hosts', none)).toThrow(/http or https/);
    expect(() => checkTarget('--base-url', 'http://127.0.0.1/api', none)).toThrow(/origin/);
    expect(() => checkTarget('--base-url', '127.0.0.1:5000', none)).toThrow();
  });
});

describe('normalizeAllowHost', () => {
  test('lower-cases and brackets IPv6 so it compares with URL.hostname', () => {
    expect(normalizeAllowHost('Staging-Box.Example')).toBe('staging-box.example');
    expect(normalizeAllowHost('fd7a:115c::1')).toBe('[fd7a:115c::1]');
  });

  test.each(['', 'https://staging-box.example', 'staging-box.example:8080', 'someone@staging-box.example', 'staging-box.example/x', 'a b'])(
    'refuses %p, which is not a bare host',
    (value) => {
      expect(() => normalizeAllowHost(value)).toThrow();
    },
  );
});
