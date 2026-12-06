// Delete account T5 (docs/specs/2026-12-01-delete-account.md contract O, contract D, criteria 31–39).
// The open-items check reuses Home's plan builder (billSettlePlanOf) and the group math (viewerNet,
// isSettledUp, waitingLines); these tests build real plans and snapshots through test-utils builders.
import { DELETED_ACCOUNT_NAME } from './displayName';
import * as homeSections from './homeSections';
import { balanceFor } from './settle';
import { formatShortDate } from './billView';
import { feedSeenKey } from './feedSeen';
import { payMethodKey, sentCheckBlobKey } from './sentCheck';
import { nameStepSkipKey } from './useDisplayNameStatus';
import { THEME_PREFERENCE_KEY } from './themePreference';
import { takeAccountDeletedNotice, clearAccountDeletedNotice } from './accountDeletedNotice';
import {
  ACCOUNT_REQUEST_TIMEOUT_MS,
  accountHasApple,
  afterAccountDeleted,
  billOpenState,
  deleteMyAccount,
  DELETE_ACCOUNT_COPY,
  groupOpenState,
  openItems,
  openRowText,
  openStateOf,
  sortOpenItems,
  stillOpenLine,
  type OpenItem,
} from './accountDeletion';
import * as bills from './bills';
import * as groups from './groups';
import { supabase as realSupabase } from './supabase';
import { billDataOf } from '@/test-utils/billDataFixtures';
import { createMemoryStorage, type FakeSupabase, type RecordedQuery } from '@/test-utils/fakes';
import { ANA, BEN } from '@/test-utils/groupFixtures';
import { waitBill } from '@/test-utils/deleteGroupFixtures';
import { snapshotOf } from '@/test-utils/groupSnapshotFixtures';

jest.mock('./supabase', () => {
  const { createFakeSupabase } = jest.requireActual<typeof import('@/test-utils/fakes')>('@/test-utils/fakes');
  return { supabase: createFakeSupabase() };
});
jest.mock('./bills', () => ({ ...jest.requireActual<typeof import('./bills')>('./bills'), fetchSettleData: jest.fn() }));
jest.mock('./groups', () => ({
  ...jest.requireActual<typeof import('./groups')>('./groups'),
  listMyGroups: jest.fn(),
  fetchGroupSnapshot: jest.fn(),
}));

const supabase = realSupabase as unknown as FakeSupabase;
const fetchSettleData = bills.fetchSettleData as jest.MockedFunction<typeof bills.fetchSettleData>;
const listMyGroups = groups.listMyGroups as jest.MockedFunction<typeof groups.listMyGroups>;
const fetchGroupSnapshot = groups.fetchGroupSnapshot as jest.MockedFunction<typeof groups.fetchGroupSnapshot>;

const ME = '0e000000-0000-4000-8000-000000000001';
const HANA = '0a000000-0000-4000-8000-000000000002';
const SAM = '05000000-0000-4000-8000-000000000003';
const billId = (n: number) => `b0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const groupId = (n: number) => `90000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const PEOPLE = [
  { id: ME, name: 'Me' },
  { id: HANA, name: 'Hana' },
  { id: SAM, name: 'Sam' },
];

// ---------------------------------------------------------------------------------------------
// Bills: contract O rule 3, criterion 34

describe('billOpenState (balanceFor on the plan Home builds)', () => {
  const planOf = (spec: Parameters<typeof billDataOf>[0]) => homeSections.billSettlePlanOf(billDataOf(spec));

  it('owes 1¢ → owe 1¢ (a bill has no forgiveness)', () => {
    const plan = planOf({ id: billId(1), hostId: HANA, people: PEOPLE.slice(0, 2), items: [{ cents: 1, claimers: [ME] }, { cents: 100, claimers: [HANA] }] });
    expect(balanceFor(plan, ME)).toMatchObject({ known: true, owesCents: 1 }); // the shared math, as Home reads it
    expect(billOpenState(plan, ME)).toEqual({ state: 'owe', cents: 1, alsoOwedCents: null });
  });

  it('owes 0 and owed 0 (paid in full) → not open', () => {
    const plan = planOf({
      id: billId(2),
      hostId: HANA,
      people: PEOPLE.slice(0, 2),
      items: [{ cents: 500, claimers: [ME] }, { cents: 100, claimers: [HANA] }],
      payments: [{ from: ME, to: HANA, cents: 500 }],
    });
    expect(balanceFor(plan, ME)).toMatchObject({ known: true, owesCents: 0, owedCents: 0 });
    expect(billOpenState(plan, ME)).toBeNull();
  });

  it('owed 1¢ → owed 1¢', () => {
    const plan = planOf({ id: billId(3), hostId: ME, people: PEOPLE.slice(0, 2), items: [{ cents: 1, claimers: [HANA] }, { cents: 100, claimers: [ME] }] });
    expect(billOpenState(plan, ME)).toEqual({ state: 'owed', cents: 1, alsoOwedCents: null });
  });

  it('owes 500 and owed 300 (two payers) → owe 500, with the owed amount kept for C-O5', () => {
    expect(openStateOf({ known: true, final: true, owesCents: 500, owedCents: 300 }, 'routes')).toEqual({ state: 'owe', cents: 500, alsoOwedCents: 300 });
  });

  it('blocked (even split, an item unclaimed) → to_claim', () => {
    const plan = planOf({
      id: billId(4),
      hostId: HANA,
      people: PEOPLE.slice(0, 2),
      items: [{ cents: 500, claimers: [ME] }, { cents: 100, claimers: [] }],
      extrasMode: 'equal',
    });
    expect(plan.status).toBe('blocked');
    expect(billOpenState(plan, ME)).toEqual({ state: 'to_claim', cents: null, alsoOwedCents: null });
  });

  it('blocked_all_zero → unfinished', () => {
    const plan = planOf({ id: billId(5), hostId: HANA, people: PEOPLE.slice(0, 2), items: [{ cents: 0, claimers: [ME] }, { cents: 0, claimers: [HANA] }], taxCents: 100 });
    expect(plan.status).toBe('blocked_all_zero');
    expect(billOpenState(plan, ME)).toEqual({ state: 'unfinished', cents: null, alsoOwedCents: null });
  });

  it('blocked_payers / blocked_bad_payer → unfinished', () => {
    expect(openStateOf({ known: false }, 'blocked_payers')).toEqual({ state: 'unfinished', cents: null, alsoOwedCents: null });
    expect(openStateOf({ known: false }, 'blocked_bad_payer')).toEqual({ state: 'unfinished', cents: null, alsoOwedCents: null });
  });

  it('an early plan where I owe 200 → owe 200', () => {
    const plan = planOf({ id: billId(6), hostId: HANA, people: PEOPLE.slice(0, 2), items: [{ cents: 200, claimers: [ME] }, { cents: 300, claimers: [] }] });
    expect(plan.status).toBe('early');
    expect(billOpenState(plan, ME)).toEqual({ state: 'owe', cents: 200, alsoOwedCents: null });
  });

  it('an early plan with nothing owed either way (nothing claimed yet) → unfinished (decision DA-T5-1)', () => {
    const plan = planOf({ id: billId(7), hostId: HANA, people: PEOPLE.slice(0, 2), items: [{ cents: 200, claimers: [HANA] }, { cents: 300, claimers: [] }] });
    expect(plan.status).toBe('early');
    expect(billOpenState(plan, ME)).toEqual({ state: 'unfinished', cents: null, alsoOwedCents: null });
  });

  it('a final plan with nothing owed and the viewer not in it → not open', () => {
    expect(openStateOf({ known: false }, 'ready')).toBeNull();
    expect(openStateOf({ known: false }, 'routes')).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
// Groups: criterion 35

describe('groupOpenState (viewerNet, isSettledUp, waitingLines)', () => {
  /** One expense Ben paid, split between Ana and Ben: Ana's net is −anaShare. */
  const owing = (anaShare: number, benShare = anaShare) =>
    snapshotOf(
      {
        members: [ANA, BEN],
        bills: [],
        expenses: [{ id: 'e1000000-0000-4000-8000-0000000000e1', payerId: BEN, amountCents: anaShare + benShare, shares: [{ userId: ANA, cents: anaShare }, { userId: BEN, cents: benShare }] }],
        payments: [],
      },
      { members: [ANA, BEN] },
    );

  it('net −1 → not open (±1¢ forgiveness)', () => expect(groupOpenState(owing(1), ANA)).toBeNull());
  it('net −2 → owe 2¢', () => expect(groupOpenState(owing(2), ANA)).toEqual({ state: 'owe', cents: 2, alsoOwedCents: null }));
  it('net +1 → not open', () => expect(groupOpenState(owing(1), BEN)).toBeNull());
  it('net +2 → owed 2¢', () => expect(groupOpenState(owing(2), BEN)).toEqual({ state: 'owed', cents: 2, alsoOwedCents: null }));

  it('net 0 with a waiting line that needs me → to_claim; one that does not → not open', () => {
    const snap = snapshotOf({ members: [ANA, BEN], bills: [waitBill('W2', 'proportional')], expenses: [], payments: [] }, { members: [ANA, BEN] });
    // W2: Ana claimed one row, a row is unclaimed. Ben has no claim, so it needs Ben, not Ana.
    expect(groupOpenState(snap, BEN)).toEqual({ state: 'to_claim', cents: null, alsoOwedCents: null });
    expect(groupOpenState(snap, ANA)).toBeNull();
  });

  it('a hidden group with net −500 → owe 500', () => {
    const snap = { ...owing(500), me: { ...owing(500).me, hidden: true } };
    expect(groupOpenState(snap, ANA)).toEqual({ state: 'owe', cents: 500, alsoOwedCents: null });
  });
});

// ---------------------------------------------------------------------------------------------
// Order (criterion 36) and copy

const item = (over: Partial<OpenItem> & Pick<OpenItem, 'kind' | 'id' | 'state'> & { createdAt?: string | null }): OpenItem & { createdAt: string | null } => ({
  label: over.id,
  cents: over.state === 'owe' || over.state === 'owed' ? 100 : null,
  alsoOwedCents: null,
  createdAt: null,
  ...over,
});

describe('sortOpenItems', () => {
  it('owe, owed, to_claim, unfinished; groups first, then bills newest first', () => {
    const list = [
      item({ kind: 'bill', id: 'b-old-owe', state: 'owe', createdAt: '2026-11-01T00:00:00Z' }),
      item({ kind: 'bill', id: 'b-unfinished', state: 'unfinished', createdAt: '2026-11-05T00:00:00Z' }),
      item({ kind: 'group', id: 'g-claim', state: 'to_claim' }),
      item({ kind: 'bill', id: 'b-owed', state: 'owed', createdAt: '2026-11-03T00:00:00Z' }),
      item({ kind: 'bill', id: 'b-new-owe', state: 'owe', createdAt: '2026-11-04T00:00:00Z' }),
      item({ kind: 'group', id: 'g-owe', state: 'owe' }),
      item({ kind: 'group', id: 'g-owed', state: 'owed' }),
    ];
    expect(sortOpenItems(list).map((i) => i.id)).toEqual(['g-owe', 'b-new-owe', 'b-old-owe', 'g-owed', 'b-owed', 'g-claim', 'b-unfinished']);
  });

  it('returns items without the createdAt sort key', () => {
    const [first] = sortOpenItems([item({ kind: 'bill', id: 'b', state: 'owe', createdAt: '2026-11-01T00:00:00Z' })]);
    expect(first).not.toHaveProperty('createdAt');
  });
});

describe('copy', () => {
  it('row text: C-O3 for each state, C-O5 as a second line, and a label that says all of it', () => {
    expect(openRowText({ kind: 'bill', id: 'x', label: "Hana's bill · Nov 20", state: 'owe', cents: 500, alsoOwedCents: 300 })).toEqual({
      line: 'You owe $5.00',
      second: "and you're owed $3.00",
      a11yLabel: "Hana's bill · Nov 20, You owe $5.00, and you're owed $3.00",
      a11yHint: 'Opens this bill',
    });
    expect(openRowText({ kind: 'group', id: 'g', label: 'Tahoe trip', state: 'owed', cents: 200, alsoOwedCents: null })).toMatchObject({
      line: "You're owed $2.00",
      second: null,
      a11yLabel: "Tahoe trip, You're owed $2.00",
      a11yHint: 'Opens this group',
    });
    expect(openRowText({ kind: 'group', id: 'g', label: 'G', state: 'to_claim', cents: null, alsoOwedCents: null }).line).toBe('Items to claim');
    expect(openRowText({ kind: 'bill', id: 'b', label: 'B', state: 'unfinished', cents: null, alsoOwedCents: null }).line).toBe('Not finished yet');
  });

  it('C-N3 at 1 and at 3', () => {
    expect(stillOpenLine(1)).toBe('You still have 1 unsettled bill or group.');
    expect(stillOpenLine(3)).toBe('You still have 3 unsettled bills or groups.');
  });

  it('the fixed strings', () => {
    expect(DELETE_ACCOUNT_COPY.loading).toBe('Checking your bills and groups…');
    expect(DELETE_ACCOUNT_COPY.confirmTitle).toBe('Delete your account?');
    expect(DELETE_ACCOUNT_COPY.deleting).toBe('Deleting…');
    expect(DELETE_ACCOUNT_COPY.errors.busy).toBe("That didn't go through. Please try again.");
    expect(DELETE_ACCOUNT_COPY.confirmBody).toEqual([
      'This permanently deletes your SplitIt sign-in, email address, name, username and Venmo username. Bills and groups only you were in are deleted too.',
      `On bills and groups you share, your items, shares and payments stay so other people's totals don't change. You'll show there as "${DELETED_ACCOUNT_NAME}".`,
      "You can't undo this.",
    ]);
  });
});

// ---------------------------------------------------------------------------------------------
// openItems: the reads (criteria 32, 33, 37)

type BillRow = { id: string; group_id: string | null; created_at: string };

function seedBills(rows: readonly BillRow[], opts: { participantsCount?: number | null; billsCount?: number | null } = {}) {
  supabase.__setTable('bill_participants', () => ({
    data: rows.map((r) => ({ bill_id: r.id })),
    error: null,
    ...(opts.participantsCount === undefined ? {} : { count: opts.participantsCount }),
  }));
  supabase.__setTable('bills', (q: RecordedQuery) => {
    const wanted = (q.calls.find((c) => c.method === 'in')?.args[1] as string[] | undefined) ?? [];
    const out = rows.filter((r) => wanted.includes(r.id) && r.group_id === null);
    return { data: out, error: null, ...(opts.billsCount === undefined ? {} : { count: opts.billsCount }) };
  });
}

/** fetchSettleData answering from `data` (every requested id, unless `drop` names one). */
function answerSettle(data: ReadonlyMap<string, bills.BillData>, drop: ReadonlySet<string> = new Set()) {
  fetchSettleData.mockImplementation(async (ids) => ({
    ok: true,
    bills: new Map(ids.filter((id) => !drop.has(id) && data.has(id)).map((id) => [id, data.get(id)!])),
  }));
}

const noGroups = () => listMyGroups.mockResolvedValue({ ok: true, groups: [] });

describe('openItems', () => {
  beforeEach(() => {
    fetchSettleData.mockReset();
    listMyGroups.mockReset();
    fetchGroupSnapshot.mockReset();
    supabase.__queries.length = 0;
  });

  it('reads named columns only, with exact counts, and lists a bill I owe on with its label', async () => {
    const id = billId(10);
    seedBills([{ id, group_id: null, created_at: '2026-11-20T12:00:00.000Z' }]);
    const data = billDataOf({ id, hostId: HANA, people: PEOPLE.slice(0, 2), items: [{ cents: 700, claimers: [ME] }, { cents: 100, claimers: [HANA] }] });
    answerSettle(new Map([[id, data]]));
    noGroups();

    const res = await openItems(ME);
    expect(res).toEqual({
      status: 'ok',
      items: [{ kind: 'bill', id, label: `Hana's bill · ${formatShortDate('2026-11-20T12:00:00.000Z')}`, state: 'owe', cents: 700, alsoOwedCents: null }],
    });
    const selects = supabase.__queries.map((q) => [q.table, q.calls.find((c) => c.method === 'select')?.args]);
    expect(selects).toEqual([
      ['bill_participants', ['bill_id', { count: 'exact' }]],
      ['bills', ['id, group_id, created_at', { count: 'exact' }]],
    ]);
    const participantsRead = supabase.__queries[0]!;
    expect(participantsRead.calls).toContainEqual({ method: 'eq', args: ['user_id', ME] });
    const billsRead = supabase.__queries[1]!;
    expect(billsRead.calls).toContainEqual({ method: 'is', args: ['group_id', null] });
  });

  it('labels: my own bill, and a deleted host', async () => {
    const mine = billId(11);
    const theirs = billId(12);
    seedBills([
      { id: mine, group_id: null, created_at: '2026-11-28T12:00:00.000Z' },
      { id: theirs, group_id: null, created_at: '2026-11-27T12:00:00.000Z' },
    ]);
    answerSettle(
      new Map([
        [mine, billDataOf({ id: mine, hostId: ME, people: PEOPLE.slice(0, 2), items: [{ cents: 300, claimers: [HANA] }, { cents: 100, claimers: [ME] }] })],
        [theirs, billDataOf({ id: theirs, hostId: SAM, people: [{ id: ME, name: 'Me' }, { id: SAM, name: DELETED_ACCOUNT_NAME }], items: [{ cents: 400, claimers: [ME] }, { cents: 100, claimers: [SAM] }] })],
      ]),
    );
    noGroups();
    const res = await openItems(ME);
    if (res.status !== 'ok') throw new Error('expected ok');
    expect(res.items.map((i) => i.label)).toEqual([
      `Deleted account's bill · ${formatShortDate('2026-11-27T12:00:00.000Z')}`,
      `Your bill · ${formatShortDate('2026-11-28T12:00:00.000Z')}`,
    ]);
  });

  it('leaves group receipts out (bills filtered to group_id null)', async () => {
    const solo = billId(13);
    seedBills([
      { id: solo, group_id: null, created_at: '2026-11-20T12:00:00.000Z' },
      { id: billId(14), group_id: groupId(1), created_at: '2026-11-20T12:00:00.000Z' },
    ]);
    answerSettle(new Map([[solo, billDataOf({ id: solo, hostId: HANA, people: PEOPLE.slice(0, 2), items: [{ cents: 100, claimers: [ME] }] })]]));
    noGroups();
    await openItems(ME);
    expect(fetchSettleData.mock.calls).toEqual([[[solo]]]);
  });

  it('45 bills: fetchSettleData in batches of 20, 20, 5, and all 45 listed (not capped at Home\'s 20)', async () => {
    const rows = Array.from({ length: 45 }, (_, i) => ({ id: billId(100 + i), group_id: null, created_at: `2026-11-${String(10 + (i % 18)).padStart(2, '0')}T12:00:00.000Z` }));
    seedBills(rows);
    answerSettle(new Map(rows.map((r) => [r.id, billDataOf({ id: r.id, hostId: HANA, people: PEOPLE.slice(0, 2), items: [{ cents: 100, claimers: [ME] }] })])));
    noGroups();
    const res = await openItems(ME);
    expect(fetchSettleData.mock.calls.map(([ids]) => ids.length)).toEqual([20, 20, 5]);
    expect(res.status === 'ok' ? res.items.length : -1).toBe(45);
  });

  it('a cut-off participants read (count ≠ rows) → error, and no settle read', async () => {
    seedBills([{ id: billId(20), group_id: null, created_at: '2026-11-20T12:00:00.000Z' }], { participantsCount: 2 });
    noGroups();
    await expect(openItems(ME)).resolves.toEqual({ status: 'error' });
    expect(fetchSettleData).not.toHaveBeenCalled();
  });

  it('a cut-off bills read → error', async () => {
    seedBills([{ id: billId(21), group_id: null, created_at: '2026-11-20T12:00:00.000Z' }], { billsCount: null });
    noGroups();
    await expect(openItems(ME)).resolves.toEqual({ status: 'error' });
  });

  it('a bill missing from the settle data → error (never a partial list)', async () => {
    const id = billId(22);
    seedBills([{ id, group_id: null, created_at: '2026-11-20T12:00:00.000Z' }]);
    answerSettle(new Map([[id, billDataOf({ id, hostId: HANA, people: PEOPLE.slice(0, 2), items: [{ cents: 100, claimers: [ME] }] })]]), new Set([id]));
    noGroups();
    await expect(openItems(ME)).resolves.toEqual({ status: 'error' });
  });

  it('a failed settle read, a failed group list or a failed snapshot → error', async () => {
    const id = billId(23);
    seedBills([{ id, group_id: null, created_at: '2026-11-20T12:00:00.000Z' }]);
    fetchSettleData.mockResolvedValue({ ok: false, error: 'network' });
    noGroups();
    await expect(openItems(ME)).resolves.toEqual({ status: 'error' });

    seedBills([]);
    listMyGroups.mockResolvedValue({ ok: false, error: 'network' });
    await expect(openItems(ME)).resolves.toEqual({ status: 'error' });

    listMyGroups.mockResolvedValue({ ok: true, groups: [{ id: groupId(1), name: 'Tahoe trip', memberCount: 2, joinedAt: '2026-11-20T12:00:00.000Z', hidden: false }] });
    fetchGroupSnapshot.mockResolvedValue({ ok: false, error: 'busy' });
    await expect(openItems(ME)).resolves.toEqual({ status: 'error' });
  });

  it('a group I owe on, hidden included, listed by name before bills in the same state', async () => {
    const id = billId(24);
    seedBills([{ id, group_id: null, created_at: '2026-11-20T12:00:00.000Z' }]);
    answerSettle(new Map([[id, billDataOf({ id, hostId: BEN, people: [{ id: ANA, name: 'Ana' }, { id: BEN, name: 'Ben' }], items: [{ cents: 100, claimers: [ANA] }] })]]));
    listMyGroups.mockResolvedValue({ ok: true, groups: [{ id: groupId(2), name: 'Tahoe trip', memberCount: 2, joinedAt: '2026-11-20T12:00:00.000Z', hidden: true }] });
    const snap = snapshotOf(
      { members: [ANA, BEN], bills: [], expenses: [{ id: 'e1000000-0000-4000-8000-0000000000e1', payerId: BEN, amountCents: 1000, shares: [{ userId: ANA, cents: 500 }, { userId: BEN, cents: 500 }] }], payments: [] },
      { members: [ANA, BEN], hidden: true },
    );
    fetchGroupSnapshot.mockResolvedValue({ ok: true, snapshot: snap });
    const res = await openItems(ANA);
    expect(fetchGroupSnapshot).toHaveBeenCalledWith(groupId(2));
    expect(res).toEqual({
      status: 'ok',
      items: [
        { kind: 'group', id: groupId(2), label: 'Tahoe trip', state: 'owe', cents: 500, alsoOwedCents: null },
        { kind: 'bill', id, label: expect.stringMatching(/^Ben's bill · /), state: 'owe', cents: 100, alsoOwedCents: null },
      ],
    });
  });

  it('criterion 33: the plan comes from the same exported builder Home uses, with the same BillData', async () => {
    const id = billId(25);
    const data = billDataOf({ id, hostId: HANA, people: PEOPLE.slice(0, 2), items: [{ cents: 100, claimers: [ME] }] });
    seedBills([{ id, group_id: null, created_at: '2026-11-20T12:00:00.000Z' }]);
    answerSettle(new Map([[id, data]]));
    noGroups();
    const spy = jest.spyOn(homeSections, 'billSettlePlanOf');
    try {
      await openItems(ME);
      expect(spy).toHaveBeenCalledWith(data);
    } finally {
      spy.mockRestore();
    }
  });

  it('a read that never answers → error after ACCOUNT_REQUEST_TIMEOUT_MS', async () => {
    jest.useFakeTimers();
    try {
      supabase.__setTable('bill_participants', () => new Promise(() => {}));
      noGroups();
      const pending = openItems(ME);
      await jest.advanceTimersByTimeAsync(ACCOUNT_REQUEST_TIMEOUT_MS);
      await expect(pending).resolves.toEqual({ status: 'error' });
    } finally {
      jest.useRealTimers();
    }
  });

  it('nothing open → an empty list', async () => {
    seedBills([]);
    noGroups();
    await expect(openItems(ME)).resolves.toEqual({ status: 'ok', items: [] });
    expect(fetchSettleData).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------------------------
// deleteMyAccount: criterion 31

describe('deleteMyAccount', () => {
  it('calls delete_my_account once with an empty argument object', async () => {
    const seen: [string, unknown][] = [];
    supabase.__setRpc((fn, args) => {
      seen.push([fn, args]);
      return { data: null, error: null };
    });
    await expect(deleteMyAccount()).resolves.toEqual({ ok: true });
    expect(seen).toEqual([['delete_my_account', {}]]);
  });

  it.each([
    ['42501', 'not_allowed'],
    ['40P01', 'busy'],
    ['40001', 'busy'],
    ['55P03', 'busy'],
    ['XX000', 'network'],
  ])('error %s → %s, with no server text', async (code, expected) => {
    supabase.__setRpc(() => ({ data: null, error: { code, message: 'secret server text' } }));
    const res = await deleteMyAccount();
    expect(res).toEqual({ ok: false, error: expected });
    expect(JSON.stringify(res)).not.toContain('secret');
  });

  it('a thrown error → network (busy when it carries a lock-clash code); never throws', async () => {
    supabase.__setRpc(() => {
      throw new Error('boom');
    });
    await expect(deleteMyAccount()).resolves.toEqual({ ok: false, error: 'network' });
    supabase.__setRpc(() => Promise.reject({ code: '40P01' }));
    await expect(deleteMyAccount()).resolves.toEqual({ ok: false, error: 'busy' });
  });

  it('no answer within the time limit → network', async () => {
    jest.useFakeTimers();
    try {
      supabase.__setRpc(() => new Promise(() => {}));
      const pending = deleteMyAccount();
      await jest.advanceTimersByTimeAsync(ACCOUNT_REQUEST_TIMEOUT_MS);
      await expect(pending).resolves.toEqual({ ok: false, error: 'network' });
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('deleteMyAccount: a lost answer is checked against the own profile (review R1)', () => {
  const profileReads = () => supabase.__queries.filter((q) => q.table === 'profiles');
  beforeEach(() => {
    supabase.__queries.length = 0;
  });

  /** The rpc answers only after the time limit; `committed` says whether the delete had gone through. */
  async function lateAnswer(profile: { data: unknown; error: unknown } | 'never') {
    jest.useFakeTimers();
    try {
      supabase.__setRpc(
        () => new Promise((resolve) => setTimeout(() => resolve({ data: null, error: null }), ACCOUNT_REQUEST_TIMEOUT_MS + 1000)),
      );
      supabase.__setTable('profiles', () => (profile === 'never' ? new Promise(() => {}) : (profile as never)));
      const pending = deleteMyAccount(ME);
      await jest.advanceTimersByTimeAsync(ACCOUNT_REQUEST_TIMEOUT_MS * 2 + 1000);
      return await pending;
    } finally {
      jest.useRealTimers();
    }
  }

  it('timed out but committed (deleted_at set) → success', async () => {
    await expect(lateAnswer({ data: { deleted_at: '2026-12-04T10:00:00.000000+00:00' }, error: null })).resolves.toEqual({ ok: true });
    expect(profileReads()[0]?.calls).toEqual([
      { method: 'select', args: ['deleted_at'] },
      { method: 'eq', args: ['id', ME] },
      { method: 'maybeSingle', args: [] },
    ]);
  });

  it('timed out and not committed (deleted_at null) → network (C-E1)', async () => {
    await expect(lateAnswer({ data: { deleted_at: null }, error: null })).resolves.toEqual({ ok: false, error: 'network' });
  });

  it('timed out and the check fails or never answers → unknown', async () => {
    await expect(lateAnswer({ data: null, error: { code: '08006', message: 'x' } })).resolves.toEqual({ ok: false, error: 'unknown' });
    await expect(lateAnswer('never')).resolves.toEqual({ ok: false, error: 'unknown' });
    await expect(lateAnswer({ data: { deleted_at: 7 }, error: null })).resolves.toEqual({ ok: false, error: 'unknown' });
  });

  it('a thrown call that had committed → success', async () => {
    supabase.__setRpc(() => {
      throw new Error('socket closed');
    });
    supabase.__setTable('profiles', { data: { deleted_at: '2026-12-04T10:00:00Z' }, error: null });
    await expect(deleteMyAccount(ME)).resolves.toEqual({ ok: true });
  });

  it('a definite answer (ok, 42501, busy) makes no profile read', async () => {
    for (const reply of [{ data: null, error: null }, { data: null, error: { code: '42501', message: '' } }, { data: null, error: { code: '40P01', message: '' } }]) {
      supabase.__setRpc(() => reply);
      await deleteMyAccount(ME);
    }
    expect(profileReads()).toHaveLength(0);
  });

  it('the unknown copy', () => {
    expect(DELETE_ACCOUNT_COPY.errors.unknown).toBe("We couldn't confirm the delete. Check your connection and try again.");
  });
});

// ---------------------------------------------------------------------------------------------
// After deleting: criterion 38

describe('afterAccountDeleted', () => {
  afterEach(() => clearAccountDeletedNotice());

  const OTHER = '0b000000-0000-4000-8000-00000000000b';

  async function seeded() {
    const storage = createMemoryStorage();
    const mine = [payMethodKey(ME), sentCheckBlobKey(ME), feedSeenKey(ME), nameStepSkipKey(ME)];
    const theirs = [payMethodKey(OTHER), sentCheckBlobKey(OTHER), feedSeenKey(OTHER), nameStepSkipKey(OTHER)];
    for (const k of [...mine, ...theirs, THEME_PREFERENCE_KEY]) await storage.setItem(k!, 'x');
    return { storage, mine: mine as string[], theirs: theirs as string[] };
  }

  it("removes this user's device keys, keeps other users' and the Appearance choice, sets the notice, signs out once", async () => {
    const { storage, mine, theirs } = await seeded();
    for (const k of mine) expect(storage.data.has(k)).toBe(true); // positive control
    const signOut = jest.fn(async () => ({ ok: true }));
    await expect(afterAccountDeleted(ME, true, { storage, signOut })).resolves.toEqual({ signedOut: true });
    for (const k of mine) expect(storage.data.has(k)).toBe(false);
    for (const k of theirs) expect(storage.data.has(k)).toBe(true);
    expect(storage.data.has(THEME_PREFERENCE_KEY)).toBe(true);
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(takeAccountDeletedNotice()).toEqual({ hadApple: true });
  });

  it('the notice is set before signing out (the sign-in screen mounts on the sign-out)', async () => {
    const { storage } = await seeded();
    let atSignOut: unknown = 'not called';
    const signOut = jest.fn(async () => {
      atSignOut = takeAccountDeletedNotice();
      return { ok: true };
    });
    await afterAccountDeleted(ME, false, { storage, signOut });
    expect(atSignOut).toEqual({ hadApple: false });
  });

  it('a failed sign-out is tried once more, then reported', async () => {
    const { storage } = await seeded();
    const signOut = jest.fn(async () => ({ ok: false }));
    await expect(afterAccountDeleted(ME, false, { storage, signOut })).resolves.toEqual({ signedOut: false });
    expect(signOut).toHaveBeenCalledTimes(2);
  });

  it('announce: false (the session ended first, DA-9) clears and signs out but sets no notice', async () => {
    const { storage, mine } = await seeded();
    const signOut = jest.fn(async () => ({ ok: true }));
    await afterAccountDeleted(ME, true, { storage, signOut, announce: false });
    for (const k of mine) expect(storage.data.has(k)).toBe(false);
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(takeAccountDeletedNotice()).toBeNull();
  });

  it('a storage failure does not stop the sign-out', async () => {
    const storage = { ...createMemoryStorage(), removeItem: jest.fn(async () => Promise.reject(new Error('disk'))) };
    const signOut = jest.fn(async () => ({ ok: true }));
    await expect(afterAccountDeleted(ME, false, { storage, signOut })).resolves.toEqual({ signedOut: true });
    expect(signOut).toHaveBeenCalledTimes(1);
  });
});

describe('accountHasApple', () => {
  it('reads app_metadata.providers, provider and identities', () => {
    expect(accountHasApple({ app_metadata: { providers: ['google', 'apple'] } })).toBe(true);
    expect(accountHasApple({ app_metadata: { provider: 'apple' } })).toBe(true);
    expect(accountHasApple({ app_metadata: {}, identities: [{ provider: 'apple' }] })).toBe(true);
    expect(accountHasApple({ app_metadata: { provider: 'google', providers: ['google'] }, identities: [{ provider: 'google' }] })).toBe(false);
    expect(accountHasApple(null)).toBe(false);
    expect(accountHasApple({ app_metadata: { providers: 'apple' } })).toBe(false); // not a list
  });
});
