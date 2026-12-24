/** The MIME type of a downloaded file, from its extension. */
export function downloadType(name: string): string {
  switch (name.slice(name.lastIndexOf('.'))) {
    case '.html':
      return 'text/html;charset=utf-8';
    case '.md':
      return 'text/markdown;charset=utf-8';
    default:
      return 'application/json;charset=utf-8';
  }
}

/** Downloads text as a file under the given name, revoking its URL after a tick. */
export function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: downloadType(name) }));
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}
