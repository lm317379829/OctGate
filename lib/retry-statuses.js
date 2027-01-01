export function parseRetryStatuses(input) {
  if (Array.isArray(input)) input = input.join(',');
  const text = String(input ?? '').trim();
  if (!text) return [];
  const values = new Set();
  for (const raw of text.split(',')) {
    const token = raw.trim();
    if (!/^\d{3}(?:-\d{3})?$/.test(token)) throw new Error(`invalid retry status token: ${token}`);
    const [startText, endText = startText] = token.split('-');
    const start = Number(startText);
    const end = Number(endText);
    if (start > end) throw new Error(`retry status range is reversed: ${token}`);
    for (let status = start; status <= end; status++) {
      if (status < 400 || status > 599 || status === 401 || status === 403) throw new Error(`retry status ${status} is not allowed`);
      values.add(status);
    }
  }
  return [...values].sort((a, b) => a - b);
}

export function normalizeRetryStatuses(value) {
  if (Array.isArray(value)) return parseRetryStatuses(value.join(','));
  return parseRetryStatuses(value);
}
