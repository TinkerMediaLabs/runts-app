// Payouts: recording what Runts has actually paid to creators, month by month. This code NEVER moves money. An admin pays
// outside the app (PayPal, Wise or a bank transfer) and then records it here. See specs section 89.
//
// One payment record per statement (id = the statement id, "2026-11#payeeId"). The amount is always taken from the approved statement,
// never typed, so it cannot be mistyped. A mistaken record is voided (kept, marked), never deleted, so the history stays complete.
export const PAY_METHODS = ['paypal', 'wise', 'bank', 'other'] as const;
export type PayMethod = (typeof PAY_METHODS)[number];

export type StatementRow = { month: string; payeeId: string; payableCents: number; status: string };
export type PayoutRow = {
  month: string; payeeId: string; amountCents: number; method: string; reference?: string | null; paidOn: string;
  recordedAt?: string; recordedBy?: string | null; voidedAt?: string | null; voidedBy?: string | null; voidReason?: string | null;
};
export type PayeeContact = { payeeId: string; name: string; email?: string | null; ready: boolean };
export type OwedRow = { month: string; payeeId: string; name: string; email: string | null; amountCents: number; ready: boolean };

export const payoutId = (month: string, payeeId: string): string => `${month}#${payeeId}`;
export const isActivePayout = (p: PayoutRow): boolean => !p.voidedAt;

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const ID_RE = /^[A-Za-z0-9_.-]{1,64}$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
export const isMonth = (s: unknown): s is string => typeof s === 'string' && MONTH_RE.test(s);
export const isPayeeId = (s: unknown): s is string => typeof s === 'string' && ID_RE.test(s);

export function isRealDate(s: unknown): s is string {
  if (typeof s !== 'string') return false;
  const m = DATE_RE.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}
function addDays(date: string, days: number): string {
  const m = DATE_RE.exec(date)!;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days)).toISOString().slice(0, 10);
}

/** What is owed right now: approved, payable statements with no active payment, oldest month first. */
export function planOwed(input: { approvedMonths: Set<string>; statements: StatementRow[]; payouts: PayoutRow[]; payees: PayeeContact[] }): OwedRow[] {
  const paid = new Set(input.payouts.filter(isActivePayout).map(p => payoutId(p.month, p.payeeId)));
  const byId = new Map(input.payees.map(p => [p.payeeId, p]));
  const rows: OwedRow[] = [];
  for (const s of input.statements) {
    if (!input.approvedMonths.has(s.month) || s.status !== 'payable' || !(s.payableCents > 0)) continue;
    if (paid.has(payoutId(s.month, s.payeeId))) continue;
    const p = byId.get(s.payeeId);
    rows.push({ month: s.month, payeeId: s.payeeId, name: p?.name ?? s.payeeId, email: p?.email ?? null, amountCents: s.payableCents, ready: !!p?.ready });
  }
  return rows.sort((a, b) => a.month.localeCompare(b.month) || a.name.localeCompare(b.name) || a.payeeId.localeCompare(b.payeeId));
}

export type PaymentInput = { month: unknown; payeeId: unknown; method: unknown; reference: unknown; paidOn: unknown };
export type PaymentContext = {
  approved: boolean; statement: StatementRow | null; payee: PayeeContact | null; existing: PayoutRow | null; today: string;
};
export type PaymentPlan =
  | { ok: true; month: string; payeeId: string; amountCents: number; method: PayMethod; reference: string | null; paidOn: string }
  | { ok: false; error: string };

/** Checks everything about recording a payment. The amount comes from the statement, never from the request. */
export function planPayment(input: PaymentInput, ctx: PaymentContext): PaymentPlan {
  const { month, payeeId, method, reference, paidOn } = input;
  if (!isMonth(month)) return { ok: false, error: 'Use a month like 2026-11.' };
  if (!isPayeeId(payeeId)) return { ok: false, error: 'Not a valid payee.' };
  if (typeof method !== 'string' || !(PAY_METHODS as readonly string[]).includes(method)) return { ok: false, error: 'Choose how it was paid: PayPal, Wise, bank transfer or other.' };
  if (!isRealDate(paidOn)) return { ok: false, error: 'Paid on must be a real date like 2026-12-20.' };
  if (paidOn > addDays(ctx.today, 1)) return { ok: false, error: 'Paid on cannot be in the future.' };
  if (paidOn < `${month}-01`) return { ok: false, error: `Paid on cannot be before ${month} began.` };
  let ref: string | null = null;
  if (reference !== undefined && reference !== null && reference !== '') {
    if (typeof reference !== 'string') return { ok: false, error: 'The reference must be text.' };
    const r = reference.trim();
    // eslint-disable-next-line no-control-regex
    if (r.length > 120 || /[\u0000-\u001f\u007f]/.test(r)) return { ok: false, error: 'The reference is too long (120 characters) or has odd characters.' };
    ref = r || null;
  }
  if (!ctx.approved) return { ok: false, error: `${month} is not approved, so nothing in it can be paid yet.` };
  const s = ctx.statement;
  if (!s || s.status !== 'payable' || !Number.isSafeInteger(s.payableCents) || !(s.payableCents > 0)) return { ok: false, error: 'That payee has nothing payable in this month.' };
  if (!ctx.payee) return { ok: false, error: 'That payee does not exist.' };
  if (!ctx.payee.ready) return { ok: false, error: 'This payee is not ready to be paid (agreement, tax details or payout method missing).' };
  if (ctx.existing && isActivePayout(ctx.existing)) return { ok: false, error: `Already recorded as paid on ${ctx.existing.paidOn}.` };
  return { ok: true, month, payeeId, amountCents: s.payableCents, method: method as PayMethod, reference: ref, paidOn };
}

export function planVoid(reasonRaw: unknown, existing: PayoutRow | null): { ok: true; reason: string } | { ok: false; error: string } {
  if (!existing) return { ok: false, error: 'There is no payment recorded for that month and payee.' };
  if (!isActivePayout(existing)) return { ok: false, error: 'That payment is already voided.' };
  const reason = typeof reasonRaw === 'string' ? reasonRaw.trim() : '';
  // eslint-disable-next-line no-control-regex
  if (reason.length < 3 || reason.length > 200 || /[\u0000-\u001f\u007f]/.test(reason)) return { ok: false, error: 'Say why the payment is being voided (3 to 200 characters).' };
  return { ok: true, reason };
}

export type YearlyRow = { payeeId: string; name: string; year: string; amountCents: number };
/** Total actually paid per payee per calendar year of the payment date (voided payments excluded). Useful at tax time. */
export function yearlyTotals(payouts: PayoutRow[], payees: PayeeContact[]): YearlyRow[] {
  const names = new Map(payees.map(p => [p.payeeId, p.name]));
  const sums = new Map<string, number>();
  for (const p of payouts.filter(isActivePayout)) {
    const key = `${p.paidOn.slice(0, 4)}\u0000${p.payeeId}`;
    sums.set(key, (sums.get(key) ?? 0) + p.amountCents);
  }
  return [...sums.entries()].map(([k, amountCents]) => {
    const [year, payeeId] = k.split('\u0000');
    return { payeeId, name: names.get(payeeId) ?? payeeId, year, amountCents };
  }).sort((a, b) => b.year.localeCompare(a.year) || a.name.localeCompare(b.name));
}
