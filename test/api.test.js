import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { createApp, dailyBackup } from '../server.js';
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

const PHOTO = Buffer.concat([Buffer.from([255, 216, 255, 224]), Buffer.alloc(200, 7)]).toString('base64'); // starts like a JPEG
async function shop(options) {
  const app = createApp({ setupCode: 'code', ...options });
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
  for (const branch_id of [1, 2]) assert.equal((await owner('shift/open', { branch_id, opening: 0 })).status, 200);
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
  await call('shift/open', { branch_id: 1, opening: 0 });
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

// A small .xlsx in base64: a zip of stored files, with texts written inline.
function xlsx(sheets) {
  const esc = v => String(v).replaceAll('&', '&amp;').replaceAll('<', '&lt;'), head = [], body = []; let at = 0;
  const files = {
    'xl/workbook.xml': `<workbook><sheets>${Object.keys(sheets).map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="r${i}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships>${Object.keys(sheets).map((n, i) => `<Relationship Id="r${i}" Target="worksheets/s${i}.xml"/>`).join('')}</Relationships>`,
    ...Object.fromEntries(Object.values(sheets).map((rows, i) => [`xl/worksheets/s${i}.xml`, `<sheetData>${rows.map((r, y) => `<row r="${y + 1}">${r.map((v, x) => (v === null ? '' : `<c r="${String.fromCharCode(65 + x)}${y + 1}"${typeof v === 'number' ? `><v>${v}</v>` : ` t="inlineStr"><is><t>${esc(v)}</t></is>`}</c>`)).join('')}</row>`).join('')}</sheetData>`]))
  };
  for (const [name, text] of Object.entries(files)) {
    const n = Buffer.from(name), d = deflateRawSync(text), l = Buffer.alloc(30), c = Buffer.alloc(46);
    l.writeUInt16LE(n.length, 26); c.writeUInt16LE(8, 10); c.writeUInt32LE(d.length, 20); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    head.push(c, n); body.push(l, n, d); at += 30 + n.length + d.length;
  }
  const end = Buffer.alloc(22); end.write('PK\x05\x06', 'latin1'); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(at, 16);
  return Buffer.concat([...body, ...head, end]).toString('base64');
}

test('recipes sheet: recipes, preparation, branch stock and price correction', async t => {
  const s = await shop(); t.after(s.stop);
  const heads = ['الخامة', 'الوحدة', 'A', 'B', 'الإجمالي'], menu = s.boot.products[0], cat = s.boot.categories[0].name_en, [m] = menu.sizes, item = menu.name_en;
  const sheet = xlsx({
    'المقادير': [['الصنف', 'الحجم', 'الخامة', 'الكمية', 'الوحدة', 'الفئة', 'سعر الوحدة (ج.م)'], [item, m.name_en, 'Milk', 0.1, '1.5L bottle', cat, 60], [item, m.name_en, 'Milk', 50, 'Ml', cat, 0.04], [item, m.name_en, 'Cup & lid', 1, null, cat, 2], [item, m.name_en, 'Jam', 40, 'Gm', cat, 0],
      ['Ghost', 'حجم واحد', 'Milk', 1, 'Ml', cat, 0.04], ['Extra pearls', 'حجم واحد', 'Boba', 30, 'Gm', 'Extras', 0.2], ['boba pot', 'حجم واحد', 'Boba', 500, 'Gm', 'PREPARATION', 0.2], ['cookie box', 'حجم واحد', 'Cookie', 2, 'piece', 'PREPARATION', 25]],
    'كمية': [heads, ['Milk', 'Ml', 1000, 0, 1000], ['Cup & lid', 'cup', 10, -5, 5], ['Jam', '1L bottle', 2, 1, 3], ['Boba', 'Gm', 2000, 100, 2100], ['Cookie', 'piece', 0, 0, 0]],
    'قيمة': [heads, ['Milk', 'Ml', 50, 0, 50], ['Cup & lid', 'cup', 20, 5, 25], ['Jam', '1L bottle', 100, 0, 100], ['Boba', 'Gm', 400, 20, 420], ['Cookie', 'piece', 0, 0, 0]]
  });
  assert.equal((await s.manager('import-sheet', { sheet })).error, 'forbidden');
  for (const x of ['', 'aGVsbG8=', undefined, xlsx({ other: [['x']] })]) assert.equal((await s.owner('import-sheet', { sheet: x })).error, 'sheet_unreadable');
  const r = await s.owner('import-sheet', { sheet });
  assert.deepEqual([r.recipes, r.toppings, r.preps, r.loaded, r.skipped], [1, 1, 2, ['A', 'B'], [`${cat}: Ghost`]]);
  assert.deepEqual(r.review, [`${cat}: ${item} ${m.name_en}: Jam (40 Gm)`, 'Cup & lid (cup): B -1', 'Jam (1L bottle): B 0']);
  assert.deepEqual(await s.owner('import-sheet', { sheet }).then(x => [x.preps, x.loaded.length]), [2, 2]);

  const boot = await s.owner('bootstrap'), id = n => boot.ingredients.find(i => i.name_en === n).id, pots = boot.products.filter(p => p.options === 'prep'), pot = pots[0].sizes[0].id;
  assert.equal(pots.length, 2);
  assert.equal((await stockOf(s, id('Cookie'))).avg_cost, 2500); // in no branch: the price in the recipes
  assert.deepEqual(await stockOf(s, id('Milk'), 2).then(x => [x.qty, x.avg_cost]), [0, 5]); // nothing there: the other branch's price
  assert.equal((await stockOf(s, id('Cup & lid'), 2)).avg_cost, 200);
  const o = await s.owner('orders', sale(s, { items: [{ size_id: m.id, sugar: 50, ice: 'less', qty: 1, toppings: [1] }] }));
  assert.equal(o.cogs, 200 * 5 + 200 + 30 * 20);
  assert.equal((await s.owner('orders', sale(s, { items: [{ size_id: pot, sugar: 50, ice: 'less', qty: 1, toppings: [] }] }))).error, 'item_unavailable');

  assert.equal((await s.cashier('prep', { branch_id: 2, size_id: pot, qty: 1 })).status, 403);
  assert.equal((await s.cashier('prep', { branch_id: 1, size_id: m.id, qty: 1 })).error, 'item_unavailable');
  for (let i = 0; i < 2; i++) assert.equal((await s.cashier('prep', { branch_id: 1, size_id: pot, qty: 1 })).status, 200);
  assert.equal((await stockOf(s, id('Boba'))).qty, 2000 - 30 - 1000);
  const rows = (await s.manager('prep')).rows;
  assert.equal((await s.cashier('prep/void', { ref: rows[0].ref })).status, 403);
  assert.equal((await s.manager('prep/void', { ref: rows[0].ref })).status, 200);
  assert.equal((await s.manager('prep/void', { ref: rows[0].ref })).error, 'already_voided');
  assert.deepEqual((await s.manager('prep')).rows.map(x => x.voided), [1, 0]);
  const p = await report(s);
  assert.deepEqual([p.prep, p.profit], [10000, p.net - p.cogs - 10000]);

  assert.equal((await s.manager('stock/cost', { branch_id: 1, ingredient_id: id('Milk'), price: 1 })).status, 403);
  await s.owner('stock/cost', { branch_id: 1, ingredient_id: id('Milk'), price: 8 });
  assert.deepEqual([(await stockOf(s, id('Milk'))).avg_cost, (await stockOf(s, id('Milk'), 2)).avg_cost], [8, 5]);
  await s.owner('stock/cost', { branch_id: 1, ingredient_id: id('Milk'), price: 9, everywhere: true });
  assert.equal((await stockOf(s, id('Milk'), 2)).avg_cost, 9);
  assert.equal((await report(s)).profit, p.profit);
  assert.deepEqual((await s.owner('import-sheet', { sheet })).kept, ['A', 'B']); // real work is never overwritten
});

test('day close: cash count, refunds, expenses, blind count and corrections', async t => {
  const s = await shop(); t.after(s.stop);
  const shift = async (who = s.owner, b = 1) => who('shift?branch=' + b), first = (await shift()).open;
  assert.equal((await s.cashier('shift/open', { branch_id: 1, opening: 5 })).error, 'shift_open');
  assert.equal((await s.cashier('shift/open', { branch_id: 2, opening: 5 })).status, 403);
  const one = { items: [{ size_id: s.size.id, sugar: 50, ice: 'less', qty: 1, toppings: [] }] }, price = s.size.price;
  const cash = await s.cashier('orders', sale(s, one));
  await s.cashier('orders', sale(s, { ...one, payment: 'card' }));
  assert.equal((await s.cashier('shift/cash', { branch_id: 1, kind: 'in', amount: 5000, note: 'change' })).status, 200);
  assert.equal((await s.cashier('shift/cash', { branch_id: 1, kind: 'out', amount: 1500, note: 'ice' })).status, 200);
  for (const amount of [0, -5, 1.5]) assert.equal((await s.cashier('shift/cash', { branch_id: 1, kind: 'out', amount, note: 'x' })).error, 'invalid_number');
  const spent = { branch_id: 1, category: 'other', day: s.day, note: '' };
  await s.manager('expenses', { ...spent, amount: 700, from_drawer: true });
  await s.manager('expenses/void', { id: (await s.manager('expenses', { ...spent, amount: 900, from_drawer: true })).id });
  await s.manager('expenses', { ...spent, amount: 100 });
  let open = (await shift()).open;
  assert.deepEqual([open.orders, open.sales, open.expenses, open.expected], [2, price * 2, 700, price + 5000 - 1500 - 700]);
  const blind = (await shift(s.cashier)).open;
  for (const k of ['expected', 'sales', 'paid', 'expenses']) assert.equal(k in blind, false);
  assert.equal(blind.moves.length, 2);
  assert.equal((await s.cashier('shifts')).status, 403);

  const profit = (await report(s)).profit, counted = open.expected - 250;
  assert.equal((await s.cashier('shift/close', { id: first.id, counted, left: counted + 1 })).error, 'left_too_much');
  const closed = await s.cashier('shift/close', { id: first.id, counted, left: 1000 });
  assert.deepEqual([closed.status, closed.expected, closed.counted, closed.left_in], [200, open.expected, counted, 1000]);
  assert.equal((await s.cashier('shift/close', { id: first.id, counted, left: 0 })).error, 'shift_closed');
  assert.deepEqual([(await report(s)).cash_diff, (await report(s)).profit], [-250, profit - 250]);

  // Closed: no sales, cash refunds or drawer expenses until it opens again.
  assert.equal((await s.cashier('orders', sale(s, one))).error, 'shift_closed');
  assert.equal((await s.manager('orders/refund', { id: cash.id, note: 'x', restock: false })).error, 'shift_closed');
  assert.equal((await s.manager('expenses', { ...spent, amount: 1, from_drawer: true })).error, 'shift_closed');
  assert.deepEqual([(await shift()).open, (await shift()).last_left], [null, 1000]);
  assert.equal((await s.cashier('shift/open', { branch_id: 1, opening: 900 })).status, 200);
  assert.equal((await s.manager('orders/refund', { id: cash.id, note: 'x', restock: false })).status, 200);
  open = (await shift()).open;
  assert.deepEqual([open.carried, open.refunds, open.expected], [1000, price, 900 - price]);

  // The closed shift keeps its figures; only its count can be corrected, with a reason.
  assert.equal((await s.cashier('shift/recount', { id: first.id, counted: 5000, note: 'x' })).status, 403);
  assert.equal((await s.manager('shift/recount', { id: first.id, counted: 5000, note: '' })).error, 'invalid_text');
  assert.equal((await s.manager('shift/recount', { id: first.id, counted: closed.expected, note: 'typo' })).status, 200);
  const row = (await s.manager(`shifts?from=${s.day}&to=${s.day}`)).rows.find(x => x.id === first.id);
  assert.deepEqual([row.expected, row.counted, row.sales, row.refunds], [closed.expected, closed.expected, price * 2, 0]);
  assert.match(row.note, /typo/);
  assert.equal((await report(s)).cash_diff, 0);
  assert.equal((await s.manager('shift/recount', { id: 2, counted: 1, note: 'x' })).status, 403); // another branch
});

test('safes and banks: every movement reaches its balance, and corrections follow', async t => {
  const s = await shop(); t.after(s.stop);
  const { id: bank } = await s.owner('accounts', { name: 'Bank', kind: 'bank', active: true });
  const all = async () => s.owner('money'), bal = async id => (await all()).accounts.find(a => a.id === id).balance;
  const safe = (await all()).accounts.find(a => a.branch_id === 1).id, far = (await all()).accounts.find(a => a.branch_id === 2).id;
  assert.equal((await all()).accounts.length, 3);
  const ok = async p => { const r = await p; assert.equal(r.error, undefined); return r; };

  // Starting balance is not profit; a later difference is, and only in its own branch.
  await ok(s.owner('money/count', { account_id: safe, actual: 100000 }));
  await ok(s.owner('money/count', { account_id: bank, actual: 500000 }));
  assert.equal((await report(s)).profit, 0);
  const miss = await ok(s.owner('money/count', { account_id: safe, actual: 99000 }));
  assert.equal(miss.diff, -1000);
  assert.deepEqual([(await report(s)).cash_diff, (await s.owner(`report?from=${s.day}&to=${s.day}&branch=2`)).cash_diff], [-1000, 0]);
  await ok(s.owner('money/void', { id: 'm' + miss.id }));
  assert.deepEqual([await bal(safe), (await report(s)).cash_diff], [100000, 0]);

  // Expenses and suppliers, from the safe, the drawer, or before balances were kept.
  const spent = { branch_id: 1, category: 'other', day: s.day, note: '', amount: 700 };
  const e = await ok(s.manager('expenses', { ...spent, account_id: safe }));
  assert.equal(await bal(safe), 99300);
  await ok(s.manager('expenses/void', { id: e.id }));
  await ok(s.manager('expenses', { ...spent, account_id: null }));
  assert.equal(await bal(safe), 100000);
  assert.equal((await s.manager('expenses', { ...spent, day: '2020-01-01', account_id: safe })).error, 'before_count');
  for (const id of [bank, far]) assert.equal((await s.manager('expenses', { ...spent, account_id: id })).status, 403);
  const buy = { branch_id: 1, supplier_id: s.supplier_id, day: s.day, items: [{ ingredient_id: 9, qty: 10, cost: 5000 }], paid: 2000 };
  const p = await ok(s.manager('purchases', { ...buy, account_id: safe }));
  await ok(s.manager('purchases/pay', { id: p.id, amount: 1000, from_drawer: true }));
  let open = (await s.owner('shift?branch=1')).open;
  assert.deepEqual([await bal(safe), open.suppliers, open.expected], [98000, 1000, -1000]);

  // The drawer and the safe pass cash to each other; the shift hands over the rest.
  await ok(s.cashier('shift/cash', { branch_id: 1, kind: 'in', amount: 3000, note: 'change', safe: true }));
  await ok(s.cashier('shift/cash', { branch_id: 1, kind: 'out', amount: 500, note: 'x', safe: true }));
  await ok(s.cashier('shift/cash', { branch_id: 1, kind: 'out', amount: 100, note: 'ice' }));
  assert.equal(await bal(safe), 98000 - 3000 + 500);
  open = (await s.owner('shift?branch=1')).open;
  assert.equal(open.expected, 1400);
  await ok(s.cashier('shift/close', { id: open.id, counted: 1400, left: 400 }));
  assert.equal(await bal(safe), 96500);
  await ok(s.manager('shift/recount', { id: open.id, counted: 1300, note: 'typo' }));
  assert.equal(await bal(safe), 96400);
  // Cancelling the purchase returns the safe's part, and the closed drawer should have held 1000 more.
  await ok(s.manager('purchases/void', { id: p.id }));
  const row = (await s.owner(`shifts?from=${s.day}&to=${s.day}`)).rows.find(x => x.id === open.id);
  assert.deepEqual([await bal(safe), row.expected, row.suppliers], [98400, 2400, 0]);

  // Transfers move both sides or neither. A manager can only send from the own safe to a company account.
  await ok(s.manager('money/transfer', { from: safe, to: bank, amount: 8400 }));
  assert.deepEqual([await bal(safe), await bal(bank)], [90000, 508400]);
  assert.equal((await s.manager('money/transfer', { from: safe, to: far, amount: 1 })).status, 403);
  assert.equal((await s.manager('money/transfer', { from: bank, to: safe, amount: 1 })).status, 403);
  assert.equal((await s.owner('money/transfer', { from: safe, to: safe, amount: 1 })).error, 'same_account');
  const range = `&from=${s.day}&to=${s.day}`, led = await s.owner(`money/ledger?account=${bank}${range}`);
  await ok(s.owner('money/void', { id: led.rows.find(x => x.kind === 'transfer').id }));
  assert.deepEqual([await bal(safe), await bal(bank)], [98400, 500000]);

  // Card and app money waits until it arrives; the fee is a cost of the whole shop.
  const app = (await s.owner('apps', { name: 'Fast', percent: 20, fixed: 0, active: true })).id;
  await ok(s.owner('shift/open', { branch_id: 1, opening: 400 }));
  const card = await ok(s.cashier('orders', sale(s, { payment: 'card' })));
  const online = await ok(s.cashier('orders', sale(s, { type: 'delivery', app_id: app, payment: 'app' })));
  const onDoor = await ok(s.cashier('orders', sale(s, { type: 'delivery', app_id: app, payment: 'cash' })));
  const due = async m => (await all()).awaiting.find(x => x.method === m).due, cut = Math.round(online.total * .2);
  assert.deepEqual([await due('card'), await due('app')], [card.total, online.total - cut * 2]);
  assert.equal(onDoor.total, online.total);
  const before = (await report(s)).profit;
  assert.equal((await s.owner('money/settle', { method: 'card', account_id: bank, amount: card.total, fee: 1 })).error, 'too_much_settled');
  const got = await ok(s.owner('money/settle', { method: 'card', account_id: bank, amount: card.total - 200, fee: 200 }));
  assert.deepEqual([await due('card'), await bal(bank), (await report(s)).profit], [0, 500000 + card.total - 200, before - 200]);
  assert.equal((await s.owner(`report?from=${s.day}&to=${s.day}&branch=1`)).bank_fees, 0);
  await ok(s.owner('money/void', { id: 't' + got.id }));
  assert.equal(await due('card'), card.total);

  // The statement adds up to the balance, and each role sees only what it may.
  const st = await s.manager(`money/ledger?account=${safe}${range}`);
  assert.equal(st.rows[0].kind, 'opening'); // in the order things happened
  assert.equal(st.before + st.rows.filter(r => !r.off).reduce((x, r) => x + r.amount, 0), await bal(safe));
  assert.deepEqual((await s.manager('money')).accounts.map(a => a.id), [safe]);
  assert.equal((await s.manager('money')).payable, undefined);
  assert.equal((await s.manager(`money/ledger?account=${bank}${range}`)).status, 403);
  for (const path of ['money/count', 'money/move', 'money/settle', 'money/void', 'accounts']) assert.equal((await s.manager(path, { account_id: safe })).status, 403);
  assert.equal((await s.cashier('money')).status, 403);
  assert.deepEqual((await s.cashier('bootstrap')).accounts, []);
  assert.equal((await s.owner('accounts', { id: bank, name: 'Bank', kind: 'bank', active: false })).error, 'account_not_empty');
  assert.equal((await s.owner('accounts', { id: safe, name: 'x', kind: 'bank', active: true })).error, 'invalid_choice');
});

test('manufacturing: what a batch makes enters the stock at the cost of its ingredients', async t => {
  const s = await shop(); t.after(s.stop);
  const ok = async p => { const r = await p; assert.equal(r.error, undefined); return r; };
  const ing = async name => (await ok(s.owner('ingredients', { name_en: name, name_ar: name, unit: 'ml', low_level: 0, active: true }))).id;
  const milk = await ing('Milk X'), base = await ing('Milk base X'), names = { name_en: 'Milk base X', name_ar: 'ميلك بيز' };
  await ok(s.owner('purchases', { branch_id: 1, supplier_id: s.supplier_id, day: s.day, items: [{ ingredient_id: milk, qty: 10000, cost: 50000 }], paid: 0 }));
  const make = (makes_id, makes_qty, recipe = [{ ingredient_id: milk, qty: 600 }]) => s.owner('products', { ...names, category_id: 1, options: 'prep', active: true, sizes: [{ name_en: 'Full', name_ar: 'كاملة', price: 0, makes_id, makes_qty, recipe }] });
  assert.equal((await make(milk, 5)).error, 'makes_itself');
  const { id } = await ok(make(base, null));
  const size = (await s.owner('bootstrap')).products.find(p => p.id === id).sizes.find(x => x.active !== 0).id;
  const before = (await report(s)).profit, st = async i => { const x = await stockOf(s, i); return [x.qty, Math.round(x.avg_cost * 1000) / 1000]; };

  assert.equal((await s.cashier('prep', { branch_id: 1, size_id: size, qty: 2 })).error, 'made_needed');
  await ok(s.cashier('prep', { branch_id: 1, size_id: size, qty: 2, made: 1500 })); // 1200 ml of milk at 5 = 6000
  assert.deepEqual([await st(milk), await st(base)], [[8800, 5], [1500, 4]]);
  const r = await report(s);
  assert.deepEqual([r.prep, r.profit], [0, before]); // it is a cost only when a drink that uses it is sold
  const [row] = (await s.manager('prep')).rows;
  assert.deepEqual([row.cost, row.made.qty, row.voided], [6000, 1500, 0]);
  assert.equal((await s.cashier('prep')).rows[0].cost, undefined);
  assert.deepEqual((await s.cashier('bootstrap')).ingredients, [{ id: base, name_en: 'Milk base X', name_ar: 'Milk base X', unit: 'ml' }]);

  await ok(s.manager('prep/void', { ref: row.ref }));
  assert.deepEqual([(await st(milk))[0], (await st(base))[0]], [10000, 0]);
  assert.equal((await s.manager('prep/void', { ref: row.ref })).error, 'already_voided');
  const [gone] = (await s.manager('prep')).rows;
  assert.deepEqual([gone.voided, gone.cost, gone.made.qty], [1, 6000, 1500]);
  // The usual quantity is used when none is typed.
  const p = (await s.owner('bootstrap')).products.find(x => x.id === id);
  await ok(s.owner('products', { ...p, active: true, sizes: [{ ...p.sizes[0], makes_qty: 700 }] }));
  await ok(s.cashier('prep', { branch_id: 1, size_id: size, qty: 2 }));
  assert.equal((await st(base))[0], 1400);
});

test('purchase orders: ask, approve, receive in parts, and reopen when a purchase is cancelled', async t => {
  const s = await shop(); t.after(s.stop);
  const ok = async p => { const r = await p; assert.equal(r.error, undefined); return r; };
  const items = [{ ingredient_id: 1, qty: 1000 }, { ingredient_id: 2, qty: 500 }, { ingredient_id: 1, qty: 500 }];
  const row = async id => (await s.owner('purchase-orders')).rows.find(o => o.id === id);
  const { id } = await ok(s.manager('purchase-orders', { branch_id: 1, supplier_id: null, need_day: '', note: 'x', items }));
  let o = await row(id);
  assert.deepEqual([o.status, o.items.map(i => i.qty)], ['requested', [1500, 500]]);
  assert.equal((await s.manager('purchase-orders', { branch_id: 2, items })).status, 403);
  assert.equal((await s.manager('purchase-orders', { id, items, supplier_id: s.supplier_id, approve: true })).status, 403);
  assert.equal((await s.cashier('purchase-orders')).status, 403);
  assert.equal((await s.owner('purchase-orders', { id, items, supplier_id: null, approve: true })).error, 'need_supplier');
  const got = (qty, extra = {}) => s.manager('purchases', { branch_id: 1, supplier_id: s.supplier_id, day: s.day, paid: 0, order_id: id, items: [{ ingredient_id: 1, qty, cost: 100 }], ...extra });
  assert.equal((await got(1)).error, 'order_closed'); // not approved yet
  await ok(s.owner('purchase-orders', { id, items, supplier_id: s.supplier_id, note: '', approve: true }));
  assert.equal((await s.manager('purchase-orders', { id, items })).error, 'order_closed');
  assert.equal((await s.manager('purchase-orders/close', { id })).status, 403);

  const stock = (await stockOf(s, 1)).qty;
  await ok(got(1000));
  o = await row(id);
  assert.deepEqual([o.status, o.items[0].received, o.items[0].left, (await stockOf(s, 1)).qty], ['ordered', 1000, 500, stock + 1000]);
  assert.equal((await s.owner('purchase-orders', { id, items, supplier_id: s.supplier_id, approve: true })).error, 'order_closed');
  const last = await ok(got(500, { items: [{ ingredient_id: 1, qty: 500, cost: 50 }, { ingredient_id: 2, qty: 600, cost: 50 }] }));
  assert.equal((await row(id)).status, 'received');
  assert.equal((await got(1)).error, 'order_closed');
  await ok(s.manager('purchases/void', { id: last.id }));
  assert.equal((await row(id)).status, 'ordered');
  await ok(s.owner('purchase-orders/close', { id }));
  assert.equal((await got(1)).error, 'order_closed');

  // Shortages count a week of use and the low level, less what is here and what is coming.
  const i = await ok(s.owner('ingredients', { name_en: 'New', name_ar: 'New', unit: 'g', low_level: 200, active: true }));
  const p = s.boot.products[0];
  await ok(s.owner('products', { ...p, active: true, sizes: p.sizes.map(z => ({ ...z, recipe: [{ ingredient_id: i.id, qty: 30 }] })) }));
  const need = async () => (await s.manager('shortages')).rows.find(x => x.ingredient_id === i.id);
  assert.equal((await need()).need, 200);
  await ok(s.owner('stock/adjust', { branch_id: 1, ingredient_id: i.id, kind: 'count', qty: 130, note: '' }));
  await ok(s.cashier('orders', sale(s, { items: [{ size_id: p.sizes[0].id, sugar: 50, ice: 'less', qty: 1, toppings: [] }] })));
  assert.deepEqual([(await need()).on_hand, (await need()).need], [100, 130]);
  await ok(s.manager('purchase-orders', { branch_id: 1, items: [{ ingredient_id: i.id, qty: 130 }] }));
  assert.equal(await need(), undefined);
});

test('returns: part of an invoice keeps sales, cash, cost and stock in step', async t => {
  const s = await shop(); t.after(s.stop);
  const ok = async p => { const r = await p; assert.equal(r.error, undefined, r.error); return r; };
  const ing = s.boot.products[0].sizes[0].recipe[0], day = `from=${s.day}&to=${s.day}`;
  await ok(s.owner('purchases', { branch_id: 1, day: s.day, supplier_id: s.supplier_id, items: s.boot.ingredients.map(i => ({ ingredient_id: i.id, qty: 10000, cost: 100000 })), paid: 0 }));
  const before = (await stockOf(s, ing.ingredient_id)).qty;
  const o = await ok(s.manager('orders', sale(s, { discount: 1000, items: [{ size_id: s.size.id, sugar: 50, ice: 'less', qty: 3, toppings: [] }] })));
  const cogs = (await report(s)).cogs, line = o.items[0].id;
  assert.equal(o.total, 3 * s.size.price - 1000);
  assert.equal((await s.cashier('orders/refund', { id: o.id, note: 'x', items: [{ id: line, qty: 1 }] })).status, 403);
  for (const items of [[], [{ id: line, qty: 4 }], [{ id: line, qty: 0 }], [{ id: 999, qty: 1 }]]) assert.notEqual((await s.manager('orders/refund', { id: o.id, note: 'x', items })).status, 200);
  const one = await ok(s.manager('orders/refund', { id: o.id, note: 'spilt', restock: true, items: [{ id: line, qty: 1 }] }));
  assert.equal(one.amount, Math.round(o.total / 3));
  let r = await report(s), shift = (await s.owner('shift?branch=1')).open;
  assert.deepEqual([r.sales, r.orders, r.refunds, shift.expected, shift.sales, shift.refunds], [o.total - one.amount, 1, one.amount, o.total - one.amount, o.total, one.amount]);
  assert.ok(Math.abs(r.cogs - cogs * 2 / 3) <= 1);
  assert.equal((await stockOf(s, ing.ingredient_id)).qty, before - 2 * ing.qty);
  const two = await ok(s.manager('orders/refund', { id: o.id, note: 'made', items: [{ id: line, qty: 1 }] })), kept = (await report(s)).cogs;
  assert.equal(kept, r.cogs); // a made drink stays a cost
  const last = await ok(s.manager('orders/refund', { id: o.id, note: 'all', restock: true }));
  assert.equal(one.amount + two.amount + last.amount, o.total);
  r = await report(s); shift = (await s.owner('shift?branch=1')).open;
  assert.deepEqual([r.sales, r.orders, r.refunds, shift.expected], [0, 0, o.total, 0]);
  assert.equal((await stockOf(s, ing.ingredient_id)).qty, before - ing.qty);
  assert.equal((await s.manager('orders/refund', { id: o.id, note: 'x' })).error, 'already_refunded');
  const list = await ok(s.manager('returns?' + day));
  assert.deepEqual([list.orders.length, list.orders.reduce((a, x) => a + x.amount, 0), list.orders.flatMap(x => x.items).reduce((a, i) => a + i.total, 0)], [3, o.total, o.total]);
  assert.equal((await s.cashier('returns?' + day)).status, 403);
  assert.equal((await s.manager('returns?branch=2&' + day)).status, 403);
});

test('returns: goods sent back shrink the purchase and bring back what was overpaid', async t => {
  const s = await shop(); t.after(s.stop);
  const ok = async p => { const r = await p; assert.equal(r.error, undefined, r.error); return r; };
  const i = s.boot.ingredients[0], day = `from=${s.day}&to=${s.day}`, get = async () => (await s.manager('purchases?' + day)).rows[0];
  await ok(s.owner('shift/cash', { branch_id: 1, kind: 'in', amount: 20000, note: 'float' }));
  await ok(s.manager('purchases', { branch_id: 1, day: s.day, supplier_id: s.supplier_id, items: [{ ingredient_id: i.id, qty: 1000, cost: 10000 }], paid: 8000, from_drawer: true }));
  const p = await get(), line = p.items[0].line, cash = async () => (await s.owner('shift?branch=1')).open.expected;
  assert.equal(await cash(), 12000);
  assert.equal((await s.manager('purchases/return', { id: p.id, note: 'bad', items: [{ line, qty: 1001 }] })).status, 400);
  assert.equal((await ok(s.manager('purchases/return', { id: p.id, note: 'bad', items: [{ line, qty: 100 }], from_drawer: true }))).back, 0);
  assert.deepEqual([(await get()).total, (await stockOf(s, i.id)).qty, await cash()], [9000, 900, 12000]);
  assert.equal((await ok(s.manager('purchases/return', { id: p.id, note: 'bad', items: [{ line, qty: 400 }], from_drawer: true }))).back, 3000);
  assert.deepEqual([(await get()).total, (await get()).paid, await cash()], [5000, 5000, 15000]);
  assert.equal((await ok(s.manager('purchases/return', { id: p.id, note: 'bad', items: [{ line, qty: 500 }], from_drawer: true }))).back, 5000);
  assert.deepEqual([(await get()).total, (await get()).paid, (await stockOf(s, i.id)).qty, await cash()], [0, 0, 0, 20000]);
  assert.equal((await ok(s.manager('returns?' + day))).purchases.reduce((a, x) => a + x.amount, 0), 10000);
});

test('customers: one record per phone, sales on account up to a limit, and payments', async t => {
  const s = await shop(); t.after(s.stop);
  const ok = async p => { const r = await p; assert.equal(r.error, undefined, r.error); return r; };
  const x = await ok(s.cashier('customers', { name: 'Mona', phone: '+20 100 000 0001', credit_limit: 99999 }));
  assert.deepEqual([x.phone, x.credit_left], ['01000000001', 0]); // only the owner gives credit
  assert.equal((await s.cashier('customers', { name: 'Other', phone: '٠١٠٠٠٠٠٠٠٠١' })).error, 'phone_taken');
  assert.equal((await s.cashier('customers', { name: 'Other', phone: '123' })).error, 'invalid_phone');
  assert.equal((await s.cashier('customers', { id: x.id, name: 'Other', phone: x.phone })).status, 403);
  assert.equal((await s.cashier('customers')).status, 403);
  assert.equal((await s.cashier('customers/find?q=01')).error, 'search_short');
  assert.equal((await s.cashier('customers/find?q=%25%25%25')).rows.length, 0);
  for (const q of ['0000001', 'mon']) assert.deepEqual((await s.cashier('customers/find?q=' + q)).rows.map(c => c.id), [x.id]);
  const buy = over => s.cashier('orders', sale(s, { payment: 'credit', customer_id: x.id, ...over }));
  assert.equal((await buy()).error, 'credit_limit');
  assert.equal((await buy({ customer_id: undefined })).error, 'need_customer');
  const price = 2 * (s.size.price + s.boot.toppings[0].price);
  await ok(s.owner('customers', { id: x.id, name: 'Mona', phone: x.phone, credit_limit: price + 500, opening: 500 }));
  const o = await ok(buy());
  assert.equal(o.customer.name, 'Mona');
  assert.equal((await buy()).error, 'credit_limit');
  const owes = async () => (await s.manager('customers')).rows[0].balance, cash = async () => (await s.owner('shift?branch=1')).open.expected;
  assert.deepEqual([await owes(), await cash(), (await s.owner('money?' + `from=${s.day}&to=${s.day}`)).customers], [price + 500, 0, price + 500]);
  assert.equal((await s.manager('customers/pay', { id: x.id, amount: price + 501, from_drawer: true })).status, 400);
  assert.equal((await s.cashier('customers/pay', { id: x.id, amount: 500, from_drawer: true })).status, 403);
  const paid = await ok(s.manager('customers/pay', { id: x.id, amount: 500, from_drawer: true }));
  assert.deepEqual([await owes(), await cash()], [price, 500]);
  await ok(s.manager('customers/unpay', { id: paid.id }));
  assert.equal((await s.manager('customers/unpay', { id: paid.id })).error, 'already_voided');
  assert.deepEqual([await owes(), await cash()], [price + 500, 0]);
  const safe = s.boot.accounts.find(a => a.branch_id === 1).id, held = async () => (await s.owner('money?' + `from=${s.day}&to=${s.day}`)).accounts.find(a => a.id === safe).balance;
  await ok(s.owner('customers/pay', { id: x.id, amount: 500, account_id: safe }));
  assert.deepEqual([await owes(), await held()], [price, 500]);
  await ok(s.manager('orders/refund', { id: o.id, note: 'x' }));
  const d = await ok(s.manager('customers/statement?id=' + x.id));
  assert.deepEqual([d.customer.balance, d.orders.length, d.payments.length, await cash()], [0, 1, 2, 0]);
});

test('coupons: the server works out the discount and keeps the conditions', async t => {
  const s = await shop(); t.after(s.stop);
  const ok = async p => { const r = await p; assert.equal(r.error, undefined, r.error); return r; };
  const top = s.boot.toppings[0].price, unit = s.size.price + top, make = o => ok(s.owner('coupons', { kind: 'percent', value: 10, ...o }));
  assert.equal((await s.manager('coupons', { code: 'M', kind: 'percent', value: 10 })).status, 403);
  assert.equal((await s.owner('coupons', { code: 'M', kind: 'percent', value: 101 })).status, 400);
  const id = (await make({ code: 'ten', max_uses: 1 })).id;
  assert.equal((await s.owner('coupons', { code: 'TEN', kind: 'percent', value: 5 })).error, 'code_taken');
  await make({ code: 'bogo', kind: 'bogo' }); await make({ code: 'off', kind: 'amount', value: 1000, min_total: 10 * unit });
  await make({ code: 'old', to_day: '2020-01-01' }); await make({ code: 'cat', category_id: s.boot.categories.at(-1).id }); await make({ code: 'gone', active: 0 });
  const buy = (coupon, over) => s.cashier('orders', sale(s, { coupon, ...over }));
  for (const [code, error] of [['none', 'coupon_unknown'], ['gone', 'coupon_unknown'], ['old', 'coupon_expired'], ['off', 'coupon_min']]) assert.equal((await buy(code)).error, error);
  if (s.boot.categories.at(-1).id !== s.boot.products[0].category_id) assert.equal((await buy('cat')).error, 'coupon_no_items');
  assert.equal((await buy('Ten', { expected_total: 2 * unit })).error, 'price_changed');
  const o = await ok(buy('Ten', { expected_total: Math.round(2 * unit * 0.9) }));
  assert.deepEqual([o.coupon, o.discount], ['TEN', Math.round(2 * unit * 0.1)]);
  assert.equal((await buy('ten')).error, 'coupon_used');
  await ok(s.manager('orders/refund', { id: o.id, note: 'x' })); // a refunded sale gives the use back
  assert.equal((await ok(s.owner('coupons'))).rows.find(c => c.id === id).uses, 0);
  const line = qty => [{ size_id: s.size.id, sugar: 50, ice: 'less', qty, toppings: [1] }];
  assert.deepEqual([(await ok(buy('bogo', { items: line(3) }))).discount, (await ok(buy('bogo', { items: line(4) }))).discount], [s.size.price, 2 * s.size.price]); // toppings are paid
  assert.equal((await buy('bogo', { items: line(1) })).error, 'coupon_no_items');
});

test('branch requests: ask, send what there is, count what arrived, and keep the value', async t => {
  const s = await shop(); t.after(s.stop);
  const ok = async p => { const r = await p; assert.equal(r.error, undefined, r.error); return r; };
  const wh = (await ok(s.owner('branches', { name_en: 'Store', name_ar: 'مخزن', warehouse: true }))).id, keeper = s.client(), day = `from=${s.day}&to=${s.day}`;
  await ok(s.owner('users', { name: 'k', username: 'keeper', password: 'password1', role: 'manager', branch_id: wh })); await ok(keeper('login', { username: 'keeper', password: 'password1' }));
  assert.equal((await s.owner('shift/open', { branch_id: wh, opening: 0 })).error, 'warehouse_no_sales');
  assert.equal((await s.owner('branches', { id: 1, name_en: 'A', name_ar: 'أ', warehouse: true })).error, 'shift_open');
  await ok(keeper('purchases', { branch_id: wh, day: s.day, supplier_id: s.supplier_id, items: [{ ingredient_id: 1, qty: 1000, cost: 10000 }, { ingredient_id: 2, qty: 100, cost: 500 }], paid: 0 }));
  const worth = async () => (await s.owner('money?' + day)).stock, qty = async (id, b) => (await stockOf(s, id, b)).qty, total = await worth();
  const items = [{ ingredient_id: 1, qty: 500 }, { ingredient_id: 2, qty: 300 }, { ingredient_id: 1, qty: 100 }];
  assert.equal((await s.cashier('requests')).status, 403);
  assert.equal((await s.manager('requests', { to_id: 2, from_id: wh, items })).status, 403);
  assert.equal((await s.manager('requests', { to_id: 1, from_id: 1, items })).error, 'same_branch');
  const before = [await qty(1, 1), await qty(2, 1)], { id } = await ok(s.manager('requests', { to_id: 1, from_id: wh, items, note: 'x' }));
  const asBranch = (await ok(s.manager('requests'))).rows[0], asStore = (await ok(keeper('requests'))).rows[0];
  assert.deepEqual([asBranch.items.map(i => i.qty), asBranch.items[0].here, asStore.items[0].here], [[600, 300], undefined, 1000]); // the branch does not see the store's stock
  const send = (who, a, b) => who('requests/send', { id, items: [{ ingredient_id: 1, qty: a }, { ingredient_id: 2, qty: b }] }), receive = (who, a, b, extra) => who('requests/receive', { id, items: [{ ingredient_id: 1, qty: a }, { ingredient_id: 2, qty: b }], ...extra });
  assert.equal((await send(s.manager, 1, 1)).status, 403);
  assert.equal((await send(keeper, 600, 300)).error, 'not_enough_stock');
  assert.equal(await qty(1, wh), 1000); // nothing left halfway
  assert.equal((await send(keeper, 0, 0)).error, 'invalid_list');
  assert.equal((await receive(s.manager, 1, 1)).error, 'request_moved');
  await ok(send(keeper, 600, 100));
  assert.deepEqual([await qty(1, wh), await qty(2, wh), await qty(1, 1), await worth()], [400, 0, before[0], total]); // on the way, still the shop's
  for (const r of [await send(keeper, 1, 1), await s.manager('requests', { id, from_id: wh, items }), await s.manager('requests/close', { id })]) assert.equal(r.error, 'request_moved');
  assert.equal((await receive(keeper, 600, 100)).status, 403);
  assert.equal((await receive(s.manager, 601, 100)).status, 400);
  assert.equal((await receive(s.manager, 500, 100)).error, 'invalid_choice');
  assert.equal((await receive(s.manager, 500, 100, { missing: 'lost' })).error, 'invalid_text'); // a shortage needs a reason
  await ok(receive(s.manager, 500, 100, { missing: 'back', note: 'one box' }));
  assert.deepEqual([await qty(1, wh), await qty(1, 1), await qty(2, 1), await worth()], [500, before[0] + 500, before[1] + 100, total]);
  assert.equal((await receive(s.manager, 500, 100)).error, 'request_moved');

  const again = (await ok(s.owner('requests', { to_id: 2, from_id: wh, items: [{ ingredient_id: 1, qty: 200 }] }))).id, line = q => [{ ingredient_id: 1, qty: q }];
  assert.deepEqual((await s.manager('requests?' + day)).rows.map(r => r.id), [id]); // branch 1 sees only its own
  await ok(keeper('requests/send', { id: again, items: line(200) }));
  const lost = (await report(s)).losses;
  await ok(s.owner('requests/receive', { id: again, items: line(150), missing: 'lost', note: 'spilt' }));
  assert.deepEqual([await qty(1, wh), await worth(), (await report(s)).losses], [300, total - 500, lost + 500]);

  // What is asked for no longer counts as short.
  const i = await ok(s.owner('ingredients', { name_en: 'New', name_ar: 'New', unit: 'g', low_level: 200, active: true })), p = s.boot.products[0];
  await ok(s.owner('products', { ...p, active: true, sizes: p.sizes.map(z => ({ ...z, recipe: [{ ingredient_id: i.id, qty: 30 }] })) }));
  const need = async () => (await s.manager('shortages?made=1')).rows.find(x => x.ingredient_id === i.id)?.need;
  assert.equal(await need(), 200);
  const last = (await ok(s.manager('requests', { to_id: 1, from_id: wh, items: [{ ingredient_id: i.id, qty: 200 }] }))).id;
  assert.equal(await need(), undefined);
  await ok(keeper('requests/close', { id: last }));
  assert.equal(await need(), 200);
});

test('kitchen: orders wait, start, finish and come back, without prices', async t => {
  const s = await shop(); t.after(s.stop);
  const ok = async p => { const r = await p; assert.equal(r.error, undefined, r.error); return r; };
  const get = () => ok(s.cashier('kitchen')), to = (id, to, who = s.cashier) => who('kitchen', { id, to });
  const a = await ok(s.cashier('orders', sale(s))), b = await ok(s.cashier('orders', sale(s, { items: [{ size_id: s.size.id, sugar: 0, ice: 'none', qty: 3, toppings: [] }] }))), far = await ok(s.owner('orders', sale(s, { branch_id: 2 })));
  let k = await get();
  assert.deepEqual([k.orders.map(o => [o.id, o.kitchen]), k.done.length, k.average], [[[a.id, 'new'], [b.id, 'new']], 0, null]);
  assert.deepEqual([k.orders[0].items[0].toppings.length, k.orders[1].items[0].qty], [1, 3]);
  assert.doesNotMatch(JSON.stringify(k), /price|total|cogs|payment/);
  assert.equal((await s.cashier('kitchen?branch=2')).status, 403);
  assert.equal((await to(far.id, 'done')).status, 403);
  assert.equal((await to(a.id, 'new')).status, 400);
  await ok(to(a.id, 'making')); assert.equal((await get()).orders[0].kitchen, 'making');
  await ok(to(a.id, 'done')); k = await get();
  assert.deepEqual([k.orders.map(o => o.id), k.done.map(o => o.id), typeof k.average], [[b.id], [a.id], 'number']);
  const ready = k.done[0].ready_at; await ok(to(a.id, 'done')); assert.equal((await get()).done[0].ready_at, ready); // a second tap changes nothing
  await ok(to(a.id, 'making')); assert.equal((await get()).orders.length, 2);
  // A part refund leaves what is still to be made; a full one says stop.
  await ok(s.manager('orders/refund', { id: b.id, note: 'x', items: [{ id: b.items[0].id, qty: 1 }] })); assert.equal((await get()).orders[1].items[0].qty, 2);
  await ok(s.manager('orders/refund', { id: b.id, note: 'x' })); assert.equal((await get()).orders[1].status, 'refunded');
  const sales = (await report(s)).sales, late = await ok(s.cashier('orders', sale(s)));
  await ok(s.cashier('kitchen/clear', { branch_id: 1, up_to: b.id })); // an order that arrived meanwhile stays
  k = await get(); assert.deepEqual([k.orders.map(o => o.id), k.done.length], [[late.id], 0]);
  assert.equal((await s.owner('kitchen?branch=2')).orders.length, 1);
  assert.equal((await report(s)).sales, sales + late.total);
});

test('backup: only the owner gets it, and a new server is filled from it once', async t => {
  const s = await shop(), fresh = createApp({ setupCode: 'new+code/=' }); t.after(s.stop);
  await new Promise(r => fresh.server.listen(0, '127.0.0.1', r)); t.after(() => { fresh.server.closeAllConnections(); fresh.server.close(); });
  await s.cashier('orders', sale(s)); await s.owner('customers', { name: 'C', phone: '01000000000' });
  await s.owner('products/image', { id: s.boot.products[0].id, image: PHOTO });
  const login = async (base, username) => (await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password: 'password1' }) })).headers.get('set-cookie').split(';')[0];
  const get = async who => fetch(s.base + '/api/backup', { headers: { cookie: await login(s.base, who) } });
  assert.equal((await fetch(s.base + '/api/backup')).status, 401);
  for (const who of ['manager', 'cashier']) assert.equal((await get(who)).status, 403);
  const r = await get('owner'), file = Buffer.from(await r.arrayBuffer());
  assert.match(r.headers.get('content-disposition'), /tlab-\d{4}-\d\d-\d\d\.db/);
  const base = `http://127.0.0.1:${fresh.server.address().port}`;
  const put = async (body, code = 'new+code/=', to = base) => { const x = await fetch(to + '/api/restore', { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-setup-code': code }, body }); return [x.status, (await x.json()).error]; };
  assert.deepEqual(await put(file, 'bad'), [403, 'wrong_setup_code']);
  assert.deepEqual(await put(Buffer.from('not a database, only some text')), [400, 'backup_unreadable']);
  assert.equal(fresh.needsSetup(), true);
  assert.deepEqual(await put(file), [200, undefined]);
  assert.deepEqual(await put(file), [403, 'already_set_up']);
  assert.deepEqual(await put(file, 'code', s.base), [403, 'already_set_up']);
  const names = s.app.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map(x => x.name);
  for (const x of names) assert.deepEqual(fresh.db.prepare(`SELECT * FROM ${x}`).all(), x === 'sessions' ? [] : s.app.db.prepare(`SELECT * FROM ${x}`).all(), x);
  assert.deepEqual(fresh.db.prepare('PRAGMA foreign_key_check').all(), []);
  // It works as before: same passwords, and a new branch still gets its safe.
  const cookie = await login(base, 'owner'), accounts = () => fresh.db.prepare('SELECT COUNT(*) AS n FROM accounts').get().n, before = accounts();
  assert.equal((await fetch(base + '/api/branches', { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ name_en: 'N', name_ar: 'N' }) })).status, 200);
  assert.equal(accounts(), before + 1);
});

test('item photos: only the owner changes them, only real pictures are kept', async t => {
  const s = await shop(); t.after(s.stop);
  const id = s.boot.products[0].id, image = async () => (await s.cashier('bootstrap')).products.find(p => p.id === id).image;
  for (const who of [s.manager, s.cashier]) assert.equal((await who('products/image', { id, image: PHOTO })).status, 403);
  for (const bad of ['', 'x', 5, undefined, Buffer.from('<svg onload="x"/>'.repeat(20)).toString('base64'), Buffer.concat([Buffer.from([255, 216, 255]), Buffer.alloc(150_000)]).toString('base64')]) assert.equal((await s.owner('products/image', { id, image: bad })).status, 400 + 13 * (bad?.length > 200_000));
  assert.equal((await s.owner('products/image', { id: 999, image: PHOTO })).status, 404);
  assert.equal(await image(), null);
  const { version } = await s.owner('products/image', { id, image: PHOTO });
  assert.equal(await image(), version);
  assert.ok((await s.owner('products/image', { id, image: PHOTO })).version > version); // a new address, so no old picture stays on a tablet
  const cookie = (await fetch(s.base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'cashier', password: 'password1' }) })).headers.get('set-cookie').split(';')[0], url = `${s.base}/api/products/image?id=${id}`;
  assert.equal((await fetch(url)).status, 401);
  const r = await fetch(url, { headers: { cookie } });
  assert.deepEqual([r.headers.get('content-type'), r.headers.get('content-disposition'), Buffer.from(await r.arrayBuffer()).toString('base64')], ['image/jpeg', null, PHOTO]);
  await s.owner('products/image', { id, image: null });
  assert.equal(await image(), null);
  assert.equal((await fetch(url, { headers: { cookie } })).status, 404);
});

test('home overview and most ordered: right totals, own branch only', async t => {
  const s = await shop(); t.after(s.stop);
  const o = await s.cashier('orders', sale(s)), gone = await s.cashier('orders', sale(s));
  await s.owner('orders/refund', { id: gone.id, note: 'x', restock: false });
  const all = await s.owner('overview'), mine = await s.manager('overview');
  assert.deepEqual(all.days, [{ day: s.day, total: o.total, orders: 1 }]);
  assert.deepEqual(all.branches.map(b => [b.branch_id, b.total, b.orders, !!b.open]), [[1, o.total, 1, true], [2, 0, 0, true]]);
  assert.deepEqual(mine.branches.map(b => b.branch_id), [1]);
  assert.deepEqual(all.products, [{ product_id: s.boot.products[0].id, qty: 2 }]);
  assert.equal((await s.owner('overview?branch=2')).days.length, 0);
  assert.equal((await s.manager('overview?branch=2')).status, 403);
  assert.equal((await s.cashier('overview')).status, 403);
  assert.deepEqual((await s.cashier('popular')).rows, [s.boot.products[0].id]);
  assert.equal((await s.cashier('popular?branch=2')).status, 403);
});

test('reports: every report adds up to the same sales, and each stays in its branch', async t => {
  const s = await shop(); t.after(s.stop);
  const add = (l, k) => l.reduce((a, r) => a + (r[k] || 0), 0), get = async (who, kind, extra = '') => who(`reports?kind=${kind}&from=${s.day}&to=${s.day}${extra}`);
  await s.owner('settings', { ...s.boot.settings, tax_rate: 14, day_start_hour: 0, delivery_fees: '20' });
  const other = s.boot.products[1].sizes[0].id, line = (size_id, qty, toppings = []) => ({ size_id, sugar: 50, ice: 'less', qty, toppings });
  const first = await s.owner('orders', sale(s, { discount: 700, items: [line(s.size.id, 3, [1, 2]), line(other, 1)] }));
  await s.owner('orders', sale(s, { branch_id: 2, payment: 'card', type: 'delivery', delivery_fee: 2000 }));
  await s.cashier('orders', sale(s, { payment: 'wallet', items: [line(other, 2)] }));
  const gone = await s.cashier('orders', sale(s));
  await s.owner('orders/refund', { id: gone.id, note: 'x', restock: false });
  await s.owner('orders/refund', { id: first.id, note: 'y', restock: true, items: [{ id: first.items[0].id, qty: 1 }] });
  await s.owner('expenses', { branch_id: 2, category: 'rent', amount: 5000, day: s.day, note: '' });
  await s.owner('stock/adjust', { branch_id: 1, ingredient_id: 1, kind: 'waste', qty: 5, note: '' });
  s.app.db.exec(`INSERT INTO history VALUES(2,'${s.day}',90000,7)`);
  const whole = await report(s), sales = whole.sales;
  assert.ok(sales > 0 && whole.discounts > 0);

  const b = (await get(s.owner, 'branches')).data;
  assert.deepEqual(b.map(x => x.branch_id), [1, 2]);
  for (const k of ['sales', 'orders', 'discounts', 'refunds', 'net', 'cogs', 'expenses_total', 'losses', 'profit']) assert.equal(add(b, k), whole[k], k);
  assert.deepEqual([add(b, 'cash') + add(b, 'card') + add(b, 'wallet'), add(b, 'dine_in') + add(b, 'delivery'), add(b, 'past'), add(b, 'past_orders')], [sales, sales, 90000, 7]);

  const { data: i, past } = await get(s.owner, 'items');
  assert.equal(past, 90000);
  assert.equal(Math.round(add(i.sold, 'net')) + i.delivery, sales); // after discounts, items and delivery fees are all there is
  assert.deepEqual([i.sold.filter(x => x.product_id === s.boot.products[1].id).reduce((a, x) => a + x.qty, 0), add(i.sold, 'qty'), add(i.returned, 'qty'), i.delivery], [3, 7, 3, 2000]);
  assert.deepEqual(i.toppings.map(x => [x.branch_id, x.id, x.qty]).sort(), [[1, 1, 2], [1, 2, 2], [2, 1, 2]]);

  const c = (await get(s.owner, 'cashiers')).data;
  assert.deepEqual([add(c, 'total'), add(c, 'orders'), add(c, 'refunds')], [sales, whole.orders, 2]);
  assert.equal(c.find(x => x.name === 'cashier').refunded, gone.total);
  const d = (await get(s.owner, 'days')).data;
  assert.deepEqual([add(d, 'total'), add(d, 'orders')], [sales + 90000, whole.orders + 7]);
  const h = (await get(s.owner, 'hours')).data;
  assert.deepEqual([add(h.rows, 'total'), add(h.rows, 'orders'), h.start], [sales, whole.orders, 0]);
  s.app.db.exec("UPDATE orders SET day='2026-01-05', at='2026-01-05T22:30:00.000Z' WHERE branch_id=2"); // half past midnight in Cairo, still Monday's working day
  assert.deepEqual((await s.owner('reports?kind=hours&from=2026-01-05&to=2026-01-05')).data.rows.map(r => [r.weekday, r.hour, r.orders]), [[1, 0, 1]]);

  const u = (await get(s.owner, 'stock', '&branch=1')).data, milk = await stockOf(s, 1);
  assert.equal(u.now.find(x => x.ingredient_id === 1).qty, milk.qty);
  for (const x of u.now) assert.ok(Math.abs(x.qty - add(u.moves.filter(m => m.ingredient_id === x.ingredient_id), 'qty')) < 0.01); // this shop started empty today

  const shift = (await s.owner('shift?branch=1')).open.id, one = (await get(s.owner, 'items', '&shift=' + shift)).data;
  assert.deepEqual([add(one.sold, 'qty'), add(one.returned, 'qty')], [5 - 0, 3]);
  const mine = (await get(s.manager, 'branches')).data;
  assert.deepEqual(mine.map(x => x.branch_id), [1]);
  const theirs = (await s.owner('shift?branch=2')).open.id;
  for (const x of ['&branch=2', '&shift=' + theirs]) assert.equal((await get(s.manager, 'items', x)).status, 403);
  assert.equal((await get(s.cashier, 'branches')).status, 403);
  for (const x of ['toString', '', 'x']) assert.equal((await get(s.owner, x)).status, 400);
});

test('daily backup: one a day, the last 14 kept', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tlab-')), file = join(dir, 'a.db'), kept = () => readdirSync(join(dir, 'backups')).sort();
  try {
    dailyBackup(file, '2026-01-01'); // nothing yet
    const db = openDb(file); dailyBackup(file, '2026-01-01');
    db.exec("INSERT INTO users(username,name,pass,role) VALUES('o','o','x','owner')");
    for (let i = 1; i <= 16; i++) dailyBackup(file, `2026-01-${String(i).padStart(2, '0')}`);
    writeFileSync(join(dir, 'backups', 'mine.db'), 'x');
    assert.deepEqual([kept().length, kept()[0], kept()[1]], [15, 'mine.db', 'tlab-2026-01-03.db']);
    const one = new DatabaseSync(join(dir, 'backups', kept()[1])); assert.equal(one.prepare('SELECT COUNT(*) AS n FROM users').get().n, 1); one.close(); db.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('sign-in tries are limited per account even when the address is faked', async t => {
  const app = createApp({ secure: true }); await new Promise(r => app.server.listen(0, '127.0.0.1', r)); t.after(() => { app.server.closeAllConnections(); app.server.close(); });
  const base = `http://127.0.0.1:${app.server.address().port}/api/`, go = (ip, username) => fetch(base + 'login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify({ username, password: 'x' }) }).then(r => r.status);
  for (let i = 0; i < 10; i++) assert.equal(await go('1.1.1.1', 'a'), 401);
  assert.deepEqual([await go('1.1.1.1', 'a'), await go('2.2.2.2', 'a')], [429, 401]); // someone else's tries do not block another address
  let last; for (let i = 0; i < 45; i++) last = await go('3.3.3.' + i, 'a');
  assert.deepEqual([last, await go('3.3.3.3', 'b')], [429, 401]);
  assert.equal((await fetch(base + 'status')).headers.get('strict-transport-security'), 'max-age=31536000');
});

test('no label is written twice', () => {
  const src = readFileSync(new URL('../public/i18n.js', import.meta.url), 'utf8'), at = src.indexOf('const E');
  for (const part of [src.slice(0, at), src.slice(at)]) {
    const keys = [...part.matchAll(/(\w+): \['/g)].map(m => m[1]);
    assert.deepEqual(keys.filter((k, i) => keys.indexOf(k) !== i), []);
  }
});

test('a database from the first version is upgraded without losing orders', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tlab-')), file = join(dir, 'x.db');
  try {
    const old = new DatabaseSync(file);
    old.exec(`CREATE TABLE branches(id INTEGER PRIMARY KEY, name_en TEXT, name_ar TEXT, active INTEGER); CREATE TABLE users(id INTEGER PRIMARY KEY, username TEXT, name TEXT, pass TEXT, role TEXT, branch_id INTEGER, active INTEGER);
      CREATE TABLE products(id INTEGER PRIMARY KEY, name_en TEXT, name_ar TEXT); CREATE TABLE sizes(id INTEGER PRIMARY KEY, product_id INTEGER, active INTEGER, price INTEGER); CREATE TABLE toppings(id INTEGER PRIMARY KEY); CREATE TABLE suppliers(id INTEGER PRIMARY KEY, name TEXT);
      CREATE TABLE orders(id INTEGER PRIMARY KEY, client_id TEXT, branch_id INTEGER, number INTEGER, user_id INTEGER, day TEXT, at TEXT, subtotal INTEGER, discount INTEGER, tax INTEGER, total INTEGER, cogs INTEGER, payment TEXT CHECK(payment IN ('cash','card','wallet')), status TEXT, refund_note TEXT, refunded_by INTEGER, refunded_at TEXT);
      CREATE TABLE order_items(id INTEGER PRIMARY KEY, order_id INTEGER REFERENCES orders(id), product_id INTEGER, name_en TEXT, name_ar TEXT, size_en TEXT, size_ar TEXT, qty INTEGER, total INTEGER);
      INSERT INTO branches VALUES(1,'A','A',1); INSERT INTO users VALUES(1,'o','O','x','owner',NULL,1);
      INSERT INTO products VALUES(1,'P','P');
      INSERT INTO orders VALUES(7,'k',1,1,1,'2020-01-01','x',100,0,0,100,0,'cash','paid',NULL,NULL,NULL),(8,'r',1,2,1,'2020-01-01','x',50,0,0,50,0,'cash','refunded','cold',1,'2020-01-02T10:00:00Z');
      INSERT INTO order_items VALUES(1,7,1,'P','P','S','S',1,100),(2,8,1,'P','P','S','S',1,50);`);
    old.close();
    for (let i = 0; i < 2; i++) {
      const db = openDb(file);
      const { type, total } = db.prepare('SELECT * FROM orders WHERE id=7').get();
      assert.deepEqual([type, total], ['dine_in', 100]);
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM accounts').get().n, 1); // one safe, made once
      const back = db.prepare('SELECT r.day, r.amount, r.note, i.total FROM returns r JOIN return_items i ON i.return_id=r.id').all(); // the old refund is listed, once
      assert.deepEqual(back.map(r => ({ ...r })), [{ day: '2020-01-02', amount: 50, note: 'cold', total: 50 }]);
      db.prepare('SELECT * FROM ledger').all();
      for (const [table, column] of [['orders', 'shift_id'], ['orders', 'refund_shift_id'], ['expenses', 'shift_id']]) db.prepare(`SELECT ${column} FROM ${table}`).all();
      assert.equal(db.prepare("SELECT COUNT(*) AS n FROM orders WHERE kitchen<>'done'").get().n, 0); // old sales are not waiting to be made
      assert.match(db.prepare("SELECT sql FROM sqlite_master WHERE name='order_items'").get().sql, /REFERENCES orders\(id\)/);
      assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
      db.close();
    }
  } finally { rmSync(dir, { recursive: true }); }
});

test('search: filters agree with the reports, and costs come from the recipes', async t => {
  const s = await shop(); t.after(s.stop);
  const add = (l, k) => l.reduce((a, r) => a + (r[k] || 0), 0), find = (q = '', who = s.owner) => who(`search?from=${s.day}&to=${s.day}${q}`);
  await s.owner('settings', { ...s.boot.settings, tax_rate: 0, day_start_hour: 0, delivery_fees: '20' });
  const [p, p2] = s.boot.products, other = p2.sizes[0].id, line = (size_id, qty, toppings = []) => ({ size_id, sugar: 50, ice: 'less', qty, toppings });
  const first = await s.owner('orders', sale(s, { discount: 700, items: [line(s.size.id, 3, [1]), line(other, 1)] }));
  await s.owner('orders', sale(s, { branch_id: 2, payment: 'card', type: 'delivery', delivery_fee: 2000, items: [line(s.size.id, 1)] }));
  await s.cashier('orders', sale(s, { payment: 'wallet', items: [line(other, 2)] }));
  const gone = await s.cashier('orders', sale(s, { items: [line(s.size.id, 5)] }));
  await s.owner('orders/refund', { id: gone.id, note: 'x', restock: false });
  const whole = await report(s), every = await find();
  assert.deepEqual([every.totals.total, every.totals.orders, every.totals.qty], [whole.sales, whole.orders, 7]);
  for (const k of ['sold', 'branches', 'days', 'hours', 'payments']) assert.ok(Math.abs(add(every[k], 'net') - (whole.sales - 2000)) < 0.01, k);
  const item = await find('&product=' + p.id);
  assert.deepEqual([item.totals.qty, item.totals.orders, item.sold.every(x => x.product_id === p.id), item.invoices.length], [4, 2, true, 2]);
  assert.deepEqual(item.branches.map(x => [x.branch_id, x.qty]).sort(), [[1, 3], [2, 1]]);
  const qty = async q => (await find(q)).totals.qty;
  assert.deepEqual([await qty(`&product=${p.id},${p2.id}`), await qty('&topping=1'), await qty('&payment=wallet'), await qty('&type=delivery'), await qty('&branch=2'), await qty('&status=refunded'), await qty('&discounted=1'), await qty('&number=1&branch=1'), await qty(`&min=${first.total}&max=${first.total}`)], [7, 3, 2, 1, 1, 5, 4, 4, 4]);
  assert.equal(await qty('&cashier=' + (await s.cashier('bootstrap')).user.id), 2);
  s.app.db.exec("UPDATE orders SET at='2026-01-05T22:30:00.000Z' WHERE branch_id=2; UPDATE orders SET at='2026-01-05T12:30:00.000Z' WHERE branch_id=1"); // 00:30 and 14:30 in Cairo
  assert.deepEqual([await qty('&hour_from=22&hour_to=2'), await qty('&hour_from=14&hour_to=15'), await qty('&hour_from=15'), await qty('&hour_to=1')], [1, 6, 0, 1]);
  const wd = new Date(s.day).getUTCDay();
  assert.deepEqual([await qty('&weekday=' + wd), await qty('&weekday=' + (wd + 1) % 7)], [7, 0]);
  assert.equal((await find('&payment=x')).error, 'invalid_choice');
  assert.equal((await find('&product=1;2')).error, 'invalid_number');
  assert.deepEqual((await find('', s.manager)).branches.map(x => x.branch_id), [1]);
  assert.equal((await find('&branch=2', s.manager)).status, 403);
  assert.equal((await find('', s.cashier)).status, 403);

  const costs = async (q = '&branch=1') => (await s.owner(`reports?kind=costs&from=${s.day}&to=${s.day}${q}`)).data, one = d => d.items.find(x => x.id === s.size.id);
  assert.equal(one(await costs()).cost, null); // nothing bought yet
  await s.owner('purchases', { branch_id: 1, supplier_id: s.supplier_id, day: s.day, paid: 0, items: s.boot.ingredients.map(i => ({ ingredient_id: i.id, qty: 10000, cost: 50000 })) });
  const d = await costs(), x = one(d), avg = Object.fromEntries((await s.owner('stock?branch=1')).items.map(i => [i.id, i.avg_cost]));
  assert.equal(x.cost, Math.round(s.size.recipe.reduce((a, r) => a + r.qty * avg[r.ingredient_id], 0)));
  assert.deepEqual([x.cost > 0, x.qty, x.spent >= x.cost * 3 - 2, d.totals.net], [true, 3, true, (await s.owner(`report?from=${s.day}&to=${s.day}&branch=1`)).net]);
  assert.deepEqual(d.suppliers.map(y => [y.n, y.total]), [[1, 50000 * s.boot.ingredients.length]]);
});

test('assistant: reads as the person who asks, keeps the chat whole, and says why when it cannot', async t => {
  const http = await import('node:http'), seen = []; let next = [];
  const claude = http.createServer(async (q, r) => { let b = ''; for await (const x of q) b += x; seen.push({ key: q.headers['x-api-key'], ...JSON.parse(b) }); const [code, body] = next.shift(); r.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(body)); });
  await new Promise(r => claude.listen(0, '127.0.0.1', r)); t.after(() => { claude.closeAllConnections(); claude.close(); });
  const s = await shop({ aiKey: 'test-key', aiUrl: `http://127.0.0.1:${claude.address().port}` }); t.after(s.stop);
  await s.owner('orders', sale(s)); await s.owner('orders', sale(s, { branch_id: 2 }));
  const say = text => [200, { stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '', signature: 'z' }, { type: 'text', text }] }];
  const use = (...calls) => [200, { stop_reason: 'tool_use', content: [{ type: 'thinking', thinking: '', signature: 'y' }, ...calls.map(([name, input], i) => ({ type: 'tool_use', id: 't' + i, name, input }))] }];
  const P = { from: s.day, to: s.day }, results = () => seen.at(-1).messages.at(-1).content.map(x => (x.is_error ? 'error ' + x.content : JSON.parse(x.content)));
  const kinds = ['summary', 'branches', 'days', 'shifts', 'cashiers', 'costs', 'stock_movement'];

  next = [use(...kinds.map(kind => ['report', { kind, ...P }]), ['search_sales', { ...P, product_ids: [s.boot.products[0].id], list_invoices: true }], ['stock_now', {}], ['stock_now', { branch_id: 1 }]), say('تمام')];
  const a = await s.owner('assistant', { question: 'المبيعات؟' });
  assert.deepEqual([a.status, a.answer, seen.length, seen[0].key], [200, 'تمام', 2, 'test-key']);
  const all = results(), total = (await report(s)).sales / 100;
  assert.ok(all.every(x => typeof x !== 'string'), JSON.stringify(all.filter(x => typeof x === 'string')));
  assert.deepEqual([all[0].sales, all[1].reduce((v, x) => v + x.sales, 0), all[2].length, all[7].invoices, all[7].latest.length], [total, total, 2, 2, 2]);
  assert.ok(!seen[0].system.includes('test-key') && seen[0].system.includes(s.boot.products[0].name_en));

  next = [say('b')];
  const b = await s.owner('assistant', { id: a.id, question: 'and?' });
  assert.equal(b.id, a.id);
  assert.deepEqual(seen.at(-1).messages.slice(0, 3), seen[1].messages); // earlier turns go back exactly as they were
  assert.equal(seen.at(-1).system, seen[0].system);

  // A manager gets only their branch, whatever Claude asks for, and cannot join someone else's chat.
  next = [use(['report', { kind: 'branches', ...P }], ['search_sales', { ...P, branch_id: 2 }], ['stock_now', { branch_id: 2 }], ['report', { kind: 'users', ...P }], ['nope', {}]), say('c')];
  const c = await s.manager('assistant', { id: a.id, question: 'x' });
  assert.notEqual(c.id, a.id);
  assert.deepEqual([results()[0].length, ...results().slice(1)], [1, 'error forbidden', 'error forbidden', 'error invalid_choice', 'error unknown tool']);
  assert.equal((await s.manager('assistant', { question: 'x', branch_id: 2 })).status, 403);
  assert.equal((await s.cashier('assistant', { question: 'x' })).status, 403);
  assert.equal((await s.owner('assistant', { question: '' })).error, 'invalid_text');
  assert.equal((await s.cashier('bootstrap')).assistant, undefined);

  const was = console.error; console.error = () => { }; t.after(() => { console.error = was; });
  for (const [reply, code] of [[[[401, { error: { type: 'authentication_error' } }]], 'ai_key'], [[[402, {}]], 'ai_credit'], [[[529, {}], [529, {}]], 'ai_busy'], [[[400, {}]], 'ai_failed'], [[[200, { stop_reason: 'refusal', content: [] }]], 'ai_refused']]) { next = reply; assert.equal((await s.owner('assistant', { id: a.id, question: 'bad' })).error, code); }
  next = [[529, {}], say('d')];
  assert.equal((await s.owner('assistant', { id: a.id, question: 'again' })).answer, 'd');
  assert.ok(!JSON.stringify(seen.at(-1).messages).includes('bad')); // failed questions are not kept
  next = [[200, { stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '', signature: 'q' }, { type: 'text', text: 'one ' }, { type: 'tool_use', id: 'old', name: 'nope', input: {} }, { type: 'fallback' }, { type: 'text', text: 'two' }] }], say('e')];
  assert.equal((await s.owner('assistant', { id: a.id, question: 'f' })).answer, 'one two');
  await s.owner('assistant', { id: a.id, question: 'g' });
  assert.deepEqual(seen.at(-1).messages.at(-2).content.map(x => x.type), ['text', 'fallback', 'text']);

  const off = await shop(); t.after(off.stop);
  assert.deepEqual([(await off.owner('bootstrap')).assistant, (await off.owner('assistant', { question: 'x' })).error], [false, 'ai_off']);
});

test('item search understands English names typed in Arabic letters', async () => {
  const { soundsLike } = await import('../public/sounds.js');
  for (const [typed, name] of [['هوت شوكليت', 'Hot Chocolate'], ['هوت شوكلت', 'Hot Chocolate'], ['ماتشا', 'Matcha Latte'], ['مانجو كوكونت', 'Mango Coconut'], ['ستروبيري', 'Strawberry Popping Boba'], ['باشون فروت', 'Passion Fruit'], ['كراميل', 'Caramel Macchiato'], ['تارو', 'Hot Taro'], ['ايس كرك', 'Ice Karak Tea'], ['لاتيه', 'Spanish Latte'], ['بلوبيري', 'Blueberry']]) assert.ok(soundsLike(typed, name), typed + ' ' + name);
  for (const [typed, name] of [['هوت شوكليت', 'Hot Taro'], ['تي', 'Hot Taro'], ['مانجو', 'Milk Tea'], ['hot', 'Hot Taro'], ['ا', 'Hot Taro']]) assert.ok(!soundsLike(typed, name), typed + ' ' + name);
});
