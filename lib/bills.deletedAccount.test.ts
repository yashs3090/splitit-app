// Delete account (docs/specs/2026-12-01-delete-account.md T6, criterion 41; Amendment A1 Q3):
// the participant's `deleted` flag from profiles.deleted_at, and markPaidOutside
// (public.mark_paid_outside, migration 20261130212726_account_deleted_settle.sql).
import { type FakeDbError, type FakeSupabase } from '@/test-utils/fakes';

import { fetchBill, fetchSettleData, markPaidOutside } from './bills';
import { supabase as realSupabase } from './supabase';

jest.mock('./supabase', () => {
  const { createFakeSupabase } = jest.requireActual<typeof import('@/test-utils/fakes')>('@/test-utils/fakes');
  return { supabase: createFakeSupabase() };
});

const supabase = realSupabase as unknown as FakeSupabase;

const BILL = '11111111-2222-4333-8444-555555555555';
const HOST = 'bbbbbbbb-0000-4000-8000-00000000000a';
const GONE = 'bbbbbbbb-0000-4000-8000-00000000000d';
const ROW = 'aaaaaaaa-0000-4000-8000-000000000001';
const KEY = '0123456789abcdef';
const DELETED_AT = '2026-12-01T10:00:00.123456+00:00';
const SERVER_TEXT = 'secret_internal_name for ada@example.com';

const BILL_ROW = {
  id: BILL,
  host_id: HOST,
  subtotal_cents: null,
  tax_cents: 0,
  fees_cents: 0,
  tip_cents: 0,
  subtotal_discount_cents: 0,
  total_discount_cents: 0,
  total_cents: 1000,
  join_code: '0123456789abcdef0123',
  created_at: '2026-11-30T10:00:00Z',
  edited_at: null,
  extras_split: 'proportional',
  payer_id: HOST,
};
const ITEM = { id: ROW, name: 'Fries', note: null, group_position: 0, unit_index: 0, group_size: 1, total_cents: 1000, split_set_by: null, split_set_at: null, kind: 'item', applies_to: null };

function seed(participants: unknown[]) {
  supabase.__setTable('bills', { data: BILL_ROW, error: null });
  supabase.__setTable('line_items', { data: [ITEM], error: null });
  supabase.__setTable('bill_participants', { data: participants, error: null });
  supabase.__setTable('claims', { data: [], error: null });
  supabase.__setTable('bill_payers', { data: [], error: null });
  supabase.__setTable('bill_payments', { data: [], error: null });
  supabase.__setTable('bill_payment_flags', { data: [], error: null });
}

const host = { user_id: HOST, profile: { display_name: 'Hana', venmo_username: 'hana-1', deleted_at: null } };
const gone = (deletedAt: unknown = DELETED_AT) => ({ user_id: GONE, profile: { display_name: 'Deleted account', venmo_username: null, deleted_at: deletedAt } });

function pgError(code: string, message = SERVER_TEXT): FakeDbError {
  return { code, message, details: 'internal', hint: 'internal' };
}

beforeEach(() => {
  supabase.rpc.mockClear();
  supabase.from.mockClear();
  supabase.__queries.length = 0;
  supabase.__strictProfiles(true);
  supabase.__setRpc(() => ({ data: null, error: null }));
});
afterAll(() => supabase.__strictProfiles(false));

describe('participants carry deleted (criterion 41)', () => {
  it('selects deleted_at in the profile embed, by name', async () => {
    seed([host]);
    await fetchBill(BILL);
    const q = supabase.__queries.find((x) => x.table === 'bill_participants')!;
    expect(q.calls.find((c) => c.method === 'select')!.args[0]).toBe(
      'user_id, joined_at, profile:profiles!bill_participants_user_id_fkey(display_name, venmo_username, deleted_at)',
    );
  });

  it('maps a timestamp to deleted: true and null to deleted: false', async () => {
    seed([host, gone()]);
    const res = await fetchBill(BILL);
    expect(res.ok && res.participants.map((p) => [p.userId, p.displayName, p.deleted])).toEqual([
      [HOST, 'Hana', false],
      [GONE, 'Deleted account', true],
    ]);
  });

  it('a profile RLS hides (null embed) is not deleted', async () => {
    seed([host, { user_id: GONE, profile: null }]);
    const res = await fetchBill(BILL);
    expect(res.ok && res.participants.find((p) => p.userId === GONE)?.deleted).toBe(false);
  });

  it.each<[string, unknown]>([
    ['a number', 5],
    ['true', true],
    ['an unparseable string', 'yesterday'],
    ['an object', {}],
  ])('deleted_at as %s fails the whole bill as network', async (_label, value) => {
    seed([host, gone(value)]);
    expect(await fetchBill(BILL)).toEqual({ ok: false, error: 'network' });
  });

  it('a profile without the deleted_at key fails as network (an older database)', async () => {
    seed([host, { user_id: GONE, profile: { display_name: 'Dee', venmo_username: null } }]);
    expect(await fetchBill(BILL)).toEqual({ ok: false, error: 'network' });
  });

  it('fetchSettleData parses the flag the same way', async () => {
    seed([
      { ...host, bill_id: BILL },
      { ...gone(), bill_id: BILL },
    ]);
    supabase.__setTable('bills', { data: [BILL_ROW], error: null });
    supabase.__setTable('line_items', { data: [{ ...ITEM, bill_id: BILL }], error: null });
    const res = await fetchSettleData([BILL]);
    expect(res.ok && res.bills.get(BILL)?.participants.map((p) => p.deleted)).toEqual([false, true]);
  });
});

describe('markPaidOutside (A1 Q3; mark_paid_outside)', () => {
  const AT = '2026-12-02T08:15:42.987654+00:00';
  const returns = (data: unknown, error: FakeDbError | null = null) => supabase.__setRpc(() => ({ data, error }));
  beforeEach(() => returns([{ recorded_at: AT, created: true }]));

  it('sends the bill, the deleted account, the pair net, the route amount and the plan key', async () => {
    expect(await markPaidOutside(BILL, GONE, 0, 1510, KEY)).toEqual({ ok: true, recordedAt: AT, created: true });
    expect(supabase.rpc).toHaveBeenCalledTimes(1);
    expect(supabase.rpc).toHaveBeenCalledWith('mark_paid_outside', {
      p_bill_id: BILL,
      p_user_id: GONE,
      p_expected_net: 0,
      p_cents: 1510,
      p_plan_key: KEY,
    });
  });

  it('a retry that already landed is created false (no second entry)', async () => {
    returns([{ recorded_at: AT, created: false }]);
    expect(await markPaidOutside(BILL, GONE, 500, 1010, null)).toEqual({ ok: true, recordedAt: AT, created: false });
    expect(supabase.rpc).toHaveBeenCalledWith('mark_paid_outside', expect.objectContaining({ p_expected_net: 500, p_plan_key: null }));
  });

  it.each<[string, unknown]>([
    ['null', null],
    ['an empty list', []],
    ['a bare object', { recorded_at: AT, created: true }],
    ['created missing', [{ recorded_at: AT }]],
    ['an unparseable recorded_at', [{ recorded_at: 'now', created: true }]],
  ])('an unexpected result (%s) is network', async (_label, data) => {
    returns(data);
    expect(await markPaidOutside(BILL, GONE, 0, 1510, KEY)).toEqual({ ok: false, error: 'network' });
  });

  it.each<[string, () => ReturnType<typeof markPaidOutside>, string]>([
    ['a non-uuid bill', () => markPaidOutside('x', GONE, 0, 1510, KEY), 'not_found'],
    ['a non-uuid user', () => markPaidOutside(BILL, 'x', 0, 1510, KEY), 'invalid_bill'],
    ['0 cents', () => markPaidOutside(BILL, GONE, 0, 0, KEY), 'invalid_bill'],
    ['too many cents', () => markPaidOutside(BILL, GONE, 0, 100_000_000, KEY), 'invalid_bill'],
    ['fractional cents', () => markPaidOutside(BILL, GONE, 0, 10.5, KEY), 'invalid_bill'],
    ['a fractional net', () => markPaidOutside(BILL, GONE, 0.5, 100, KEY), 'invalid_bill'],
    ['a net out of range', () => markPaidOutside(BILL, GONE, 100_000_000, 100, KEY), 'invalid_bill'],
    ['a bad plan key', () => markPaidOutside(BILL, GONE, 0, 100, 'ABC'), 'invalid_bill'],
  ])('refuses %s locally with no rpc', async (_label, call, error) => {
    expect(await call()).toEqual({ ok: false, error });
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('accepts a negative pair net within range', async () => {
    expect((await markPaidOutside(BILL, GONE, -99_999_999, 1, KEY)).ok).toBe(true);
  });

  it.each<[string, string, string]>([
    ['42501', 'not_allowed', 'not_allowed'],
    ['22023', 'mark_changed', 'mark_changed'],
    ['22023', 'in_group', 'in_group'],
    ['22023', 'payers_stale', 'payers_stale'],
    ['22023', 'not_complete', 'not_complete'],
    ['22023', 'all_zero', 'invalid_bill'],
    ['22023', 'invalid_amount', 'invalid_bill'],
    ['22023', 'invalid_plan_key', 'invalid_bill'],
    ['22023', 'something else', 'network'],
    ['40P01', 'deadlock detected', 'busy'],
    ['40001', 'x', 'busy'],
    ['55P03', 'x', 'busy'],
    ['XX000', 'x', 'network'],
  ])('maps %s %s to %s, never the server text', async (code, message, error) => {
    returns(null, pgError(code, message));
    const res = await markPaidOutside(BILL, GONE, 0, 1510, KEY);
    expect(res).toEqual({ ok: false, error });
    expect(JSON.stringify(res)).not.toContain('secret');
  });

  it('a thrown call is network', async () => {
    supabase.__setRpc(() => {
      throw new Error('offline');
    });
    expect(await markPaidOutside(BILL, GONE, 0, 1510, KEY)).toEqual({ ok: false, error: 'network' });
  });
});
