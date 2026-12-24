/** A step another module may open the onboarding on. */
type OnboardingStep = "connect-database";

/**
 * The assistant's connect flow as another module's layer may use it, without depending on
 * dms-assistant: injected under {@link ONBOARDING_KEY} with a `null` default, which is what a
 * project without dms-assistant answers. In production it is there too, and never available.
 */
export interface PublicOnboarding {
	/** The connect block exists in this tab: the assistant runs for its owner. Reactive. */
	readonly isAvailable: boolean;
	/**
	 * Goes to where the assistant's sign-in lives: the Settings page, whose connect block shows at any
	 * time. With `connect-database`, goes to the DMS "New mockup" page instead, where a database
	 * connects now. Does nothing while no assistant runs in this tab.
	 */
	open: (step?: OnboardingStep) => void;
}

/**
 * The global key of {@link PublicOnboarding}: `Symbol.for` resolves to the same symbol in every
 * layer, so another module's layer injects it without importing dms-assistant.
 */
export const ONBOARDING_KEY = Symbol.for("dms-assistant:onboarding");

/**
 * The global key under which dms-assistant provides, on the app, the Vue component that draws the
 * assistant's sign-in ("connect the assistant") block. The DMS page `/mockups/new` injects it with a
 * `null` default and draws it with no props above its form. The component renders its block only
 * while no working sign-in is detected, and nothing otherwise, so the page draws it unconditionally.
 * While no sign-in works, the public assistant actions' `isAvailable` stays false; once one works it
 * turns true with no reload. The component draws nothing for a user who is not the owner, or
 * outside development; a project without dms-assistant provides nothing.
 */
export const SIGN_IN_BLOCK_KEY = Symbol.for("dms-assistant:sign-in-block");

/** The query parameter a link to any dashboard page sets to open the connect block. */
export const ONBOARDING_QUERY_PARAM = "assistant";

/** {@link ONBOARDING_QUERY_PARAM}'s value for the connect block: `?assistant=connect`. */
export const CONNECT_LINK = "connect";
