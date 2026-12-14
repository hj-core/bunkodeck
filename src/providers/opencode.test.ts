import { expect, test } from 'vitest';
import { OPENCODE_GO_PROFILE } from './opencode';

// TR-19: the OpenCode Go entry has its own provider ID and base URL.
test('TestOpenCodeGoProfile_Entry_Read_HasIDAndBaseURL', () => {
  expect(OPENCODE_GO_PROFILE).toEqual({
    id: 'opencode-go',
    baseUrl: 'https://opencode.ai/zen/go/v1',
  });
});
