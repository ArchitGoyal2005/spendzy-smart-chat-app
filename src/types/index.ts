// Gemini Function Call Types
export interface GeminiFunctionCall {
  name: string;
  args: Record<string, any>;
}

export interface ChatResponse {
  text: string;
  functionCall?: GeminiFunctionCall;
}

// Conversation Context (in-memory)
export interface ConversationContext {
  userId: string;
  messages: Array<{ role: "user" | "assistant"; content: string }>;
  pendingTransaction?: {
    type: "expense" | "iou" | "iou_created" | "split_expense" | "paid_for_me"; // ← ADDED "paid_for_me"
    amount?: number;
    counterparty?: string;
    category?: string;
    daysAgo?: number;
    originalMessage?: string;
    awaitingClarification?: boolean;
    awaitingExpenseConfirmation?: boolean;
    direction?: "THEY_OWE_ME" | "I_OWE_THEM";
    iouId?: string;
  };
  lastActivity: number;
  lastSplitExpense?: {
    // Track last split expense for updates
    iouId: string;
    counterparty: string;
    originalAmount: number;
    timestamp: number;
  };
}

// API Response Types
export interface ExpenseSummary {
  total: number;
  categories: Array<{ name: string; amount: number; percentage: number }>;
  period: string;
  filteredCategory?: string | null;
  message?: string;
}

export interface IOUSummary {
  totalOwedToMe: number;
  totalIOwe: number;
  netBalance: number;
  breakdown: Array<{
    name: string;
    amount: number;
    direction: "THEY_OWE_ME" | "I_OWE_THEM";
    status: string;
    description?: string;
  }>;
}

// Expense Operation Results
export interface ExpenseResult {
  expense: any;
  monthlyTotal: number;
  expenseDate: Date;
}

export interface UpdateExpenseResult {
  success: boolean;
  expense?: any;
  monthlyTotal?: number;
  message?: string;
}

// IOU Operation Results
export interface IOUResult {
  success: boolean;
  message?: string;
  settledIOUs?: any[];
  totalSettled?: number;
}

export interface UpdateIOUResult {
  success: boolean;
  iou?: any;
  message?: string;
}

// WhatsApp Types
export interface WhatsAppMessage {
  from: string;
  id: string;
  timestamp: string;
  type: string;
  text?: { body: string };
}

export interface WhatsAppWebhookBody {
  object: string;
  entry: Array<{
    id: string;
    changes: Array<{
      value: {
        messaging_product: string;
        metadata: { phone_number_id: string };
        messages?: WhatsAppMessage[];
      };
    }>;
  }>;
}
