// Runs the system with made-up data in data/demo.db, recreated each time. Local use only.
import { rmSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { createApp } from './server.js';

const file = new URL('./data/demo.db', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1');
for (const x of ['', '-wal', '-shm']) rmSync(file + x, { force: true });
const app = createApp({ file }), port = Number(process.env.PORT || 3000), base = `http://127.0.0.1:${port}/api/`;
await new Promise(r => app.server.listen(port, '127.0.0.1', r));
let cookie = '';
const call = async (path, body) => {
  const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
  if (r.headers.get('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0];
  const out = await r.json(); if (!r.ok) throw new Error(`${path}: ${out.error}`); return out;
};
const password = process.env.DEMO_PASSWORD || randomBytes(6).toString('hex');
await call('setup', { code: app.setupCode, name: 'Demo owner', username: 'owner', password, branch_en: 'Downtown', branch_ar: 'وسط البلد', sample: true });
await call('branches', { name_en: 'Mall', name_ar: 'المول' });
for (const [name, username, role, branch_id] of [['Demo manager', 'manager', 'manager', 1], ['Demo cashier', 'cashier', 'cashier', 1]]) await call('users', { name, username, role, branch_id, password });
const { id: supplier_id } = await call('suppliers', { name: 'Example Supplies', phone: '' });
const { products, today } = await (await fetch(base + 'bootstrap', { headers: { cookie } })).json();
const ago = d => new Date(Date.parse(today) - d * 864e5).toISOString().slice(0, 10);
const costs = [40, 45, 4, 6, 60, 150, 12, 14, 8, 15, 12, 150, 180, 40]; // piastres per unit
for (const branch_id of [1, 2]) {
  const items = costs.map((c, i) => { const qty = [6000, 6000, 260000, 40000, 9000, 1500, 25000, 18000, 70000, 28000, 11000, 900, 700, 1500][i]; return { ingredient_id: i + 1, qty, cost: c * qty }; });
  const total = items.reduce((a, i) => a + i.cost, 0);
  await call('purchases', { branch_id, supplier_id, day: ago(29), invoice_no: 'DEMO-' + branch_id, items, paid: branch_id === 1 ? total : Math.round(total / 2) });
  for (const [category, amount] of [['rent', 900000], ['salaries', 1400000], ['utilities', 180000]]) await call('expenses', { branch_id, category, amount, day: ago(3), note: '' });
}
let seed = 7; const rnd = k => (seed = (seed * 48271) % 2147483647) % k;
let id = 0;
for (let d = 29; d >= 0; d--) for (const branch_id of [1, 2]) {
  const { id: shift } = await call('shift/open', { branch_id, opening: 50000 });
  const count = 9 + rnd(6) + (new Date(ago(d)).getUTCDay() >= 4 ? 7 : 0) - (branch_id === 2 ? 4 : 0);
  for (let k = 1; k <= count; k++) {
    const o = await call('orders', { client_id: 'demo' + ++id, branch_id, payment: ['cash', 'cash', 'card', 'wallet'][rnd(4)], items: Array.from({ length: 1 + rnd(3) }, () => ({ size_id: products[Math.min(rnd(7), rnd(7))].sizes[rnd(2)].id, sugar: 50, ice: 'normal', qty: 1, toppings: rnd(3) ? [] : [1 + rnd(3)] })) });
    if (d) { // move the sale into the past
      app.db.prepare('UPDATE orders SET day=?, number=?, at=? WHERE id=?').run(ago(d), k, `${ago(d)}T${String(10 + rnd(10)).padStart(2, '0')}:${String(rnd(60)).padStart(2, '0')}:00.000Z`, o.id);
      app.db.prepare("UPDATE stock_moves SET day=? WHERE kind='sale' AND ref=?").run(ago(d), o.id);
    }
  }
  if (d) {
    const cash = app.db.prepare("SELECT COALESCE(SUM(total),0) AS v FROM orders WHERE shift_id=? AND payment='cash'").get(shift).v;
    await call('shift/close', { id: shift, counted: 50000 + cash - (rnd(4) ? 0 : 500), left: 50000 });
    app.db.prepare('UPDATE shifts SET day=?, opened_at=?, closed_at=? WHERE id=?').run(ago(d), `${ago(d)}T08:00:00.000Z`, `${ago(d)}T21:30:00.000Z`, shift);
  }
}
await call('stock/adjust', { branch_id: 1, ingredient_id: 9, kind: 'waste', qty: 800, note: 'Demo' });
console.log(`Demo with made-up data: http://127.0.0.1:${port}\nUsers: owner, manager, cashier\nPassword for all three: ${password}`);
