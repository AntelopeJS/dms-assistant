import { type Ref, readonly, ref, watch } from "vue";
import type { AssistantMode } from "../chat/types/protocol";
import { createBackoff, nextDelay, resetBackoff } from "./backoff";
import {
	SIDECAR_POLL_DELAYS_MS,
	SIDECAR_STATUS_CONNECTED,
	SIDECAR_STATUS_CONNECTING,
	SIDECAR_STATUS_REVIVING,
	SIDECAR_STATUS_UNAVAILABLE,
} from "./constants";

export type SidecarStatus =
	| typeof SIDECAR_STATUS_CONNECTING
	| typeof SIDECAR_STATUS_CONNECTED
	| typeof SIDECAR_STATUS_REVIVING
	| typeof SIDECAR_STATUS_UNAVAILABLE;

interface SidecarInfo {
	isRunning: boolean;
	hasGivenUp: boolean;
	disabled: boolean;
	modes: AssistantMode[];
}

const ASSISTANT_MODES: readonly AssistantMode[] = ["builder", "analyst"];
const FALLBACK_MODES: readonly AssistantMode[] = ["analyst"];
const HTTP_FORBIDDEN = 403;

export interface SidecarStatusController {
	/**
	 * Runs the first probe, or takes the answer the server's render left in the
	 * page: that read starts no sidecar, so a sleeping one is probed again at
	 * once. Returns false when the assistant should not be shown
	 * at all — the dms-assistant backend route is absent (probe unreachable) or
	 * spawning is disabled for this process — so the caller skips injection
	 * entirely.
	 */
	init: () => Promise<boolean>;
	getStatus: () => SidecarStatus;
	/**
	 * The assistant modes the signed-in user may run, as the first probe said;
	 * Analyst alone when it named none.
	 */
	getModes: () => readonly AssistantMode[];
	/**
	 * Subscribes to status changes; fires immediately with the current status so
	 * a late subscriber (the panel or launcher registered after init) reflects it
	 * right away.
	 */
	subscribe: (cb: (status: SidecarStatus) => void) => () => void;
	/**
	 * The host channel dropped: re-probe now, which also revives an idle-exited
	 * sidecar. The status turns `reviving` only when the probe finds the sidecar
	 * down, since leaving `reviving` makes the tab replace its stream at once.
	 */
	reportChannelDown: () => void;
	/** Probes again from scratch, even after giving up: a restart was asked. */
	retry: () => void;
	dispose: () => void;
}

/**
 * The backend's sidecar info, as far as the tab reads it. Its modes are the
 * names the backend answered, which the tab keeps only when it knows them.
 */
export type SidecarInfoPayload = Partial<Omit<SidecarInfo, "modes">> & {
	modes?: readonly string[];
};

/**
 * The read of the sidecar's info the controller follows: `useApiData` in the
 * dashboard, opened with `immediate: false` and polled every `interval`.
 */
export interface SidecarInfoRead {
	data: Readonly<Ref<SidecarInfoPayload | null>>;
	error: Readonly<Ref<unknown>>;
	pending: Readonly<Ref<boolean>>;
	/** The first read. */
	execute: () => Promise<void>;
	/** Reads the info again now. */
	refresh: () => Promise<void>;
}

/**
 * Opens the info read, polled every `interval` ms while it is above 0: the
 * controller raises it while the sidecar comes back, and sets it to 0 once
 * the sidecar answers or gives up.
 */
export type OpenSidecarInfoRead = (
	interval: Readonly<Ref<number>>,
) => SidecarInfoRead;

function readModes(modes: SidecarInfoPayload["modes"]): AssistantMode[] {
	const named = Array.isArray(modes) ? modes : [];
	return ASSISTANT_MODES.filter((mode) => named.includes(mode));
}

/**
 * The info of the read's last answer, or null when it failed: a user the
 * backend refuses (403) reads as no assistant at all.
 */
function readInfo(
	read: Pick<SidecarInfoRead, "data" | "error">,
): SidecarInfo | null {
	const body = read.data.value;
	if (read.error.value || !body) return null;
	return {
		isRunning: body.isRunning === true,
		hasGivenUp: body.hasGivenUp === true,
		disabled: body.disabled === true,
		modes: readModes(body.modes),
	};
}

/** Whether the info read shows its user the assistant: the panel and its strip. */
export function showsAssistant(
	read: Pick<SidecarInfoRead, "data" | "error">,
): boolean {
	return readInfo(read)?.disabled === false;
}

interface Refusal {
	statusCode: typeof HTTP_FORBIDDEN;
}

function isRefusal(error: unknown): error is Refusal {
	return (
		typeof error === "object" &&
		error !== null &&
		"statusCode" in error &&
		error.statusCode === HTTP_FORBIDDEN
	);
}

/**
 * Whether the read holds an answer before the browser asked: the info, or the
 * backend's refusal of this user. Any other failure of the server's read tells
 * nothing about the user, so the browser asks again.
 */
function isAnswered(read: SidecarInfoRead): boolean {
	return read.data.value !== null || isRefusal(read.error.value);
}

/**
 * Follows the sidecar's info read: each answer, a probe's or the polling's,
 * moves the status. An answer of `null` means the probe itself failed (backend
 * momentarily unreachable), and a sidecar that is down but has not given up is
 * not terminal either: the probe already asked the backend to respawn, so the
 * controller keeps polling until the sidecar runs.
 */
export function createSidecarStatusController(
	openRead: OpenSidecarInfoRead,
): SidecarStatusController {
	const backoff = createBackoff();
	const subscribers = new Set<(status: SidecarStatus) => void>();
	const pollInterval = ref(0);
	let status: SidecarStatus = SIDECAR_STATUS_CONNECTING;
	let modes: readonly AssistantMode[] = FALLBACK_MODES;
	let disposed = false;
	const read = openRead(readonly(pollInterval));

	function notify(): void {
		for (const cb of subscribers) cb(status);
	}

	function setStatus(next: SidecarStatus): void {
		if (status === next) return;
		status = next;
		notify();
	}

	function keepPolling(): void {
		pollInterval.value = nextDelay(backoff, SIDECAR_POLL_DELAYS_MS);
	}

	function handleInfo(info: SidecarInfo | null): void {
		if (disposed) return;
		if (info === null) {
			setStatus(SIDECAR_STATUS_REVIVING);
			keepPolling();
			return;
		}
		if (info.hasGivenUp) {
			pollInterval.value = 0;
			setStatus(SIDECAR_STATUS_UNAVAILABLE);
			return;
		}
		if (info.isRunning) {
			resetBackoff(backoff);
			pollInterval.value = 0;
			setStatus(SIDECAR_STATUS_CONNECTED);
			return;
		}
		setStatus(SIDECAR_STATUS_REVIVING);
		keepPolling();
	}

	const stopFollowing = watch(
		read.pending,
		(isPending, wasPending) => {
			if (wasPending && !isPending) handleInfo(readInfo(read));
		},
		{ flush: "sync" },
	);

	function dispose(): void {
		disposed = true;
		pollInterval.value = 0;
		stopFollowing();
		subscribers.clear();
	}

	function probeAgain(): void {
		if (disposed) return;
		resetBackoff(backoff);
		setStatus(SIDECAR_STATUS_REVIVING);
		void read.refresh();
	}

	return {
		init: async (): Promise<boolean> => {
			const isServed = isAnswered(read);
			if (!isServed) await read.execute();
			const info = readInfo(read);
			if (info === null || info.disabled) {
				dispose();
				return false;
			}
			if (info.modes.length > 0) modes = info.modes;
			if (isServed) {
				handleInfo(info);
				if (status === SIDECAR_STATUS_REVIVING) void read.refresh();
			}
			return true;
		},
		getStatus: () => status,
		getModes: () => modes,
		subscribe: (cb) => {
			subscribers.add(cb);
			cb(status);
			return () => {
				subscribers.delete(cb);
			};
		},
		reportChannelDown: () => {
			if (status !== SIDECAR_STATUS_CONNECTED || disposed) return;
			resetBackoff(backoff);
			void read.refresh();
		},
		retry: probeAgain,
		dispose,
	};
}
