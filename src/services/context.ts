import { ConversationContext } from "../types";

// In-memory conversation store (use Redis in production)
const conversations = new Map<string, ConversationContext>();

// Auto-cleanup old conversations (30 min timeout)
const CONTEXT_TIMEOUT = 30 * 60 * 1000;

export function getContext(userId: string): ConversationContext {
  let context = conversations.get(userId);

  if (!context) {
    context = {
      userId,
      messages: [],
      lastActivity: Date.now(),
    };
    conversations.set(userId, context);
  }

  context.lastActivity = Date.now();
  return context;
}

export function addMessage(
  userId: string,
  role: "user" | "assistant",
  content: string
): void {
  const context = getContext(userId);

  context.messages.push({ role, content });

  // Keep only last 10 messages
  if (context.messages.length > 10) {
    context.messages = context.messages.slice(-10);
  }

  context.lastActivity = Date.now();
}

export function setPendingTransaction(
  userId: string,
  pending: ConversationContext["pendingTransaction"]
): void {
  const context = getContext(userId);
  context.pendingTransaction = pending;
}

export function clearPendingTransaction(userId: string): void {
  const context = getContext(userId);
  delete context.pendingTransaction;
}

export function setLastSplitExpense(
  userId: string,
  splitInfo: ConversationContext["lastSplitExpense"]
): void {
  const context = getContext(userId);
  context.lastSplitExpense = splitInfo;
}

export function clearContext(userId: string): void {
  conversations.delete(userId);
}

// Cleanup old conversations periodically
setInterval(() => {
  const now = Date.now();
  for (const [userId, context] of conversations.entries()) {
    if (now - context.lastActivity > CONTEXT_TIMEOUT) {
      conversations.delete(userId);
      console.log(`Cleaned up context for user: ${userId}`);
    }
  }
}, 5 * 60 * 1000); // Check every 5 minutes
