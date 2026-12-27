import { expect, test } from 'vitest';
import { z } from './zod';

// TR-34: the shared Zod module configures the global runtime jitless before schema construction.
test('TestZodConfig_SharedModuleImported_Read_Jitless', () => {
  expect(z.core.globalConfig.jitless).toBe(true);
});
