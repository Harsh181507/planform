/** Tells the server that something broke here. Says nothing about the person, and gives up quietly. */
let sent = 0;
export function reportError(error: unknown) {
  if (typeof window === 'undefined' || sent >= 5) return;
  sent++;
  const e = error instanceof Error ? error : new Error(String(error));
  if (e.name === 'AbortError' || e.name === 'ApiFailure') return;
  void fetch('/api/v1/client-errors', {
    method: 'POST', keepalive: true, credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-planform-csrf': '1' },
    body: JSON.stringify({ message: `${e.name}: ${e.message}`.slice(0, 1000), stack: (e.stack ?? '').slice(0, 8000), path: location.pathname.slice(0, 300) }),
  }).catch(() => undefined);
}
