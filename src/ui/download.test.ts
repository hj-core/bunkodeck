// @vitest-environment happy-dom
import { expect, test, vi } from 'vitest';
import { download, downloadType } from './download';

const typeCases: Array<[string, string, string]> = [
  ['Html', 'episode-kakuyomu-101-202.html', 'text/html;charset=utf-8'],
  ['Markdown', 'episode-kakuyomu-101-202.md', 'text/markdown;charset=utf-8'],
  ['Json', 'catalog-kakuyomu-101.json', 'application/json;charset=utf-8'],
  ['Unknown', 'file.pdf', 'application/json;charset=utf-8'],
  ['NoExtension', 'catalog', 'application/json;charset=utf-8'],
  ['EmptyExtension', 'episode.', 'application/json;charset=utf-8'],
];

// FR-EXPORT-01, TR-31: the download type follows the file extension.
test.each(typeCases)('TestDownloadType_%s_Read_Type', (_case, name, expected) => {
  expect(downloadType(name)).toBe(expected);
});

// FR-EXPORT-01, TR-31: a download makes a Blob URL, clicks the named link, and revokes it after a tick.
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
  expect(blob.type).toBe('text/html;charset=utf-8');
  expect(await blob.text()).toBe('<p>訳</p>');
  const anchor = click.mock.instances[0] as HTMLAnchorElement;
  expect(anchor?.getAttribute('download')).toBe('episode-kakuyomu-101-202.html');
  expect(anchor?.getAttribute('href')).toBe('blob:test');
  expect(document.querySelector('a')).toBeNull();
  expect(click).toHaveBeenCalledOnce();
  expect(revoke).not.toHaveBeenCalled();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(revoke).toHaveBeenCalledWith('blob:test');
  create.mockRestore();
  revoke.mockRestore();
  click.mockRestore();
});

// FR-EXPORT-01: the object URL is revoked after a tick even when the click throws.
test('TestDownload_ClickThrows_Downloaded_Revoked', async () => {
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {
    throw new Error('blocked');
  });
  expect(() => download('file.html', 'x')).toThrow('blocked');
  expect(revoke).not.toHaveBeenCalled();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(revoke).toHaveBeenCalledWith('blob:test');
  create.mockRestore();
  revoke.mockRestore();
  click.mockRestore();
});
