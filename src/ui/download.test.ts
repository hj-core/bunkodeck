// @vitest-environment happy-dom
import { expect, test, vi } from 'vitest';
import { download, downloadType } from './download';

const typeCases: Array<[string, string, string]> = [
  ['Html', 'episode-kakuyomu-101-202.html', 'text/html'],
  ['Markdown', 'episode-kakuyomu-101-202.md', 'text/markdown'],
  ['Json', 'catalog-kakuyomu-101.json', 'application/json'],
  ['Unknown', 'file.pdf', 'application/json'],
  ['NoExtension', 'catalog', 'application/json'],
  ['EmptyExtension', 'episode.', 'application/json'],
];

// FR-EXPORT-01, TR-31: the download type follows the file extension.
test.each(typeCases)('TestDownloadType_%s_Read_Type', (_case, name, expected) => {
  expect(downloadType(name)).toBe(expected);
});

// FR-EXPORT-01, TR-31: a download makes a Blob URL, clicks the named link, and revokes it.
test('TestDownload_File_Downloaded_NamedBlobClicked', async () => {
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  download('episode-kakuyomu-101-202.html', '<p>訳</p>');
  const blob = create.mock.calls[0]?.[0];
  expect(blob).toBeInstanceOf(Blob);
  if (!(blob instanceof Blob)) {
    throw new Error('no blob');
  }
  expect(blob.type).toBe('text/html');
  expect(await blob.text()).toBe('<p>訳</p>');
  const anchor = click.mock.instances[0] as HTMLAnchorElement;
  expect(anchor?.getAttribute('download')).toBe('episode-kakuyomu-101-202.html');
  expect(anchor?.getAttribute('href')).toBe('blob:test');
  expect(document.querySelector('a')).toBeNull();
  expect(click).toHaveBeenCalledOnce();
  expect(revoke).toHaveBeenCalledWith('blob:test');
  create.mockRestore();
  revoke.mockRestore();
  click.mockRestore();
});
