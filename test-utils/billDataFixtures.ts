// BillData as fetchBill / fetchSettleData return it, built from a short description, for tests that
// need a real settle plan (the delete-account open-items check, docs/specs/2026-12-01-delete-account.md
// contract O). Items carry no tax, tip or fees unless given, so each person's share is the sum of
// their items: amounts in a test read straight off the description.
import type { BillData, BillMember, BillPayment } from '@/lib/bills';
import type { PaymentMethod } from '@/lib/paymentMethods';

export type BillDataPerson = { id: string; name: string | null };
export type BillDataItem = { cents: number; claimers: readonly string[] };
export type BillDataPayment = { from: string; to: string; cents: number; at?: string; method?: PaymentMethod };

export type BillDataSpec = {
  id: string;
  hostId: string;
  /** Defaults to the host. */
  payerId?: string;
  createdAt?: string;
  people: readonly BillDataPerson[];
  items: readonly BillDataItem[];
  /** Split mode (bill_payers rows); leave out for one payer. */
  payers?: readonly { userId: string; paidCents: number }[];
  payments?: readonly BillDataPayment[];
  extrasMode?: 'proportional' | 'equal';
  /** Tax on top of the items (default 0), split by the extras mode. */
  taxCents?: number;
};

const hex = (n: number, width: number) => n.toString(16).padStart(width, '0');

/** A participant as the parser returns it (a live account; `deleted` is set by the T6 parser). */
export function billMemberOf(p: BillDataPerson): BillMember {
  return { userId: p.id, displayName: p.name, venmoUsername: null, mark: null, notReceived: null, deleted: false } as BillMember;
}

export function billDataOf(spec: BillDataSpec): BillData {
  const itemsCents = spec.items.reduce((sum, i) => sum + i.cents, 0);
  const tax = spec.taxCents ?? 0;
  const total = itemsCents + tax;
  const prefix = spec.id.slice(0, 8);
  const rows = spec.items.map((item, i) => ({
    id: `${prefix}-0000-4000-8000-${hex(i + 1, 12)}`,
    name: `Item ${i + 1}`,
    note: null,
    group_position: i,
    unit_index: 0,
    group_size: 1,
    total_cents: item.cents,
    split_set_by: null,
    split_set_at: null,
    kind: 'item' as const,
    applies_to: null,
  }));
  const claims = spec.items.flatMap((item, i) => item.claimers.map((user_id) => ({ line_item_id: rows[i]!.id, user_id, parts: 1 })));
  const payments: BillPayment[] = (spec.payments ?? []).map((p, i) => ({
    id: `${prefix}-0000-4000-9000-${hex(i + 1, 12)}`,
    fromId: p.from,
    toId: p.to,
    cents: p.cents,
    method: p.method ?? 'cash',
    planKey: null,
    at: p.at ?? `2026-11-20T12:00:${String(i).padStart(2, '0')}.000000+00:00`,
  }));
  return {
    bill: {
      id: spec.id,
      host_id: spec.hostId,
      subtotal_cents: itemsCents,
      tax_cents: tax,
      fees_cents: 0,
      tip_cents: 0,
      subtotal_discount_cents: 0,
      total_discount_cents: 0,
      total_cents: total,
      join_code: 'a'.repeat(20),
      created_at: spec.createdAt ?? '2026-11-20T12:00:00.000Z',
      edited_at: null,
      extras_split: spec.extrasMode ?? 'proportional',
      payer_id: spec.payerId ?? spec.hostId,
    },
    rows,
    participants: spec.people.map(billMemberOf),
    claims,
    payers: (spec.payers ?? []).map((p) => ({ userId: p.userId, paidCents: p.paidCents })),
    payments,
    flags: [],
  };
}
