import type { AccessSubscription } from "../constants/production";

/** What decides which parts of the module's pages exist: where the project runs and whose subscription the agent uses. */
export interface PagesEnvironment {
  development: boolean;
  subscription: AccessSubscription;
}

/** Until the module is constructed, the pages are the most restricted ones: production under members' subscriptions. */
let current: PagesEnvironment = {
  development: false,
  subscription: "member",
};

/** Set by the module's construct, before it imports the pages that read it. */
export function setPagesEnvironment(environment: PagesEnvironment): void {
  current = environment;
}

export function pagesEnvironment(): PagesEnvironment {
  return current;
}
