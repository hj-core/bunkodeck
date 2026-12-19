import { expect, test } from 'vitest';
import {
  apiKeyRecordKey,
  catalogRecordKey,
  catalogRecordPrefix,
  keyHintRecordKey,
  SETTINGS_KEY,
} from './record-key';

// TR-22: the settings record has a fixed key.
test('TestSettingsKey_NoInput_Read_IsSettings', () => {
  expect(SETTINGS_KEY).toBe('settings');
});

// TR-22: an API key is stored under its provider.
test('TestAPIKeyRecordKey_Provider_Computed_Prefixed', () => {
  expect(apiKeyRecordKey('opencode-go')).toBe('key:opencode-go');
});

// TR-22: a key hint is stored under its provider.
test('TestKeyHintRecordKey_Provider_Computed_Prefixed', () => {
  expect(keyHintRecordKey('opencode-zen')).toBe('keyHint:opencode-zen');
});

// TR-22: the catalog prefix is the literal the key is built from.
test('TestCatalogRecordPrefix_NoInput_Computed_Prefix', () => {
  expect(catalogRecordPrefix()).toBe('catalog:');
});

// TR-22: a catalog is stored under its site and work ID.
test('TestCatalogRecordKey_SiteAndWorkID_Computed_Prefixed', () => {
  expect(catalogRecordKey('kakuyomu', '101')).toBe('catalog:kakuyomu:101');
});

// TR-22: the site is part of the key.
test('TestCatalogRecordKey_DifferentSite_Computed_DifferentKey', () => {
  expect(catalogRecordKey('narou', '101')).not.toBe(catalogRecordKey('kakuyomu', '101'));
});
