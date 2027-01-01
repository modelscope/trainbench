// Copyright (c) ModelScope Contributors. All rights reserved.

/** fetch base URL for the api layer. '' in the browser (relative, same-origin); in node (headless runner in the vite middleware reusing the agent layer) it is loopback + port, so tool execution self-calls over HTTP on the exact same surface as the browser. The port is injected at startup by vite.config.ts into globalThis.__TRAINBENCH_PORT__, falling back to 5180 before injection. */
/** Header carrying the session token. Browsers refuse a header value with characters outside Latin-1 (fetch throws before the request leaves), so such a token is not sent at all: the server then answers 'no credential' instead. */
export function sessionKeyHeader(token?: string | null): Record<string, string> {
  const value = (token ?? '').trim();
  return value && /^[\x21-\x7e]+$/.test(value) ? { 'x-swift-api-key': value } : {};
}

export function apiBase(): string {
  if (typeof window !== 'undefined') return '';
  const port = (globalThis as { __TRAINBENCH_PORT__?: number }).__TRAINBENCH_PORT__ ?? 5180;
  return `http://127.0.0.1:${port}`;
}

/* Session token of the current browser tab, registered by the settings provider. Endpoints that act on behalf of the visitor (research, training, eval) send it so the server can attribute the call to that visitor. Server-side tool calls leave it empty: the vite fetch wrapper attaches the token of the running turn instead. */
let sessionToken = '';
export function setSessionToken(token: string | null | undefined): void {
  sessionToken = (token ?? '').trim();
}

/** fetch with the session token header attached (same ASCII whitelist as sessionKeyHeader) */
export function apiFetch(input: string, init?: RequestInit): Promise<Response> {
  const key = sessionKeyHeader(sessionToken)['x-swift-api-key'];
  if (!key) return fetch(input, init);
  const headers = new Headers(init?.headers ?? {});
  if (!headers.has('x-swift-api-key')) headers.set('x-swift-api-key', key);
  return fetch(input, { ...init, headers });
}

/** Hosted gateways (ModelScope Studio's FC ingress) reject DELETE/PATCH with 403 "unauthorized
 * method" before the request reaches the app. In the browser, rewrite those same-origin /api calls
 * to POST + x-http-method-override; the backend restores the real method before routing. Installed
 * once at boot; the node/headless runner talks to the local server directly and is untouched. */
export function installGatewayFetchCompat(): void {
  if (typeof window === 'undefined') return;
  const globals = globalThis as { __TRAINBENCH_METHOD_COMPAT__?: boolean };
  if (globals.__TRAINBENCH_METHOD_COMPAT__) return;
  globals.__TRAINBENCH_METHOD_COMPAT__ = true;
  const nativeFetch = window.fetch.bind(window);
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith('/api/') || (method !== 'DELETE' && method !== 'PATCH')) return nativeFetch(input, init);
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    headers.set('x-http-method-override', method);
    return input instanceof Request
      ? nativeFetch(new Request(input, { method: 'POST', headers }))
      : nativeFetch(input, { ...init, method: 'POST', headers });
  }) as typeof fetch;
}
