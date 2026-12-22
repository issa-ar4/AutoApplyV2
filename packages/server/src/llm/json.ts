/**
 * Pulls a JSON value out of model text. Handles a bare object, a ```json fence,
 * and leading or trailing prose around a single object or array.
 */
export function extractJson(text: string): unknown {
  const trimmed = text.trim();
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidates = [trimmed, fence?.[1]?.trim()];
  const firstBrace = trimmed.search(/[[{]/);
  if (firstBrace > 0) {
    const open = trimmed[firstBrace];
    const close = open === '{' ? '}' : ']';
    const last = trimmed.lastIndexOf(close);
    if (last > firstBrace) candidates.push(trimmed.slice(firstBrace, last + 1));
  }
  let lastError: unknown;
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      return JSON.parse(candidate) as unknown;
    } catch (err) {
      lastError = err;
    }
  }
  throw new SyntaxError(
    `No valid JSON found in model output${lastError instanceof Error ? `: ${lastError.message}` : ''}`,
  );
}
