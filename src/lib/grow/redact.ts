export function redactSecrets(value: unknown): string {
  const text = value instanceof Error ? value.message : typeof value === "string" ? value : JSON.stringify(value);
  return text
    .replace(/access_token=[^&\s"]+/gi, "access_token=[redacted]")
    .replace(/EAA[A-Za-z0-9]+/g, "[redacted]")
    .replace(/sk_(live|test)_[A-Za-z0-9]+/g, "[redacted]")
    .replace(/("?(?:access_token|key|authorization)"?\s*:\s*")[^"]+/gi, "$1[redacted]")
    .slice(0, 400);
}
