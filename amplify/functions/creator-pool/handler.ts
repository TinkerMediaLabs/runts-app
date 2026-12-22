import { requireAdminMfa } from '../shared/mfa';
import { computePool, DEFAULT_POOL_BP, isClosedMonth, runOrderError } from './core';
import { computePoolV2, validateV2, type ParamsV2, type RunResultV2 } from './core2';
import { buildStoryInputsV2, previousMonth } from './inputs2';
import { approveRun, readCarriedOut, readPayeeContact, readPayeeContacts, readPayout, readPayouts, readStatement, readStatementsOfMonths, voidPayoutRow, writePayout, readMonthTotals, readPayees, readPoolMonthRows, readPoolMonthCounters, readActivityMonth, readStoryFactsV2, replaceRunV2, readRuns, readStoryDurations, readStoryPoolFields, replaceRun, scanListenMonth } from './store';
import { compareTotals, foldRawItems, type StoryTotals } from './audit';
import { compareCounters, foldActivity, foldListenerRows } from './audit2';
import { isMonth, isPayeeId, planOwed, planPayment, planVoid, yearlyTotals } from './payout';

// Admin-only. action 'run': calculate the draft for a CLOSED month from the net subscription revenue (whole cents) that the admin
// types in. action 'approve': lock a finished draft. action 'audit': recompute a month's totals from the raw listening rows and compare
// them with the stored totals (read-only; see audit.ts). Actions 'owed', 'markPaid' and 'voidPayout' record payouts (see payout.ts). Months run in order with none skipped; an approved month never runs again.
// Nothing is paid by this function: it only produces the numbers to review. See core.ts and specs section 86.
// Formula 2 for one month: reads this month and the month before, builds the inputs, calculates. Writes nothing.
async function computeV2(month: string, netRevenueCents: number, args: any, earlier: string | null): Promise<RunResultV2> {
  let overrides: Partial<ParamsV2> = {};
  if (args?.paramsJson) { try { overrides = JSON.parse(String(args.paramsJson)); } catch { throw new Error('The settings are not valid JSON.'); } }
  if (args?.poolBp !== undefined && args?.poolBp !== null) overrides = { ...overrides, poolBp: args.poolBp };
  const [thisRows, prevRows, payees, carriedIn] = await Promise.all([
    readPoolMonthCounters(month), readPoolMonthCounters(previousMonth(month)), readPayees(),
    earlier ? readCarriedOut(earlier) : Promise.resolve({} as Record<string, number>),
  ]);
  const facts = await readStoryFactsV2([...new Set([...thisRows, ...prevRows].map(r => r.storyId))]);
  const input = { netRevenueCents, params: overrides, stories: buildStoryInputsV2(month, thisRows, prevRows, facts), payees, carriedInCents: carriedIn };
  const bad = validateV2(input);
  if (bad) throw new Error(bad);
  return computePoolV2(input);
}
const PREVIEW_LINES = 100;
const AUDIT_BUDGET_MS = 240_000;       // the function times out at 300 s; stop reading well before that

export const handler = async (event: any): Promise<string> => {
  const groups: string[] = event.identity?.groups ?? [];
  if (!groups.includes('admin')) throw new Error('Admins only.');
  await requireAdminMfa(event.identity?.sub);
  const action = String(event.arguments?.action ?? '');
  const month = String(event.arguments?.month ?? '');   // payout actions pass month inside the arguments they use
  const now = Date.now();
  const nowIso = new Date(now).toISOString();

  if (action === 'approve') {
    const runs = await readRuns();
    if (runs.find(r => r.month === month)?.status !== 'draft') throw new Error(`${month} is not a finished draft, so it cannot be approved.`);
    const ok = await approveRun(month, event.identity?.username ?? event.identity?.sub ?? 'admin', nowIso);
    if (!ok) throw new Error(`${month} could not be approved (it changed while you were looking).`);
    return JSON.stringify({ month, status: 'approved' });
  }

  if (action === 'audit') {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('Use a month like 2026-11.');
    const deadline = now + AUDIT_BUDGET_MS;
    const activity = await readActivityMonth(month, deadline);
    const wanted = new Set(activity.map(a => a.id as string));
    const durations = new Map<string, number | null>();
    const recomputed = new Map<string, StoryTotals>();
    const listeners = new Map<string, number>();
    const qualifiedIds = new Set<string>();
    let rowsScanned = 0, listenerRowsQualified = 0;
    await scanListenMonth(month, deadline, async (items) => {
      const missing = [...new Set(items.map(i => i.storyId as string).filter(id => typeof id === 'string' && !durations.has(id)))];
      for (const id of missing) durations.set(id, null);            // claim first, so parallel segments do not fetch the same story twice
      if (missing.length) { const found = await readStoryDurations(missing); for (const id of missing) durations.set(id, found[id] ?? null); }
      rowsScanned += foldRawItems(recomputed, items, month, id => durations.get(id));
      listenerRowsQualified += foldListenerRows(listeners, qualifiedIds, wanted, items, month, id => durations.get(id));
    });
    const stored = new Map<string, StoryTotals>();
    for (const r of await readPoolMonthRows(month)) stored.set(r.storyId, { qualified: r.qualified, seconds: r.seconds });
    const facts = await readStoryFactsV2([...new Set(activity.map(a => a.storyId as string))]);
    const { byStory, drift } = foldActivity(activity, qualifiedIds, id => facts[id]);
    const v2 = compareCounters(listeners, byStory, await readPoolMonthCounters(month), { activityRows: activity.length, listenerRowsQualified, drift });
    return JSON.stringify({ ...compareTotals(month, recomputed, stored, rowsScanned), monthClosed: isClosedMonth(month, now), v2 });
  }

  // Payouts (specs section 89). The app never moves money: an admin pays outside, then records it here.
  if (action === 'owed') {
    const runs = await readRuns();
    const approvedMonths = new Set(runs.filter(r => r.status === 'approved').map(r => r.month));
    const [statements, payouts, payees] = await Promise.all([readStatementsOfMonths([...approvedMonths].sort()), readPayouts(), readPayeeContacts()]);
    const owed = planOwed({ approvedMonths, statements, payouts, payees });
    const history = [...payouts].sort((a, b) => (b.recordedAt ?? '').localeCompare(a.recordedAt ?? '')).slice(0, 300);
    return JSON.stringify({ owed, paid: history, yearly: yearlyTotals(payouts, payees) });
  }

  if (action === 'markPaid') {
    const a = event.arguments ?? {};
    if (!isMonth(a.month) || !isPayeeId(a.payeeId)) throw new Error('Use a month like 2026-11 and a valid payee.');
    const runs = await readRuns();
    const [statement, payee, existing] = await Promise.all([readStatement(a.month, a.payeeId), readPayeeContact(a.payeeId), readPayout(a.month, a.payeeId)]);
    const plan = planPayment(
      { month: a.month, payeeId: a.payeeId, method: a.method, reference: a.reference, paidOn: a.paidOn },
      { approved: runs.find(r => r.month === a.month)?.status === 'approved', statement, payee, existing, today: nowIso.slice(0, 10) },
    );
    if (!plan.ok) throw new Error(plan.error);
    const ok = await writePayout(plan, event.identity?.username ?? event.identity?.sub ?? 'admin', nowIso, existing);
    if (!ok) throw new Error('That payment was just recorded by someone else. Refresh to see it.');
    return JSON.stringify({ month: plan.month, payeeId: plan.payeeId, amountCents: plan.amountCents });
  }

  if (action === 'voidPayout') {
    const a = event.arguments ?? {};
    if (!isMonth(a.month) || !isPayeeId(a.payeeId)) throw new Error('Use a month like 2026-11 and a valid payee.');
    const existing = await readPayout(a.month, a.payeeId);
    const plan = planVoid(a.reason, existing);
    if (!plan.ok) throw new Error(plan.error);
    const ok = await voidPayoutRow(a.month, a.payeeId, event.identity?.username ?? event.identity?.sub ?? 'admin', nowIso, plan.reason);
    if (!ok) throw new Error('That payment changed while you were looking. Refresh and try again.');
    return JSON.stringify({ month: a.month, payeeId: a.payeeId, voided: true });
  }

  // Preview: the same v2 calculation for ANY month (including the one still running), returned and never saved. No order rules apply
  // and nothing in the run, line or statement tables changes. Months that have not ended give partial numbers.
  if (action === 'preview') {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('Use a month like 2026-12.');
    const net = event.arguments?.netRevenueCents;
    if (typeof net !== 'number' || !Number.isSafeInteger(net) || net < 0) throw new Error('Net revenue must be a whole number of cents.');
    const priorRuns = await readRuns();
    const prior = priorRuns.filter(r => r.month < month && r.status === 'approved').map(r => r.month).sort().pop() ?? null;
    const r = await computeV2(month, net, event.arguments, prior);
    const lines = [...r.lines].sort((a, b) => b.amountCents - a.amountCents || (a.storyId < b.storyId ? -1 : 1));
    return JSON.stringify({
      preview: true, month, monthClosed: isClosedMonth(month, now), formula: 2, params: r.params, poolCents: r.poolCents,
      newStoryPaidCents: r.newStoryPaidCents, bonusPaidCents: r.bonusPaidCents, listeningCents: r.listeningCents,
      unspentNewCents: r.unspentNewCents, unspentBonusCents: r.unspentBonusCents, runtsKeepsCents: r.runtsKeepsCents,
      unallocatedCents: r.unallocatedCents, bands: r.bands, stories: r.lines.length, linesShown: Math.min(PREVIEW_LINES, lines.length),
      lines: lines.slice(0, PREVIEW_LINES), payees: r.statements.length,
      payable: r.statements.filter(x => x.status === 'payable').length, held: r.statements.filter(x => x.status === 'held').length,
    });
  }

  if (action !== 'run') throw new Error('Unknown action.');
  if (!isClosedMonth(month, now)) throw new Error(`${month} has not ended yet, or is not a month (use YYYY-MM).`);
  const netRevenueCents = event.arguments?.netRevenueCents;
  const poolBp = event.arguments?.poolBp ?? DEFAULT_POOL_BP;
  if (typeof netRevenueCents !== 'number' || !Number.isSafeInteger(netRevenueCents) || netRevenueCents < 0) throw new Error('Net revenue must be a whole number of cents.');

  const runs = await readRuns();
  const orderError = runOrderError(month, runs);
  if (orderError) throw new Error(orderError);

  const earlier = runs.filter(r => r.month < month).map(r => r.month).sort().pop() ?? null;

  // Formula v2 (three layers, points). `formula: 1` runs the old calculation (kept so earlier months can be re-run as they were).
  if (Number(event.arguments?.formula ?? 2) !== 1) {
    const r2 = await computeV2(month, netRevenueCents, event.arguments, earlier);
    await replaceRunV2({ month, netRevenueCents, computedAt: nowIso }, r2);
    return JSON.stringify({
      month, status: 'draft', formula: 2, poolCents: r2.poolCents, newStoryPaidCents: r2.newStoryPaidCents, bonusPaidCents: r2.bonusPaidCents,
      listeningCents: r2.listeningCents, runtsKeepsCents: r2.runtsKeepsCents, unallocatedCents: r2.unallocatedCents, stories: r2.lines.length,
      payees: r2.statements.length, payable: r2.statements.filter(s => s.status === 'payable').length,
      held: r2.statements.filter(s => s.status === 'held').length, carried: r2.statements.filter(s => s.status === 'carried').length,
    });
  }

  const [totals, payees, carriedInCents] = await Promise.all([
    readMonthTotals(month),
    readPayees(),
    earlier ? readCarriedOut(earlier) : Promise.resolve({} as Record<string, number>),
  ]);
  const withListening = totals.filter(t => t.qualified > 0);
  const fields = await readStoryPoolFields(withListening.map(t => t.storyId));

  const result = computePool({
    netRevenueCents, poolBp, payees, carriedInCents,
    stories: withListening.map(t => ({
      storyId: t.storyId, qualified: t.qualified,
      payeeId: fields[t.storyId]?.payeeId ?? null,
      audioBy: fields[t.storyId]?.audioBy === 'AUTHOR' ? 'AUTHOR' : 'RUNTS',
    })),
  });
  await replaceRun({ month, netRevenueCents, poolBp, computedAt: nowIso }, result);

  const held = result.statements.filter(s => s.status === 'held').length;
  const payable = result.statements.filter(s => s.status === 'payable').length;
  return JSON.stringify({
    month, status: 'draft', poolCents: result.poolCents, runtsKeepsCents: result.runtsKeepsCents, unallocatedCents: result.unallocatedCents,
    stories: result.lines.length, payees: result.statements.length, payable, held, carried: result.statements.length - payable - held,
  });
};
