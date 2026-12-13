/** Hosts the seed may always talk to; anything else must be named with `--allow-host` on the command line. */
const LOOPBACK = new Set(['127.0.0.1', '[::1]', 'localhost']);

/**
 * The form `new URL()` gives an allowed host, so the comparison with a parsed URL's `hostname` is exact: lower case, and an
 * IPv6 address in brackets. Throws for anything that is not a bare host (a port, a path, userinfo, spaces).
 */
export function normalizeAllowHost(value: string): string {
  const trimmed = value.trim().toLowerCase();
  const host = trimmed.includes(':') && !trimmed.startsWith('[') ? `[${trimmed}]` : trimmed;
  let parsed: URL;
  try {
    parsed = new URL(`http://${host}/`);
  } catch {
    throw new Error(`--allow-host ${JSON.stringify(value)} is not a host name.`);
  }
  if (host === '' || parsed.hostname !== host || parsed.port !== '' || parsed.username !== '' || parsed.password !== '') {
    throw new Error(`--allow-host ${JSON.stringify(value)} must be a bare host name, without scheme, port or path.`);
  }
  return host;
}

/**
 * The origin of `raw` when the seed may send requests there: http or https, no userinfo, no path, query or fragment, and a
 * host that is loopback or exactly one of `allowHosts` (already normalized by {@link normalizeAllowHost}). Throws otherwise.
 */
export function checkTarget(flag: string, raw: string, allowHosts: ReadonlySet<string>): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${flag} is not a URL.`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error(`${flag} must use http or https.`);
  if (url.username !== '' || url.password !== '') throw new Error(`${flag} must not carry a user name or password.`);
  if (url.pathname !== '/' || url.search !== '' || url.hash !== '') throw new Error(`${flag} must be an origin, without path or query.`);
  if (!LOOPBACK.has(url.hostname) && !allowHosts.has(url.hostname)) {
    throw new Error(`${flag} host ${url.hostname} is not loopback and not allowed with --allow-host; refusing to send anything.`);
  }
  return url.origin;
}
