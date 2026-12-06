// "Mark as paid outside SplitIt" on the payer's Settle row for a deleted account (delete account
// Amendment A1 Q3; docs/specs/2026-12-01-delete-account.md): only the payer sees it, it asks first,
// one tap sends one mark_paid_outside with the route amount, the pair net and the plan key, a stale
// screen (mark_changed) refetches and says so, a success refetches, and a failure re-enables it.
// iOS, Android and web (lesson 2026-11-19).
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { Platform } from 'react-native';

import { fetchBill } from '@/lib/bills';
import { BILL_ERROR_COPY } from '@/lib/bills';
import { PAID_OUTSIDE_COPY, paidOutsideConfirm, settleViewInputFor } from '@/lib/settleView';
import { supabase as realSupabase } from '@/lib/supabase';
import { A, B, BILL, billServer, D, DELETED_NAME, installBillServer, person, type BillServer } from '@/test-utils/deletedAccountBill';
import { fakeSession, type FakeSupabase } from '@/test-utils/fakes';

jest.mock('@/lib/tabBadges', () => jest.requireActual<typeof import('@/test-utils/tabBar')>('@/test-utils/tabBar').quietFeedBadges());
jest.mock('@/lib/supabase', () => {
  const { createFakeSupabase } = jest.requireActual<typeof import('@/test-utils/fakes')>('@/test-utils/fakes');
  return { supabase: createFakeSupabase() };
});
jest.mock('@/lib/storage', () => {
  const { createMemoryStorage } = jest.requireActual<typeof import('@/test-utils/fakes')>('@/test-utils/fakes');
  return { storage: createMemoryStorage() };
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
const BUTTON = "Mark Deleted account's $15.10 as paid outside SplitIt";
const CONFIRM = `${PAID_OUTSIDE_COPY.confirm}: ${BUTTON}`;

let server: BillServer;
let viewer = A;
function signInAs(id: string) {
  viewer = id;
  const s = fakeSession('Test User');
  supabase.__setInitialSession({ ...s, user: { ...s.user, id } });
}
const outsideCalls = () => supabase.rpc.mock.calls.filter(([fn]) => fn === 'mark_paid_outside');
const billReads = () => supabase.__queries.filter((q) => q.table === 'bills').length;

async function openSettle(as: string) {
  signInAs(as);
  renderRouter('./app', { initialUrl: `/bills/${BILL}/settle` });
  await screen.findByText('Settle up');
  await screen.findByText('Everyone');
}

/** The plan key the screen shows right now (fetchBill + settleViewInputFor, as the screen does). */
async function shownKey(): Promise<string | null | undefined> {
  const logged = supabase.__queries.length;
  const res = await fetchBill(BILL);
  supabase.__queries.splice(logged);
  if (!res.ok) throw new Error('fetchBill failed');
  return settleViewInputFor(res, A, Platform.OS, null).planKey;
}

const press = async (label: string) => {
  await act(async () => {
    fireEvent.press(screen.getByLabelText(label));
  });
};

beforeEach(() => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  jest.clearAllMocks();
  supabase.__queries.length = 0;
  server = billServer([B]);
  installBillServer(supabase, server, () => viewer);
});

describe.each(['ios', 'android', 'web'] as const)('on %s', (os) => {
  beforeEach(() => {
    jest.replaceProperty(Platform, 'OS', os);
  });

  it('the payer sees "Account deleted" and the action; confirming sends one call with the route amount, the net and the key', async () => {
    await openSettle(A);
    expect(screen.getByText(DELETED_NAME)).toBeTruthy();
    expect(screen.getByText('Account deleted')).toBeTruthy();
    const key = await shownKey();
    await press(BUTTON);
    // It asks first: nothing sent yet.
    expect(screen.getByText(paidOutsideConfirm(DELETED_NAME, 1510))).toBeTruthy();
    expect(outsideCalls()).toHaveLength(0);
    const before = billReads();
    await press(CONFIRM);
    await waitFor(() => expect(outsideCalls()).toHaveLength(1));
    expect(outsideCalls()[0]).toEqual([
      'mark_paid_outside',
      { p_bill_id: BILL, p_user_id: B, p_expected_net: 0, p_cents: 1510, p_plan_key: key },
    ]);
    // Success refetches; the row then shows them paid and the action is gone.
    await waitFor(() => expect(billReads()).toBeGreaterThan(before));
    await waitFor(() => expect(screen.queryByLabelText(BUTTON)).toBeNull());
    expect(screen.getByText(DELETED_NAME)).toBeTruthy(); // positive control: the row is still there
  });

  it('Cancel closes the confirm and sends nothing', async () => {
    await openSettle(A);
    await press(BUTTON);
    await press(`${PAID_OUTSIDE_COPY.cancel}: don't mark it`);
    expect(screen.queryByText(paidOutsideConfirm(DELETED_NAME, 1510))).toBeNull();
    expect(screen.getByLabelText(BUTTON)).toBeTruthy();
    expect(outsideCalls()).toHaveLength(0);
  });
});

it('two taps on the confirm in one tick send one call', async () => {
  let release: () => void = () => {};
  server.holdOutside = new Promise((r) => (release = r));
  await openSettle(A);
  await press(BUTTON);
  const confirm = screen.getByLabelText(CONFIRM);
  await act(async () => {
    fireEvent.press(confirm);
    fireEvent.press(confirm);
  });
  expect(outsideCalls()).toHaveLength(1);
  await act(async () => release());
  await waitFor(() => expect(screen.queryByLabelText(BUTTON)).toBeNull());
  expect(outsideCalls()).toHaveLength(1);
});

it('a stale screen (mark_changed) refetches and says so; the new amount is offered', async () => {
  await openSettle(A);
  expect(screen.getByLabelText(BUTTON)).toBeTruthy();
  // Someone recorded part of it meanwhile (the ledger moved under the screen).
  server.payments.push({ id: '30000000-0000-4000-8000-0000000000ff', from_user: B, to_user: A, cents: 510, method: 'cash', plan_key: null, recorded_at: '2026-12-02T10:00:00.000001+00:00' });
  server.nextOutside = { code: '22023', message: 'mark_changed' };
  await press(BUTTON);
  const before = billReads();
  await press(CONFIRM);
  expect(await screen.findByText(PAID_OUTSIDE_COPY.changed)).toBeTruthy();
  await waitFor(() => expect(billReads()).toBeGreaterThan(before));
  // The refetched row offers what's left ($10.00), not the stale $15.10.
  expect(await screen.findByLabelText("Mark Deleted account's $10.00 as paid outside SplitIt")).toBeTruthy();
});

it('a failure (busy) re-enables the action with the busy copy and no refetch needed', async () => {
  await openSettle(A);
  server.nextOutside = { code: '40P01', message: 'deadlock detected' };
  await press(BUTTON);
  await press(CONFIRM);
  expect(await screen.findByText(BILL_ERROR_COPY.busy)).toBeTruthy();
  const link = screen.getByLabelText(BUTTON);
  expect(link.props.accessibilityState?.disabled).toBeFalsy();
  // A second try goes through.
  await press(BUTTON);
  await press(CONFIRM);
  await waitFor(() => expect(outsideCalls()).toHaveLength(2));
  await waitFor(() => expect(screen.queryByLabelText(BUTTON)).toBeNull());
});

it('the ower’s side never offers it: Dee (not the payer) sees the deleted row without the action', async () => {
  server = billServer([B], [person(D, 'Dee', null)]);
  installBillServer(supabase, server, () => viewer);
  await openSettle(D);
  expect(await screen.findByText(DELETED_NAME)).toBeTruthy(); // positive control: Sam's row is listed
  expect(screen.queryByText(PAID_OUTSIDE_COPY.button)).toBeNull();
  expect(screen.queryByText('Account deleted')).toBeNull(); // Request captions are the payer's only
});

it('the host who is not the payer never sees it', async () => {
  server = billServer([B], [person(D, 'Dee', null)]);
  server.payerId = D;
  installBillServer(supabase, server, () => viewer);
  await openSettle(A);
  expect(await screen.findByText(DELETED_NAME)).toBeTruthy();
  expect(screen.queryByText(PAID_OUTSIDE_COPY.button)).toBeNull();
});
