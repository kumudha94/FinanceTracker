import type { IStorage } from "./storage";

interface CardLoan {
  id: number;
  accountId: number | null;
  status: string | null;
}

interface CardLoanInstallment {
  dueDate: Date | string;
  emiAmount: string;
  transactionId: number | null;
}

// A loan linked to a credit card (e.g. HDFC "Insta loan") is billed on that card: each EMI lands on
// the card's statement on its due date. Card loans usually don't create a transaction, so a card's
// "spent" figure — which only sums debit transactions — missed them. This adds the EMIs falling due
// within [start, end]. Installments that already have a transaction are skipped, since that
// transaction is on the card and already counted.
export function sumCardLoanEmis(
  loans: CardLoan[],
  installmentsByLoan: Map<number, CardLoanInstallment[]>,
  cardId: number,
  start: Date,
  end: Date,
): number {
  let total = 0;
  for (const loan of loans) {
    if (loan.status !== 'active' || loan.accountId !== cardId) continue;
    for (const inst of installmentsByLoan.get(loan.id) || []) {
      if (inst.transactionId) continue;
      const due = new Date(inst.dueDate);
      if (due >= start && due <= end) total += parseFloat(inst.emiAmount);
    }
  }
  return total;
}

// Loads the user's active card-linked loans and their installments once, then answers
// "EMIs on card X between start and end" for any number of cards/cycles.
export async function loadCardLoanEmis(
  storage: Pick<IStorage, 'getAllLoans' | 'getLoanInstallments'>,
  userId: number | undefined,
  cardIds: number[],
) {
  const ids = new Set(cardIds);
  const loans = (await storage.getAllLoans(userId)).filter(
    l => l.status === 'active' && l.accountId !== null && ids.has(l.accountId),
  );
  const installmentsByLoan = new Map<number, CardLoanInstallment[]>();
  await Promise.all(loans.map(async l => {
    installmentsByLoan.set(l.id, await storage.getLoanInstallments(l.id));
  }));
  return {
    loanIds: new Set(loans.map(l => l.id)),
    sum: (cardId: number, start: Date, end: Date) => sumCardLoanEmis(loans, installmentsByLoan, cardId, start, end),
  };
}
