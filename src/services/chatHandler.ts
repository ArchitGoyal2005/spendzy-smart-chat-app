import { processWithGemini } from "./gemini";
import {
  getContext,
  addMessage,
  setPendingTransaction,
  clearPendingTransaction,
  setLastSplitExpense,
} from "./context";
import {
  addExpense,
  getExpenseReport,
  updateLastExpense,
  getOrCreateUser,
} from "./expense";
import {
  createIOU,
  settleIOU,
  getIOUSummary,
  getIOUWithPerson,
  updateIOUDescription,
  updateIOUAmount,
} from "./iou";
import { GeminiFunctionCall } from "../types";
import prisma from "../db";

export async function handleMessage(
  phone: string,
  message: string
): Promise<string> {
  console.log(`📩 Message from ${phone}: ${message}`);

  // Get conversation context
  const context = getContext(phone);

  // Check if user is starting a new query while there's a pending transaction
  const isNewQuery =
    message.toLowerCase().includes("report") ||
    message.toLowerCase().includes("summary") ||
    message.toLowerCase().includes("btao") ||
    message.toLowerCase().includes("btana") ||
    message.toLowerCase().includes("dikha") ||
    message.toLowerCase().includes("show") ||
    message.toLowerCase().includes("debt") ||
    message.toLowerCase().includes("lena dena") ||
    message.toLowerCase().includes("len den") ||
    (message.toLowerCase().includes("expense") &&
      !message.toLowerCase().includes("kharche se related")) ||
    (message.toLowerCase().includes("kharch") &&
      (message.toLowerCase().includes("kitna") ||
        message.toLowerCase().includes("total")));

  // If it's clearly a new query and there's a pending transaction, clear it
  if (isNewQuery && context.pendingTransaction) {
    console.log("🔄 Clearing stale pending transaction for new query");
    clearPendingTransaction(phone);
  }

  // Add user message to context
  addMessage(phone, "user", message);

  // Pre-process: Check for custom time periods in report requests
  const customPeriod = detectCustomPeriod(message);
  if (customPeriod.detected) {
    console.log(`🔍 Detected custom period: ${customPeriod.days} days`);
    const category = detectCategoryFromMessage(message);
    const report = await getExpenseReport(
      phone,
      "custom",
      category,
      customPeriod.days
    );

    let response = `📊 ${report.period} Expense Report`;
    if (report.filteredCategory) {
      response += ` (${capitalize(report.filteredCategory)})`;
    }
    response += `\n💰 Total: ₹${report.total}\n`;

    if (report.message) {
      response += `\n${report.message}`;
    } else if (report.categories && report.categories.length > 0) {
      response += `\n📈 Category Breakdown:\n`;
      report.categories.forEach((cat) => {
        response += `• ${capitalize(cat.name)}: ₹${cat.amount} (${
          cat.percentage
        }%)\n`;
      });
    } else {
      response += `\nNo expenses recorded for this period.`;
    }

    addMessage(phone, "assistant", response);
    console.log(`📤 Response: ${response}`);
    return response;
  }

  // Process with Gemini
  const result = await processWithGemini(message, context);

  let response: string;

  try {
    if (result.functionCall) {
      response = await executeFunctionCall(phone, result.functionCall, message);
    } else {
      response = result.text || "Sorry, I didn't understand. Please try again!";
    }
  } catch (executeError: any) {
    console.error("Execute function error:", executeError);
    response = `Error: ${executeError?.message || "Unknown error occurred"}`;
  }

  // Add assistant response to context
  addMessage(phone, "assistant", response);

  console.log(`📤 Response: ${response}`);
  return response;
}

async function executeFunctionCall(
  phone: string,
  functionCall: GeminiFunctionCall,
  originalMessage: string
): Promise<string> {
  const { name, args } = functionCall;

  console.log(`🔧 Function: ${name}`, JSON.stringify(args, null, 2));

  try {
    console.log(`Executing function: ${name}`);

    switch (name) {
      case "add_expense": {
        const { amount, category, note, daysAgo = 0 } = args;

        console.log(`💰 Adding expense:`, { amount, category, note, daysAgo });

        if (!amount || amount <= 0) {
          return "Kitna paisa spend kiya? Please tell me the amount.";
        }

        if (!category || category.trim() === "") {
          return "Kis category mein kharcha hua? (food, transport, etc.)";
        }

        const result = await addExpense(phone, amount, category, note, daysAgo);
        clearPendingTransaction(phone);

        const dateStr = formatExpenseDate(result.expenseDate, daysAgo);

        console.log(
          `✅ Added expense: ₹${amount} for ${result.expense.category.name}, DB ID: ${result.expense.id}`
        );

        return `✅ Added ₹${amount} expense for ${
          result.expense.category.name
        }${note ? ` (${note})` : ""}${dateStr}
📊 Monthly total: ₹${result.monthlyTotal}`;
      }

      case "add_multiple_expenses": {
        const { expenses, daysAgo = 0 } = args;

        console.log(
          `📦 Adding multiple expenses:`,
          JSON.stringify(expenses, null, 2)
        );

        if (!expenses || expenses.length === 0) {
          return "Please tell me what expenses you want to add.";
        }

        const results = [];
        let totalAmount = 0;

        for (const expense of expenses) {
          const { amount, category, note } = expense;

          console.log(`➕ Processing: ₹${amount} for ${category}`);

          if (!amount || amount <= 0 || !category) {
            console.warn(`⚠️ Skipping invalid expense:`, expense);
            continue;
          }

          try {
            const result = await addExpense(
              phone,
              amount,
              category,
              note,
              daysAgo
            );
            console.log(
              `✅ Successfully added: ₹${amount} for ${result.expense.category.name}, DB ID: ${result.expense.id}`
            );
            results.push({
              amount,
              category: result.expense.category.name,
              success: true,
            });
            totalAmount += amount;
          } catch (error) {
            console.error(`❌ Failed to add expense: ${category}`, error);
            results.push({
              amount,
              category,
              success: false,
            });
          }
        }

        clearPendingTransaction(phone);

        if (results.length === 0) {
          return "Could not add any expenses. Please try again.";
        }

        // Get updated monthly total
        const user = await getOrCreateUser(phone);
        const startOfMonth = new Date();
        startOfMonth.setDate(1);
        startOfMonth.setHours(0, 0, 0, 0);

        const monthlyExpenses = await prisma.expense.aggregate({
          where: {
            userId: user.id,
            date: { gte: startOfMonth },
          },
          _sum: { amount: true },
        });

        const dateStr = formatExpenseDate(new Date(), daysAgo);

        let response = "✅ Added expenses:\n";
        results.forEach((r) => {
          if (r.success) {
            response += `• ₹${r.amount} for ${r.category}\n`;
          }
        });

        if (dateStr) {
          response = response.trim() + dateStr + "\n";
        }

        response += `📊 Monthly total: ₹${monthlyExpenses._sum.amount || 0}`;

        return response;
      }

      case "add_split_expense": {
        const {
          expenseAmount,
          category,
          note,
          oweToName,
          oweAmount,
          daysAgo = 0,
        } = args;

        if (!expenseAmount || !category || !oweToName || !oweAmount) {
          return "Missing information. Please provide expense amount, category, and who you owe.";
        }

        try {
          const expenseResult = await addExpense(
            phone,
            expenseAmount,
            category,
            note,
            daysAgo
          );

          const iou = await createIOU(
            phone,
            oweToName,
            oweAmount,
            "I_OWE_THEM",
            note
          );

          setLastSplitExpense(phone, {
            iouId: iou.id,
            counterparty: oweToName,
            originalAmount: oweAmount,
            timestamp: Date.now(),
          });

          clearPendingTransaction(phone);

          const dateStr = formatExpenseDate(expenseResult.expenseDate, daysAgo);

          return `✅ Added ₹${expenseAmount} expense for ${category}${dateStr}
📝 Recorded: You owe ${oweToName} ₹${oweAmount}
📊 Monthly total: ₹${expenseResult.monthlyTotal}`;
        } catch (splitError: any) {
          console.error("Split expense error:", splitError);
          return `Error creating split expense: ${
            splitError?.message || "Unknown error"
          }`;
        }
      }

      case "update_last_expense": {
        const { category, note, daysAgo, amount } = args;
        const context = getContext(phone);

        const result = await updateLastExpense(
          phone,
          category,
          note,
          daysAgo,
          amount
        );

        if (!result.success) {
          return result.message || "No recent expense found to update.";
        }

        let response = `✅ Updated expense`;

        const updates = [];
        if (amount) {
          updates.push(`amount to ₹${amount}`);
        }
        if (category) {
          updates.push(`category to ${result.expense.category.name}`);
        }
        if (note) {
          updates.push(`note to "${note}"`);
        }
        if (daysAgo !== undefined) {
          const dateStr = formatExpenseDate(result.expense.date, daysAgo);
          if (dateStr) {
            updates.push(`date to ${dateStr.trim().replace(/[()]/g, "")}`);
          }
        }

        if (updates.length > 0) {
          response += `: ${updates.join(", ")}`;
        }

        // Check if this was a split expense and update IOU if amount changed
        if (amount && context.lastSplitExpense) {
          const splitInfo = context.lastSplitExpense;
          const timeDiff = Date.now() - splitInfo.timestamp;
          if (timeDiff < 2 * 60 * 1000) {
            const iouUpdateResult = await updateIOUAmount(
              splitInfo.iouId,
              amount
            );

            if (iouUpdateResult.success) {
              response += `\n📝 Also updated debt: You owe ${splitInfo.counterparty} ₹${amount}`;
            }
          }
        }

        response += `\n📊 Monthly total: ₹${result.monthlyTotal}`;

        return response;
      }

      case "create_iou": {
        const {
          counterpartyName,
          amount,
          direction,
          description,
          askAboutExpense,
        } = args;

        const context = getContext(phone);
        const daysAgo = context.pendingTransaction?.daysAgo || 0;

        // Check if this is a "paid_for_me" scenario from clarification
        const isPaidForMe = context.pendingTransaction?.type === "paid_for_me";

        // If this was from a paid_for_me clarification, DON'T ask about expense
        // The category is already known, so suggest using create_iou_with_expense instead
        if (isPaidForMe && context.pendingTransaction?.category) {
          const category = context.pendingTransaction.category;
          clearPendingTransaction(phone);

          // Instead of just creating IOU, also create the expense
          const iou = await createIOU(
            phone,
            counterpartyName,
            amount,
            direction,
            description || category,
            daysAgo
          );

          const expenseResult = await addExpense(
            phone,
            amount,
            category,
            `Paid by ${counterpartyName}`,
            daysAgo
          );

          const dateStr = formatExpenseDate(expenseResult.expenseDate, daysAgo);

          return `📝 Recorded: You owe ${counterpartyName} ₹${amount} for ${category}${dateStr}
✅ Added ₹${amount} expense for ${category}${dateStr}
📊 Monthly total: ₹${expenseResult.monthlyTotal}`;
        }

        // Regular IOU creation flow
        const wasFromClarification =
          context.pendingTransaction?.awaitingClarification && !isPaidForMe;

        const iou = await createIOU(
          phone,
          counterpartyName,
          amount,
          direction,
          description,
          daysAgo
        );

        // CRITICAL: Only ask about expense if direction is I_OWE_THEM
        // When THEY_OWE_ME, user didn't spend money, so no expense to record!
        const shouldAskExpense =
          direction === "I_OWE_THEM" &&
          askAboutExpense !== false &&
          !wasFromClarification;

        if (shouldAskExpense) {
          setPendingTransaction(phone, {
            type: "iou_created",
            amount,
            counterparty: counterpartyName,
            direction,
            iouId: iou.id,
            category: context.pendingTransaction?.category,
            daysAgo: daysAgo,
            awaitingExpenseConfirmation: true,
          });
        } else {
          clearPendingTransaction(phone);
        }

        const dateStr =
          daysAgo > 0 ? ` ${formatExpenseDate(iou.createdAt, daysAgo)}` : "";

        let response = "";
        if (direction === "THEY_OWE_ME") {
          response = `📝 Recorded: ${counterpartyName} owes you ₹${amount}${
            description ? ` for ${description}` : ""
          }${dateStr}`;
        } else {
          response = `📝 Recorded: You owe ${counterpartyName} ₹${amount}${
            description ? ` for ${description}` : ""
          }${dateStr}`;
        }

        // Only ask about expense if specifically needed (I_OWE_THEM only)
        if (shouldAskExpense) {
          response += `\n\n💡 Kya yeh kisi kharche se related hai jo aap record karna chahenge?`;
        }

        return response;
      }

      case "create_iou_with_expense": {
        const {
          counterpartyName,
          amount,
          category,
          description,
          daysAgo = 0,
        } = args;

        console.log(`🔗 Creating IOU with expense:`, {
          counterpartyName,
          amount,
          category,
          daysAgo,
        });

        if (!counterpartyName || !amount || !category) {
          return "Missing required information. Please provide person name, amount, and category.";
        }

        try {
          // Create IOU first (with date)
          const iou = await createIOU(
            phone,
            counterpartyName,
            amount,
            "I_OWE_THEM",
            description || category,
            daysAgo
          );

          console.log(`✅ Created IOU: ID ${iou.id}`);

          // Create expense automatically (with same date)
          const expenseResult = await addExpense(
            phone,
            amount,
            category,
            `Paid by ${counterpartyName}`,
            daysAgo
          );

          console.log(
            `✅ Created expense: ID ${expenseResult.expense.id}, Category: ${expenseResult.expense.category.name}`
          );

          clearPendingTransaction(phone);

          const dateStr = formatExpenseDate(expenseResult.expenseDate, daysAgo);

          return `📝 Recorded: You owe ${counterpartyName} ₹${amount} for ${expenseResult.expense.category.name}${dateStr}
✅ Added ₹${amount} expense for ${expenseResult.expense.category.name}${dateStr}
📊 Monthly total: ₹${expenseResult.monthlyTotal}`;
        } catch (error: any) {
          console.error("create_iou_with_expense error:", error);
          return `Error: ${error?.message || "Failed to record transaction"}`;
        }
      }

      case "update_iou": {
        const { counterpartyName, description } = args;

        const result = await updateIOUDescription(
          phone,
          counterpartyName,
          description
        );

        if (!result.success || !result.iou) {
          return `❌ ${result.message || "Failed to update debt record"}`;
        }

        const direction = result.iou.amount > 0 ? "owes you" : "you owe";

        // Clear pending transaction after updating IOU description
        clearPendingTransaction(phone);

        return `✅ Updated: ${
          direction === "owes you"
            ? counterpartyName + " owes you"
            : "You owe " + counterpartyName
        } ₹${Math.abs(result.iou.amount)} for ${description}`;
      }

      case "add_expense_for_iou": {
        const { category, note, daysAgo } = args;
        const context = getContext(phone);

        if (!context.pendingTransaction?.awaitingExpenseConfirmation) {
          return "No pending debt to create expense for. Please record the debt first.";
        }

        const { amount, counterparty, direction } = context.pendingTransaction;

        const finalDaysAgo =
          daysAgo !== undefined
            ? daysAgo
            : context.pendingTransaction.daysAgo || 0;

        if (!amount) {
          return "Amount information is missing. Please record the debt again.";
        }

        const expenseAmount = amount;

        const result = await addExpense(
          phone,
          expenseAmount,
          category,
          note ||
            `${direction === "I_OWE_THEM" ? "Paid with" : "Split with"} ${
              counterparty || ""
            }`,
          finalDaysAgo
        );

        clearPendingTransaction(phone);

        const dateStr = formatExpenseDate(result.expenseDate, finalDaysAgo);

        return `✅ Added ₹${expenseAmount} expense for ${category}${dateStr}
📊 Monthly total: ₹${result.monthlyTotal}`;
      }

      case "acknowledge_no_expense": {
        const { message } = args;
        clearPendingTransaction(phone);
        return message || "Okay, bas udhar record kiya hai.";
      }

      case "settle_iou": {
        const { counterpartyName, amount } = args;
        const result = await settleIOU(phone, counterpartyName, amount);
        clearPendingTransaction(phone);

        if (!result.success) {
          return `❌ ${result.message}`;
        }

        return `✅ Settled ₹${result.totalSettled} with ${counterpartyName}`;
      }

      case "get_expense_report": {
        const { period, category, days } = args;
        const report = await getExpenseReport(
          phone,
          period || "month",
          category,
          days
        );

        let response = `📊 ${report.period} Expense Report`;

        if (report.filteredCategory) {
          response += ` (${capitalize(report.filteredCategory)})`;
        }
        response += `\n`;
        response += `💰 Total: ₹${report.total}\n`;

        if (report.message) {
          response += `\n${report.message}`;
        } else if (report.categories && report.categories.length > 0) {
          response += `\n📈 Category Breakdown:\n`;
          report.categories.forEach((cat) => {
            response += `• ${capitalize(cat.name)}: ₹${cat.amount} (${
              cat.percentage
            }%)\n`;
          });
        } else {
          response += `\nNo expenses recorded for this period.`;
        }

        return response;
      }

      case "get_iou_summary": {
        const summary = await getIOUSummary(phone);

        let response = `📋 Lena-Dena Summary\n`;
        response += `💚 Aapko milna hai: ₹${summary.totalOwedToMe}\n`;
        response += `💔 Aapko dena hai: ₹${summary.totalIOwe}\n`;
        response += `📊 Net: ${summary.netBalance >= 0 ? "+" : ""}₹${
          summary.netBalance
        }\n\n`;

        if (summary.breakdown.length > 0) {
          response += `📝 Details:\n`;
          summary.breakdown.forEach((item) => {
            if (item.direction === "THEY_OWE_ME") {
              response += `• ${item.name} aapko dega ₹${item.amount}\n`;
            } else {
              response += `• Aap ${item.name} ko doge ₹${item.amount}\n`;
            }
          });
        } else {
          response += `Koi baaki nahi! 🎉`;
        }

        return response;
      }

      case "get_iou_with_person": {
        const { counterpartyName } = args;

        if (!counterpartyName) {
          return "Kis person ke saath ka lena-dena dekhna hai?";
        }

        const result = await getIOUWithPerson(phone, counterpartyName);

        if (!result.success || result.transactions.length === 0) {
          return `${counterpartyName} ke saath koi lena-dena record nahi hai.`;
        }

        let response = `📋 ${capitalize(
          counterpartyName
        )} ke saath Lena-Dena:\n\n`;
        response += `📝 Transaction History:\n`;

        result.transactions.forEach((txn) => {
          const dateStr = new Date(txn.createdAt).toLocaleDateString("en-IN", {
            day: "numeric",
            month: "short",
          });

          if (txn.amount > 0) {
            // They owe user
            response += `• ${dateStr}: ${capitalize(
              counterpartyName
            )} owes you ₹${Math.abs(txn.amount)}`;
          } else {
            // User owes them
            response += `• ${dateStr}: You owe ${capitalize(
              counterpartyName
            )} ₹${Math.abs(txn.amount)}`;
          }

          if (txn.description) {
            response += ` (${txn.description})`;
          }

          if (txn.status === "SETTLED") {
            response += ` ✅ Settled`;
          } else if (
            txn.status === "PARTIALLY_SETTLED" &&
            txn.settledAmount > 0
          ) {
            response += ` [₹${txn.settledAmount} settled]`;
          }

          response += `\n`;
        });

        response += `\n💰 Net Balance: `;
        if (result.netBalance > 0) {
          response += `${capitalize(counterpartyName)} aapko dega ₹${
            result.netBalance
          }`;
        } else if (result.netBalance < 0) {
          response += `Aap ${capitalize(counterpartyName)} ko doge ₹${Math.abs(
            result.netBalance
          )}`;
        } else {
          response += `All clear! 🎉`;
        }

        return response;
      }

      case "ask_clarification": {
        const {
          question,
          detectedAmount,
          detectedName,
          detectedCategory,
          daysAgo,
          transactionType,
        } = args;

        let detectedIntent = transactionType;

        // Detect split expense patterns
        if (
          originalMessage.toLowerCase().includes("paid for my") ||
          originalMessage.toLowerCase().includes("ne mera") ||
          originalMessage.toLowerCase().includes("mera share")
        ) {
          detectedIntent = "split_expense";
        }

        // Detect IOU patterns (someone gave me money)
        if (
          originalMessage.toLowerCase().includes("ne mere") ||
          originalMessage.toLowerCase().includes("ne mujhe") ||
          originalMessage.toLowerCase().includes("gave me") ||
          originalMessage.toLowerCase().includes("paid for me")
        ) {
          detectedIntent = "iou";
        }

        // Extract description from original message for IOU
        let detectedDescription = undefined;
        if (detectedIntent === "iou") {
          const msg = originalMessage.toLowerCase();
          // Try to extract what the money was for
          const patterns = [/(?:mere|mera|my)\s+(\w+)/i, /(?:for|ke)\s+(\w+)/i];

          for (const pattern of patterns) {
            const match = msg.match(pattern);
            if (match && match[1] && match[1] !== "paise") {
              detectedDescription = match[1];
              break;
            }
          }
        }

        setPendingTransaction(phone, {
          type: detectedIntent || "expense",
          amount: detectedAmount,
          counterparty: detectedName,
          category: detectedCategory,
          daysAgo: daysAgo !== undefined ? daysAgo : 0,
          originalMessage,
          awaitingClarification: true,
        });

        return question;
      }

      case "send_greeting": {
        const { message } = args;
        return (
          message ||
          `Hello! 👋 I'm Spendzy, your expense tracker.

You can tell me things like:
• "500 ka grocery liya"
• "Ravi mera 200 dega"
• "kal petrol pe 1000 spend kiya"
• "Show my monthly expenses"
• "Show grocery expenses for this week"

How can I help you today?`
        );
      }

      default:
        console.error(`❌ Unknown function name: "${name}"`);
        console.error("Available cases:", [
          "add_expense",
          "add_multiple_expenses",
          "add_split_expense",
          "update_last_expense",
          "create_iou",
          "create_iou_with_expense",
          "update_iou",
          "add_expense_for_iou",
          "acknowledge_no_expense",
          "settle_iou",
          "get_expense_report",
          "get_iou_summary",
          "get_iou_with_person",
          "ask_clarification",
          "send_greeting",
        ]);
        return "Sorry, I couldn't process that. Please try again!";
    }
  } catch (error: any) {
    console.error(`Error executing ${name}:`, error);
    console.error("Error details:", {
      name: error?.name,
      message: error?.message,
      stack: error?.stack,
    });
    return `Something went wrong: ${
      error?.message || "Unknown error"
    }. Please try again!`;
  }
}

function capitalize(str: string): string {
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function formatExpenseDate(expenseDate: Date, daysAgo: number): string {
  if (daysAgo === 0) {
    return "";
  } else if (daysAgo === 1) {
    return " (yesterday)";
  } else if (daysAgo === 2) {
    return " (2 days ago)";
  } else if (daysAgo <= 7) {
    return ` (${daysAgo} days ago)`;
  } else {
    const options: Intl.DateTimeFormatOptions = {
      day: "numeric",
      month: "short",
    };
    return ` (${expenseDate.toLocaleDateString("en-IN", options)})`;
  }
}

function detectCustomPeriod(message: string): {
  detected: boolean;
  days?: number;
} {
  const msg = message.toLowerCase();

  const isReportRequest =
    msg.includes("expense") ||
    msg.includes("report") ||
    msg.includes("kharch") ||
    msg.includes("spend") ||
    msg.includes("kitna") ||
    msg.includes("show") ||
    msg.includes("summary") ||
    msg.includes("btao") ||
    msg.includes("dikha");

  if (!isReportRequest) {
    return { detected: false };
  }

  const weeksMatch = msg.match(
    /last\s+(\d+|two|three|teen|do)\s+weeks?|pichle\s+(\d+|do|teen)\s+hafte?/i
  );
  if (weeksMatch) {
    let num = 1;
    const numStr = (weeksMatch[1] || weeksMatch[2] || "").toLowerCase();

    if (numStr === "two" || numStr === "do" || numStr === "2") num = 2;
    else if (numStr === "three" || numStr === "teen" || numStr === "3") num = 3;
    else if (!isNaN(parseInt(numStr))) num = parseInt(numStr);

    return { detected: true, days: num * 7 };
  }

  const daysMatch = msg.match(/last\s+(\d+)\s+days?|pichle\s+(\d+)\s+din/i);
  if (daysMatch) {
    const num = parseInt(daysMatch[1] || daysMatch[2]);
    return { detected: true, days: num };
  }

  const monthsMatch = msg.match(
    /last\s+(\d+|three|teen)\s+months?|pichle\s+(\d+|teen)\s+mahine?/i
  );
  if (monthsMatch) {
    let num = 1;
    const numStr = (monthsMatch[1] || monthsMatch[2] || "").toLowerCase();

    if (numStr === "three" || numStr === "teen" || numStr === "3") num = 3;
    else if (!isNaN(parseInt(numStr))) num = parseInt(numStr);

    return { detected: true, days: num * 30 };
  }

  return { detected: false };
}

function detectCategoryFromMessage(message: string): string | undefined {
  const msg = message.toLowerCase();

  const categories = [
    "grocery",
    "groceries",
    "food",
    "fuel",
    "petrol",
    "transport",
    "medical",
    "salon",
    "gym",
    "entertainment",
    "movie",
    "shopping",
    "bills",
    "electricity",
    "water",
    "internet",
    "phone",
    "rent",
  ];

  for (const cat of categories) {
    if (msg.includes(cat)) {
      return cat === "groceries" ? "groceries" : cat;
    }
  }

  return undefined;
}
