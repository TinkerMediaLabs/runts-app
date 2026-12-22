jest.mock('../../amplify/functions/shared/mfa', () => ({ requireMfa: jest.fn(), requireAdminMfa: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../../amplify/functions/creator-pool/store', () => ({
  readRuns: jest.fn(), readStatementsOfMonths: jest.fn(), readStatement: jest.fn(), readPayeeContacts: jest.fn(), readPayeeContact: jest.fn(),
  readPayouts: jest.fn(), readPayout: jest.fn(), writePayout: jest.fn(), voidPayoutRow: jest.fn(),
}));
import * as store from '../../amplify/functions/creator-pool/store';
import { handler } from '../../amplify/functions/creator-pool/handler';
import { isRealDate, planOwed, planPayment, planVoid, yearlyTotals, type PayeeContact, type PayoutRow, type PaymentContext } from '../../amplify/functions/creator-pool/payout';

const stmt = (over: any = {}) => ({ month: '2026-11', payeeId: 'ann', payableCents: 7796, status: 'payable', ...over });
const ann: PayeeContact = { payeeId: 'ann', name: 'Ann', email: 'ann@x.com', ready: true };
const paid = (over: Partial<PayoutRow> = {}): PayoutRow => ({ month: '2026-11', payeeId: 'ann', amountCents: 7796, method: 'paypal', paidOn: '2026-12-20', recordedAt: '2026-12-20T10:00:00Z', ...over });

describe('isRealDate', () => {
  it('accepts real dates only', () => {
    expect(isRealDate('2026-12-20')).toBe(true);
    for (const bad of ['2026-02-30', '2026-13-01', '2026-1-1', 'x', '', null, 5]) expect(isRealDate(bad as any)).toBe(false);
  });
});

describe('planOwed', () => {
  const base = { approvedMonths: new Set(['2026-11']), statements: [stmt(), stmt({ payeeId: 'bob', payableCents: 3000 })], payouts: [] as PayoutRow[], payees: [ann, { payeeId: 'bob', name: 'Bob', ready: false }] };
  it('lists approved payable statements, oldest month first, flagging payees who are not ready', () => {
    const out = planOwed(base);
    expect(out.map(o => [o.name, o.amountCents, o.ready])).toEqual([['Ann', 7796, true], ['Bob', 3000, false]]);
  });
  it('leaves out draft months, held or carried statements, and paid ones', () => {
    expect(planOwed({ ...base, approvedMonths: new Set() })).toEqual([]);
    expect(planOwed({ ...base, statements: [stmt({ status: 'held' }), stmt({ payeeId: 'bob', status: 'carried' })] })).toEqual([]);
    expect(planOwed({ ...base, payouts: [paid()] }).map(o => o.payeeId)).toEqual(['bob']);
  });
  it('a voided payment makes the statement owed again', () => {
    expect(planOwed({ ...base, payouts: [paid({ voidedAt: '2026-12-21T00:00:00Z' })] }).map(o => o.payeeId)).toEqual(['ann', 'bob']);
  });
  it('an unknown payee still shows, by id, as not ready', () => {
    expect(planOwed({ ...base, payees: [] })[0]).toMatchObject({ name: 'ann', ready: false, email: null });
  });
});

describe('planPayment', () => {
  const ctx = (over: Partial<PaymentContext> = {}): PaymentContext => ({ approved: true, statement: stmt(), payee: ann, existing: null, today: '2026-12-21', ...over });
  const input = (over: any = {}) => ({ month: '2026-11', payeeId: 'ann', method: 'paypal', reference: ' TX123 ', paidOn: '2026-12-20', ...over });
  it('takes the amount from the statement, never from the request', () => {
    expect(planPayment({ ...input(), amountCents: 1 } as any, ctx())).toEqual({ ok: true, month: '2026-11', payeeId: 'ann', amountCents: 7796, method: 'paypal', reference: 'TX123', paidOn: '2026-12-20' });
  });
  it('reference is optional', () => {
    expect(planPayment(input({ reference: '' }), ctx())).toMatchObject({ ok: true, reference: null });
    expect(planPayment(input({ reference: undefined }), ctx())).toMatchObject({ ok: true, reference: null });
  });
  it('refuses bad input', () => {
    for (const bad of [{ month: '2026-13' }, { payeeId: 'a b' }, { method: 'cash' }, { method: 5 }, { paidOn: '2026-02-30' }, { reference: 'x'.repeat(121) }, { reference: 'a\nb' }, { reference: 5 }]) {
      expect(planPayment(input(bad), ctx()).ok).toBe(false);
    }
  });
  it('paid-on dates: not in the future (a day of timezone slack), not before the month began', () => {
    expect(planPayment(input({ paidOn: '2026-12-22' }), ctx()).ok).toBe(true);
    expect(planPayment(input({ paidOn: '2026-12-23' }), ctx()).ok).toBe(false);
    expect(planPayment(input({ paidOn: '2026-10-31' }), ctx()).ok).toBe(false);
  });
  it('refuses an unapproved month, nothing payable, a missing or not-ready payee', () => {
    expect(planPayment(input(), ctx({ approved: false })).ok).toBe(false);
    expect(planPayment(input(), ctx({ statement: null })).ok).toBe(false);
    expect(planPayment(input(), ctx({ statement: stmt({ status: 'held' }) })).ok).toBe(false);
    expect(planPayment(input(), ctx({ statement: stmt({ payableCents: 0 }) })).ok).toBe(false);
    expect(planPayment(input(), ctx({ statement: stmt({ payableCents: 12.5 }) })).ok).toBe(false);
    expect(planPayment(input(), ctx({ payee: null })).ok).toBe(false);
    expect(planPayment(input(), ctx({ payee: { ...ann, ready: false } })).ok).toBe(false);
  });
  it('refuses a second payment, but allows one after a void', () => {
    const r = planPayment(input(), ctx({ existing: paid() }));
    expect(r.ok).toBe(false);
    expect((r as any).error).toMatch(/2026-12-20/);
    expect(planPayment(input(), ctx({ existing: paid({ voidedAt: '2026-12-21T00:00:00Z' }) })).ok).toBe(true);
  });
});

describe('planVoid', () => {
  it('needs an active payment and a reason', () => {
    expect(planVoid('sent to the wrong account', paid())).toEqual({ ok: true, reason: 'sent to the wrong account' });
    expect(planVoid('x', paid()).ok).toBe(false);
    expect(planVoid('', paid()).ok).toBe(false);
    expect(planVoid('a'.repeat(201), paid()).ok).toBe(false);
    expect(planVoid('ok reason', null).ok).toBe(false);
    expect(planVoid('ok reason', paid({ voidedAt: 'x' })).ok).toBe(false);
  });
});

describe('yearlyTotals', () => {
  it('adds up payments per payee per calendar year of the payment date, ignoring voided ones', () => {
    const out = yearlyTotals([
      paid({ amountCents: 1000, paidOn: '2026-12-20' }), paid({ month: '2026-12', amountCents: 500, paidOn: '2027-01-05' }),
      paid({ month: '2026-10', amountCents: 250, paidOn: '2026-11-20' }), paid({ month: '2026-09', amountCents: 9999, paidOn: '2026-10-20', voidedAt: 'x' }),
    ], [ann]);
    expect(out).toEqual([{ payeeId: 'ann', name: 'Ann', year: '2027', amountCents: 500 }, { payeeId: 'ann', name: 'Ann', year: '2026', amountCents: 1250 }]);
  });
});

// ── handler ──
const S = store as jest.Mocked<typeof store>;
const admin = { groups: ['admin'], username: 'randy' };
const ev = (args: any, identity: any = admin) => ({ identity: identity === null ? undefined : identity, arguments: args });
const pay = (over: any = {}) => ev({ action: 'markPaid', month: '2026-11', payeeId: 'ann', method: 'paypal', reference: 'TX1', paidOn: '2026-12-20', ...over });

beforeEach(() => {
  jest.resetAllMocks();
  jest.useFakeTimers().setSystemTime(new Date('2026-12-21T12:00:00Z'));
  S.readRuns.mockResolvedValue([{ month: '2026-11', status: 'approved' }]);
  S.readStatement.mockResolvedValue(stmt());
  S.readPayeeContact.mockResolvedValue(ann);
  S.readPayout.mockResolvedValue(null);
  S.writePayout.mockResolvedValue(true);
  S.voidPayoutRow.mockResolvedValue(true);
  S.readStatementsOfMonths.mockResolvedValue([stmt()]);
  S.readPayouts.mockResolvedValue([]);
  S.readPayeeContacts.mockResolvedValue([ann]);
});
afterEach(() => jest.useRealTimers());

describe('payout actions', () => {
  it('admins only', async () => {
    for (const a of ['owed', 'markPaid', 'voidPayout']) {
      await expect(handler(ev({ action: a }, { groups: ['creator'] }))).rejects.toThrow('Admins only');
    }
    await expect(handler(ev({ action: 'owed' }, null))).rejects.toThrow('Admins only');
    expect(S.writePayout).not.toHaveBeenCalled();
  });
  it('owed lists what is owed, the payment history and yearly totals', async () => {
    S.readPayouts.mockResolvedValue([paid({ month: '2026-10', paidOn: '2026-11-20' })]);
    const out = JSON.parse(await handler(ev({ action: 'owed' })));
    expect(out.owed).toEqual([{ month: '2026-11', payeeId: 'ann', name: 'Ann', email: 'ann@x.com', amountCents: 7796, ready: true }]);
    expect(out.paid).toHaveLength(1);
    expect(out.yearly).toEqual([{ payeeId: 'ann', name: 'Ann', year: '2026', amountCents: 7796 }]);
    expect(S.readStatementsOfMonths).toHaveBeenCalledWith(['2026-11']);
  });
  it('markPaid records the statement amount, with who recorded it', async () => {
    const out = JSON.parse(await handler(pay({ amountCents: 1 })));
    expect(out).toEqual({ month: '2026-11', payeeId: 'ann', amountCents: 7796 });
    expect(S.writePayout).toHaveBeenCalledWith(expect.objectContaining({ amountCents: 7796, method: 'paypal', reference: 'TX1' }), 'randy', '2026-12-21T12:00:00.000Z', null);
  });
  it('markPaid refuses what the rules refuse, writing nothing', async () => {
    S.readRuns.mockResolvedValue([{ month: '2026-11', status: 'draft' }]);
    await expect(handler(pay())).rejects.toThrow('not approved');
    S.readRuns.mockResolvedValue([{ month: '2026-11', status: 'approved' }]);
    await expect(handler(pay({ method: 'cash' }))).rejects.toThrow('Choose how');
    await expect(handler(pay({ month: 'x' }))).rejects.toThrow('Use a month');
    S.readPayout.mockResolvedValue(paid());
    await expect(handler(pay())).rejects.toThrow('Already recorded');
    expect(S.writePayout).not.toHaveBeenCalled();
  });
  it('markPaid: a simultaneous double click records it once', async () => {
    S.writePayout.mockResolvedValue(false);
    await expect(handler(pay())).rejects.toThrow('just recorded');
  });
  it('markPaid after a void passes the voided record on so it is kept', async () => {
    const voided = paid({ voidedAt: '2026-12-21T00:00:00Z' });
    S.readPayout.mockResolvedValue(voided);
    await handler(pay());
    expect(S.writePayout).toHaveBeenCalledWith(expect.anything(), 'randy', expect.any(String), voided);
  });
  it('voidPayout needs a reason and an active payment', async () => {
    S.readPayout.mockResolvedValue(paid());
    await expect(handler(ev({ action: 'voidPayout', month: '2026-11', payeeId: 'ann', reason: '' }))).rejects.toThrow('why');
    expect(JSON.parse(await handler(ev({ action: 'voidPayout', month: '2026-11', payeeId: 'ann', reason: 'wrong account' })))).toEqual({ month: '2026-11', payeeId: 'ann', voided: true });
    expect(S.voidPayoutRow).toHaveBeenCalledWith('2026-11', 'ann', 'randy', '2026-12-21T12:00:00.000Z', 'wrong account');
    S.readPayout.mockResolvedValue(null);
    await expect(handler(ev({ action: 'voidPayout', month: '2026-11', payeeId: 'ann', reason: 'wrong account' }))).rejects.toThrow('no payment');
  });
});
