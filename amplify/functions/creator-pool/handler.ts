import { computePool, DEFAULT_POOL_BP, isClosedMonth, runOrderError } from './core';
import { approveRun, readCarriedOut, readMonthTotals, readPayees, readRuns, readStoryPoolFields, replaceRun } from './store';

// Admin-only. action 'run': calculate the draft for a CLOSED month from the net subscription revenue (whole cents) that the admin
// types in. action 'approve': lock a finished draft. Months run in order with none skipped; an approved month never runs again.
// Nothing is paid by this function: it only produces the numbers to review. See core.ts and specs section 86.
export const handler = async (event: any): Promise<string> => {
  const groups: string[] = event.identity?.groups ?? [];
  if (!groups.includes('admin')) throw new Error('Admins only.');
  const action = String(event.arguments?.action ?? '');
  const month = String(event.arguments?.month ?? '');
  const now = Date.now();
  const nowIso = new Date(now).toISOString();

  if (action === 'approve') {
    const runs = await readRuns();
    if (runs.find(r => r.month === month)?.status !== 'draft') throw new Error(`${month} is not a finished draft, so it cannot be approved.`);
    const ok = await approveRun(month, event.identity?.username ?? event.identity?.sub ?? 'admin', nowIso);
    if (!ok) throw new Error(`${month} could not be approved (it changed while you were looking).`);
    return JSON.stringify({ month, status: 'approved' });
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
