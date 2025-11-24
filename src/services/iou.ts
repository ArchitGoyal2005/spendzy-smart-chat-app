import prisma from "../db";
import { getOrCreateUser } from "./expense";

// Create IOU
export async function createIOU(
  phone: string,
  counterpartyName: string,
  amount: number,
  direction: "THEY_OWE_ME" | "I_OWE_THEM",
  description?: string,
  daysAgo?: number
) {
  const user = await getOrCreateUser(phone);

  // Positive amount = they owe me, Negative = I owe them
  const finalAmount = direction === "THEY_OWE_ME" ? amount : -amount;

  // Calculate the transaction date if daysAgo is provided
  let transactionDate = new Date();
  if (daysAgo && daysAgo > 0) {
    transactionDate = new Date();
    transactionDate.setDate(transactionDate.getDate() - daysAgo);
    transactionDate.setHours(12, 0, 0, 0);
  }

  const iou = await prisma.iOU.create({
    data: {
      userId: user.id,
      counterpartyName: counterpartyName.trim(),
      amount: finalAmount,
      description,
      createdAt: transactionDate, // Use the calculated date
    },
  });

  return iou;
}

// Update IOU description
export async function updateIOUDescription(
  phone: string,
  counterpartyName: string,
  description: string
) {
  const user = await getOrCreateUser(phone);

  // Find the most recent IOU with this counterparty
  const latestIOU = await prisma.iOU.findFirst({
    where: {
      userId: user.id,
      counterpartyName: {
        equals: counterpartyName.trim(),
        mode: "insensitive",
      },
      status: { in: ["PENDING", "PARTIALLY_SETTLED"] },
    },
    orderBy: { createdAt: "desc" },
  });

  if (!latestIOU) {
    return {
      success: false,
      message: `No pending IOU found with ${counterpartyName}`,
    };
  }

  // Update the description
  const updatedIOU = await prisma.iOU.update({
    where: { id: latestIOU.id },
    data: { description },
  });

  return {
    success: true,
    iou: updatedIOU,
  };
}

// Update IOU amount (for split expense updates)
export async function updateIOUAmount(iouId: string, newAmount: number) {
  try {
    const iou = await prisma.iOU.findUnique({
      where: { id: iouId },
    });

    if (!iou) {
      return {
        success: false,
        message: "IOU not found",
      };
    }

    // Keep the sign (positive or negative) but update the magnitude
    const finalAmount = iou.amount > 0 ? newAmount : -newAmount;

    const updatedIOU = await prisma.iOU.update({
      where: { id: iouId },
      data: { amount: finalAmount },
    });

    return {
      success: true,
      iou: updatedIOU,
    };
  } catch (error) {
    return {
      success: false,
      message: "Failed to update IOU amount",
    };
  }
}

// Settle IOU
export async function settleIOU(
  phone: string,
  counterpartyName: string,
  settlementAmount: number
) {
  const user = await getOrCreateUser(phone);

  // Find pending IOUs with this counterparty
  const pendingIOUs = await prisma.iOU.findMany({
    where: {
      userId: user.id,
      counterpartyName: {
        equals: counterpartyName.trim(),
        mode: "insensitive",
      },
      status: { in: ["PENDING", "PARTIALLY_SETTLED"] },
    },
    orderBy: { createdAt: "asc" },
  });

  if (pendingIOUs.length === 0) {
    return {
      success: false,
      message: `No pending debt found with ${counterpartyName}`,
    };
  }

  let remainingSettlement = settlementAmount;
  const settledIOUs = [];

  for (const iou of pendingIOUs) {
    if (remainingSettlement <= 0) break;

    const outstandingAmount = Math.abs(iou.amount) - iou.settledAmount;
    const toSettle = Math.min(remainingSettlement, outstandingAmount);

    // Create settlement record
    await prisma.iOUSettlement.create({
      data: {
        iouId: iou.id,
        amount: toSettle,
      },
    });

    // Update IOU
    const newSettledAmount = iou.settledAmount + toSettle;
    const newStatus =
      newSettledAmount >= Math.abs(iou.amount)
        ? "SETTLED"
        : "PARTIALLY_SETTLED";

    await prisma.iOU.update({
      where: { id: iou.id },
      data: {
        settledAmount: newSettledAmount,
        status: newStatus,
      },
    });

    settledIOUs.push({ iou, settledAmount: toSettle, newStatus });
    remainingSettlement -= toSettle;
  }

  return {
    success: true,
    settledIOUs,
    totalSettled: settlementAmount - remainingSettlement,
  };
}

// Get IOU Summary
export async function getIOUSummary(phone: string) {
  const user = await getOrCreateUser(phone);

  const ious = await prisma.iOU.findMany({
    where: {
      userId: user.id,
      status: { in: ["PENDING", "PARTIALLY_SETTLED"] },
    },
  });

  let totalOwedToMe = 0;
  let totalIOwe = 0;

  // First, collect all IOUs with their directions
  const allIOUs = ious.map((iou) => {
    const outstanding = Math.abs(iou.amount) - iou.settledAmount;

    if (iou.amount > 0) {
      totalOwedToMe += outstanding;
    } else {
      totalIOwe += outstanding;
    }

    return {
      name: iou.counterpartyName,
      amount: outstanding,
      direction: iou.amount > 0 ? "THEY_OWE_ME" : "I_OWE_THEM",
      originalAmount: iou.amount,
      status: iou.status,
      description: iou.description,
    };
  });

  // Group by counterparty and calculate NET per person
  const netByPerson = new Map<string, number>();

  allIOUs.forEach((item) => {
    const nameLower = item.name.toLowerCase();
    const current = netByPerson.get(nameLower) || 0;

    if (item.direction === "THEY_OWE_ME") {
      netByPerson.set(nameLower, current + item.amount);
    } else {
      netByPerson.set(nameLower, current - item.amount);
    }
  });

  // Convert to breakdown array
  const breakdown = Array.from(netByPerson.entries())
    .map(([name, netAmount]) => {
      // Find original name (with proper capitalization)
      const originalName =
        allIOUs.find((iou) => iou.name.toLowerCase() === name)?.name || name;

      return {
        name: originalName,
        amount: Math.abs(netAmount),
        direction:
          netAmount > 0 ? ("THEY_OWE_ME" as const) : ("I_OWE_THEM" as const),
        status: "PENDING",
        description: undefined,
      };
    })
    .filter((item) => item.amount > 0); // Only show non-zero balances

  return {
    totalOwedToMe,
    totalIOwe,
    netBalance: totalOwedToMe - totalIOwe,
    breakdown,
  };
}

// Add this function to iou.ts

export async function getIOUWithPerson(
  phone: string,
  counterpartyName: string
) {
  const user = await getOrCreateUser(phone);

  // Get all IOUs with this person (including settled ones for history)
  const ious = await prisma.iOU.findMany({
    where: {
      userId: user.id,
      counterpartyName: {
        equals: counterpartyName.trim(),
        mode: "insensitive",
      },
    },
    orderBy: { createdAt: "desc" },
  });

  if (ious.length === 0) {
    return {
      success: false,
      transactions: [],
      netBalance: 0,
    };
  }

  // Calculate net balance (only pending/partially settled)
  let netBalance = 0;
  ious.forEach((iou) => {
    if (iou.status === "PENDING" || iou.status === "PARTIALLY_SETTLED") {
      const outstanding =
        iou.amount > 0
          ? Math.abs(iou.amount) - iou.settledAmount
          : -(Math.abs(iou.amount) - iou.settledAmount);
      netBalance += outstanding;
    }
  });

  return {
    success: true,
    transactions: ious,
    netBalance,
  };
}
