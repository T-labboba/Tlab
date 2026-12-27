import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server.js';

async function shop() {
  const app = createApp({ setupCode: 'code' });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const client = () => {
    let cookie = '';
    const send = async (path, body, headers = { 'content-type': 'application/json' }) => {
      const r = await fetch(`${base}/api/${path}`, body ? { method: 'POST', headers: { ...headers, cookie }, body: JSON.stringify(body) } : { headers: { cookie } });
      const s = r.headers.get('set-cookie'); if (s) cookie = s.split(';')[0];
      return { status: r.status, ...(x => (Array.isArray(x) ? { rows: x } : x))(await r.json()) };
    };
    return send;
  };
  const owner = client(), manager = client(), cashier = client();
  assert.equal((await owner('setup', { code: 'code', name: 'O', username: 'owner', password: 'password1', branch_en: 'A', branch_ar: 'أ', sample: true })).status, 200);
  assert.equal((await owner('branches', { name_en: 'B', name_ar: 'ب' })).id, 2);
  for (const role of ['manager', 'cashier']) assert.equal((await owner('users', { name: role, username: role, password: 'password1', role, branch_id: 1 })).status, 200);
  assert.equal((await manager('login', { username: 'manager', password: 'password1' })).status, 200);
  assert.equal((await cashier('login', { username: 'cashier', password: 'password1' })).status, 200);
  const boot = await owner('bootstrap');
  const supplier_id = (await owner('suppliers', { name: 'S' })).id;
  return { app, base, client, owner, manager, cashier, boot, supplier_id, size: boot.products[0].sizes[0], day: boot.today, stop: () => { app.server.closeAllConnections(); app.server.close(); } };
}
const sale = (s, over = {}) => ({ client_id: 'k' + Math.random(), branch_id: 1, payment: 'cash', items: [{ size_id: s.size.id, sugar: 50, ice: 'less', qty: 2, toppings: [1] }], ...over });
const report = s => s.owner(`report?from=${s.day}&to=${s.day}`);
const stockOf = async (s, id, b = 1) => (await s.owner('stock?branch=' + b)).items.find(i => i.id === id);

test('setup needs the code and works only once', async () => {
  const app = createApp({ setupCode: 'code' });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const post = code => fetch(`http://127.0.0.1:${app.server.address().port}/api/setup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name: 'O', username: 'o', password: 'password1', branch_en: 'A', branch_ar: 'A' }) }).then(r => r.status);
  assert.equal(await post('bad'), 403); assert.equal(await post('code'), 200); assert.equal(await post('code'), 403);
  app.server.closeAllConnections(); app.server.close();
});

test('sale: server prices, stock, cost, tax, and no double charge on retry', async t => {
  const s = await shop(); t.after(s.stop);
  // 1000 g pearls for 80.00 -> 8 piastres per gram
  assert.equal((await s.owner('purchases', { branch_id: 1, supplier_id: s.supplier_id, day: s.day, items: [{ ingredient_id: 9, qty: 1000, cost: 8000 }], paid: 3000 })).status, 200);
  await s.owner('settings', { ...s.boot.settings, tax_rate: 14, day_start_hour: 0 });
  const order = sale(s), o = await s.cashier('orders', order);
  assert.equal(o.total, 2 * (7000 + 1500));
  assert.equal(o.tax, Math.round(17000 * 14 / 114));
  assert.equal((await s.cashier('orders', order)).id, o.id);
  assert.equal((await stockOf(s, 9)).qty, 1000 - 2 * (50 + 40));
  const r = await report(s);
  assert.equal(r.orders, 1); assert.equal(r.cogs, 180 * 8); assert.equal(r.payable, 5000);
  assert.equal(r.profit, 17000 - o.tax - 1440);
  assert.equal((await s.cashier('orders', sale(s, { expected_total: 1 }))).error, 'price_changed');
});

test('refund: made drinks stay a cost, unmade drinks return to stock', async t => {
  const s = await shop(); t.after(s.stop);
  await s.owner('purchases', { branch_id: 1, supplier_id: s.supplier_id, day: s.day, items: [{ ingredient_id: 9, qty: 1000, cost: 8000 }], paid: 8000 });
  const a = await s.cashier('orders', sale(s)), b = await s.cashier('orders', sale(s));
  assert.equal(b.number, a.number + 1);
  assert.equal((await s.cashier('orders/refund', { id: a.id, note: 'x' })).status, 403);
  await s.manager('orders/refund', { id: a.id, note: 'x', restock: false });
  await s.manager('orders/refund', { id: b.id, note: 'x', restock: true });
  assert.equal((await s.manager('orders/refund', { id: b.id, note: 'x' })).error, 'already_refunded');
  assert.equal((await stockOf(s, 9)).qty, 820);
  const r = await report(s);
  assert.deepEqual([r.sales, r.orders, r.cogs, r.refunds], [0, 0, 1440, 34000]);
});

test('average cost, cancelled purchase, waste, count and transfer', async t => {
  const s = await shop(); t.after(s.stop);
  const buy = (qty, cost) => s.owner('purchases', { branch_id: 1, supplier_id: s.supplier_id, day: s.day, items: [{ ingredient_id: 9, qty, cost }], paid: 0 });
  await buy(100, 1000); const second = await buy(100, 3000);
  assert.equal((await stockOf(s, 9)).avg_cost, 20);
  await s.owner('purchases/void', { id: second.id });
  assert.deepEqual([(await stockOf(s, 9)).qty, (await stockOf(s, 9)).avg_cost], [100, 10]);
  await s.manager('stock/adjust', { branch_id: 1, ingredient_id: 9, kind: 'waste', qty: 10 });
  await s.manager('stock/adjust', { branch_id: 1, ingredient_id: 9, kind: 'count', qty: 85 });
  assert.equal((await report(s)).losses, 150);
  assert.equal((await s.owner('stock/transfer', { from: 1, to: 2, ingredient_id: 9, qty: 900 })).error, 'not_enough_stock');
  await s.owner('stock/transfer', { from: 1, to: 2, ingredient_id: 9, qty: 35 });
  assert.deepEqual([(await stockOf(s, 9)).qty, (await stockOf(s, 9, 2)).qty, (await stockOf(s, 9, 2)).avg_cost], [50, 35, 10]);
  const p = (await buy(1, 500)).id;
  assert.equal((await s.owner('purchases/pay', { id: p, amount: 501 })).error, 'invalid_number');
  assert.equal((await s.owner('purchases/pay', { id: p, amount: 500 })).status, 200);
});

test('staff are limited to their role and branch', async t => {
  const s = await shop(); t.after(s.stop);
  const anon = s.client();
  assert.equal((await anon('bootstrap')).status, 401);
  assert.equal((await s.cashier('orders', sale(s, { branch_id: 2 }))).status, 403);
  assert.equal((await s.cashier('orders', sale(s, { discount: 100 }))).status, 403);
  assert.equal((await s.cashier(`report?from=${s.day}&to=${s.day}`)).status, 403);
  assert.equal((await s.manager('stock?branch=2')).status, 403);
  assert.equal((await s.manager(`report?from=${s.day}&to=${s.day}&branch=2`)).status, 403);
  assert.equal((await s.manager('settings', s.boot.settings)).status, 403);
  const other = await s.owner('orders', sale(s, { branch_id: 2 }));
  assert.equal((await s.manager('orders/refund', { id: other.id, note: 'x' })).status, 403);
  const e = await s.owner('expenses', { branch_id: 2, category: 'rent', amount: 100, day: s.day });
  assert.equal((await s.manager('expenses/void', { id: e.id })).status, 403);
  assert.equal((await s.manager(`report?from=${s.day}&to=${s.day}`)).orders, 0);
  const b = await s.cashier('bootstrap');
  assert.equal(b.branches.length, 1); assert.equal(b.products[0].sizes[0].recipe.length, 0);
});

test('bad input changes nothing; passwords, sessions and throttling', async t => {
  const s = await shop(); t.after(s.stop);
  for (const items of [[], [{ size_id: 1, sugar: 50, ice: 'less', qty: -1 }], [{ size_id: 1, sugar: 50, ice: 'less', qty: 1.5 }], [{ size_id: 1, sugar: 50, ice: 'less', qty: 1, toppings: [99] }]]) assert.notEqual((await s.cashier('orders', sale(s, { items }))).status, 200);
  assert.equal((await report(s)).orders, 0);
  assert.equal((await s.owner('branches', { name_en: 'x', name_ar: 'x' }, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await s.owner('users', { id: 1, name: 'O', username: 'owner', role: 'cashier', branch_id: 1 })).error, 'cannot_demote_self');
  assert.equal((await s.owner('users', { id: 3, name: 'C', username: 'cashier', role: 'cashier', branch_id: 1, active: false })).status, 200);
  assert.equal((await s.cashier('bootstrap')).status, 401);
  assert.equal((await fetch(s.base + '/../server.js')).status, 404);
  assert.equal((await fetch(s.base + '/%2e%2e/data/tlab.db')).status, 404);
  const anon = s.client(); let last;
  for (let i = 0; i < 11; i++) last = await anon('login', { username: 'owner', password: 'wrong' });
  assert.equal(last.status, 429);
});
