import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { licenseTextOf } from './notices.mjs';

/** Runs licenseTextOf over one temporary package directory. */
function readLicense(files) {
  const dir = mkdtempSync(join(tmpdir(), 'notices-'));
  try {
    for (const [name, text] of Object.entries(files)) {
      writeFileSync(join(dir, name), text);
    }
    return licenseTextOf(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const cases = [
  ['LicenseOnly', { LICENSE: ' license ' }, 'license'],
  ['NoticeCompanion', { LICENSE: 'license', NOTICE: ' notice ' }, 'license\n\nnotice'],
  ['NoticeCompanionVariant', { LICENSE: 'license', 'NOTICE.md': 'notice' }, 'license\n\nnotice'],
  ['NoticePrimary', { 'NOTICE.md': ' notice\n' }, 'notice'],
  ['NoticePrimaryLower', { 'notice.txt': 'notice' }, 'notice'],
  ['NoFiles', {}, null],
];

// CONV-001 §7: a package's license text and companion notice are read once.
test.each(cases)('TestLicenseTextOf_%s_Read_ReturnsExpected', (_case, files, expected) => {
  expect(readLicense(files)).toBe(expected);
});
