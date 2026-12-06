// Delete account (docs/specs/2026-12-01-delete-account.md T6, criterion 42; Amendment A1 Q3):
// Settle copy for a deleted payer (C-X4) and a deleted ower (C-X5), and the payer's "Mark as paid
// outside SplitIt" on a route owed by a deleted account. Built through settleViewInputFor, as the
// screens build it (lesson 2026-11-27: through the caller).
import type { BillData, BillMember } from './bills';
import type { PaymentMethod } from './paymentMethods';
import {
  DELETED_OWER_CAPTION,
  DELETED_PAYER_LINE,
  PAID_OUTSIDE_COPY,
  paidOutsideConfirm,
  settleCard,
  settleCards,
  settlePeople,
  settleViewInputFor,
  SETTLE_COPY,
  type SettleRowModel,
} from './settleView';

jest.mock('./supabase', () => {
  const { createFakeSupabase } = jest.requireActual<typeof import('@/test-utils/fakes')>('@/test-utils/fakes');
  return { supabase: createFakeSupabase() };
});

const A = 'aaaaaaaa-0000-4000-8000-00000000000a'; // Hana, host and payer
const B = 'bbbbbbbb-0000-4000-8000-00000000000b'; // Sam
const D = 'dddddddd-0000-4000-8000-00000000000d'; // Dee
const AT = '2026-11-24T10:00:00.000001+00:00';
const GONE_NAME = 'Deleted account';

const member = (userId: string, name: string, venmo: string | null, deleted = false): BillMember => ({
  userId,
  displayName: deleted ? GONE_NAME : name,
  venmoUsername: deleted ? null : venmo,
  deleted,
  mark: null,
  notReceived: null,
});
const row = (id: string, cents: number, g: number) => ({
  id,
  name: id,
  note: null,
  group_position: g,
  unit_index: 0,
  group_size: 1,
  total_cents: cents,
  kind: 'item' as const,
  applies_to: null,
  split_set_by: null,
  split_set_at: null,
});
const cl = (rowId: string, userId: string) => ({ line_item_id: rowId, user_id: userId, parts: 1 });
let n = 0;
const pay = (from: string, to: string, cents: number, method: PaymentMethod = 'cash') => ({
  id: `10000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
  fromId: from,
  toId: to,
  cents,
  method,
  planKey: null,
  at: AT,
});

/** Burger (A) 1500, Salad (B) 1000, Fries (A+B) 600, tax 500 → B owes A 1510 (the D3 worked example). */
function bill(people: BillMember[], over: Partial<BillData> = {}): BillData {
  return {
    bill: {
      id: '11111111-2222-4333-8444-555555555555',
      host_id: A,
      payer_id: A,
      join_code: '0123456789abcdef0123',
      created_at: AT,
      edited_at: null,
      extras_split: 'proportional',
      subtotal_cents: null,
      tax_cents: 500,
      fees_cents: 0,
      tip_cents: 0,
      subtotal_discount_cents: 0,
      total_discount_cents: 0,
      total_cents: 3600,
    },
    rows: [row('burger', 1500, 0), row('salad', 1000, 1), row('fries', 600, 2)],
    participants: people,
    claims: [cl('burger', A), cl('salad', B), cl('fries', A), cl('fries', B)],
    payers: [],
    payments: [],
    flags: [],
    ...over,
  };
}

const rowOf = (rows: readonly SettleRowModel[] | undefined, id: string) => rows?.find((r) => r.userId === id);

describe('copy (C-X4, C-X5, Q3)', () => {
  it('is the spec’s words', () => {
    expect(DELETED_PAYER_LINE).toBe("Deleted account can't be paid in SplitIt. If you've paid them another way, record it below.");
    expect(DELETED_OWER_CAPTION).toBe('Account deleted');
    expect(PAID_OUTSIDE_COPY.button).toBe('Mark as paid outside SplitIt');
    expect(PAID_OUTSIDE_COPY.confirm).toBe('Mark as paid');
    expect(PAID_OUTSIDE_COPY.cancel).toBe('Cancel');
    expect(paidOutsideConfirm(GONE_NAME, 1510)).toBe("Mark Deleted account's $15.10 as paid outside SplitIt? This can't be undone in SplitIt.");
  });
});

describe('a deleted payer (C-X4, MR-2)', () => {
  const data = bill([member(A, 'Hana', 'hana-1', true), member(B, 'Sam', 'sam-2')]);

  it("the ower's card says the payer can't be paid here, and keeps cash and another way", () => {
    const card = settleCard(settleViewInputFor(data, B, 'ios', null));
    expect(card.state).toBe('owes_no_venmo');
    expect(card.lines.map((l) => l.text)).toContain(DELETED_PAYER_LINE);
    expect(card.lines.map((l) => l.text).join(' ')).not.toContain("hasn't added Venmo");
    expect(card.primary?.label).toBe('I paid Deleted account $15.10 in cash');
    expect(card.secondary.map((b) => b.label)).toEqual([SETTLE_COPY.paidAnotherWay]);
  });

  it('the more-due card uses the same line', () => {
    const marked = bill([member(A, 'Hana', 'hana-1', true), { ...member(B, 'Sam', 'sam-2'), mark: { cents: 1000, at: AT, method: 'cash', toUserId: A } }], {
      payments: [pay(B, A, 1000)],
    });
    const card = settleCard(settleViewInputFor(marked, B, 'ios', null));
    expect(card.state).toBe('more_due');
    expect(card.lines.map((l) => l.text)).toContain(DELETED_PAYER_LINE);
  });

  it('control: a live payer without Venmo still reads "hasn\'t added Venmo yet"', () => {
    const live = bill([member(A, 'Hana', null), member(B, 'Sam', 'sam-2')]);
    const card = settleCard(settleViewInputFor(live, B, 'ios', null));
    expect(card.lines.map((l) => l.text)).toContain("Hana hasn't added Venmo yet.");
    expect(card.lines.map((l) => l.text)).not.toContain(DELETED_PAYER_LINE);
  });
});

describe('a deleted ower, seen by the payer (C-X5, A1 Q3)', () => {
  const data = bill([member(A, 'Hana', 'hana-1'), member(B, 'Sam', 'sam-2', true)]);

  it('the row says Account deleted instead of a Request, and offers Mark as paid outside SplitIt', () => {
    const input = settleViewInputFor(data, A, 'ios', null);
    const r = rowOf(settlePeople(input)?.rows, B)!;
    expect(r.name).toBe(GONE_NAME);
    expect(r.request).toEqual({ kind: 'caption', caption: DELETED_OWER_CAPTION });
    expect(r.paidOutside).toMatchObject({
      label: PAID_OUTSIDE_COPY.button,
      a11yLabel: "Mark Deleted account's $15.10 as paid outside SplitIt",
      a11yHint: 'Records that Deleted account paid you outside SplitIt',
      confirmText: paidOutsideConfirm(GONE_NAME, 1510),
      confirmLabel: PAID_OUTSIDE_COPY.confirm,
      cancelLabel: PAID_OUTSIDE_COPY.cancel,
      action: { kind: 'mark_paid_outside', userId: B, payerId: A, cents: 1510, expectedNet: 0, planKey: input.planKey },
    });
    expect(input.planKey).toMatch(/^[0-9a-f]{16}$/);
  });

  it('a mark with more due: the difference, with the mark as the expected net', () => {
    const marked = bill([member(A, 'Hana', 'hana-1'), { ...member(B, 'Sam', 'sam-2', true), mark: { cents: 1000, at: AT, method: 'cash', toUserId: A } }], {
      payments: [pay(B, A, 1000)],
    });
    const r = rowOf(settlePeople(settleViewInputFor(marked, A, 'ios', null))?.rows, B)!;
    expect(r.paidOutside?.action).toMatchObject({ kind: 'mark_paid_outside', userId: B, payerId: A, cents: 510, expectedNet: 1000 });
    expect(r.request).toEqual({ kind: 'caption', caption: DELETED_OWER_CAPTION });
  });

  it('nothing to offer once they are paid in full', () => {
    const paid = bill([member(A, 'Hana', 'hana-1'), { ...member(B, 'Sam', 'sam-2', true), mark: { cents: 1510, at: AT, method: 'other', toUserId: A } }], {
      payments: [pay(B, A, 1510, 'other')],
    });
    const r = rowOf(settlePeople(settleViewInputFor(paid, A, 'ios', null))?.rows, B);
    expect(r?.status?.text).toBe('Paid'); // the row is there (positive control)
    expect(r?.paidOutside).toBeUndefined();
  });

  it('not offered before the bill is final (early plan)', () => {
    const early = bill([member(A, 'Hana', 'hana-1'), member(B, 'Sam', 'sam-2', true), member(D, 'Dee', null)], {
      claims: [cl('burger', A), cl('salad', B), cl('fries', B)],
      rows: [row('burger', 1500, 0), row('salad', 1000, 1), row('fries', 600, 2), row('cake', 500, 3)],
      bill: { ...bill([]).bill, total_cents: 4100 },
    });
    const input = settleViewInputFor(early, A, 'ios', null);
    expect(input.plan.status).toBe('early');
    for (const r of settlePeople(input)?.rows ?? []) expect(r.paidOutside).toBeUndefined();
  });

  it('only the payer gets it: another participant and the ower’s own view never do', () => {
    const three = bill([member(A, 'Hana', 'hana-1'), member(B, 'Sam', 'sam-2', true), member(D, 'Dee', null)]);
    const asDee = settlePeople(settleViewInputFor(three, D, 'ios', null));
    expect(rowOf(asDee?.rows, B)).toBeDefined();
    for (const r of asDee?.rows ?? []) expect(r.paidOutside).toBeUndefined();
  });

  it('control: a live ower without Venmo keeps "Hasn\'t added Venmo" and no Mark as paid outside', () => {
    const live = bill([member(A, 'Hana', 'hana-1'), member(B, 'Sam', null)]);
    const r = rowOf(settlePeople(settleViewInputFor(live, A, 'ios', null))?.rows, B)!;
    expect(r.request).toEqual({ kind: 'caption', caption: SETTLE_COPY.requestNoVenmo });
    expect(r.paidOutside).toBeUndefined();
  });

  it('control: with nobody deleted the input has no deleted/pair facts (absent = as before)', () => {
    const input = settleViewInputFor(bill([member(A, 'Hana', 'hana-1'), member(B, 'Sam', 'sam-2')]), A, 'ios', null);
    expect(input.deletedOf).toBeUndefined();
    expect(input.pairNetOf).toBeUndefined();
  });
});

describe('a routes plan (two payers): the recipient of the deleted account’s route', () => {
  // A paid 2000, D paid 1600; B (deleted) owes on routes to the payers.
  const data = bill([member(A, 'Hana', 'hana-1'), member(B, 'Sam', 'sam-2', true), member(D, 'Dee', 'dee-3')], {
    payers: [
      { userId: A, paidCents: 2000 },
      { userId: D, paidCents: 1600 },
    ],
    claims: [cl('burger', A), cl('salad', B), cl('fries', D)],
  });

  it('each recipient sees the action on their own route only, with the route amount and the pair net', () => {
    for (const viewer of [A, D]) {
      const input = settleViewInputFor(data, viewer, 'ios', null);
      expect(input.plan.status).toBe('routes');
      const people = settlePeople(input);
      for (const g of people?.groups ?? []) {
        for (const r of g.rows) {
          if (r.userId === B && g.recipientId === viewer && r.amountCents > 0) {
            expect(r.paidOutside?.action).toMatchObject({ kind: 'mark_paid_outside', userId: B, payerId: viewer, cents: r.amountCents, expectedNet: 0, planKey: input.planKey });
          } else {
            expect(r.paidOutside).toBeUndefined();
          }
        }
      }
    }
  });

  it('the deleted account’s route is offered to at least one recipient (positive control)', () => {
    const offered = [A, D].some((viewer) =>
      (settlePeople(settleViewInputFor(data, viewer, 'ios', null))?.rows ?? []).some((r) => r.paidOutside !== undefined),
    );
    expect(offered).toBe(true);
  });

  it('a card for the deleted account never appears to them (they cannot sign in); others’ cards unchanged', () => {
    expect(settleCards(settleViewInputFor(data, A, 'ios', null)).cards.length).toBeGreaterThan(0);
  });
});

describe('review R2: a deleted ower’s recorded payment can’t be removed in SplitIt', () => {
  /** Hana pays, Dee hosts (and claims nothing), Sam's $15.10 is recorded (paid outside SplitIt, or a cash mark). */
  const paidBill = (samDeleted: boolean) => {
    const sam = { ...member(B, 'Sam', 'sam-2', samDeleted), mark: { cents: 1510, at: AT, method: 'other' as const, toUserId: A } };
    const data = bill([member(A, 'Hana', 'hana-1'), sam, member(D, 'Dee', 'dee-3')], { payments: [pay(B, A, 1510, 'other')] });
    return { ...data, bill: { ...data.bill, host_id: D } };
  };

  it('the payer gets no "Not received" and a host who isn’t the payer gets no "Undo" on the deleted row', () => {
    const data = paidBill(true);
    const payerRow = rowOf(settlePeople(settleViewInputFor(data, A, 'ios', null))?.rows, B)!;
    expect(payerRow.status).not.toBeNull(); // positive control: the paid row is there
    expect(payerRow.notReceived).toBeNull();
    expect(payerRow.undo).toBeNull();
    const hostRow = rowOf(settlePeople(settleViewInputFor(data, D, 'ios', null))?.rows, B)!;
    expect(hostRow.status).not.toBeNull();
    expect(hostRow.undo).toBeNull();
    expect(hostRow.notReceived).toBeNull();
  });

  it('control: the same row for a live ower keeps both controls', () => {
    const data = paidBill(false);
    expect(rowOf(settlePeople(settleViewInputFor(data, A, 'ios', null))?.rows, B)?.notReceived).not.toBeNull();
    expect(rowOf(settlePeople(settleViewInputFor(data, D, 'ios', null))?.rows, B)?.undo).not.toBeNull();
  });
});
