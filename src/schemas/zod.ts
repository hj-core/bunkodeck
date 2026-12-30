import { z } from 'zod';

/** Zod error and schema types re-exported by the configured schema module. */
export type { ZodError, ZodType } from 'zod';

z.config({ jitless: true });

/** The shared Zod instance, configured jitless before any schema construction (TR-34). */
export { z };
