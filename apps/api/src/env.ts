import { z } from "zod";
import { PROVIDER_IDS } from "./providers/index.ts";

const EnvSchema = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  /** Directory holding the built web app. When set, the API serves it too. */
  STATIC_DIR: z.string().min(1).optional(),
  /**
   * Where NBA data comes from. "none" (the default) fetches nothing: no
   * provider is contacted unless the operator chooses one.
   */
  STATS_PROVIDER: z.enum(["none", ...PROVIDER_IDS]).default("none"),
  /** How often to refresh games that are in progress. */
  LIVE_POLL_SECONDS: z.coerce.number().int().min(10).max(3600).default(30),
});

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}
