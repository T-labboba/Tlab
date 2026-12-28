import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server.js';
import { openDb } from '../db.js';

// Made-up numbers in the same layout as an Easacc copy.
const COPY = `<title>2020</title><h2>مخزون North Mall: 2 صنف</h2><script>
const BR=\`North Mall|300|200|60|40|10|3
South (2 days)|50.50|50.50|0|0|0|1\`.split();
const D=\`01-01 100:1 50.50:1
12-31 200:2 -\`.split();
['الإجمالي','Mall','South'].map(x)
const M=\`#MILK
Mango|A|10,20,30
Cola|Can:50|900|!
Mint|P|24
offer|خصم:-20
#Hot Drinks
Tea<b>|سعر:100
#Extras
Delivery fees|a:50,b:40
Extra Boba|سعر:40|5
#PREPARATION
pot|سعر:0\`.split();
const W=\`1|Milk|Ml|1000|0.05|50|Dairy
2|Syrup|Ml|-20|-3|60|x\`.split();
p==='A'?'Small:60,Can:70,Large:80':p==='P'?'Small:5,Can:6,Large:7':p
$('sp').innerHTML=tb(['المورد','الرصيد'],[['Sam',120.5],["Al's",10],['A، B',0]].map(r=>r));
$('ap').innerHTML=tb(['التطبيق','القيمة'],[['Fast','20%'],['Fix','1 (ثابتة)']]);
</script>`;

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

test('Easacc copy: numbers arrive whole, and sales use order type, app fee and fixed cost', async t => {
  const app = createApp({ setupCode: 'code' });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r)); t.after(() => { app.server.closeAllConnections(); app.server.close(); });
  let cookie = '';
  const call = async (path, body) => {
    const r = await fetch(`http://127.0.0.1:${app.server.address().port}/api/${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) } : { headers: { cookie } });
    cookie = r.headers.get('set-cookie')?.split(';')[0] || cookie; return r.json();
  };
  const setup = copy => call('setup', { code: 'code', name: 'O', username: 'o', password: 'password1', copy });
  assert.equal((await setup('<p>hello</p>')).error, 'import_unreadable');
  assert.equal((await call('status')).setup, true);
  const { imported } = await setup(COPY);
  assert.deepEqual([imported.branches, imported.sales, imported.orders, imported.products, imported.toppings], [2, 35050, 4, 4, 1]);
  assert.deepEqual(imported.review, ['MILK: Cola', 'Syrup']);
  const past = await call('report?from=2019-12-31&to=2020-01-01');
  assert.deepEqual([past.past.sales, past.sales, past.profit, past.payable], [35050, 0, 0, 13050]);
  assert.deepEqual(past.days.map(d => d.total), [20000, 15050]);
  assert.deepEqual(past.branches.map(b => b.total), [30000, 5050]);
  const b = await call('bootstrap'), size = n => b.products.find(p => p.name_en === n).sizes[0], fast = b.apps[0].id;
  assert.deepEqual([b.settings.delivery_fees, b.apps[0].percent, b.apps[1].fixed], ['40,50', 20, 100]);
  const stock = (await call('stock?branch=1')).items;
  assert.deepEqual(stock.map(i => [i.qty, i.avg_cost]), [[1000, 5], [-20, 0]]);
  const sell = (n, over) => call('orders', { client_id: 'k' + Math.random(), branch_id: 1, payment: 'cash', items: [{ size_id: size(n).id, sugar: 100, ice: 'normal', qty: 1, toppings: [] }], ...over });
  const o = await sell('Mango', { type: 'delivery', app_id: fast, payment: 'app' });
  assert.deepEqual([o.total, o.cogs, o.app_fee, o.app], [6000, 1000, 1200, 'Fast']);
  assert.equal((await sell('Cola', { type: 'delivery', delivery_fee: 4000 })).total, 9000);
  assert.equal((await sell('Cola', { type: 'delivery', delivery_fee: 100 })).error, 'invalid_choice');
  assert.equal((await sell('Cola', { payment: 'app' })).error, 'invalid_choice');
  assert.equal((await sell('Cola', { app_id: fast })).error, 'invalid_choice');
  const r = await call(`report?from=${b.today}&to=${b.today}`);
  assert.deepEqual([r.sales, r.app_fees, r.uncosted, r.profit], [15000, 1200, 5000, 15000 - 1000 - 1200]);
  assert.equal((await call('suppliers/pay', { id: 1, amount: 12051 })).error, 'invalid_number');
  await call('suppliers/pay', { id: 1, amount: 2050 });
  assert.equal((await call('suppliers'))[0].opening, 10000);
});

test('a database from the first version is upgraded without losing orders', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tlab-')), file = join(dir, 'x.db');
  try {
    const old = new DatabaseSync(file);
    old.exec(`CREATE TABLE branches(id INTEGER PRIMARY KEY, name_en TEXT, name_ar TEXT, active INTEGER); CREATE TABLE users(id INTEGER PRIMARY KEY, username TEXT, name TEXT, pass TEXT, role TEXT, branch_id INTEGER, active INTEGER);
      CREATE TABLE products(id INTEGER PRIMARY KEY); CREATE TABLE sizes(id INTEGER PRIMARY KEY, product_id INTEGER, active INTEGER, price INTEGER); CREATE TABLE toppings(id INTEGER PRIMARY KEY); CREATE TABLE suppliers(id INTEGER PRIMARY KEY, name TEXT);
      CREATE TABLE orders(id INTEGER PRIMARY KEY, client_id TEXT, branch_id INTEGER, number INTEGER, user_id INTEGER, day TEXT, at TEXT, subtotal INTEGER, discount INTEGER, tax INTEGER, total INTEGER, cogs INTEGER, payment TEXT CHECK(payment IN ('cash','card','wallet')), status TEXT, refund_note TEXT, refunded_by INTEGER, refunded_at TEXT);
      CREATE TABLE order_items(id INTEGER PRIMARY KEY, order_id INTEGER REFERENCES orders(id), product_id INTEGER);
      INSERT INTO branches VALUES(1,'A','A',1); INSERT INTO users VALUES(1,'o','O','x','owner',NULL,1);
      INSERT INTO orders VALUES(7,'k',1,1,1,'2020-01-01','x',100,0,0,100,0,'cash','paid',NULL,NULL,NULL); INSERT INTO order_items VALUES(1,7,1);`);
    old.close();
    for (let i = 0; i < 2; i++) {
      const db = openDb(file);
      const { type, total } = db.prepare('SELECT * FROM orders WHERE id=7').get();
      assert.deepEqual([type, total], ['dine_in', 100]);
      assert.match(db.prepare("SELECT sql FROM sqlite_master WHERE name='order_items'").get().sql, /REFERENCES orders\(id\)/);
      assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
      db.close();
    }
  } finally { rmSync(dir, { recursive: true }); }
});
