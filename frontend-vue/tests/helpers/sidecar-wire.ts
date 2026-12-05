import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";

/**
 * What the sidecar sent the chat about every recorded Claude and Codex tool
 * call, written by the sidecar's `tool-call-parity` test.
 */
const SIDECAR_WIRE = resolve(
	__dirname,
	"../../../sidecar/tests/unit/__snapshots__/tool-call-wire.json",
);

const PROVIDER_WIRE_SCHEMA = z.object({
	messages: z.array(z.unknown()),
	progress: z.array(z.unknown()),
	prompts: z.array(z.unknown()),
});

const SIDECAR_WIRE_SCHEMA = z.object({
	claude: PROVIDER_WIRE_SCHEMA,
	codex: z.array(
		PROVIDER_WIRE_SCHEMA.extend({
			dump: z.string(),
			approvals: z.array(z.unknown()),
		}),
	),
});

export type SidecarWire = z.infer<typeof SIDECAR_WIRE_SCHEMA>;
export type ProviderWire = z.infer<typeof PROVIDER_WIRE_SCHEMA>;

export function readSidecarWire(): SidecarWire {
	return SIDECAR_WIRE_SCHEMA.parse(
		JSON.parse(readFileSync(SIDECAR_WIRE, "utf8")),
	);
}
