import assert from "node:assert/strict";
import { parseSmsByRegex, parseDueSms } from "../smsParser";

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

console.log("\n=== SMS Parser Tests ===\n");

// ── Amount extraction ──────────────────────────────────────────────────────
console.log("Amount extraction:");

test("Rs. format with paise", () => {
  const r = parseSmsByRegex("Rs.500.00 debited from A/c XX1234", "HDFCBK");
  assert(r !== null);
  assert.equal(r!.amount, 500);
});

test("INR format", () => {
  const r = parseSmsByRegex("INR 1000.00 has been debited from your A/c XX9012", "AXISBK");
  assert(r !== null);
  assert.equal(r!.amount, 1000);
});

test("Rs with comma thousands", () => {
  const r = parseSmsByRegex("Rs.1,500.00 debited from A/c XX1234", "HDFCBK");
  assert(r !== null);
  assert.equal(r!.amount, 1500);
});

test("Lakh format", () => {
  const r = parseSmsByRegex("Rs.1,50,000.00 debited from A/c XX1234", "HDFCBK");
  assert(r !== null);
  assert.equal(r!.amount, 150000);
});

// ── Transaction type ───────────────────────────────────────────────────────
console.log("\nTransaction type:");

test("debit detection", () => {
  const r = parseSmsByRegex("Rs.500 debited from A/c XX1234", "HDFCBK");
  assert(r !== null, "Parser returned null for this SMS");
  assert.equal(r!.type, "debit");
});

test("credit detection", () => {
  const r = parseSmsByRegex("Rs.5000 credited to A/c XX5678 from SALARY", "ICICIBK");
  assert(r !== null, "Parser returned null for this SMS");
  assert.equal(r!.type, "credit");
});

test("non-transaction SMS returns null", () => {
  const r = parseSmsByRegex("Your OTP is 123456. Do not share.", "HDFCBK");
  assert.equal(r, null);
});

test("promotional SMS returns null", () => {
  const r = parseSmsByRegex("Congratulations! You have won a prize.", "ADS");
  assert.equal(r, null);
});

// ── Account last digits ────────────────────────────────────────────────────
console.log("\nAccount last digits:");

test("A/c XX format", () => {
  const r = parseSmsByRegex("Rs.500 debited from A/c XX1234 at SWIGGY", "HDFCBK");
  assert(r !== null, "Parser returned null for this SMS");
  assert.equal(r!.accountLastDigits, "1234");
});

test("A/C uppercase asterisk format", () => {
  const r = parseSmsByRegex("Rs 500 debited from Kotak Savings A/C XXXXXXXX5678", "KOTAK");
  assert(r !== null, "Parser returned null for this SMS");
  assert.equal(r!.accountLastDigits, "5678");
});

test("card ending format", () => {
  const r = parseSmsByRegex("Rs.500 spent on card ending 9012 at AMAZON", "HDFCBK");
  assert(r !== null, "Parser returned null for this SMS");
  assert.equal(r!.accountLastDigits, "9012");
});

// ── Account context (bank vs card, for disambiguating same-bank accounts) ─
console.log("\nAccount context:");

test("A/C narration tags bank context", () => {
  const r = parseSmsByRegex(
    "Sent Rs.90.00\nFrom HDFC Bank A/C *7900\nTo SANTHOSH CHATS\nOn 06/08/26\nRef 127474541536\nNot You?\nCall 18002586161/SMS BLOCK UPI to 7308080808",
    "HDFCBK"
  );
  assert(r !== null, "Parser returned null for this SMS");
  assert.equal(r!.accountLastDigits, "7900");
  assert.equal(r!.accountContext, "bank");
});

test("card narration tags card context even when a/c also appears", () => {
  const r = parseSmsByRegex(
    "Rs.500 spent on your HDFC Bank Credit Card a/c ending 1234 at AMAZON",
    "HDFCBK"
  );
  assert(r !== null, "Parser returned null for this SMS");
  assert.equal(r!.accountContext, "card");
});

test("no a/c or card keyword leaves context undefined", () => {
  const r = parseSmsByRegex("Rs.500 debited towards XX1234 at SWIGGY", "HDFCBK");
  assert(r !== null, "Parser returned null for this SMS");
  assert.equal(r!.accountContext, undefined);
});

// ── Merchant extraction ────────────────────────────────────────────────────
console.log("\nMerchant extraction:");

test("'at MERCHANT' pattern", () => {
  const r = parseSmsByRegex(
    "Rs.500.00 debited from A/c XX1234 on 04-Jun-26 at SWIGGY. Avl Bal: Rs.15,000.00",
    "HDFCBK"
  );
  assert(r !== null, "Parser returned null for this SMS");
  assert(r!.merchant?.toUpperCase().includes("SWIGGY"), `Expected SWIGGY, got: ${r!.merchant}`);
});

test("'to UPI-MERCHANT' pattern", () => {
  const r = parseSmsByRegex(
    "Rs 250.50 debited from A/c XX5678 on 24-05-26 to UPI-ZOMATO PAYMENTS. Available Balance: Rs 12,500.75",
    "ICICIBK"
  );
  assert(r !== null, "Parser returned null for this SMS");
  assert(r!.merchant?.toUpperCase().includes("ZOMATO"), `Expected ZOMATO, got: ${r!.merchant}`);
});

test("'for MERCHANT' pattern (Axis)", () => {
  const r = parseSmsByRegex(
    "INR 1000.00 has been debited from your A/c XX9012 on 24-MAY-26 for AMAZON PURCHASE. Avl Bal: INR 8,000.00",
    "AXISBK"
  );
  assert(r !== null, "Parser returned null for this SMS");
  assert(r!.merchant?.toUpperCase().includes("AMAZON"), `Expected AMAZON, got: ${r!.merchant}`);
});

// ── Reference number ───────────────────────────────────────────────────────
console.log("\nReference number:");

test("UPI ref format", () => {
  const r = parseSmsByRegex(
    "Rs.500.00 debited from A/c XX1234. Ref No: UPI/12345678",
    "HDFCBK"
  );
  assert(r !== null, "Parser returned null for this SMS");
  assert(r!.referenceNumber?.includes("12345678"), `Got: ${r!.referenceNumber}`);
});

test("UTR format", () => {
  const r = parseSmsByRegex(
    "Rs.500 debited from A/c XX1234. UTR: 987654321012",
    "SBIINB"
  );
  assert(r !== null, "Parser returned null for this SMS");
  assert(r!.referenceNumber?.includes("987654321012"), `Got: ${r!.referenceNumber}`);
});

// ── Bank-specific formats ──────────────────────────────────────────────────
console.log("\nBank-specific formats:");

test("HDFC full format", () => {
  const r = parseSmsByRegex(
    "Rs.500.00 debited from A/c XX1234 on 04-Jun-26 at STARBUCKS CAFE. Avl Bal: Rs.15,000.00. Ref No: UPI/12345678",
    "HDFCBK"
  );
  assert(r !== null);
  assert.equal(r!.amount, 500);
  assert.equal(r!.type, "debit");
  assert.equal(r!.accountLastDigits, "1234");
});

test("ICICI full format", () => {
  const r = parseSmsByRegex(
    "Rs 250.50 debited from A/c XX5678 on 24-05-26 to UPI-ZOMATO PAYMENTS. Available Balance: Rs 12,500.75",
    "ICICIBK"
  );
  assert(r !== null);
  assert.equal(r!.amount, 250.50);
  assert.equal(r!.type, "debit");
  assert.equal(r!.accountLastDigits, "5678");
});

test("SBI format", () => {
  const r = parseSmsByRegex(
    "Your A/c XX3456 debited with Rs.750.00 on 24May26 Ref UPI/98765432. Avl Bal Rs.20,000.00",
    "SBIINB"
  );
  assert(r !== null);
  assert.equal(r!.amount, 750);
  assert.equal(r!.type, "debit");
  assert.equal(r!.accountLastDigits, "3456");
});

test("Axis format", () => {
  const r = parseSmsByRegex(
    "INR 1000.00 has been debited from your A/c XX9012 on 24-MAY-26 for AMAZON. Avl Bal: INR 8,000.00",
    "AXISBK"
  );
  assert(r !== null);
  assert.equal(r!.amount, 1000);
  assert.equal(r!.type, "debit");
  assert.equal(r!.accountLastDigits, "9012");
});

test("credit card spend format", () => {
  const r = parseSmsByRegex(
    "Your HDFC Bank Credit Card XX1234 has been used for Rs 500.00 at MERCHANT NAME on 04-Jun-26.",
    "HDFCBK"
  );
  assert(r !== null);
  assert.equal(r!.amount, 500);
  assert.equal(r!.type, "debit");
  assert.equal(r!.accountLastDigits, "1234");
});

test("salary credit", () => {
  const r = parseSmsByRegex(
    "Rs.50,000.00 credited to A/c XX5678 on 04-Jun-26 from SALARY PAYMENT. Available Balance: Rs.65,000.00",
    "ICICIBK"
  );
  assert(r !== null);
  assert.equal(r!.amount, 50000);
  assert.equal(r!.type, "credit");
});

test("EMI debit", () => {
  const r = parseSmsByRegex(
    "Rs.5000 debited from A/c XX1234 on 04-Jun-26. Info: EMI for HOME LOAN",
    "HDFCBK"
  );
  assert(r !== null);
  assert.equal(r!.amount, 5000);
  assert.equal(r!.type, "debit");
});

// ── Due SMS parsing ─────────────────────────────────────────────────────────

test("credit card due with promo text and card last-4", () => {
  const r = parseDueSms(
    "Dear Customer, Your YES BANK Credit Card x2613 has dues of Rs. 9,629.90.\nConvert it into EMIs with no hidden charges.\nConfirm: ccybl.in/YESBNK/MAt7Sk1jgU -YES BANK LTD"
  );
  assert(r !== null);
  assert.equal(r!.amount, 9629.90);
  assert.equal(r!.cardLastFourDigits, "2613");
});

test("minimum due phrasing", () => {
  const r = parseDueSms("Your minimum due of Rs.1,500 on card ending 4321 is payable by 15-Aug-26.");
  assert(r !== null);
  assert.equal(r!.amount, 1500);
  assert.equal(r!.cardLastFourDigits, "4321");
  assert.equal(r!.dueDate, "2026-08-15T00:00:00.000Z");
});

test("total outstanding with no card digits (routes to Bills Inbox)", () => {
  const r = parseDueSms("Your Jio postpaid bill of Rs.499 total outstanding is due on 05-Aug-26. Pay now to avoid service interruption.");
  assert(r !== null);
  assert.equal(r!.amount, 499);
  assert.equal(r!.cardLastFourDigits, undefined);
});

test("personal loan EMI due with no currency marker (routes to Bills Inbox)", () => {
  const msg = "Dear KUMUDHA GLORY, your personal loan EMI of   63,897.00  for a/c 701***138103  is due on 04/08/26. Please ensure availability of funds - From VD-INDUSB-SS";
  const r = parseDueSms(msg);
  assert(r !== null);
  assert.equal(r!.amount, 63897);
  assert.equal(r!.dueDate, "2026-08-04T00:00:00.000Z");
  assert.equal(r!.cardLastFourDigits, undefined);
  // Not a completed transaction — must not be picked up by the transaction parser too.
  assert.equal(parseSmsByRegex(msg), null);
});

test("due SMS must not be misclassified as a transaction", () => {
  const r = parseSmsByRegex(
    "Dear Customer, Your YES BANK Credit Card x2613 has dues of Rs. 9,629.90.\nConvert it into EMIs with no hidden charges.\nConfirm: ccybl.in/YESBNK/MAt7Sk1jgU -YES BANK LTD"
  );
  assert.equal(r, null);
});

test("non-due, non-transaction SMS is rejected by both parsers", () => {
  const promo = "Get Rs.500 cashback on your next flight booking! Use code FLY500.";
  assert.equal(parseSmsByRegex(promo), null);
  assert.equal(parseDueSms(promo), null);
});

// ── NEFT/RTGS/IMPS payer name extraction ────────────────────────────────────

test("NEFT credit narration extracts the actual payer, not trailing sentence text", () => {
  const r = parseSmsByRegex(
    "Update! INR 1,86,162.00 deposited in HDFC Bank A/c XX7900 on 29-JUL-26 for NEFT Cr-CITI0000003-COMCAST INDIA ENGG CTR I LLP-SEZ-Kumudha Glory-CITIN26705118988.Avl bal INR 1,87,592.10. Cheque deposits in A/C are subject to clearing"
  );
  assert(r !== null);
  assert.equal(r!.type, "credit");
  assert.equal(r!.amount, 186162);
  assert.equal(r!.merchant, "COMCAST INDIA ENGG CTR I LLP");
});

test("merchant extraction rejects lowercase false positives from unrelated sentences", () => {
  const r = parseSmsByRegex(
    "Rs.500 debited from A/c XX1234 on 04-Jun-26. Please note this is subject to clearing rules."
  );
  assert(r !== null);
  assert.notEqual(r!.merchant, "clearing");
});

// ── E-mandate / subscription pre-notifications ──────────────────────────────

test("e-mandate pre-notification is not misclassified as a completed transaction", () => {
  const msg = `E-Mandate!
Rs.139.00 will be deducted on 31/07/26, 00:00:00
For SPOTIFY INDIA PVT LTD mandate
UMN 4d226b3fcc966fe1e063e9eee20ae2fc@okhdfcbank
Maintain Balance
-HDFC Bank`;
  assert.equal(parseSmsByRegex(msg), null);
});

test("e-mandate pre-notification routes to parseDueSms with provider name", () => {
  const msg = `E-Mandate!
Rs.139.00 will be deducted on 31/07/26, 00:00:00
For SPOTIFY INDIA PVT LTD mandate
UMN 4d226b3fcc966fe1e063e9eee20ae2fc@okhdfcbank
Maintain Balance
-HDFC Bank`;
  const r = parseDueSms(msg);
  assert(r !== null);
  assert.equal(r!.amount, 139);
  assert.equal(r!.providerName, "SPOTIFY INDIA PVT LTD");
  assert.equal(r!.dueDate, "2026-07-31T00:00:00.000Z");
});

test("card due reminder ending 'Ignore if paid' is not a debit, and routes to the due parser", () => {
  const msg = "Payment of Credit Card X2613 is due on 02/10/26. Min due Rs.4244.94. Total Due Rs.8790.35. Pay before last date to avoid charges. Ignore if paid-YES BANK";
  assert.equal(parseSmsByRegex(msg, "YESBNK"), null);
  const due = parseDueSms(msg);
  assert(due !== null);
  assert.equal(due!.cardLastFourDigits, "2613");
});

test("'please ignore if already paid' boilerplate doesn't turn a reminder into a debit", () => {
  assert.equal(parseSmsByRegex("Your card XX1234 bill of Rs.2,500 is due on 05/10/26. Please ignore if already paid.", "HDFCBK"), null);
});

test("a real 'paid' debit still parses", () => {
  const r = parseSmsByRegex("Rs.250.00 paid to SWIGGY from A/c XX1234 on 28/09/26", "HDFCBK");
  assert(r !== null);
  assert.equal(r!.type, "debit");
});

// ── Prepaid card top-ups ───────────────────────────────────────────────────
console.log("\nPrepaid card top-ups:");

test("ICICI prepaid (Meal Card) top-up: 'loaded with' is a credit", () => {
  const sms = "Dear Customer, your ICICI Bank Prepaid Card XX1286 is now active and loaded with Rs 8,800.00. The Available Balance is Rs 9,170.52 .";
  const r = parseSmsByRegex(sms, "AX-ICICIT-S");
  assert.ok(r, "should parse");
  assert.equal(r!.type, "credit");
  assert.equal(r!.amount, 8800);
  assert.equal(r!.accountLastDigits, "1286");
  assert.equal(r!.availableBalance, 9170.52);
});

console.log("\nHDFC credit card 'Spent' alerts (ISO date):");

test("HDFC card 'Spent ... On yyyy-mm-dd:hh:mm:ss' keeps the real date, not 26-10-04", () => {
  const sms = "Spent Rs.2307 On HDFC Bank Card 6460 At ..WESTSIDE_ On 2026-10-04:16:26:34.Not You? To Block+Reissue Call 18002586161/SMS BLOCK CC 6460 to 7308080808";
  const r = parseSmsByRegex(sms, "AD-HDFCBK-S");
  assert.ok(r, "should parse");
  assert.equal(r!.type, "debit");
  assert.equal(r!.amount, 2307);
  assert.equal(r!.accountLastDigits, "6460");
  assert.equal(r!.date, "2026-10-04T00:00:00.000Z");
  assert.equal(r!.merchant, "WESTSIDE");
});

test("HDFC card 'Spent' alert: multi-word merchant with trailing underscore", () => {
  const sms = "Spent Rs.3098 On HDFC Bank Card 6460 At ..LIFE STYLE INTER_ On 2026-10-04:16:58:38.Not You? To Block+Reissue Call 18002586161/SMS BLOCK CC 6460 to 7308080808";
  const r = parseSmsByRegex(sms, "AD-HDFCBK-S");
  assert.ok(r, "should parse");
  assert.equal(r!.date, "2026-10-04T00:00:00.000Z");
  assert.equal(r!.merchant, "LIFE STYLE INTER");
});

console.log("\nLoan repayment acknowledgements:");

test("IndusInd 'payment received towards Personal Loan A/C' is not a transaction", () => {
  const sms = "We confirm receiving Payment of INR 63,897.00 towards Personal Loan A/C 701***138103. The same has been credited to your A/C on 05/10/26 - IndusInd Bank";
  assert.equal(parseSmsByRegex(sms, "AX-INDUSB-S"), null);
  assert.equal(parseDueSms(sms), null);
});

test("bank-side EMI debit towards a loan is still recorded as a debit", () => {
  const r = parseSmsByRegex("Rs.63897 debited from A/c XX7900 on 05-Oct-26 towards Personal Loan A/C 701138103", "HDFCBK");
  assert.ok(r, "should parse");
  assert.equal(r!.type, "debit");
  assert.equal(r!.amount, 63897);
});

// ── Summary ────────────────────────────────────────────────────────────────
console.log(`\n=== Results: ${passed} passed, ${failed} failed ===\n`);
if (failed > 0) process.exit(1);
