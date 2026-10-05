export interface ParsedSmsData {
  amount: number;
  type: "debit" | "credit";
  merchant?: string;
  description?: string;
  referenceNumber?: string;
  date?: string;
  accountLastDigits?: string;
  accountContext?: "bank" | "card";
  availableBalance?: number;
}

export interface ParsedDueSmsData {
  amount: number;
  dueDate?: string;
  cardLastFourDigits?: string;
  providerName?: string;
}

const DEBIT_KEYWORDS = [
  "debited", "deducted", "withdrawn", "spent", "used for",
  "paid", "purchase", "charged", "sent"
];

const CREDIT_KEYWORDS = [
  "credited", "received", "deposited", "refunded", "added", "reversed", "loaded"
];

const DUE_KEYWORDS = [
  "dues of", "minimum due", "total due", "total outstanding",
  "outstanding amount", "amount due", "bill amount", "payment due",
  "e-mandate", "will be deducted", "will be debited", "is due on",
  // Casual due-date phrasing common in app push notifications (vs. bank/DLT SMS wording
  // above) — added for notification-based capture, but applies to SMS too since nothing
  // here is notification-specific.
  "due tomorrow", "due today", "expires tomorrow", "expires today",
  "expiring tomorrow", "expiring today"
];

// "X will be deducted/debited on <future date>" (e-mandate / subscription pre-notifications)
// use the same verbs as a completed transaction ("deducted", "debited") but describe something
// that HASN'T happened yet — must be checked before the debit/credit keyword match, or these
// get recorded as completed transactions dated in the future.
const PRE_NOTIFICATION_PATTERNS = [/e-mandate/i, /will be deducted/i, /will be debited/i];

// A lender confirming it received a loan repayment ("We confirm receiving Payment of INR 63,897.00
// towards Personal Loan A/C 701***138103. The same has been credited to your A/C" — IndusInd) is
// only a receipt: the money went into the loan account, and the matching debit already came from
// the paying bank. Read as-is it's a "credited" bank transaction for the full EMI. Only skipped
// when it's a credit, so a bank's own "debited ... towards Loan A/C" EMI alert is still recorded.
const LOAN_REPAYMENT_RECEIPT_PATTERN = /towards\s+(?:your\s+)?(?:[a-z]+\s+)?loan\s+(?:a\/c|acc(?:ount)?)/i;

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12
};

function extractAmount(msg: string): number | null {
  const patterns = [
    /(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)/i,
    /([\d,]+(?:\.\d{1,2})?)\s*(?:rs\.?|inr|₹)/i,
    /(?:rs\.?|inr|₹)([\d,]+(?:\.\d{1,2})?)/i,
    // Loan/EMI due reminders often state the amount with no currency marker at all
    // ("your personal loan EMI of   63,897.00  for a/c ... is due on 04/08/26") — narrowly
    // scoped to "emi/installment of <amount>" rather than loosening the patterns above.
    /(?:emi|installment)\s+of\s+([\d,]+(?:\.\d{1,2})?)/i,
  ];
  for (const pattern of patterns) {
    const match = msg.match(pattern);
    if (match) {
      const raw = match[1].replace(/,/g, "");
      const parsed = parseFloat(raw);
      if (!isNaN(parsed) && parsed > 0) return parsed;
    }
  }
  return null;
}

// Plain substring matching (lowerMsg.includes(k)) false-triggers inside unrelated words —
// "sent" inside "consent", "paid" inside "Prepaid" — misclassifying pending-consent and OTP
// messages as completed transactions. Word-boundary matching closes that off while still
// matching multi-word phrases like "used for" as a unit.
function keywordIndex(lowerMsg: string, keywords: string[]): number {
  let best = -1;
  for (const k of keywords) {
    const pattern = new RegExp(`\\b${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
    const match = lowerMsg.match(pattern);
    if (match && match.index !== undefined && (best === -1 || match.index < best)) {
      best = match.index;
    }
  }
  return best;
}

function extractType(lowerMsg: string): "debit" | "credit" | null {
  const debitIdx = keywordIndex(lowerMsg, DEBIT_KEYWORDS);
  const creditIdx = keywordIndex(lowerMsg, CREDIT_KEYWORDS);
  if (debitIdx === -1 && creditIdx === -1) return null;
  if (debitIdx === -1) return "credit";
  if (creditIdx === -1) return "debit";
  return debitIdx < creditIdx ? "debit" : "credit";
}

function extractAccountLastDigits(msg: string): string | undefined {
  const patterns = [
    /(?:a\/c|acc(?:ount)?)\s*[X*]{0,8}(\d{4})\b/i,
    /[Xx]{2,}(\d{4})\b/,
    /\*{2,}(\d{4})\b/,
    /ending\s+(\d{4})\b/i,
    /card\s+[X*]*(\d{4})\b/i,
  ];
  for (const pattern of patterns) {
    const match = msg.match(pattern);
    if (match) return match[1];
  }
  return undefined;
}

// Disambiguates which of a bank's accounts an SMS belongs to when the last-4-digit match
// alone is inconclusive (e.g. that field isn't set on one of the user's same-bank accounts —
// it's optional). Card narrations mention "card" ("HDFC Bank Credit Card ending 1234", "card
// XX1234 used for"); bank-account narrations use "a/c"/"account" ("From HDFC Bank A/C *7900").
// Check "card" first since a credit card SMS can still say "a/c" without being a bank-account
// transaction.
function extractAccountContext(msg: string): "bank" | "card" | undefined {
  if (/\bcard\b/i.test(msg)) return "card";
  if (/\b(?:a\/c|acc(?:ount)?)\b/i.test(msg)) return "bank";
  return undefined;
}

function extractAvailableBalance(msg: string): number | undefined {
  const pattern = /(?:avl\.?\s*bal(?:ance)?|available\s*balance|\bbal(?:ance)?)\s*(?:is)?\s*[:\s]*(?:rs\.?|inr|₹)?\s*([\d,]+(?:\.\d{1,2})?)/i;
  const match = msg.match(pattern);
  if (match) {
    const parsed = parseFloat(match[1].replace(/,/g, ""));
    if (!isNaN(parsed) && parsed >= 0) return parsed;
  }
  return undefined;
}

function extractReferenceNumber(msg: string): string | undefined {
  const patterns = [
    /ref-?upi\/(\d+)/i,
    /(?:ref(?:erence)?(?:\s*no\.?)?|utr|rrn|txn(?:\s*id)?)[:\s]+([A-Z0-9\/]+)/i,
    /(?:upi\s*ref(?:no)?)[:\s]+([A-Z0-9\/]+)/i,
    /(?:imps|neft)\s+(?:ref)?[:\s]*([A-Z0-9]+)/i,
  ];
  for (const pattern of patterns) {
    const match = msg.match(pattern);
    if (match && match[1].length >= 6) {
      return match[1].replace(/\/$/, "");
    }
  }
  return undefined;
}

// Inward remittance narrations (NEFT/RTGS/IMPS credit) follow a fixed dash-delimited shape:
// "NEFT Cr-<sender/IFSC code>-<PAYER NAME>-<purpose>-<UTR>" — the payer name is always the
// segment right after the sender code, which a generic "for X" pattern can't reliably isolate
// since the whole narration runs together as one long hyphenated string.
const REMITTANCE_PAYER_PATTERN = /(?:NEFT|RTGS|IMPS)\s+Cr-[A-Z0-9]+-([A-Za-z0-9 &.]+?)-/i;

function extractMerchant(msg: string): string | undefined {
  const remittanceMatch = msg.match(REMITTANCE_PAYER_PATTERN);
  if (remittanceMatch) {
    const candidate = remittanceMatch[1].trim();
    if (candidate.length >= 2) return candidate;
  }

  const patterns = [
    // HDFC card alerts pad the merchant as "At ..WESTSIDE_ On ..." — skip the leading dots and
    // drop the trailing underscore.
    /\bat\s+\.*([A-Z][A-Z0-9 &\-\.]{2,35}?)_?(?:\.|,|\s+on\s|\s+avl|\s+ref|\s*\n|$)/i,
    /\bto\s+(?:upi-)?([A-Z][A-Z0-9 &\-\.@]{2,35}?)(?:\.|,|\s+on\s|\s+avl|\s+ref|\s*\n|$)/i,
    /\bfor\s+([A-Z][A-Z0-9 &\-\.]{2,35}?)(?:\.|,|\s+on\s|\s+avl|\s+ref|\s*\n|$)/i,
    /info:\s*([A-Z][A-Z0-9 &\-\.]{2,35}?)(?:\.|,|\n|$)/i,
    /towards\s+([A-Z][A-Z0-9 &\-\.]{2,35}?)(?:\.|,|\s+on\s|\s+avl|\s+ref|\s*\n|$)/i,
  ];
  for (const pattern of patterns) {
    const match = msg.match(pattern);
    if (match) {
      const candidate = match[1].trim();
      // These patterns are case-insensitive (needed so terminators like "avl"/"on" also match
      // "Avl"/"On" in real messages), which defeats [A-Z] as a "looks like a proper name" filter
      // baked into the pattern itself — so re-check case explicitly here, outside the /i match.
      if (/^[A-Z]/.test(candidate) && !candidate.match(/^\d/) && candidate.length >= 2) {
        return candidate;
      }
    }
  }
  return undefined;
}

function extractDate(msg: string): string | undefined {
  const patterns: Array<[RegExp, (m: RegExpMatchArray) => [number, number, number] | null]> = [
    // ISO "2026-10-04" (HDFC card alerts: "On 2026-10-04:16:26:34") must be tried first — the
    // dd-mm-yy pattern below would otherwise read its "26-10-04" tail as 26 Oct 2004.
    [/(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/, m => [parseInt(m[3]), parseInt(m[2]), parseInt(m[1])]],
    [/(\d{2})-([A-Za-z]{3})-(\d{2,4})/, m => {
      const month = MONTHS[m[2].toLowerCase()];
      return month ? [parseInt(m[1]), month, parseInt(m[3])] : null;
    }],
    [/(\d{2})([A-Za-z]{3})(\d{2,4})/, m => {
      const month = MONTHS[m[2].toLowerCase()];
      return month ? [parseInt(m[1]), month, parseInt(m[3])] : null;
    }],
    [/(?<!\d)(\d{2})\/(\d{2})\/(\d{2,4})/, m => [parseInt(m[1]), parseInt(m[2]), parseInt(m[3])]],
    [/(?<!\d)(\d{2})-(\d{2})-(\d{2,4})/, m => [parseInt(m[1]), parseInt(m[2]), parseInt(m[3])]],
  ];

  for (const [pattern, extract] of patterns) {
    const match = msg.match(pattern);
    if (!match) continue;
    const parts = extract(match);
    if (!parts) continue;
    let [day, month, year] = parts;
    if (year < 100) year += 2000;
    if (month < 1 || month > 12 || day < 1 || day > 31) continue;
    const mm = String(month).padStart(2, "0");
    const dd = String(day).padStart(2, "0");
    return `${year}-${mm}-${dd}T00:00:00.000Z`;
  }
  return undefined;
}

// Indian DLT SMS headers follow a fixed shape: <2-letter series>-<entity code>-<1-letter type>,
// e.g. "AX-ICICIT-S", "VA-EPFOHO-G". Different message types for the SAME institution rotate the
// series/type letters (AX-INDUSB-S, AD-INDUSB-S, JM-INDUSB-S all belong to IndusInd Bank), so we
// key on the middle entity code to group sender-ID variants of one real institution together.
// Senders that don't follow this pattern fall back to their raw (uppercased) form as the key.
export function deriveInstitutionKey(sender: string): string {
  const match = sender.trim().match(/^[A-Z]{2}-([A-Z0-9]+)-[A-Z]$/i);
  return (match ? match[1] : sender.trim()).toUpperCase();
}

// Due reminders routinely end with "Ignore if paid" / "Please ignore if already paid" — a
// conditional disclaimer, not a completed payment. Left in, its "paid" matches DEBIT_KEYWORDS
// and the reminder's minimum-due amount was recorded as a real debit, and parseDueSms (only
// tried when this parser returns null) never saw it.
function stripConditionalPaidClauses(lowerMsg: string): string {
  return lowerMsg.replace(/\bif\s+(?:already\s+)?(?:been\s+)?paid\b/g, " ");
}

export function parseSmsByRegex(message: string, sender?: string): ParsedSmsData | null {
  const lowerMsg = message.toLowerCase();

  // Must have a currency marker
  if (!lowerMsg.includes("rs") && !lowerMsg.includes("inr") && !lowerMsg.includes("₹")) {
    return null;
  }

  // "Will be deducted/debited" (e-mandate, subscription pre-notifications) describes a future
  // event, not a completed one — must be excluded before the debit-keyword check below, which
  // would otherwise match "deducted"/"debited" and record it as an already-completed transaction.
  if (PRE_NOTIFICATION_PATTERNS.some(p => p.test(message))) {
    return null;
  }

  const type = extractType(stripConditionalPaidClauses(lowerMsg));
  if (!type) return null;
  if (type === "credit" && LOAN_REPAYMENT_RECEIPT_PATTERN.test(message)) return null;

  const amount = extractAmount(message);
  if (!amount) return null;

  const accountLastDigits = extractAccountLastDigits(message);
  const accountContext = extractAccountContext(message);
  const referenceNumber = extractReferenceNumber(message);
  const merchant = extractMerchant(message);
  const date = extractDate(message);
  const availableBalance = extractAvailableBalance(message);

  const description = merchant
    ? `${type === "debit" ? "Payment to" : "Received from"} ${merchant}`
    : type === "debit" ? "Amount debited" : "Amount credited";

  return { amount, type, merchant, description, referenceNumber, date, accountLastDigits, accountContext, availableBalance };
}

// Casual app-notification phrasing ("due tomorrow", "expires today") has no absolute date for
// extractDate to find — resolve it relative to when the message was received. Scoped to
// parseDueSms only (not the shared extractDate), since "tomorrow"/"today" wouldn't make sense
// as a transaction date on the parseSmsByRegex path.
function extractRelativeDueDate(msg: string, receivedAt: Date): string | undefined {
  if (/\btomorrow\b/i.test(msg)) {
    const d = new Date(receivedAt.getTime() + 24 * 60 * 60 * 1000);
    return d.toISOString();
  }
  if (/\btoday\b/i.test(msg)) {
    return receivedAt.toISOString();
  }
  return undefined;
}

// Due-reminder SMS ("has dues of Rs X", "minimum due", "total outstanding") are not transactions —
// parseSmsByRegex already rejects them (no debit/credit keyword), so callers should try that first
// and only fall back to this when it returns null. Extracts just enough to route the message:
// an amount plus, when present, a due date and/or a card's last 4 digits — never a merchant/category,
// since a due notice isn't a spend event.
export function parseDueSms(message: string, receivedAt: Date = new Date()): ParsedDueSmsData | null {
  const lowerMsg = message.toLowerCase();

  // Most due-reminders carry a currency marker next to the amount, but loan/EMI due
  // notices often don't ("personal loan EMI of 63,897.00 ... is due on 04/08/26") — let
  // that narrow, specific phrasing through even with no rs/inr/₹ anywhere in the message.
  const hasCurrencyMarker = lowerMsg.includes("rs") || lowerMsg.includes("inr") || lowerMsg.includes("₹");
  const hasEmiAmountPhrasing = /(?:emi|installment)\s+of\s+[\d,]/i.test(message);
  if (!hasCurrencyMarker && !hasEmiAmountPhrasing) {
    return null;
  }

  const hasDueKeyword = DUE_KEYWORDS.some(k => lowerMsg.includes(k));
  if (!hasDueKeyword) return null;

  const amount = extractAmount(message);
  if (!amount) return null;

  // Absolute-date extraction is first priority; relative ("tomorrow"/"today") phrasing is only
  // a fallback when no absolute date was found.
  const dueDate = extractDate(message) ?? extractRelativeDueDate(message, receivedAt);
  const cardLastFourDigits = extractAccountLastDigits(message);
  const providerName = extractProviderName(message);

  return { amount, dueDate, cardLastFourDigits, providerName };
}

// E-mandate / subscription pre-notifications name the payee as "For X mandate" or
// "For X Ltd mandate" — distinct from extractMerchant's transaction-narration patterns, since
// this phrasing is specific to future-dated mandate alerts, not completed spends.
function extractProviderName(msg: string): string | undefined {
  const match = msg.match(/\bfor\s+([A-Za-z0-9 &.]+?)\s+mandate\b/i);
  if (match) {
    const candidate = match[1].trim();
    if (candidate.length >= 2) return candidate;
  }
  return undefined;
}
