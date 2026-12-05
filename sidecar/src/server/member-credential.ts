import {
  MEMBER_TOKEN_REQUEST_TYPE,
  MEMBER_TOKEN_WAIT_MS,
} from "../constants/analyst.js";
import type { MemberTokenScope } from "../protocol/messages.js";

/**
 * The member token a socket's user reads data with, kept current by the
 * backend: one holder per socket, which every conversation it asked for reads.
 */
export interface MemberCredential {
  /** The latest token the backend sent; none before its first. */
  readonly token: string | undefined;
  /** What the latest token may do: `read` when the backend did not say. */
  readonly scope: MemberTokenScope;
  /** Takes a token the backend sent. */
  receive(token: string, scope: MemberTokenScope | undefined): void;
  /**
   * Asks the backend for tokens of `scope` from now on, and waits for the
   * first. False when none came within {@link MEMBER_TOKEN_WAIT_MS}.
   */
  request(scope: MemberTokenScope): Promise<boolean>;
}

/** A credential that asks the backend for tokens by sending it `frame`s. */
export function createMemberCredential(
  sendToBackend: (frame: string) => void,
  waitMs: number = MEMBER_TOKEN_WAIT_MS,
): MemberCredential {
  let token: string | undefined;
  let scope: MemberTokenScope = "read";
  const waiting = new Set<() => void>();
  return {
    get token() {
      return token;
    },
    get scope() {
      return scope;
    },
    receive(next, nextScope) {
      token = next;
      scope = nextScope ?? "read";
      for (const wake of waiting) wake();
    },
    request(asked) {
      return new Promise((resolve) => {
        const settle = (isGranted: boolean) => {
          clearTimeout(timer);
          waiting.delete(wake);
          resolve(isGranted);
        };
        const wake = () => {
          if (scope === asked) settle(true);
        };
        const timer = setTimeout(() => settle(false), waitMs);
        waiting.add(wake);
        sendToBackend(
          JSON.stringify({ type: MEMBER_TOKEN_REQUEST_TYPE, scope: asked }),
        );
      });
    },
  };
}
