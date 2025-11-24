import prisma from "../db";

// Get or create user by phone number
export async function getOrCreateUser(phone: string) {
  let user = await prisma.user.findUnique({ where: { phone } });

  if (!user) {
    user = await prisma.user.create({
      data: { phone },
    });
  }

  return user;
}

// Get or create category for user
async function getOrCreateCategory(userId: string, categoryName: string) {
  const normalizedName = categoryName.toLowerCase().trim();

  let category = await prisma.category.findFirst({
    where: {
      userId,
      name: normalizedName,
    },
  });

  if (!category) {
    category = await prisma.category.create({
      data: {
        name: normalizedName,
        userId,
      },
    });
  }

  return category;
}

// Add expense with optional daysAgo parameter
export async function addExpense(
  phone: string,
  amount: number,
  categoryName: string,
  note?: string,
  daysAgo: number = 0
): Promise<{ expense: any; monthlyTotal: number; expenseDate: Date }> {
  const user = await getOrCreateUser(phone);
  const category = await getOrCreateCategory(user.id, categoryName);

  // Calculate the expense date based on daysAgo
  const expenseDate = new Date();
  expenseDate.setDate(expenseDate.getDate() - daysAgo);
  expenseDate.setHours(12, 0, 0, 0); // Set to noon to avoid timezone issues

  const expense = await prisma.expense.create({
    data: {
      userId: user.id,
      categoryId: category.id,
      amount,
      note,
      date: expenseDate,
    },
    include: { category: true },
  });

  // Get monthly total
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

  return {
    expense,
    monthlyTotal: monthlyExpenses._sum.amount || 0,
    expenseDate,
  };
}

// Update the last expense (category, note, amount, or date)
export async function updateLastExpense(
  phone: string,
  category?: string,
  note?: string,
  daysAgo?: number,
  amount?: number
): Promise<{
  success: boolean;
  expense?: any;
  monthlyTotal?: number;
  message?: string;
}> {
  const user = await getOrCreateUser(phone);

  // Find the most recent expense
  const lastExpense = await prisma.expense.findFirst({
    where: { userId: user.id },
    orderBy: { createdAt: "desc" },
    include: { category: true },
  });

  if (!lastExpense) {
    return {
      success: false,
      message: "No recent expense found to update.",
    };
  }

  // Prepare update data
  const updateData: any = {};

  if (category) {
    const newCategory = await getOrCreateCategory(user.id, category);
    updateData.categoryId = newCategory.id;
  }

  if (note !== undefined) {
    updateData.note = note;
  }

  if (amount !== undefined) {
    updateData.amount = amount;
  }

  if (daysAgo !== undefined) {
    const expenseDate = new Date();
    expenseDate.setDate(expenseDate.getDate() - daysAgo);
    expenseDate.setHours(12, 0, 0, 0);
    updateData.date = expenseDate;
  }

  // Update the expense
  const updatedExpense = await prisma.expense.update({
    where: { id: lastExpense.id },
    data: updateData,
    include: { category: true },
  });

  // Get monthly total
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

  return {
    success: true,
    expense: updatedExpense,
    monthlyTotal: monthlyExpenses._sum.amount || 0,
  };
}

// Get expense report with optional category filter and flexible periods
export async function getExpenseReport(
  phone: string,
  period: string,
  categoryFilter?: string,
  customDays?: number
) {
  const user = await getOrCreateUser(phone);

  // Calculate date range
  const now = new Date();
  let startDate: Date;
  let periodLabel = period;

  switch (period) {
    case "today":
      startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      periodLabel = "Today";
      break;
    case "yesterday":
      startDate = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() - 1
      );
      periodLabel = "Yesterday";
      break;
    case "week":
      startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      periodLabel = "Last 7 days";
      break;
    case "month":
      startDate = new Date(now.getFullYear(), now.getMonth(), 1);
      periodLabel = "This month";
      break;
    case "year":
      startDate = new Date(now.getFullYear(), 0, 1);
      periodLabel = "This year";
      break;
    case "custom":
      if (customDays) {
        startDate = new Date(now.getTime() - customDays * 24 * 60 * 60 * 1000);
        periodLabel = `Last ${customDays} days`;
      } else {
        startDate = new Date(now.getFullYear(), now.getMonth(), 1);
        periodLabel = "This month";
      }
      break;
    default:
      startDate = new Date(now.getFullYear(), now.getMonth(), 1);
      periodLabel = "This month";
  }

  // Build where clause
  const whereClause: any = {
    userId: user.id,
    date: { gte: startDate },
  };

  // If category filter is provided, find the category and filter by it
  let filteredCategory: string | null = null;
  if (categoryFilter) {
    const normalizedFilter = categoryFilter.toLowerCase().trim();
    const category = await prisma.category.findFirst({
      where: {
        userId: user.id,
        name: normalizedFilter,
      },
    });

    if (category) {
      whereClause.categoryId = category.id;
      filteredCategory = category.name;
    } else {
      // Category doesn't exist for this user
      return {
        total: 0,
        period,
        categories: [],
        filteredCategory: normalizedFilter,
        message: `No expenses found in "${normalizedFilter}" category`,
      };
    }
  }

  // Get total
  const totalResult = await prisma.expense.aggregate({
    where: whereClause,
    _sum: { amount: true },
  });

  // Get category breakdown
  const categoryBreakdown = await prisma.expense.groupBy({
    by: ["categoryId"],
    where: whereClause,
    _sum: { amount: true },
  });

  // Get category names
  const categories = await Promise.all(
    categoryBreakdown.map(async (cb) => {
      const category = await prisma.category.findUnique({
        where: { id: cb.categoryId },
      });
      const amount = cb._sum.amount || 0;
      return {
        name: category?.name || "unknown",
        amount,
        percentage: totalResult._sum.amount
          ? Math.round((amount / totalResult._sum.amount) * 100)
          : 0,
      };
    })
  );

  // Sort by amount descending
  categories.sort((a, b) => b.amount - a.amount);

  return {
    total: totalResult._sum.amount || 0,
    period: periodLabel,
    categories,
    filteredCategory,
  };
}
