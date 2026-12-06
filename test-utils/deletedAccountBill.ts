// A small in-memory bill server for the delete-account router tests
// (docs/specs/2026-12-01-delete-account.md T8, Amendment A1 Q3): __tests__/deletedAccountViews.test.tsx
// and __tests__/markPaidOutside.test.tsx. The D3 worked example (Burger 15.00 Hana, Salad 10.00 Sam,
// Fries 6.00 both, tax 5.00, total 36.00): Hana (A) hosts and pays, Sam (B) owes $15.10. Any person can
// be a tombstone ("Deleted account", no Venmo, deleted_at set), as contract T leaves them.
// The ledger is real bill_payments rows, and mark_paid_outside follows the migration's checks 5, 6,
// 10 and 11 (payer only, deleted only, a retry is a no-op, a moved ledger is mark_changed).
import type { FakeDbError, FakeResult, FakeSupabase } from './fakes';

export const BILL = '11111111-1111-4111-8111-111111111111';
export const A = '00000000-0000-4000-8000-00000000000a';
export const B = '00000000-0000-4000-8000-00000000000b';
export const D = '00000000-0000-4000-8000-00000000000d';
const BURGER = '22222222-0000-4000-8000-000000000001';
const SALAD = '22222222-0000-4000-8000-000000000002';
const FRIES = '22222222-0000-4000-8000-000000000003';
export const DELETED_AT = '2026-12-01T10:00:00.000001+00:00';
export const DELETED_NAME = 'Deleted account';

export type BillPerson = { id: string; name: string; venmo: string | null; deleted: boolean };
export type LedgerRow = { id: string; from_user: string; to_user: string; cents: number; method: string; plan_key: string | null; recorded_at: string };

export type BillServer = {
  people: BillPerson[];
  payerId: string;
  payments: LedgerRow[];
  /** The next mark_paid_outside answer (one shot): an error, or a promise to wait for first. */
  nextOutside: FakeDbError | null;
  holdOutside: Promise<void> | null;
  /** Every bills read after this fails (the screen's refetch fails). */
  failReads: boolean;
};

let seq = 0;
const ledgerId = () => `30000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;

export function person(id: string, name: string, venmo: string | null, deleted = false): BillPerson {
  return deleted ? { id, name: DELETED_NAME, venmo: null, deleted } : { id, name, venmo, deleted };
}

/** Hana (payer, host) and Sam; `deleted` lists who is a tombstone. */
export function billServer(deleted: readonly string[] = [], extra: BillPerson[] = []): BillServer {
  return {
    people: [person(A, 'Hana', 'hana-1', deleted.includes(A)), person(B, 'Sam', 'sam-2', deleted.includes(B)), ...extra],
    payerId: A,
    payments: [],
    nextOutside: null,
    holdOutside: null,
    failReads: false,
  };
}

/** Contract P's net (from → to): entries from → to minus entries to → from. */
export function pairNet(s: BillServer, from: string, to: string): number {
  return s.payments.reduce((n, p) => n + (p.from_user === from && p.to_user === to ? p.cents : p.from_user === to && p.to_user === from ? -p.cents : 0), 0);
}

export function installBillServer(supabase: FakeSupabase, s: BillServer, viewer: () => string): void {
  const ok = (data: unknown): FakeResult => ({ data, error: null });
  supabase.__setTable('bills', () =>
    s.failReads
      ? { data: null, error: { code: '08006', message: 'server text' } }
      : ok({
          id: BILL,
          host_id: A,
          payer_id: s.payerId,
          subtotal_cents: null,
          tax_cents: 500,
          fees_cents: 0,
          tip_cents: 0,
          subtotal_discount_cents: 0,
          total_discount_cents: 0,
          total_cents: 3600,
          join_code: '0123456789abcdef0123',
          group_id: null,
          created_at: '2026-11-24T19:00:00Z',
          edited_at: null,
          extras_split: 'proportional',
        }),
  );
  const row = (id: string, name: string, cents: number, g: number) => ({
    id,
    name,
    note: null,
    group_position: g,
    unit_index: 0,
    group_size: 1,
    total_cents: cents,
    split_set_by: null,
    split_set_at: null,
  });
  supabase.__setTable('line_items', () => ok([row(BURGER, 'Burger', 1500, 0), row(SALAD, 'Salad', 1000, 1), row(FRIES, 'Fries', 600, 2)]));
  supabase.__setTable('bill_participants', () =>
    ok(
      s.people.map((p, i) => ({
        user_id: p.id,
        joined_at: `2026-11-24T19:0${i}:00Z`,
        profile: { display_name: p.name, venmo_username: p.venmo, deleted_at: p.deleted ? DELETED_AT : null },
      })),
    ),
  );
  const claim = (rowId: string, userId: string) => ({ line_item_id: rowId, user_id: userId, parts: 1 });
  supabase.__setTable('claims', () => ok([claim(BURGER, A), claim(SALAD, B), claim(FRIES, A), claim(FRIES, B)]));
  supabase.__setTable('bill_payers', () => ok([]));
  supabase.__setTable('bill_payments', () => ok(s.payments.map((p) => ({ ...p }))));
  supabase.__setTable('bill_payment_flags', () => ok([]));
  supabase.__setTable('bill_events', () => ok([]));
  supabase.__setRpc(async (fn, args) => {
    const a = args ?? {};
    if (fn === 'mark_paid') {
      const at = new Date().toISOString().replace('Z', '000+00:00');
      s.payments.push({ id: ledgerId(), from_user: viewer(), to_user: a.p_payer_id as string, cents: a.p_cents as number, method: a.p_method as string, plan_key: (a.p_plan_key as string | null) ?? null, recorded_at: at });
      return ok([{ settled_at: at, created: true }]);
    }
    if (fn === 'mark_paid_outside') {
      if (s.holdOutside) await s.holdOutside;
      if (s.nextOutside) {
        const e = s.nextOutside;
        s.nextOutside = null;
        return { data: null, error: e };
      }
      const from = a.p_user_id as string;
      const me = viewer();
      if (me !== s.payerId || !s.people.some((p) => p.id === from && p.deleted)) return { data: null, error: { code: '42501', message: 'not_allowed' } };
      const net = pairNet(s, from, me);
      const expected = a.p_expected_net as number;
      const cents = a.p_cents as number;
      if (net === expected + cents) return ok([{ recorded_at: s.payments.at(-1)?.recorded_at ?? DELETED_AT, created: false }]);
      if (net !== expected) return { data: null, error: { code: '22023', message: 'mark_changed' } };
      const at = new Date().toISOString().replace('Z', '000+00:00');
      s.payments.push({ id: ledgerId(), from_user: from, to_user: me, cents, method: 'other', plan_key: (a.p_plan_key as string | null) ?? null, recorded_at: at });
      return ok([{ recorded_at: at, created: true }]);
    }
    if (fn === 'venmo_prompt_pending') return ok(false);
    return ok(null);
  });
}
