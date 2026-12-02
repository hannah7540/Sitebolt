"use server";

export type AiConversationRow = {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
};

export type AiMessageRow = {
  id: string;
  conversation_id: string;
  role: "user" | "assistant" | "system";
  content: string;
  created_at: string;
};

const DISABLED = "Site-Bolt AI is currently unavailable.";

/** Site-Bolt AI UI is disabled; stubs preserve imports/types without loading model tooling. */
export async function listAiConversations(): Promise<{
  conversations: AiConversationRow[];
  error: string | null;
}> {
  return { conversations: [], error: DISABLED };
}

export async function createAiConversation(input?: {
  title?: string;
}): Promise<{ conversation: AiConversationRow | null; error: string | null }> {
  void input;
  return { conversation: null, error: DISABLED };
}

export async function listAiMessages(input: {
  conversationId: string;
}): Promise<{ messages: AiMessageRow[]; error: string | null }> {
  void input;
  return { messages: [], error: DISABLED };
}

export async function sendAiChatMessage(input: {
  conversationId: string;
  content: string;
}): Promise<{
  userMessage: AiMessageRow | null;
  assistantMessage: AiMessageRow | null;
  error: string | null;
}> {
  void input;
  return {
    userMessage: null,
    assistantMessage: null,
    error: DISABLED,
  };
}

export async function deleteAiConversation(input: {
  conversationId: string;
}): Promise<{ ok: boolean; error: string | null }> {
  void input;
  return { ok: false, error: DISABLED };
}
