import { computed, type Ref } from "vue";
import type { ConnectionStatus } from "../constants/protocol";
import type { RunProgress } from "../types/conversation";
import { runElapsedMs } from "../utils/run-status";
import { describeStatus, type StatusKind } from "../utils/status-label";
import type { Translate } from "./useChatI18n";

/** What the header's status reads from the chat. */
interface StatusSources {
	isConnected: Ref<boolean>;
	connectionStatus: Ref<ConnectionStatus>;
	pendingCount: Ref<number>;
	isRunning: Ref<boolean>;
	progress: Ref<RunProgress | null>;
	nowMs: Ref<number>;
	agentName: Ref<string>;
	model: Ref<string | null>;
}

/** The header's status, and the line that words it: what the chat is doing, for how long, on which agent. */
export function useStatusLine(t: Translate, sources: StatusSources) {
	const status = computed<StatusKind>(() => {
		if (!sources.isConnected.value)
			return sources.connectionStatus.value === "disconnected"
				? "offline"
				: "connecting";
		if (sources.pendingCount.value > 0) return "waiting";
		return sources.isRunning.value ? "working" : "ready";
	});
	const statusLabel = computed(() =>
		describeStatus(
			{
				kind: status.value,
				elapsedMs: runElapsedMs(sources.progress.value, sources.nowMs.value),
				pendingCount: sources.pendingCount.value,
				agentName: sources.agentName.value,
				model: sources.model.value,
			},
			t,
		),
	);
	return { status, statusLabel };
}
