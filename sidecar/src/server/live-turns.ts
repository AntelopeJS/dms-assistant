import { type AnyServerEventType, EVENT_TYPES } from "../protocol/events.js";

export interface LiveTurnStore {
  begin: (conversationId: string) => void;
  append: (conversationId: string, event: AnyServerEventType) => void;
  end: (conversationId: string) => void;
  replay: (conversationId: string) => AnyServerEventType[] | null;
}

interface LiveTurnState {
  byConversation: Map<string, AnyServerEventType[]>;
}

function appendEvent(
  events: AnyServerEventType[],
  event: AnyServerEventType,
): void {
  const last = events.at(-1);
  if (
    last?.type === EVENT_TYPES.ASSISTANT_MESSAGE_CHUNK &&
    event.type === EVENT_TYPES.ASSISTANT_MESSAGE_CHUNK
  ) {
    events[events.length - 1] = { ...last, text: last.text + event.text };
  } else {
    events.push(event);
  }
}

export function createLiveTurnStore(): LiveTurnStore {
  const state: LiveTurnState = { byConversation: new Map() };
  return {
    begin: (conversationId) => {
      state.byConversation.set(conversationId, []);
    },
    append: (conversationId, event) => {
      const events = state.byConversation.get(conversationId);
      if (events !== undefined) appendEvent(events, event);
    },
    end: (conversationId) => {
      state.byConversation.delete(conversationId);
    },
    replay: (conversationId) =>
      state.byConversation.get(conversationId) ?? null,
  };
}
