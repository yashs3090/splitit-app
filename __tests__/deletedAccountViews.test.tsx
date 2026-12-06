// How others see a deleted account (docs/specs/2026-12-01-delete-account.md T8; criteria 42–44, 53):
// the bill's Settle for an ower whose payer was deleted (C-X4, with cash and "another way"), the
// payer's row for a deleted ower (C-X5), bill and group Activity (C-X2, C-X3), the group's Settle
// (C-X4, and "Got paid another way" recording a payment FROM the deleted member, MR-3), the stored
// "Deleted account" name, and the web markup of the payer's row. iOS, Android and web.
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import type { ReactElement } from 'react';
import { Platform, Text } from 'react-native';

import { fetchBill } from '@/lib/bills';
import type { GroupEvent, GroupResult, GroupSnapshot } from '@/lib/groups';
import * as groups from '@/lib/groups';
import { DELETED_OWER_CAPTION, DELETED_PAYER_LINE, settlePeople, settleViewInputFor, SETTLE_COPY } from '@/lib/settleView';
import { supabase as realSupabase } from '@/lib/supabase';
import { A, B, BILL, billServer, DELETED_NAME, installBillServer, type BillServer } from '@/test-utils/deletedAccountBill';
import { fakeSession, type FakeSupabase } from '@/test-utils/fakes';
import { ANA, BEN, CY, DEE, W1 } from '@/test-utils/groupFixtures';
import { GROUP_ID, snapshotOf } from '@/test-utils/groupSnapshotFixtures';

jest.mock('@/lib/tabBadges', () => jest.requireActual<typeof import('@/test-utils/tabBar')>('@/test-utils/tabBar').quietFeedBadges());
jest.mock('@/lib/supabase', () => {
  const { createFakeSupabase } = jest.requireActual<typeof import('@/test-utils/fakes')>('@/test-utils/fakes');
  return { supabase: createFakeSupabase() };
});
jest.mock('@/lib/storage', () => {
  const { createMemoryStorage } = jest.requireActual<typeof import('@/test-utils/fakes')>('@/test-utils/fakes');
  return { storage: createMemoryStorage() };
});
jest.mock('@/lib/groups', () => {
  const actual = jest.requireActual<typeof import('@/lib/groups')>('@/lib/groups');
  return { ...actual, fetchGroupSnapshot: jest.fn(), fetchGroupEvents: jest.fn(), recordPayment: jest.fn() };
});
jest.mock('@/lib/checkInNotifications', () => ({
  supported: true,
  notificationPermission: jest.fn(async () => 'denied'),
  askNotificationPermissionOnce: jest.fn(async () => 'denied'),
  ensureSentCheckCategory: jest.fn(async () => true),
  ensureAndroidChannel: jest.fn(async () => true),
  scheduleSentCheck: jest.fn(async () => true),
  cancelSentCheck: jest.fn(async () => {}),
  cancelSentChecks: jest.fn(async () => {}),
  cancelAllSentChecks: jest.fn(async () => {}),
  subscribeSentCheckResponses: jest.fn(() => () => {}),
  lastSentCheckResponse: jest.fn(() => null),
  clearLastSentCheckResponse: jest.fn(),
  useSentCheckResponses: jest.fn(),
}));

const supabase = realSupabase as unknown as FakeSupabase;
const fetchSnapshot = groups.fetchGroupSnapshot as jest.MockedFunction<typeof groups.fetchGroupSnapshot>;
const fetchEvents = groups.fetchGroupEvents as jest.MockedFunction<typeof groups.fetchGroupEvents>;
const record = groups.recordPayment as jest.MockedFunction<typeof groups.recordPayment>;

let server: BillServer;
let viewer = A;
function signInAs(id: string) {
  viewer = id;
  const s = fakeSession('Test User');
  supabase.__setInitialSession({ ...s, user: { ...s.user, id } });
}
const press = async (el: Parameters<typeof fireEvent.press>[0]) => {
  await act(async () => {
    fireEvent.press(el);
  });
};

function GroupStandIn() {
  return <Text>Group stand-in</Text>;
}
const ROUTES = { appDir: './app', overrides: { '(app)/groups/[id]/index': GroupStandIn } };

beforeEach(() => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  jest.clearAllMocks();
  supabase.__queries.length = 0;
});

describe.each(['ios', 'android', 'web'] as const)('on %s', (os) => {
  beforeEach(() => {
    jest.replaceProperty(Platform, 'OS', os);
  });

  describe('a bill', () => {
    it('Sam owes a deleted payer: C-X4, and "I paid … in cash" / "Paid another way" stay (MR-2)', async () => {
      server = billServer([A]);
      installBillServer(supabase, server, () => viewer);
      signInAs(B);
      renderRouter('./app', { initialUrl: `/bills/${BILL}/settle` });
      expect(await screen.findByText(DELETED_PAYER_LINE)).toBeTruthy();
      expect(screen.getByText(`You owe ${DELETED_NAME}`)).toBeTruthy();
      expect(screen.queryByText(`${DELETED_NAME} hasn't added Venmo yet.`)).toBeNull();
      const cash = screen.getByRole('button', { name: 'I paid Deleted account $15.10 in cash' });
      expect(screen.getByRole('button', { name: SETTLE_COPY.paidAnotherWay })).toBeTruthy();
      await press(cash);
      await waitFor(() => expect(supabase.rpc.mock.calls.filter(([fn]) => fn === 'mark_paid')).toHaveLength(1));
      expect(supabase.rpc.mock.calls.find(([fn]) => fn === 'mark_paid')?.[1]).toMatchObject({ p_payer_id: A, p_cents: 1510, p_method: 'cash' });
    });

    it('the payer sees a deleted ower named "Deleted account" with "Account deleted" instead of Request', async () => {
      server = billServer([B]);
      installBillServer(supabase, server, () => viewer);
      signInAs(A);
      renderRouter('./app', { initialUrl: `/bills/${BILL}/settle` });
      expect(await screen.findByText(DELETED_OWER_CAPTION)).toBeTruthy();
      expect(screen.getByText(DELETED_NAME)).toBeTruthy();
      expect(screen.queryByText(SETTLE_COPY.requestNoVenmo)).toBeNull();
    });

    it('Activity reads C-X2 for the account_deleted event and the stored name on older events', async () => {
      server = billServer([B]);
      installBillServer(supabase, server, () => viewer);
      supabase.__setTable('bill_events', () => ({
        data: [
          { id: '40000000-0000-4000-8000-000000000002', actor_id: B, kind: 'account_deleted', item_name: null, details: {}, created_at: '2026-12-01T10:00:00Z' },
          { id: '40000000-0000-4000-8000-000000000001', actor_id: B, kind: 'claimed', item_name: 'Salad', details: { unit: null, split: null }, created_at: '2026-11-24T19:05:00Z' },
        ],
        error: null,
      }));
      signInAs(A);
      renderRouter('./app', { initialUrl: `/bills/${BILL}/activity` });
      expect(await screen.findByText('Someone deleted their account and left this bill')).toBeTruthy();
      expect(screen.getByText('Deleted account claimed Salad')).toBeTruthy();
    });
  });

  describe('a group', () => {
    it('Cy owes a deleted Dee: C-X4 on the pay card, with cash and another way', async () => {
      fetchSnapshot.mockResolvedValue({ ok: true, snapshot: snapshotOf(W1.input, { deleted: [DEE] }) });
      signInAs(CY);
      renderRouter(ROUTES, { initialUrl: `/groups/${GROUP_ID}/settle` });
      expect(await screen.findByText(DELETED_PAYER_LINE)).toBeTruthy();
      expect(screen.getByRole('button', { name: 'I paid Deleted account $174.97 in cash' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: /on Venmo/ })).toBeNull();
    });

    it('MR-3: Ana records that the deleted Ben paid her (record_payment from = Ben, to = Ana)', async () => {
      let snapshot: GroupSnapshot = snapshotOf(W1.input, { deleted: [BEN] });
      fetchSnapshot.mockImplementation(async () => ({ ok: true, snapshot }));
      record.mockImplementation(async (a) => {
        snapshot = snapshotOf({ ...W1.input, payments: [...W1.input.payments, { from: a.from, to: a.to, cents: a.cents }] }, { deleted: [BEN] });
        return { ok: true } as GroupResult;
      });
      signInAs(ANA);
      renderRouter(ROUTES, { initialUrl: `/groups/${GROUP_ID}/settle` });
      expect(await screen.findByLabelText('Deleted account owes you $130.02')).toBeTruthy();
      expect(screen.queryByRole('button', { name: /Request \$130\.02/ })).toBeNull();
      await press(screen.getByRole('button', { name: 'Got paid another way' }));
      await press(screen.getByRole('button', { name: 'Record it' }));
      await waitFor(() => expect(record).toHaveBeenCalledTimes(1));
      expect(record).toHaveBeenCalledWith(expect.objectContaining({ from: BEN, to: ANA, cents: 13002, method: 'other', source: 'manual' }));
      await waitFor(() => expect(screen.queryByLabelText('Deleted account owes you $130.02')).toBeNull());
    });

    it('Activity reads C-X3 whatever the actor', async () => {
      fetchSnapshot.mockResolvedValue({ ok: true, snapshot: snapshotOf(W1.input, { deleted: [BEN] }) });
      const event = (seq: number, actorId: string | null, kind: string, details: unknown = {}): GroupEvent => ({
        id: `ev-${seq}`,
        seq,
        actorId,
        kind,
        details,
        createdAt: `2026-12-01T10:0${seq}:00Z`,
      });
      fetchEvents.mockResolvedValue({ ok: true, events: [event(2, BEN, 'account_deleted'), event(1, BEN, 'member_joined')] });
      signInAs(ANA);
      renderRouter(ROUTES, { initialUrl: `/groups/${GROUP_ID}/activity` });
      expect(await screen.findByText('Someone deleted their account and left the group')).toBeTruthy();
      expect(screen.getByText('Deleted account joined')).toBeTruthy();
    });
  });
});

// Web: react-native-web drops accessibilityState and hints, so the payer's row must carry its
// meaning in aria-label / aria-disabled in the markup a browser gets (lesson 2026-11-27).
describe('web markup of the payer’s row for a deleted ower', () => {
  type Make = (React: typeof import('react')) => ReactElement;
  function webHtml(make: Make): string {
    let html = '';
    jest.isolateModules(() => {
      jest.doMock('react-native', () => jest.requireActual('react-native-web'));
      jest.doMock('@/components/ui/Icon', () => ({ Icon: () => null }));
      jest.doMock('@/components/ui/ToneIcon', () => ({ ToneIcon: () => null }));
      const React = jest.requireActual<typeof import('react')>('react');
      // @types/react-dom isn't installed; this is the one function used.
      const { renderToStaticMarkup } = jest.requireActual<{ renderToStaticMarkup: (el: ReactElement) => string }>('react-dom/server');
      html = renderToStaticMarkup(make(React));
    });
    return html;
  }
  const tag = (html: string, label: string) => {
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/'/g, '&#x27;');
    const found = html.match(new RegExp(`<[a-z]+ [^>]*aria-label="${escaped}"[^>]*>`, 'g')) ?? [];
    if (found.length !== 1) throw new Error(`${found.length} tags labelled ${label}`);
    return found[0] ?? '';
  };

  async function model() {
    server = billServer([B]);
    installBillServer(supabase, server, () => A);
    const res = await fetchBill(BILL);
    if (!res.ok) throw new Error('fetchBill failed');
    const people = settlePeople(settleViewInputFor(res, A, 'web', null));
    if (people === null) throw new Error('no people');
    return people;
  }

  it.each([false, true])('the Mark as paid outside link is a labelled button (busy elsewhere: %s)', async (busy) => {
    const people = await model();
    const html = webHtml((React) => {
      const { SettlePeopleList } = jest.requireActual<typeof import('@/components/SettlePeopleList')>('@/components/SettlePeopleList');
      return React.createElement(SettlePeopleList, {
        model: people,
        busy: busy ? { userId: A, kind: 'unmark' } : null,
        error: null,
        footnote: null,
        announcement: null,
        onUndo: () => {},
        onOpenLink: () => {},
        onRecord: () => {},
        onNotReceived: () => {},
        onPaidOutside: () => {},
      });
    });
    const link = tag(html, "Mark Deleted account's $15.10 as paid outside SplitIt");
    expect(link).toContain('role="button"');
    if (busy) expect(link).toContain('aria-disabled="true"');
    else expect(link).not.toContain('aria-disabled');
    // The row's one label names the deleted account and the amount.
    expect(tag(html, 'Deleted account, $15.10, not paid yet')).toBeTruthy();
    expect(html).toContain(DELETED_OWER_CAPTION);
  });
});
