import assert from "node:assert/strict";
import { sumCardLoanEmis } from "../cardLoanEmis";

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void) {
  try {
    fn();
    console.log(`  ✅ ${name}`);
    passed++;
  } catch (err: any) {
    console.log(`  ❌ ${name}: ${err.message}`);
    failed++;
  }
}

console.log("\n=== Card loan EMI Tests ===\n");

const CARD = 34;
const loans = [
  { id: 38, accountId: CARD, status: 'active' },     // Insta loan on HDFC CC
  { id: 36, accountId: 28, status: 'active' },       // personal loan on a bank account
  { id: 40, accountId: CARD, status: 'closed' },
];
const inst = (dueDate: string, emiAmount: string, transactionId: number | null = null) => ({ dueDate, emiAmount, transactionId });
const installments = new Map([
  [38, [inst("2026-09-07T00:00:00Z", "4193.00"), inst("2026-10-07T00:00:00Z", "4193.00"), inst("2026-11-07T00:00:00Z", "4193.00")]],
  [36, [inst("2026-10-07T00:00:00Z", "15934.00")]],
  [40, [inst("2026-10-07T00:00:00Z", "999.00")]],
]);
// HDFC CC billing day 17: cycle 17 Sep – 16 Oct
const start = new Date("2026-09-17T00:00:00Z");
const end = new Date("2026-10-16T23:59:59Z");

test("adds the card loan EMI falling due inside the billing cycle", () => {
  assert.equal(sumCardLoanEmis(loans, installments, CARD, start, end), 4193);
});

test("ignores loans on other accounts and closed loans", () => {
  assert.equal(sumCardLoanEmis(loans, installments, 28, start, end), 15934);
  assert.equal(sumCardLoanEmis(loans, installments, 99, start, end), 0);
});

test("skips installments that already have a transaction (already counted)", () => {
  const withTxn = new Map([[38, [inst("2026-10-07T00:00:00Z", "4193.00", 500)]]]);
  assert.equal(sumCardLoanEmis(loans, withTxn, CARD, start, end), 0);
});

test("counts the EMI whatever its paid/pending status", () => {
  // status isn't an input at all: a card EMI is on the bill either way
  assert.equal(sumCardLoanEmis(loans, installments, CARD, new Date("2026-08-17T00:00:00Z"), new Date("2026-09-16T23:59:59Z")), 4193);
});

console.log(`\n=== Results: ${passed} passed, ${failed} failed ===\n`);
if (failed > 0) process.exit(1);
