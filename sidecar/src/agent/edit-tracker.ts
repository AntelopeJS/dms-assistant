export interface EditTracker {
  record(conversationId: string, filePath: string): void;
  getEditedFiles(conversationId: string): string[];
  clear(conversationId: string): void;
}

export function createEditTracker(): EditTracker {
  const byConversation = new Map<string, string[]>();
  return {
    record: (conversationId, filePath) => {
      const list = byConversation.get(conversationId) ?? [];
      list.push(filePath);
      byConversation.set(conversationId, list);
    },
    getEditedFiles: (conversationId) => [
      ...(byConversation.get(conversationId) ?? []),
    ],
    clear: (conversationId) => {
      byConversation.delete(conversationId);
    },
  };
}
