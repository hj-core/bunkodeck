/** The longest download name, extension included. */
export const MAX_FILE_NAME_LENGTH = 120;

/** Replaces characters that are unsafe in a download name with `_`. */
export function sanitizeFileNamePart(text: string): string {
  return text.replace(/[^A-Za-z0-9._-]/g, '_');
}

/**
 * Builds a download name from a prefix, a body and a suffix: the body is
 * sanitized and capped so the name is at most MAX_FILE_NAME_LENGTH characters,
 * keeping at least one body character.
 */
export function buildFileName(prefix: string, body: string, suffix: string): string {
  const safeBody = sanitizeFileNamePart(body);
  const room = Math.max(1, MAX_FILE_NAME_LENGTH - prefix.length - suffix.length);
  return `${prefix}${safeBody.slice(0, room)}${suffix}`;
}
