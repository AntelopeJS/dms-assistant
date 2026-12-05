import { z } from "zod";
import { PROVIDER_UNAVAILABLE_CODES } from "../constants/providers.js";
import { PROVIDER_NAMES, PROVIDER_TIERS } from "../state/types.js";

/**
 * One provider as the dashboards list it: whether it can be driven and why
 * not, the name to show, and, for an ACP agent, what to run to sign in and
 * what to install when its CLI is missing.
 */
export const ProviderStatusSchema = z.object({
  available: z.boolean(),
  reason: z.string().optional(),
  code: z.enum(PROVIDER_UNAVAILABLE_CODES).optional(),
  label: z.string(),
  tier: z.enum(PROVIDER_TIERS),
  signInCommand: z.string().optional(),
  npmPackage: z.string().optional(),
});

/**
 * Read-only capability, like builderAvailable: which backends this install can
 * actually drive, so a frontend greys out the ones it cannot offer. Keyed in
 * the order the dashboards list the providers.
 */
export const ProviderStatusMapSchema = z.record(
  z.enum(PROVIDER_NAMES),
  ProviderStatusSchema,
);
