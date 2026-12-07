import {
  MEMBER_TOKEN_REQUEST_TYPE,
  MEMBER_TOKEN_WAIT_MS,
} from "../constants/analyst.js";
import { EVENT_TYPES } from "../protocol/events.js";
import type {
  MemberAiCredential,
  MemberTokenScope,
} from "../protocol/messages.js";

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
   * The AI credential the user runs turns on, as the backend last sent it:
   * `null` when the user linked none, `undefined` before the backend's first.
   */
  readonly aiCredential: MemberAiCredential | null | undefined;
  /** Takes the AI credential the backend sent; `null` says there is none. */
  receiveAiCredential(credential: MemberAiCredential | null): void;
  /**
   * Asks the backend for tokens of `scope` from now on, and waits for the
   * first. False when none came within {@link MEMBER_TOKEN_WAIT_MS}.
   */
  request(scope: MemberTokenScope): Promise<boolean>;
  /**
   * Records whether the DMS serves the user its action tools, and tells the
   * socket's chat when that is news, so its Analyst says it may propose
   * changes.
   */
  noteCanAct(canAct: boolean): void;
}

/**
 * A credential that sends its `frame`s on the socket: the backend takes a
 * token request, the chat behind it the rest.
 */
export function createMemberCredential(
  send: (frame: string) => void,
  waitMs: number = MEMBER_TOKEN_WAIT_MS,
): MemberCredential {
  let token: string | undefined;
  let scope: MemberTokenScope = "read";
  let canActNow: boolean | undefined;
  let aiCredential: MemberAiCredential | null | undefined;
  const waiting = new Set<() => void>();
  return {
    get token() {
      return token;
    },
    get scope() {
      return scope;
    },
    get aiCredential() {
      return aiCredential;
    },
    receiveAiCredential(next) {
      aiCredential = next;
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
        send(JSON.stringify({ type: MEMBER_TOKEN_REQUEST_TYPE, scope: asked }));
      });
    },
    noteCanAct(canAct) {
      if (canAct === canActNow) return;
      canActNow = canAct;
      send(JSON.stringify({ type: EVENT_TYPES.ANALYST_ACTIONS, canAct }));
    },
  };
}
