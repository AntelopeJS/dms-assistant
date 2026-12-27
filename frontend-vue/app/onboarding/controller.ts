import {
	computed,
	type ComputedRef,
	readonly,
	type Ref,
	ref,
	type ShallowRef,
	shallowRef,
	watch,
} from "vue";
import { type OnboardingApi, RefusalSchema } from "./api";
import {
	type ClaudeTokenCheck,
	loginOf,
	type OnboardingState,
	type ProviderName,
} from "./contract";
import {
	type ConnectFlow,
	firstFlow,
	type FlowEvent,
	loginWorks,
	transition,
} from "./flow";

/** How often the connect block asks whether the ChatGPT sign-in in the other tab completed. */
export const CODEX_POLL_MS = 2_000;

export interface ConnectDeps {
	api: OnboardingApi;
	openTab: (url: string) => void;
	/** The state the page was drawn from: the controller starts read. */
	served?: OnboardingState;
}

/**
 * The connect block's state and what its views can do with it: one per tab, shared by the DMS
 * new-mockup page's slot and the Settings page's block.
 */
export interface ConnectController {
	flow: Readonly<Ref<ConnectFlow>>;
	state: Readonly<Ref<OnboardingState | null>>;
	/** Why the last action failed, until the next view. */
	problem: Readonly<Ref<string | null>>;
	/** The backend answered its onboarding state. */
	isRead: ComputedRef<boolean>;
	/** The state is read and the assistant's login works: the one definition is {@link loginWorks}. */
	works: ComputedRef<boolean>;
	/**
	 * Reads the onboarding state and sets the block's first view from it. Idempotent: calls made
	 * while a read is out share it. Call it again to refresh, as the Settings block does when it
	 * mounts. Rejects when the backend does not answer; the state then stays as it was.
	 */
	load: () => Promise<void>;
	send: (event: FlowEvent) => void;
	/** Makes `provider` the assistant's, then lands on its Connected view. */
	useLogin: (provider: ProviderName) => Promise<void>;
	/** Reads the logins again, then moves on with `provider`'s once it works. */
	confirmLogin: (provider: ProviderName) => Promise<void>;
	/**
	 * Has the sidecar start an ACP agent to see whether it is signed in, then moves on with it once
	 * it is. Answers whether it is signed in, so the view can say when it is not yet.
	 */
	checkAcp: (provider: ProviderName) => Promise<boolean>;
	checkClaudeToken: (token: string) => Promise<ClaudeTokenCheck>;
	signInWithChatGpt: () => void;
	/** Completes the sign-in from the pasted address; the refusal's message when it fails. */
	finishCodexSignIn: (url: string) => Promise<string | null>;
	stop: () => void;
}

interface CodexPollModel {
	flow: Readonly<ShallowRef<ConnectFlow>>;
	api: OnboardingApi;
	state: ShallowRef<OnboardingState | null>;
	useLogin: (provider: ProviderName) => Promise<void>;
}

/**
 * Asks every {@link CODEX_POLL_MS} whether the ChatGPT sign-in in the other tab completed, for as
 * long as the view waits on it: it stops on sign-in, on leaving that view and on the returned stop.
 */
function followCodexSignIn(model: CodexPollModel): () => void {
	const { flow, api, state, useLogin } = model;
	let timer: ReturnType<typeof setInterval> | undefined;
	const stopPolling = (): void => {
		if (timer !== undefined) clearInterval(timer);
		timer = undefined;
	};
	const waitingOnCodex = computed(() => {
		const { view } = flow.value;
		return view.kind === "codex" && view.mode === "waiting";
	});
	async function poll(): Promise<void> {
		const next = await api.readState().catch(() => null);
		if (next === null || !waitingOnCodex.value) return;
		state.value = next;
		if (next.logins.codex.status !== "signed-in") return;
		await useLogin("codex");
	}
	const stopWatching = watch(waitingOnCodex, (waiting) => {
		stopPolling();
		if (waiting) timer = setInterval(() => void poll(), CODEX_POLL_MS);
	});
	return () => {
		stopPolling();
		stopWatching();
	};
}

/** What a failed request says to the user: the backend's message when it answered one. */
function problemOf(error: unknown): string {
	const refusal = RefusalSchema.safeParse(error);
	if (refusal.success) return refusal.data.data.message;
	return error instanceof Error ? error.message : String(error);
}

export function createConnect(deps: ConnectDeps): ConnectController {
	const { api, served } = deps;
	const state = shallowRef<OnboardingState | null>(served ?? null);
	const flow = shallowRef<ConnectFlow>(
		served === undefined
			? { view: { kind: "ai", choice: null }, history: [] }
			: firstFlow(served),
	);
	const problem = ref<string | null>(null);
	let loading: Promise<void> | undefined;

	const isRead = computed(() => state.value !== null);
	const works = computed(() => state.value !== null && loginWorks(state.value));

	function load(): Promise<void> {
		loading ??= api
			.readState()
			.then((read) => {
				state.value = read;
				problem.value = null;
				flow.value = firstFlow(read);
			})
			.finally(() => {
				loading = undefined;
			});
		return loading;
	}

	function send(event: FlowEvent): void {
		problem.value = null;
		flow.value = transition(flow.value, event);
	}

	async function useLogin(provider: ProviderName): Promise<void> {
		try {
			if (state.value?.provider !== provider) {
				state.value = await api.setProvider(provider);
			}
		} catch (error) {
			problem.value = problemOf(error);
			return;
		}
		send({ type: "signed-in", provider });
	}

	async function confirmLogin(provider: ProviderName): Promise<void> {
		try {
			state.value = await api.readState();
		} catch (error) {
			problem.value = problemOf(error);
			return;
		}
		if (loginOf(state.value, provider).status === "signed-in") {
			await useLogin(provider);
		}
	}

	async function checkAcp(provider: ProviderName): Promise<boolean> {
		try {
			state.value = await api.checkAcp(provider);
		} catch (error) {
			problem.value = problemOf(error);
			return false;
		}
		if (loginOf(state.value, provider).status !== "signed-in") return false;
		await useLogin(provider);
		return true;
	}

	const stopCodexPoll = followCodexSignIn({
		flow,
		api,
		state,
		useLogin,
	});

	return {
		flow: readonly(flow),
		state: readonly(state),
		problem: readonly(problem),
		isRead,
		works,
		load,
		send,
		useLogin,
		confirmLogin,
		checkAcp,
		checkClaudeToken: (token) =>
			api
				.checkClaudeToken(token)
				.catch((): ClaudeTokenCheck => ({ ok: false, reason: "unreachable" })),
		signInWithChatGpt: () => {
			const url = state.value?.codexLoginUrl;
			if (url === undefined) return;
			deps.openTab(url);
			send({ type: "codex", mode: "waiting" });
		},
		finishCodexSignIn: async (url) => {
			try {
				await api.finishCodexSignIn(url);
			} catch (error) {
				return problemOf(error);
			}
			await confirmLogin("codex");
			return null;
		},
		stop: stopCodexPoll,
	};
}
