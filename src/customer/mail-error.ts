// Report only diagnostic categories. Provider responses can include addresses and message bodies.
export function mailFailure(error: unknown) {
  const failure = error as { code?: unknown; statusCode?: unknown; response?: { status?: unknown; statusCode?: unknown }; message?: unknown } | null;
  const code = String(failure?.statusCode ?? failure?.response?.statusCode ?? failure?.response?.status ?? failure?.code ?? '');
  const message = String(failure?.message ?? '');
  const categories: [RegExp, string][] = [
    [/no such file|ENOENT/i, 'file-missing'],
    [/not verified|sender identity|verified sender/i, 'sender-unverified'],
    [/quota|limit exceeded|limit reached/i, 'quota'],
    [/too many|rate limit/i, 'rate-limit'],
    [/unauthori|forbidden|permission/i, 'authorization'],
    [/timed? ?out|timeout/i, 'timeout'],
    [/invalid|validation|bad request/i, 'invalid-request'],
  ];
  const category = categories.find(([pattern]) => pattern.test(message))?.[1] ?? 'unspecified';
  return ( /^(?:[1-5][0-9][0-9]|E[A-Z]{2,18})$/.test(code) ? code : 'unclassified' ) + '/' + category;
}
