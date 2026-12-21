/** The MIME type of a downloaded file, from its extension. */
export function downloadType(name: string): string {
  switch (name.slice(name.lastIndexOf('.'))) {
    case '.html':
      return 'text/html';
    case '.md':
      return 'text/markdown';
    default:
      return 'application/json';
  }
}

/** Downloads text as a file under the given name. */
export function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: downloadType(name) }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
