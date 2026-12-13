/** Parses an http or https URL without userinfo; throws naming `flag` otherwise. */
function parseHttp(flag: string, raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${flag} ${JSON.stringify(raw)} is not a URL.`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error(`${flag} must use http or https.`);
  if (url.username !== '' || url.password !== '') throw new Error(`${flag} must not carry a user name or password.`);
  return url;
}

/**
 * The origin `--allow-origin` names, exactly as written: `scheme://host[:port]`, at most a trailing slash. Throws when the parsed
 * origin differs from the input (a path, userinfo, upper case, a default port written out), so what is allowed is what was typed.
 */
export function normalizeAllowOrigin(value: string): string {
  const trimmed = value.endsWith('/') ? value.slice(0, -1) : value;
  const url = parseHttp('--allow-origin', trimmed);
  if (url.origin !== trimmed) {
    throw new Error(`--allow-origin ${JSON.stringify(value)} must be exactly scheme://host:port, as in ${url.origin}.`);
  }
  return url.origin;
}

/**
 * The origin of `raw` when the seed may send requests there: http or https, no userinfo, no path, query or fragment, and an
 * origin that is exactly one of `allowOrigins`. Loopback gets no exception: another server on the same host listens there too.
 */
export function checkTarget(flag: string, raw: string, allowOrigins: ReadonlySet<string>): string {
  const url = parseHttp(flag, raw);
  if (url.pathname !== '/' || url.search !== '' || url.hash !== '') throw new Error(`${flag} must be an origin, without path or query.`);
  if (!allowOrigins.has(url.origin)) {
    throw new Error(`${flag} origin ${url.origin} is not listed with --allow-origin; refusing to send anything.`);
  }
  return url.origin;
}
