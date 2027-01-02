import { writeFileSync } from 'node:fs';
import { config } from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({ createClient: () => fixture.client }));

it('times real Gmail and real database reads without recording test syncs', async () => {
  config({ path: '/Users/kanwar/Code/cardIQ/.env.local', quiet: true });
  let writesSuppressed = 0, verificationCalls = 0;
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (method === 'GET' || method === 'HEAD') return fetch(input, init);
      const name = new URL(String(input)).pathname;
      if (method === 'POST' && name.endsWith('/rpc/apply_order_workflow')) {
        const payload = JSON.parse(String(init?.body));
        if (payload.p_order_changes.length || payload.p_voucher_changes.length) throw new Error('Payment data changed during the no-update timing check.');
        verificationCalls++;
        return fetch(input, { ...init, body: JSON.stringify({ ...payload, p_dry_run: true }) });
      }
      if (method === 'POST' && (name.endsWith('/gmail_sync_state') || name.endsWith('/gmail_sync_ranges'))) {
        writesSuppressed++;
        return new Response(null, { status: 201 });
      }
      throw new Error('This timing check does not allow database writes.');
    } },
  });
  const account = await db.from('user_settings').select('user_id').limit(2);
  expect(account.error).toBeNull();
  expect(account.data).toHaveLength(1);
  const user = account.data![0].user_id;
  const cursors = await db.from('gmail_sync_state').select('sender,last_internal_date').eq('user_id', user).in('sender', ['_all', '_orders']);
  expect(cursors.error).toBeNull();
  expect(cursors.data?.length).toBe(2);
  expect(cursors.data?.every(row => row.last_internal_date > Date.now() - 14 * 86400 * 1000)).toBe(true);
  fixture.client = { from: db.from.bind(db), rpc: db.rpc.bind(db), auth: { getUser: async () => ({ data: { user: { id: user } } }) } };

  const afterBank = await import('@/app/api/gmail/sync/route');
  const afterOrders = await import('@/app/api/gmail/orders/sync/route');
  async function ledgerCounts() {
    return Promise.all(['transactions', 'orders', 'gmail_seen_messages'].map(async table => {
      const result = await db.from(table).select('user_id', { head: true, count: 'exact' }).eq('user_id', user);
      expect(result.error, table).toBeNull();
      expect(result.count, table).not.toBeNull();
      return result.count!;
    }));
  }

  async function run(name: string, handler: (req: Request) => Promise<Response>) {
    const started = performance.now();
    const response = await handler(new Request('http://localhost/api/gmail/sync', { method: 'POST' }));
    expect(response.status, name).toBe(200);
    const result = JSON.parse((await response.text()).trim().split('\n').at(-1)!);
    expect(result.status, name).toBe('done');
    expect(result.fetched, name).toBe(0);
    expect(result.new_txns ?? result.new_orders, name).toBe(0);
    expect(result.errors?.length, name).toBe(0);
    return Math.round(performance.now() - started);
  }

  const before = await ledgerCounts();
  const optimizedBankMs = await run('new bank', afterBank.POST);
  const optimizedOrderMs = await run('new orders', afterOrders.POST);
  expect(verificationCalls).toBe(0);
  const after = await ledgerCounts();
  expect(after).toEqual(before);
  writeFileSync('/private/tmp/cardiq-current-real-sync-results.json', JSON.stringify({ optimizedBankMs, optimizedOrderMs,
    verificationCalls, writesSuppressed, transactionsAdded: 0, ordersAdded: 0, seenRowsAdded: 0 }, null, 2), { mode: 0o600 });
}, 120_000);
