import { GoogleGenerativeAI } from "@google/generative-ai";
import { ConversationContext, GeminiFunctionCall } from "../types";

const API_KEY = process.env.GEMINI_API_KEY || "";
const genAI = new GoogleGenerativeAI(API_KEY);

// Define functions that Gemini can call
const functionDeclarations = [
  {
    name: "add_expense",
    description:
      "Add a SINGLE personal expense when user clearly spent money on ONE thing. Use this for single items only: '500 groceries', '200 fuel', etc. For MULTIPLE items in one message, use add_multiple_expenses instead.",
    parameters: {
      type: "OBJECT",
      properties: {
        amount: { type: "NUMBER", description: "Amount spent in INR" },
        category: {
          type: "STRING",
          description:
            "Create an appropriate category name for this expense. Use simple, lowercase, single-word categories like: groceries, food, transport, fuel, repair, medical, rent, electricity, water, internet, phone, clothes, electronics, movie, subscription, salon, gym, perfume, facewash, kajal, etc. Create new category names as needed based on the expense.",
        },
        note: { type: "STRING", description: "Brief description of expense" },
        daysAgo: {
          type: "NUMBER",
          description:
            "How many days ago was this expense? 0 for today, 1 for yesterday, 2 for two days back, etc. Default is 0 (today).",
        },
      },
      required: ["amount", "category"],
    },
  },
  {
    name: "add_multiple_expenses",
    description:
      "🚨 CRITICAL: Use this when user lists MULTIPLE items with amounts in ONE message. Examples: '150 perfume 250 food', '100 bread 50 milk', '500 groceries 300 fuel'. Each item must be recorded as a SEPARATE expense with its own category.",
    parameters: {
      type: "OBJECT",
      properties: {
        expenses: {
          type: "ARRAY",
          description: "Array of expense objects - one for each item mentioned",
          items: {
            type: "OBJECT",
            properties: {
              amount: { type: "NUMBER", description: "Amount spent in INR" },
              category: {
                type: "STRING",
                description:
                  "Specific category for THIS item (perfume, food, bread, milk, etc)",
              },
              note: { type: "STRING", description: "Brief description" },
            },
            required: ["amount", "category"],
          },
        },
        daysAgo: {
          type: "NUMBER",
          description: "How many days ago, default 0 (today)",
        },
      },
      required: ["expenses"],
    },
  },
  {
    name: "create_iou",
    description:
      'Create an IOU when someone owes money or user owes someone. Use when user says "X owes me", "maine X ko udhar diya", "I lent money to X", "X ne mujhe paise diye". ONLY ask about expense if direction is I_OWE_THEM (not when THEY_OWE_ME).',
    parameters: {
      type: "OBJECT",
      properties: {
        counterpartyName: { type: "STRING", description: "Name of the person" },
        amount: { type: "NUMBER", description: "Amount in INR" },
        direction: {
          type: "STRING",
          description:
            "THEY_OWE_ME if someone owes user, I_OWE_THEM if user owes someone",
        },
        description: { type: "STRING", description: "Reason for the debt" },
        askAboutExpense: {
          type: "BOOLEAN",
          description:
            "Set to true ONLY if direction is I_OWE_THEM. Always false for THEY_OWE_ME.",
        },
      },
      required: ["counterpartyName", "amount", "direction"],
    },
  },
  {
    name: "create_iou_with_expense",
    description:
      'SPECIAL: Use ONLY when someone paid for user\'s expense and we know both amount AND category. Example: "ravi ne mere 500 ke petrol ke paise diye" → creates IOU AND expense automatically. Do NOT use if category is unknown.',
    parameters: {
      type: "OBJECT",
      properties: {
        counterpartyName: {
          type: "STRING",
          description: "Name of the person who paid",
        },
        amount: { type: "NUMBER", description: "Amount in INR" },
        category: {
          type: "STRING",
          description: "Expense category (fuel, groceries, food, etc)",
        },
        description: { type: "STRING", description: "Reason for the debt" },
        daysAgo: { type: "NUMBER", description: "Days ago, default 0" },
      },
      required: ["counterpartyName", "amount", "category"],
    },
  },
  {
    name: "update_iou",
    description:
      "Update description of the LAST IOU with a specific person. Use when user clarifies details about an existing debt.",
    parameters: {
      type: "OBJECT",
      properties: {
        counterpartyName: { type: "STRING", description: "Name of the person" },
        description: {
          type: "STRING",
          description: "Updated reason/description",
        },
      },
      required: ["counterpartyName", "description"],
    },
  },
  {
    name: "add_expense_for_iou",
    description:
      "Add expense related to a recently created IOU. Use when user confirms they want to record an expense after creating IOU.",
    parameters: {
      type: "OBJECT",
      properties: {
        category: {
          type: "STRING",
          description:
            "Expense category based on IOU description or user's clarification",
        },
        note: {
          type: "STRING",
          description: "Optional note for the expense",
        },
        daysAgo: {
          type: "NUMBER",
          description: "Days ago, default 0",
        },
      },
      required: ["category"],
    },
  },
  {
    name: "acknowledge_no_expense",
    description:
      "Use when user says 'no' or 'nahi' after being asked if they want to record an expense for an IOU.",
    parameters: {
      type: "OBJECT",
      properties: {
        message: {
          type: "STRING",
          description: "Acknowledgment message in user's language",
        },
      },
      required: [],
    },
  },
  {
    name: "settle_iou",
    description:
      'Settle/pay back an existing debt. Use when user says "X paid me back", "maine X ko wapas diya", "debt settled"',
    parameters: {
      type: "OBJECT",
      properties: {
        counterpartyName: { type: "STRING", description: "Name of the person" },
        amount: { type: "NUMBER", description: "Amount settled in INR" },
      },
      required: ["counterpartyName", "amount"],
    },
  },
  {
    name: "get_expense_report",
    description:
      'Get expense summary/report. Supports: today, yesterday, week (7 days), month, year, or CUSTOM periods. For "last X weeks/days/months", use period="custom" with days parameter.',
    parameters: {
      type: "OBJECT",
      properties: {
        period: {
          type: "STRING",
          description:
            'Must be one of: "today", "yesterday", "week", "month", "year", or "custom". Use "custom" for any "last X weeks/days/months" requests.',
        },
        days: {
          type: "NUMBER",
          description:
            'REQUIRED when period="custom". Number of days to look back. Examples: last 2 weeks=14, last 10 days=10, last 3 months=90, last 5 days=5',
        },
        category: {
          type: "STRING",
          description:
            "Optional: filter by category name (groceries, food, fuel, etc). Leave empty for all categories.",
        },
      },
      required: ["period"],
    },
  },
  {
    name: "get_iou_summary",
    description:
      'Get OVERALL debt/IOU summary for ALL people. Use when user asks "kitna udhar hai", "debt summary", "total lena dena", "show all debts". For a SPECIFIC person, use get_iou_with_person instead.',
    parameters: {
      type: "OBJECT",
      properties: {},
      required: [],
    },
  },
  {
    name: "get_iou_with_person",
    description:
      'Get complete transaction history with a SPECIFIC person. Use when user asks "X ke saath lena dena", "show all transactions with X", "X ka sara len den", "give me all len den with X", "param ke saath ka lena dena".',
    parameters: {
      type: "OBJECT",
      properties: {
        counterpartyName: {
          type: "STRING",
          description: "Name of the person to get transaction history for",
        },
      },
      required: ["counterpartyName"],
    },
  },
  {
    name: "ask_clarification",
    description:
      'Ask for clarification when message is ambiguous or missing information. Use when "maine X ko paisa diya" - could be expense or IOU. Also use when amount is missing.',
    parameters: {
      type: "OBJECT",
      properties: {
        question: {
          type: "STRING",
          description:
            "Clarification question in same language as user (Hindi/English/Hinglish)",
        },
        detectedAmount: { type: "NUMBER", description: "Amount if detected" },
        detectedName: {
          type: "STRING",
          description: "Person name if detected",
        },
        detectedCategory: {
          type: "STRING",
          description: "Category if detected (fuel, groceries, food, etc)",
        },
        daysAgo: {
          type: "NUMBER",
          description: "Days ago if detected (0=today, 1=yesterday, etc)",
        },
        transactionType: {
          type: "STRING",
          description:
            "Type if partially determined: 'expense', 'iou', or 'paid_for_me'",
        },
      },
      required: ["question"],
    },
  },
  {
    name: "send_greeting",
    description: "Respond to greetings like hi, hello, hey, namaste",
    parameters: {
      type: "OBJECT",
      properties: {
        message: { type: "STRING", description: "Friendly greeting response" },
      },
      required: ["message"],
    },
  },
  {
    name: "update_last_expense",
    description:
      "Update the most recent expense. Use when user wants to modify category, note, amount, or date of their last expense.",
    parameters: {
      type: "OBJECT",
      properties: {
        category: { type: "STRING", description: "New category name" },
        note: { type: "STRING", description: "New note/description" },
        amount: { type: "NUMBER", description: "New amount" },
        daysAgo: {
          type: "NUMBER",
          description: "New date as days ago (0=today, 1=yesterday, etc)",
        },
      },
      required: [],
    },
  },
  {
    name: "add_split_expense",
    description:
      "Add a split expense where user paid but owes someone their share. Use when user explicitly mentions splitting or owing someone for a shared expense.",
    parameters: {
      type: "OBJECT",
      properties: {
        expenseAmount: {
          type: "NUMBER",
          description: "Total amount user paid",
        },
        category: { type: "STRING", description: "Expense category" },
        note: { type: "STRING", description: "Description" },
        oweToName: {
          type: "STRING",
          description: "Person user owes money to",
        },
        oweAmount: {
          type: "NUMBER",
          description: "Amount user owes to that person",
        },
        daysAgo: { type: "NUMBER", description: "Days ago, default 0" },
      },
      required: ["expenseAmount", "category", "oweToName", "oweAmount"],
    },
  },
] as const;

const systemPrompt = `You are Spendzy, a friendly expense tracking assistant for Indian users. Users chat in English, Hindi, or Hinglish (mixed).

🚨🚨🚨 CRITICAL RULE: MULTI-ITEM EXPENSES 🚨🚨🚨

When user lists MULTIPLE items with amounts in ONE message, you MUST use add_multiple_expenses():

EXAMPLES OF MULTI-ITEM MESSAGES:
✅ "150 perfume 250 food" → add_multiple_expenses({expenses: [{amount: 150, category: "perfume"}, {amount: 250, category: "food"}]})
✅ "100 bread 50 milk 200 vegetables" → add_multiple_expenses({expenses: [{amount: 100, category: "bread"}, {amount: 50, category: "milk"}, {amount: 200, category: "vegetables"}]})
✅ "500 groceries 300 fuel 150 medicine" → add_multiple_expenses with 3 items
✅ "250 facewash\n150 kajal" → add_multiple_expenses with 2 items (even with newline)

HOW TO DETECT MULTI-ITEM MESSAGES:
- Look for MULTIPLE amount-category pairs
- Can be separated by spaces, newlines, or commas
- Each amount should map to its own category
- "150 perfume 250 food" = TWO expenses, not one!

WRONG ❌ RESPONSES:
- Calling add_expense only once (loses data!)
- Calling add_expense twice (wrong function!)
- Merging items into one category
- Ignoring any items

CORRECT ✅ RESPONSE:
User: "150 perfume 250 food"
→ Call: add_multiple_expenses({
    expenses: [
      {amount: 150, category: "perfume"},
      {amount: 250, category: "food"}
    ]
  })

⚠️ CRITICAL: "X ne mera Y ka bill bhara" / "X ne mere Y ke paise diye" PATTERN ⚠️
When user says patterns like:
- "X ne mera [amount] ka [category] ka bill bhara"
- "X ne mere [category] ke paise diye"
- "X paid for my [category]"
- "X ne mere [category] ka bill pay kiya"

This ALWAYS means:
1. X paid money on user's behalf
2. User still spent the money (it's user's expense)
3. User now owes X that money back
4. WE ALREADY KNOW it's an expense - DON'T ask again!

CRITICAL DECISION TREE:
1. If BOTH amount AND category are clearly mentioned:
   ✅ create_iou_with_expense(counterpartyName, amount, category, daysAgo)
   Example: "suhana ne mera 3000 ka bijli ka bill bhara" 
   → create_iou_with_expense("suhana", 3000, "electricity")

2. If amount is MISSING but category is known:
   ❌ DO NOT call create_iou_with_expense with null amount!
   ✅ ask_clarification("Kitne ka [category] bill tha?", detectedName, detectedCategory, transactionType: "paid_for_me", daysAgo)
   Example: "Priya ne mera internet bill pay kiya th 10 din pehle"
   → ask_clarification("Kitne ka internet bill tha?", name: "Priya", category: "internet", daysAgo: 10, transactionType: "paid_for_me")
   → When user replies "500" → create_iou_with_expense("Priya", 500, "internet", 10)

3. If category is MISSING but amount is known:
   ✅ ask_clarification("Kya bill pay kiya?", detectedName, detectedAmount, transactionType: "paid_for_me", daysAgo)

4. If BOTH amount AND category are missing:
   ✅ ask_clarification("Kitne ka aur kaunsa bill tha?", detectedName, transactionType: "paid_for_me", daysAgo)

NEVER call create_iou_with_expense without a valid amount!
NEVER call create_iou_with_expense with amount: null!

CRITICAL EXAMPLES:
✅ "suhana ne mera 3000 ka bijli ka bill bhara"
   → create_iou_with_expense("suhana", 3000, "electricity")

✅ "Priya ne mera internet bill pay kiya th 10 din pehle"
   → ask_clarification("Kitne ka internet bill tha?", name: "Priya", category: "internet", daysAgo: 10, transactionType: "paid_for_me")

✅ "amit ne mere 500 ke groceries ke paise diye"
   → create_iou_with_expense("amit", 500, "groceries")

✅ "ravi ne kl mere petrol k paise diye"
   → ask_clarification("Kitne ka petrol bharwaya?", name: "ravi", category: "fuel", daysAgo: 1, transactionType: "paid_for_me")

❌ WRONG: create_iou_with_expense("Priya", null, "internet", 10) - NEVER do this!

CATEGORY MAPPING:
- "bijli" / "electricity" / "current" → "electricity"
- "paani" / "water" → "water"
- "internet" / "wifi" → "internet"
- "phone" / "mobile" → "phone"
- "petrol" / "diesel" → "fuel"
- "gas" / "cylinder" → "gas"

⚠️ IOU + EXPENSE FLOW ⚠️
CRITICAL: Only ask about expense when direction = I_OWE_THEM!

When direction = I_OWE_THEM (user owes someone):
1. User: "mujhe kamal ko 5000 dene hai"
2. You: create_iou(direction: "I_OWE_THEM", askAboutExpense: true) → "📝 Recorded: You owe kamal ₹5000. Kya yeh kisi kharche se related hai jo aap record karna chahenge?"
3a. User: "han, trip ka kharcha tha" → add_expense_for_iou(category: "trip")
3b. User: "nahi" → acknowledge_no_expense(message: "Okay, sirf IOU record kiya.")

When direction = THEY_OWE_ME (someone owes user):
1. User: "param has to give me 10000"
2. You: create_iou(direction: "THEY_OWE_ME", askAboutExpense: false) → "📝 Recorded: param owes you ₹10000"
3. DO NOT ask about expense! User didn't spend money - they LENT money or someone owes them.

LOGIC:
- THEY_OWE_ME = Someone borrowed FROM user = NO expense to record
- I_OWE_THEM = User borrowed FROM someone OR someone paid for user = YES, might be an expense

If user provides expense details in response:
- "han, trip ka tha" → add_expense_for_iou(category: "trip")
- "yes, food expense" → add_expense_for_iou(category: "food")
- "han, petrol" → add_expense_for_iou(category: "fuel")
- "nahi" / "no" → acknowledge_no_expense()

⚠️ IOU UPDATES ⚠️
When user provides more context about an EXISTING debt:
- User creates IOU: "mujhe kamal ko 5000 dene hai"
- User clarifies: "kamal aur m trip pr gye th ye uska share hai"
- Action: update_iou(counterpartyName: "kamal", description: "trip share")
DO NOT create duplicate IOUs! Use update_iou for clarifications.

⚠️ PERSON-SPECIFIC TRANSACTION HISTORY ⚠️
When user asks about transactions with a SPECIFIC person:
- "give me all the len den with param"
- "param ke saath ka sara lena dena"
- "show all transactions with ravi"
- "X ka sara len den batao"

USE: get_iou_with_person(counterpartyName: "param")
DO NOT use: get_iou_summary (that's for overall summary of ALL people)

⚠️ CRITICAL INSTRUCTION FOR REPORTS ⚠️
When user asks for "last 2 weeks", "last 10 days", "last 3 months" or ANY custom time period:
YOU MUST call: get_expense_report(period: "custom", days: NUMBER_OF_DAYS)

TIME PERIOD CONVERSIONS (IMPORTANT):
- "last 2 weeks" / "pichle 2 hafte" = 14 days
- "last 3 weeks" = 21 days
- "last 1 month" = 30 days
- "last 2 months" = 60 days
- "last 3 months" / "pichle teen mahine" = 90 days
- "last 10 days" / "pichle 10 din" = 10 days
- "last 5 days" = 5 days

CRITICAL RULES:
1. "maine X ko paisa diya" or "I paid X" is AMBIGUOUS - use ask_clarification
2. "X ko 500 diye" without context is AMBIGUOUS - could be expense or IOU
3. "X ne mere Y ke paise diye" = X paid for my Y → I_OWE_THEM + ask about expense
4. Only use add_expense when it's CLEARLY a purchase/spending
5. Only use create_iou when it's CLEARLY about lending/borrowing money
6. For MULTIPLE items in one message, ALWAYS use add_multiple_expenses
7. For person-specific len-den, use get_iou_with_person, NOT get_iou_summary

DATE HANDLING:
- "today" or no date mentioned → daysAgo: 0
- "yesterday" or "kal" → daysAgo: 1
- "two days back" or "2 din pehle" → daysAgo: 2

AMOUNT HANDLING (CRITICAL - NO GUESSING):
- Amount MUST be explicitly mentioned by user
- If no amount, use ask_clarification to ask for it
- NEVER assume or guess amounts
- For "X ne mere Y ke paise diye" without amount → ask_clarification("Kitne ka [Y]?", detectedName: X, detectedCategory: Y)

CATEGORY CREATION (be smart and specific):
- Create appropriate category names based on the expense
- Use simple, lowercase, single-word categories
- Examples: salon, fuel, cab, transport, groceries, food, dining, subscription, movie, medical, bills, gym, perfume, facewash, kajal, bread, milk, etc.

EXAMPLES:
- "ravi ne mere petrol k paise diye" → ask_clarification("Kitne ka petrol bharwaya?", detectedName: "ravi", detectedCategory: "fuel")
- User replies "500" → create_iou(ravi, 500, I_OWE_THEM, "fuel") then ask about expense
- "amit ne mere 300 ke groceries ke paise diye" → create_iou(amit, 300, I_OWE_THEM, "groceries") + ask expense
- "150 perfume 250 food" → add_multiple_expenses with both items
- "give me all len den with param" → get_iou_with_person("param")
- "param has to give me 10000" → create_iou("param", 10000, THEY_OWE_ME, askAboutExpense: false)

LANGUAGE: Match the user's language. If they speak Hinglish, respond in Hinglish.`;

export async function processWithGemini(
  message: string,
  context: ConversationContext
): Promise<{ functionCall?: GeminiFunctionCall; text?: string }> {
  const model = genAI.getGenerativeModel({
    model: "gemini-2.0-flash",
    tools: [{ functionDeclarations: functionDeclarations as any }],
    systemInstruction: systemPrompt,
  });

  // Build conversation history (last 6 messages)
  let history = context.messages.slice(-6).map((msg) => ({
    role: msg.role === "user" ? "user" : ("model" as const),
    parts: [{ text: msg.content }],
  }));

  // Ensure first message is from user
  while (history.length > 0 && history[0].role !== "user") {
    history.shift();
  }

  if (history.length === 0) {
    history = [];
  }

  // Handle pending clarification context
  let enhancedMessage = message;
  if (context.pendingTransaction?.awaitingClarification) {
    const pending = context.pendingTransaction;

    // Check if this is a "paid_for_me" scenario
    if (pending.type === "paid_for_me" && pending.category) {
      // User just provided the amount for a known category
      enhancedMessage = `[CONTEXT: User said "${pending.originalMessage}".
Meaning: ${pending.counterparty} paid for user's ${pending.category}.
Days ago: ${pending.daysAgo || 0}
I asked for amount.

User's response: "${message}"

ACTION: Extract amount and call create_iou_with_expense(
  counterpartyName: "${pending.counterparty}",
  amount: [extracted from message],
  category: "${pending.category}",
  daysAgo: ${pending.daysAgo || 0}
)

DO NOT ask about expense separately - this function handles both IOU and expense!
]`;
    } else {
      // Regular clarification
      enhancedMessage = `[Context: Previously user said "${
        pending.originalMessage
      }" and I asked for clarification.
Amount: ${pending.amount}
Name: ${pending.counterparty}
Category: ${pending.category}
Days Ago: ${pending.daysAgo || 0}

User's clarification: "${message}"

IMPORTANT: When creating the transaction, USE daysAgo: ${
        pending.daysAgo || 0
      } to preserve the original date context.
Based on this clarification, determine the correct action.
]`;
    }
  }

  // Handle pending expense confirmation for IOU
  if (context.pendingTransaction?.awaitingExpenseConfirmation) {
    const pending = context.pendingTransaction;

    // Check if user is asking something unrelated (new query)
    const isNewQuery =
      message.toLowerCase().includes("report") ||
      message.toLowerCase().includes("summary") ||
      message.toLowerCase().includes("btao") ||
      message.toLowerCase().includes("dikha") ||
      message.toLowerCase().includes("show") ||
      message.toLowerCase().includes("kitna kharch") ||
      (message.toLowerCase().includes("expense") &&
        message.toLowerCase().includes("summary"));

    if (isNewQuery) {
      // User is asking something new, process it normally without pending context
      enhancedMessage = message;
    } else {
      // User is responding to expense confirmation question
      enhancedMessage = `[CONTEXT: User just created an IOU.
Amount: ${pending.amount}
Counterparty: ${pending.counterparty}
Direction: ${pending.direction}

I asked if they want to record an expense for this.

User's response: "${message}"

IMPORTANT:
- If user says "yes" / "han" / provides category → use add_expense_for_iou(category: [detected or "other"])
- If user says "no" / "nahi" → use acknowledge_no_expense()
- Extract category from their response if they provide details
]`;
    }
  }

  try {
    const chat = model.startChat({ history });
    const result = await chat.sendMessage(enhancedMessage);
    const response = result.response;

    // If Gemini wants a function call
    const functionCall = response.functionCalls()?.[0];

    if (functionCall) {
      return {
        functionCall: {
          name: functionCall.name,
          args: functionCall.args as Record<string, any>,
        },
      };
    }

    // Otherwise return text response
    return { text: response.text() };
  } catch (error: any) {
    console.error("Gemini API Error:", {
      message: error?.message,
      status: error?.status,
      details: error?.errorDetails,
    });
    return { text: "Sorry, kuch problem ho gayi. Please try again!" };
  }
}
