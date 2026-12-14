// What a creator sees in the portal (specs section 88). Pure shaping of rows already read for ONE payee. Nothing about listeners
// is ever included: only counts and amounts for this payee's own stories.

export type PayeeRow = { id: string; name: string; agreementSignedAt?: string | null; taxOnFile?: boolean | null; payoutReady?: boolean | null };
export type StatementRow = {
  month: string; earnedCents?: number; carriedInCents?: number; payableCents?: number; carriedOutCents?: number;
  status?: string; heldReasons?: string[]; storyIds?: string[];
};
export type LineRow = { month: string; storyId: string; qualified?: number; amountCents?: number; audioBy?: string | null };
export type CurrentRow = { storyId: string; qualified?: number; seconds?: number };

export const MAX_MONTHS = 24;
export const MAX_STORIES_PER_MONTH = 200;

const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);

export type PortalData = {
  payee: { name: string; canBePaid: boolean; blockers: string[] };
  summary: { lifetimeEarnedCents: number; latestMonth: string | null; payableCents: number; heldCents: number };
  months: Array<{
    month: string; earnedCents: number; carriedInCents: number; payableCents: number; carriedOutCents: number;
    status: string; heldReasons: string[];
    stories: Array<{ storyId: string; title: string; qualified: number; amountCents: number; audioBy: string | null }>;
  }>;
  current: { month: string; stories: Array<{ storyId: string; title: string; qualifiedSoFar: number; minutesSoFar: number }> };
};

export function blockersFor(p: PayeeRow): string[] {
  const out: string[] = [];
  if (!p.agreementSignedAt) out.push('agreement not signed');
  if (p.taxOnFile !== true) out.push('tax details missing');
  if (p.payoutReady !== true) out.push('payout method not set up');
  return out;
}

export function buildPortal(a: {
  payee: PayeeRow;
  approvedMonths: Set<string>;                 // only these months are shown (a draft month is not final)
  statements: StatementRow[];
  lines: LineRow[];
  titles: Record<string, string>;
  currentMonth: string;
  current: CurrentRow[];                       // running totals this month for the payee's stories
  currentStoryIds: string[];                   // every story of the payee (so a story with no listening yet still shows)
}): PortalData {
  const approved = a.statements
    .filter(s => a.approvedMonths.has(s.month))
    .sort((x, y) => (x.month < y.month ? 1 : -1));
  const lifetimeEarnedCents = approved.reduce((t, s) => t + n(s.earnedCents), 0);     // every approved month, not only the ones shown
  const statements = approved.slice(0, MAX_MONTHS);

  const linesByMonth = new Map<string, LineRow[]>();
  for (const l of a.lines) { const arr = linesByMonth.get(l.month) ?? []; arr.push(l); linesByMonth.set(l.month, arr); }
  const title = (id: string) => a.titles[id] ?? 'A story';

  const months = statements.map(s => ({
    month: s.month,
    earnedCents: n(s.earnedCents), carriedInCents: n(s.carriedInCents), payableCents: n(s.payableCents), carriedOutCents: n(s.carriedOutCents),
    status: s.status ?? 'held', heldReasons: s.heldReasons ?? [],
    stories: (linesByMonth.get(s.month) ?? [])
      .sort((x, y) => n(y.amountCents) - n(x.amountCents))
      .slice(0, MAX_STORIES_PER_MONTH)
      .map(l => ({ storyId: l.storyId, title: title(l.storyId), qualified: n(l.qualified), amountCents: n(l.amountCents), audioBy: l.audioBy ?? null })),
  }));

  const latest = months[0] ?? null;
  const blockers = blockersFor(a.payee);
  const byStory = new Map(a.current.map(c => [c.storyId, c]));
  const current = [...new Set(a.currentStoryIds)].slice(0, MAX_STORIES_PER_MONTH * 2).map(id => {
    const c = byStory.get(id);
    return { storyId: id, title: title(id), qualifiedSoFar: n(c?.qualified), minutesSoFar: Math.floor(n(c?.seconds) / 60) };
  }).sort((x, y) => y.qualifiedSoFar - x.qualifiedSoFar || x.title.localeCompare(y.title));

  return {
    payee: { name: a.payee.name, canBePaid: blockers.length === 0, blockers },
    summary: {
      lifetimeEarnedCents,
      latestMonth: latest?.month ?? null,
      payableCents: latest && latest.status === 'payable' ? latest.payableCents : 0,
      heldCents: latest ? latest.carriedOutCents : 0,
    },
    months,
    current: { month: a.currentMonth, stories: current },
  };
}
