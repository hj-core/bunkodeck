/** Whether a text is blank: null, empty, or whitespace only. */
export function isBlankText(text: string | null): boolean {
  return text === null || text.trim() === '';
}

/** Whether a value is an object or array, which no text field can hold. */
export function isContainer(value: unknown): boolean {
  return typeof value === 'object' && value !== null;
}

/** A scalar as text: a string as is, '' for null or undefined, otherwise its string form. */
export function textOf(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  return value === undefined || value === null ? '' : String(value);
}
