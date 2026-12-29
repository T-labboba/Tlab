import http from 'node:http';
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { pipeline } from 'node:stream/promises';
import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { extname, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, loadSampleMenu, DEFAULTS } from './db.js';
import { couponCut } from './public/offers.js';
import { createAssistant } from './assistant.js';
import { parseCopy, loadCopy, parseSheet, loadSheet } from './import.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const SESSION_MS = 12 * 3600e3;
const KITCHEN_MS = 12 * 3600e3; // an order nobody marked as ready leaves the kitchen screen after this
const ALL = ['owner', 'manager', 'cashier'], MANAGE = ['owner', 'manager'], OWNER = ['owner'];

class ApiError extends Error { constructor(status, code) { super(code); this.status = status; } }
const fail = (code, status = 400) => { throw new ApiError(status, code); };

// ---- input checks ----
// Only real pictures are kept, and they are always sent back as the type their first bytes say.
const imageType = d => (d.length > 100 && d.length <= 150_000 ? d.subarray(0, 3).equals(Buffer.from([255, 216, 255])) ? 'image/jpeg' : d.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) ? 'image/png' : d.toString('latin1', 0, 4) === 'RIFF' && d.toString('latin1', 8, 12) === 'WEBP' ? 'image/webp' : null : null);
const text = (v, max = 100, required = true) => {
  const s = typeof v === 'string' ? v.trim() : '';
  if ((required && !s) || s.length > max) fail('invalid_text');
  return s;
};
const int = (v, min = 0, max = 1e10) => (Number.isSafeInteger(v) && v >= min && v <= max ? v : fail('invalid_number'));
const real = (v, min = 0, max = 1e9) => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : fail('invalid_number'));
const oneOf = (v, list) => (list.includes(v) ? v : fail('invalid_choice'));
const list = (v, min = 1, max = 200) => (Array.isArray(v) && v.length >= min && v.length <= max ? v : fail('invalid_list'));
// Phones are kept as local digits, so 0100…, +20 100… and Arabic numerals find the same customer.
const digits = v => String(v).replace(/[٠-٩]/g, x => '٠١٢٣٤٥٦٧٨٩'.indexOf(x)).replace(/\D/g, '').replace(/^(00)?20(?=1\d{9}$)/, '0');
const flag = v => (v === false || v === 0 ? 0 : 1);
const date = v => (typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) && !isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v) ? v : fail('invalid_date'));

const hash = pw => { const s = randomBytes(16); return s.toString('hex') + ':' + scryptSync(pw, s, 32).toString('hex'); };
const DUMMY = hash(randomBytes(8).toString('hex'));
const verify = (pw, stored) => {
  const [s, h] = stored.split(':');
  return timingSafeEqual(scryptSync(pw, Buffer.from(s, 'hex'), 32), Buffer.from(h, 'hex'));
};
const password = v => (typeof v === 'string' && v.length >= 8 && v.length <= 200 && /\D/.test(v) ? v : fail('weak_password'));
const digest = t => createHash('sha256').update(t).digest('hex');

export function createApp({ file = ':memory:', secure = false, setupCode = randomBytes(4).toString('hex'), aiKey, aiUrl } = {}) {
  const db = openDb(file);
  let hourOf; // the shop's clock hour of a sale, set by each search
  db.function('local_hour', slot => hourOf(slot));
  const all = (q, ...a) => db.prepare(q).all(...a);
  const get = (q, ...a) => db.prepare(q).get(...a);
  const run = (q, ...a) => db.prepare(q).run(...a);
  const insert = (q, ...a) => Number(run(q, ...a).lastInsertRowid);
  const exists = (table, id) => get(`SELECT * FROM ${table} WHERE id=?`, int(id, 1)) || fail('not_found', 404);
  const settings = () => Object.fromEntries(all('SELECT * FROM settings').map(r => [r.key, r.value]));
  const needsSetup = () => !get('SELECT 1 FROM users LIMIT 1');
  const attempts = new Map();

  // The trading day follows the shop's time zone; late-night sales can count to the previous day.
  const today = () => {
    const s = settings();
    return new Intl.DateTimeFormat('en-CA', { timeZone: s.timezone, year: 'numeric', month: '2-digit', day: '2-digit' })
      .format(new Date(Date.now() - Number(s.day_start_hour) * 3600e3));
  };
  const pastDay = v => { const d = date(v); return d <= today() ? d : fail('future_date'); };

  // ---- stock ----
  const stockOf = (b, i) => get('SELECT qty,avg_cost FROM stock WHERE branch_id=? AND ingredient_id=?', b, i) || { qty: 0, avg_cost: 0 };
  // Apply a movement worth `value` (signed). Incoming goods with their own cost update the weighted average.
  function move(c, branch, ingredient, kind, qty, { value, ref = null, note = '', day = today() } = {}) {
    const s = stockOf(branch, ingredient);
    const q = Math.round((s.qty + qty) * 1000) / 1000;
    let avg = s.avg_cost;
    if (value === undefined) value = qty * avg;
    else if (qty > 0) avg = s.qty > 0 ? (s.qty * avg + value) / (s.qty + qty) : value / qty;
    else if (q > 0) avg = Math.max(0, (s.qty * avg + value) / q);
    run('INSERT INTO stock VALUES(?,?,?,?) ON CONFLICT DO UPDATE SET qty=excluded.qty, avg_cost=excluded.avg_cost', branch, ingredient, q, avg);
    run('INSERT INTO stock_moves(branch_id,ingredient_id,kind,qty,value,ref,note,user_id,day,at) VALUES(?,?,?,?,?,?,?,?,?,?)',
      branch, ingredient, kind, qty, value, ref, note, c.user.id, day, new Date().toISOString());
    return value;
  }

  // A cancelled batch has every movement twice, once each way.
  const cancelled = moves => { const net = new Map(); for (const m of moves) net.set(m.ingredient_id, (net.get(m.ingredient_id) || 0) + m.qty); return [...net.values()].every(q => Math.abs(q) < 0.001); };

  // ---- branch access: everyone except the owner is locked to their own branch ----
  const branchFor = (c, id) => {
    if (c.user.role !== 'owner') return id == null || id === c.user.branch_id ? c.user.branch_id : fail('forbidden', 403);
    return exists('branches', id).id;
  };
  const activeBranch = (c, id) => { const b = branchFor(c, id); return exists('branches', b).active ? b : fail('branch_inactive'); };
  const branchFilter = c => {
    const q = c.query.get('branch');
    if (c.user.role === 'owner' && !q) return { sql: '1=1', args: [] };
    return { sql: 'branch_id=?', args: [branchFor(c, q ? Number(q) : null)] };
  };
  const daysAgo = k => new Date(Date.parse(today()) - k * 864e5).toISOString().slice(0, 10);
  const owned = (c, table, id) => { const r = exists(table, id); branchFor(c, r.branch_id); return r; };
  const range = c => {
    const from = date(c.query.get('from')), to = date(c.query.get('to'));
    return from <= to ? [from, to] : fail('invalid_date');
  };

  const orderDetail = o => ({
    ...o, items: all('SELECT * FROM order_items WHERE order_id=?', o.id).map(i => ({ ...i, toppings: JSON.parse(i.toppings) })),
    ...get('SELECT u.name AS cashier, b.name_en AS branch_en, b.name_ar AS branch_ar FROM users u, branches b WHERE u.id=? AND b.id=?', o.user_id, o.branch_id),
    app: o.app_id ? get('SELECT name FROM apps WHERE id=?', o.app_id).name : null,
    customer: o.customer_id ? get('SELECT name,phone,address FROM customers WHERE id=?', o.customer_id) : null, coupon: o.coupon_id ? get('SELECT code FROM coupons WHERE id=?', o.coupon_id).code : null,
    returned: all('SELECT i.* FROM return_items i JOIN returns r ON r.id=i.return_id WHERE r.order_id=? AND r.whole=0', o.id)
  });

  // ---- the open day (shift) of a branch and its cash drawer ----
  const openShift = branch => get('SELECT * FROM shifts WHERE branch_id=? AND closed_at IS NULL', branch);
  const needShift = branch => openShift(branch) || fail('shift_closed', 409);
  // Everything that passed through the shift. A refund leaves the drawer of the shift that paid it back.
  function shiftTotals(s) {
    const by = (sql, ...a) => Object.fromEntries(all(sql, ...a).map(r => [r.k, r.v]));
    const paid = by('SELECT payment AS k, SUM(total+(SELECT COALESCE(SUM(amount),0) FROM returns WHERE order_id=orders.id AND whole=0)) AS v FROM orders WHERE shift_id=? GROUP BY payment', s.id), back = by('SELECT o.payment AS k, SUM(r.amount) AS v FROM returns r JOIN orders o ON o.id=r.order_id WHERE r.shift_id=? GROUP BY o.payment', s.id);
    const { orders, discounts } = get('SELECT COUNT(*) AS orders, COALESCE(SUM(discount),0) AS discounts FROM orders WHERE shift_id=?', s.id);
    const { cash_in, cash_out } = get('SELECT COALESCE(SUM(amount) FILTER(WHERE amount>0),0) AS cash_in, COALESCE(-SUM(amount) FILTER(WHERE amount<0),0) AS cash_out FROM drawer_moves WHERE shift_id=?', s.id);
    const expenses = get('SELECT COALESCE(SUM(amount),0) AS v FROM expenses WHERE shift_id=? AND voided=0', s.id).v, suppliers = get('SELECT COALESCE(SUM(p.amount),0) AS v FROM payments p JOIN purchases u ON u.id=p.purchase_id WHERE p.shift_id=? AND u.voided=0', s.id).v, customers = get('SELECT COALESCE(SUM(amount),0) AS v FROM customer_payments WHERE shift_id=? AND voided=0', s.id).v, sum = o => Object.values(o).reduce((a, v) => a + v, 0);
    return { orders, discounts, paid, sales: sum(paid), refunds: sum(back), cash_refunds: back.cash || 0, cash_in, cash_out, expenses, suppliers, customers, expected: s.opening + (paid.cash || 0) - (back.cash || 0) + cash_in - cash_out - expenses - suppliers + customers };
  }
  // Cancelling something paid from the drawer of a closed shift changes what that drawer should have held.
  function restate(shift) {
    const s = shift && get('SELECT * FROM shifts WHERE id=? AND closed_at IS NOT NULL', shift);
    if (s) { const x = shiftTotals(s); run('UPDATE shifts SET expected=?, totals=? WHERE id=?', x.expected, JSON.stringify(x), s.id); }
  }

  // Returns ingredients to stock and gives their value. A whole invoice uses exactly what the sale took; a part uses the recipe, never more than the sale took.
  function giveBack(c, o, take, whole) {
    const took = new Map(all("SELECT ingredient_id, -SUM(qty) AS qty, -SUM(value) AS value FROM stock_moves WHERE kind IN ('sale','return') AND ref=? GROUP BY ingredient_id", o.id).map(m => [m.ingredient_id, m])), back = new Map();
    const fresh = whole && !get('SELECT 1 FROM returns WHERE order_id=?', o.id), use = (i, q) => back.set(i, (back.get(i) || 0) + q);
    let value = 0;
    if (fresh) for (const m of took.values()) use(m.ingredient_id, m.qty);
    else for (const i of take) {
      const recipe = all('SELECT * FROM recipes WHERE size_id=?', i.size_id);
      for (const r of recipe) use(r.ingredient_id, r.qty * i.back);
      if (!recipe.length) value += (get('SELECT std_cost FROM sizes WHERE id=?', i.size_id).std_cost ?? 0) * i.back;
      for (const x of JSON.parse(i.toppings)) { const p = get('SELECT * FROM toppings WHERE id=?', x.id); if (p.ingredient_id) use(p.ingredient_id, p.qty * i.back); else value += (p.std_cost ?? 0) * i.back; }
    }
    for (const [id, q] of back) {
      const m = took.get(id), qty = Math.min(q, m?.qty ?? 0);
      if (qty > 0.0005) { const v = m.value * qty / m.qty; move(c, o.branch_id, id, 'return', qty, { value: v, ref: o.id }); value += v; }
    }
    return fresh ? o.cogs : value;
  }

  // ---- customers and coupons ----
  const owes = x => x.opening + get("SELECT COALESCE(SUM(total),0) AS v FROM orders WHERE customer_id=? AND payment='credit' AND status='paid'", x.id).v - get('SELECT COALESCE(SUM(amount),0) AS v FROM customer_payments WHERE customer_id=? AND voided=0', x.id).v;
  const forTill = x => ({ id: x.id, name: x.name, phone: x.phone, address: x.address, credit_left: x.credit_limit ? Math.max(0, x.credit_limit - owes(x)) : 0 });
  function couponFor(code) {
    const x = get('SELECT * FROM coupons WHERE code=?', text(code, 30).toUpperCase()), day = today();
    if (!x || !x.active) fail('coupon_unknown');
    if ((x.from_day && day < x.from_day) || (x.to_day && day > x.to_day)) fail('coupon_expired');
    if (x.max_uses && get("SELECT COUNT(*) AS n FROM orders WHERE coupon_id=? AND status='paid'", x.id).n >= x.max_uses) fail('coupon_used');
    return x;
  }

  // Only the sending side sees what it has on hand.
  const requestDetail = (c, r) => ({
    ...r, items: all('SELECT x.*, i.name_en, i.name_ar, i.unit FROM stock_request_items x JOIN ingredients i ON i.id=x.ingredient_id WHERE request_id=?', r.id)
      .map(i => ({ ...i, ...(r.status === 'new' && (c.user.role === 'owner' || c.user.branch_id === r.from_id) && { here: stockOf(r.from_id, i.ingredient_id).qty }) }))
  });

  // An order is received once everything on it has arrived, so cancelling a purchase opens it again.
  function orderState(o) {
    const items = all(`SELECT oi.*, i.name_en, i.name_ar, i.unit, COALESCE((SELECT avg_cost FROM stock WHERE branch_id=? AND ingredient_id=i.id),0) AS price,
      (SELECT COALESCE(SUM(pi.qty),0) FROM purchase_items pi JOIN purchases p ON p.id=pi.purchase_id WHERE p.order_id=oi.order_id AND p.voided=0 AND pi.ingredient_id=oi.ingredient_id) AS received
      FROM purchase_order_items oi JOIN ingredients i ON i.id=oi.ingredient_id WHERE oi.order_id=?`, o.branch_id, o.id).map(i => ({ ...i, left: Math.max(0, Math.round((i.qty - i.received) * 1000) / 1000) }));
    return { ...o, items, estimate: Math.round(items.reduce((a, i) => a + i.qty * i.price, 0)), status: o.status === 'ordered' && items.every(i => !i.left) ? 'received' : o.status };
  }

  // ---- safes and bank accounts ----
  const safeOf = branch => get('SELECT id FROM accounts WHERE branch_id=?', branch).id;
  const accountFor = (c, id) => { const a = exists('accounts', id); return c.user.role === 'owner' || a.branch_id === c.user.branch_id ? a : fail('forbidden', 403); };
  const usable = a => (a.active ? a : fail('account_inactive'));
  const balanceOf = id => get('SELECT COALESCE(SUM(amount),0) AS v FROM ledger WHERE account_id=? AND off=0', id).v;
  // Where a payment came from: the open drawer, a safe or bank account, or neither when it was paid before balances were kept.
  function paidFrom(c, b, branch, day) {
    if (b.from_drawer === true && branch) return { shift: needShift(branch).id, account: null };
    if (b.account_id == null) return { shift: null, account: null };
    const a = usable(accountFor(c, b.account_id));
    if (day < (get("SELECT MAX(day) AS v FROM money_moves WHERE account_id=? AND kind IN ('opening','count') AND voided=0", a.id).v ?? '')) fail('before_count');
    return { shift: null, account: a.id };
  }
  function moneyMove(c, account, kind, amount, note, peer = null) {
    return insert('INSERT INTO money_moves(account_id,kind,amount,peer_id,note,user_id,day,at) VALUES(?,?,?,?,?,?,?,?)', account, kind, amount, peer, note, c.user.id, today(), new Date().toISOString());
  }
  // Paid by card, wallet or in an app, but not yet in the bank. Apps keep their commission on every order, however it was paid.
  const awaiting = () => [['card', null], ['wallet', null], ...all('SELECT id FROM apps').map(a => ['app', a.id])].map(([method, app]) => ({
    method, app_id: app, name: app && get('SELECT name FROM apps WHERE id=?', app).name,
    due: (app ? get("SELECT COALESCE(SUM(CASE WHEN payment='app' THEN total ELSE 0 END-app_fee),0) AS v FROM orders WHERE app_id=? AND status='paid'", app) : get("SELECT COALESCE(SUM(total),0) AS v FROM orders WHERE payment=? AND status='paid'", method)).v
      - get('SELECT COALESCE(SUM(amount+fee),0) AS v FROM settlements WHERE method=? AND app_id IS ? AND voided=0', method, app).v
  }));
  const shiftDetail = ({ totals, ...s }) => ({
    ...s, ...(s.closed_at ? JSON.parse(totals) : shiftTotals(s)),
    ...get('SELECT o.name AS opened_name, (SELECT name FROM users WHERE id=?) AS closed_name, b.name_en AS branch_en, b.name_ar AS branch_ar FROM users o, branches b WHERE o.id=? AND b.id=?', s.closed_by, s.opened_by, s.branch_id)
  });
  const lastLeft = branch => get('SELECT left_in FROM shifts WHERE branch_id=? AND closed_at IS NOT NULL ORDER BY id DESC LIMIT 1', branch)?.left_in ?? null;

  // Profit of one branch or of the whole shop; `w` limits any table that has a branch and a day.
  function profit(w, a, whole) {
    const t = get(`SELECT COALESCE(SUM(total) FILTER(WHERE status='paid'),0) AS sales, COALESCE(SUM(tax) FILTER(WHERE status='paid'),0) AS tax,
      COALESCE(SUM(discount) FILTER(WHERE status='paid'),0) AS discounts, COUNT(*) FILTER(WHERE status='paid') AS orders,
      COALESCE(SUM(total) FILTER(WHERE status='refunded'),0) AS refunds, COALESCE(SUM(cogs),0) AS cogs,
      COALESCE(SUM(app_fee) FILTER(WHERE status='paid'),0) AS app_fees, COALESCE(SUM(uncosted) FILTER(WHERE status='paid'),0) AS uncosted FROM orders WHERE ${w}`, ...a);
    t.refunds += get(`SELECT COALESCE(SUM(amount),0) AS v FROM returns WHERE whole=0 AND order_id IN (SELECT id FROM orders WHERE ${w})`, ...a).v;
    const expenses = all(`SELECT category, SUM(amount) AS total FROM expenses WHERE ${w} AND voided=0 GROUP BY category ORDER BY total DESC`, ...a);
    const losses = Math.round(-get(`SELECT COALESCE(SUM(value),0) AS v FROM stock_moves WHERE ${w} AND kind IN ('waste','count')`, ...a).v);
    const prep = Math.round(-get(`SELECT COALESCE(SUM(value),0) AS v FROM stock_moves WHERE ${w} AND kind='prep'`, ...a).v);
    const cash_diff = get(`SELECT COALESCE(SUM(counted-expected),0) AS v FROM shifts WHERE ${w} AND closed_at IS NOT NULL`, ...a).v
      + get(`SELECT COALESCE(SUM(amount),0) AS v FROM money_moves JOIN accounts ON accounts.id=account_id WHERE ${w} AND money_moves.kind='count' AND voided=0`, ...a).v;
    // Card machine and transfer fees belong to the whole shop, so they show only when no branch is chosen.
    const bank_fees = !whole ? 0 : get(`SELECT COALESCE(SUM(fee),0) AS v FROM settlements WHERE ${w} AND voided=0`, ...a).v;
    const net = t.sales - t.tax, spent = expenses.reduce((s, e) => s + e.total, 0);
    return { ...t, net, prep, losses, cash_diff, bank_fees, expenses, expenses_total: spent, gross_profit: net - t.cogs - prep, profit: net - t.cogs - prep - t.app_fees - losses - spent - bank_fees + cash_diff };
  }

  const hideCosts = o => { delete o.cogs; delete o.app_fee; delete o.uncosted; return o; };

  // Save a simple row: updates when an id is given, otherwise inserts.
  function save(table, id, row) {
    const k = Object.keys(row), v = Object.values(row);
    if (id == null) return { id: insert(`INSERT INTO ${table}(${k}) VALUES(${k.map(() => '?')})`, ...v) };
    exists(table, id);
    run(`UPDATE ${table} SET ${k.map(x => x + '=?')} WHERE id=?`, ...v, id);
    return { id };
  }
  const names = b => ({ name_en: text(b.name_en), name_ar: text(b.name_ar) });

  function login(c, user) {
    const token = randomBytes(32).toString('base64url');
    run('DELETE FROM sessions WHERE expires<?', Date.now());
    run('INSERT INTO sessions VALUES(?,?,?)', digest(token), user.id, Date.now() + SESSION_MS);
    c.cookie = `sid=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}${secure ? '; Secure' : ''}`;
    return { ok: true };
  }

  const routes = {
    'GET /api/status': [null, () => ({ setup: needsSetup(), shop_name: settings().shop_name })],
    'POST /api/setup': [null, (c, b) => {
      if (!needsSetup()) fail('already_set_up', 403);
      checkCode(c, b.code);
      let copy = null;
      if (b.copy) try { copy = parseCopy(b.copy); } catch { fail('import_unreadable'); }
      if (!copy) insert('INSERT INTO branches(name_en,name_ar) VALUES(?,?)', text(b.branch_en), text(b.branch_ar));
      const id = insert("INSERT INTO users(username,name,pass,role) VALUES(?,?,?,'owner')", text(b.username, 40), text(b.name), hash(password(b.password)));
      if (copy) {
        run("UPDATE settings SET value='3' WHERE key='day_start_hour'"); // the shop closes after midnight
        return { ...login(c, { id }), imported: loadCopy(db, copy, id, today()) };
      }
      if (b.sample) loadSampleMenu(db);
      return login(c, { id });
    }],
    'POST /api/login': [null, (c, b) => {
      const key = throttle(c, String(b.username).toLowerCase().slice(0, 40));
      const u = get('SELECT * FROM users WHERE username=? AND active=1', String(b.username ?? '').trim());
      const ok = verify(String(b.password ?? '').slice(0, 200), u?.pass || DUMMY);
      if (!u || !ok) fail('wrong_login', 401);
      attempts.delete(key);
      return login(c, u);
    }],
    'POST /api/logout': [ALL, c => { run('DELETE FROM sessions WHERE token=?', c.token); c.cookie = 'sid=; HttpOnly; Path=/; Max-Age=0'; return { ok: true }; }],
    'POST /api/password': [ALL, (c, b) => {
      throttle(c, 'pw' + c.user.id);
      if (!verify(String(b.current ?? '').slice(0, 200), get('SELECT pass FROM users WHERE id=?', c.user.id).pass)) fail('wrong_login');
      run('UPDATE users SET pass=? WHERE id=?', hash(password(b.password)), c.user.id);
      run('DELETE FROM sessions WHERE user_id=? AND token<>?', c.user.id, c.token);
      return { ok: true };
    }],
    'GET /api/backup': [OWNER, () => backup()],
    'GET /api/bootstrap': [ALL, c => {
      const staff = c.user.role !== 'cashier';
      const recipes = staff ? Map.groupBy(all('SELECT * FROM recipes'), r => r.size_id) : new Map();
      const sizes = Map.groupBy(all('SELECT * FROM sizes WHERE active=1 ORDER BY price'), s => s.product_id);
      return {
        user: c.user, today: today(), settings: settings(),
        branches: all('SELECT * FROM branches').filter(b => c.user.role === 'owner' || b.id === c.user.branch_id),
        places: all('SELECT id,name_en,name_ar,active,warehouse FROM branches'), // stock can be asked of any of them
        categories: all('SELECT * FROM categories'),
        products: all('SELECT p.*, (SELECT version FROM product_images WHERE product_id=p.id) AS image FROM products p').map(p => ({ ...p, sizes: (sizes.get(p.id) || []).map(({ std_cost, ...s }) => ({ ...s, ...(staff && { std_cost }), recipe: recipes.get(s.id) || [] })) })),
        toppings: all('SELECT * FROM toppings').map(({ std_cost, ...x }) => (staff ? { ...x, std_cost } : x)),
        ingredients: staff ? all('SELECT * FROM ingredients') : all('SELECT id,name_en,name_ar,unit FROM ingredients WHERE id IN (SELECT makes_id FROM sizes)'), // a cashier records what batches make
        suppliers: staff ? all('SELECT id,name,phone,active FROM suppliers') : [],
        ...(staff && { assistant: Boolean(aiKey) }),
        apps: all(`SELECT ${staff ? '*' : 'id,name,active'} FROM apps`),
        accounts: staff ? all('SELECT * FROM accounts').filter(a => c.user.role === 'owner' || a.branch_id === c.user.branch_id || (a.branch_id === null && a.active)) : []
      };
    }],

    // ---- cashier ----
    'POST /api/orders': [ALL, (c, b) => {
      const branch = activeBranch(c, b.branch_id), key = text(b.client_id, 60);
      const dup = get('SELECT * FROM orders WHERE client_id=?', key);
      if (dup) { branchFor(c, dup.branch_id); return c.user.role === 'cashier' ? hideCosts(orderDetail(dup)) : orderDetail(dup); } // a retry must never charge twice
      const shift = needShift(branch);
      const type = oneOf(b.type ?? 'dine_in', ['dine_in', 'takeaway', 'delivery']), app = b.app_id ? exists('apps', b.app_id) : null;
      if (app && (type !== 'delivery' || !app.active)) fail('invalid_choice');
      const payment = oneOf(b.payment, app ? ['app', 'cash', 'card', 'wallet'] : ['cash', 'card', 'wallet', 'credit']);
      const customer = b.customer_id != null ? exists('customers', b.customer_id) : null, coupon = b.coupon ? couponFor(b.coupon) : null, priced = [];
      if ((payment === 'credit' && !customer) || customer?.active === 0) fail('need_customer');
      const fees = settings().delivery_fees.split(',').filter(Boolean).map(x => Math.round(x * 100));
      const fee = b.delivery_fee ? oneOf(b.delivery_fee, type === 'delivery' ? fees : []) : 0;
      let subtotal = 0, standard = 0, uncosted = 0;
      // Without a recipe, use the fixed cost entered for the item. Sales with neither are reported as having no cost.
      const fixed = (x, qty) => { if (x.std_cost == null) uncosted += x.price * qty; else standard += x.std_cost * qty; };
      const used = new Map(), use = (i, q) => used.set(i, (used.get(i) || 0) + q);
      const lines = list(b.items, 1, 100).map(it => {
        const s = exists('sizes', it.size_id), p = exists('products', s.product_id), qty = int(it.qty, 1, 100);
        if (!s.active || !p.active || p.options === 'prep') fail('item_unavailable');
        const tops = [...new Set(list(it.toppings ?? [], 0, 20))].map(id => {
          const t = exists('toppings', id);
          if (!t.active) fail('item_unavailable');
          if (t.ingredient_id) use(t.ingredient_id, t.qty * qty); else fixed(t, qty);
          return { id: t.id, name_en: t.name_en, name_ar: t.name_ar, price: t.price };
        });
        const recipe = all('SELECT * FROM recipes WHERE size_id=?', s.id);
        if (!recipe.length) fixed(s, qty);
        for (const r of recipe) use(r.ingredient_id, r.qty * qty);
        const unit = s.price + tops.reduce((a, t) => a + t.price, 0);
        subtotal += unit * qty; priced.push({ category_id: p.category_id, price: s.price, unit, qty });
        return [p.id, s.id, p.name_en, p.name_ar, s.name_en, s.name_ar, oneOf(it.sugar, [0, 25, 50, 75, 100]), oneOf(it.ice, ['none', 'less', 'normal']), JSON.stringify(tops), qty, unit, unit * qty];
      });
      const typed = int(b.discount ?? 0, 0, subtotal), discount = coupon ? couponCut(coupon, priced) : typed;
      if (coupon && !discount) fail(subtotal < coupon.min_total ? 'coupon_min' : 'coupon_no_items');
      if (typed && c.user.role === 'cashier') fail('forbidden', 403);
      const total = subtotal - discount + fee, rate = Number(settings().tax_rate);
      if (b.expected_total !== undefined && b.expected_total !== total) fail('price_changed', 409);
      if (payment === 'credit' && total > forTill(customer).credit_left) fail('credit_limit');
      const day = today(), number = get('SELECT COALESCE(MAX(number),0)+1 AS n FROM orders WHERE branch_id=? AND day=?', branch, day).n;
      const id = insert('INSERT INTO orders(client_id,branch_id,number,user_id,day,at,subtotal,discount,tax,total,cogs,payment,type,app_id,app_fee,delivery_fee,uncosted,shift_id,customer_id,coupon_id,kitchen) VALUES(?,?,?,?,?,?,?,?,?,?,0,?,?,?,?,?,?,?,?,?,\'new\')',
        key, branch, number, c.user.id, day, new Date().toISOString(), subtotal, discount, Math.round(total * rate / (100 + rate)), total, payment,
        type, app?.id ?? null, app ? Math.min(total, Math.round((total - fee) * app.percent / 100) + app.fixed) : 0, fee, uncosted, shift.id, customer?.id ?? null, coupon?.id ?? null);
      for (const l of lines) run('INSERT INTO order_items(order_id,product_id,size_id,name_en,name_ar,size_en,size_ar,sugar,ice,toppings,qty,unit_price,total) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)', id, ...l);
      let cost = standard;
      for (const [i, q] of used) cost -= move(c, branch, i, 'sale', -q, { ref: id, day });
      run('UPDATE orders SET cogs=? WHERE id=?', Math.round(cost), id);
      const out = orderDetail(get('SELECT * FROM orders WHERE id=?', id));
      return c.user.role === 'cashier' ? hideCosts(out) : out;
    }],
    'GET /api/orders': [ALL, c => {
      const f = branchFilter(c), day = date(c.query.get('day'));
      return all(`SELECT * FROM orders WHERE ${f.sql} AND day=? ORDER BY id DESC`, ...f.args, day).map(orderDetail).map(o => {
        if (c.user.role === 'cashier') hideCosts(o);
        return o;
      });
    }],
    // All of an invoice, or some of its drinks. A part shrinks the invoice, so every report follows; `returns` keeps what came back.
    'POST /api/orders/refund': [MANAGE, (c, b) => {
      const o = owned(c, 'orders', b.id), items = all('SELECT * FROM order_items WHERE order_id=?', o.id), note = text(b.note, 200), restock = b.restock === true;
      if (o.status !== 'paid') fail('already_refunded');
      const asked = b.items == null ? null : new Map(list(b.items).map(x => [x.id, x.qty]));
      if (asked && [...asked.keys()].some(id => !items.some(i => i.id === id))) fail('not_found', 404);
      const take = items.map(i => ({ ...i, back: asked ? int(asked.get(i.id) ?? 0, 0, i.qty) : i.qty })).filter(i => i.back);
      if (!take.length) fail('invalid_list');
      const whole = take.reduce((a, i) => a + i.back, 0) === items.reduce((a, i) => a + i.qty, 0), gross = take.reduce((a, i) => a + i.unit_price * i.back, 0), net = o.subtotal ? (o.subtotal - o.discount) / o.subtotal : 0;
      const amount = whole ? o.total : Math.round(gross * net), shift = o.payment === 'cash' ? needShift(o.branch_id) : openShift(o.branch_id);
      // Unmade drinks return their ingredients; made drinks stay as a cost.
      const cogs = restock ? Math.max(0, Math.round(o.cogs - giveBack(c, o, take, whole))) : o.cogs, now = new Date().toISOString();
      const id = insert('INSERT INTO returns(order_id,shift_id,day,at,amount,whole,restock,note,user_id) VALUES(?,?,?,?,?,?,?,?,?)', o.id, shift?.id ?? null, today(), now, amount, whole ? 1 : 0, restock ? 1 : 0, note, c.user.id);
      let left = whole ? amount - o.delivery_fee : amount;
      take.forEach((i, k) => { const part = k === take.length - 1 ? left : Math.round(i.unit_price * i.back * net); left -= part; run('INSERT INTO return_items VALUES(?,?,?,?,?,?,?,?)', id, i.product_id, i.name_en, i.name_ar, i.size_en, i.size_ar, i.back, part); });
      if (whole) run("UPDATE orders SET status='refunded', refund_note=?, refunded_by=?, refunded_at=?, cogs=?, refund_shift_id=? WHERE id=?", note, c.user.id, now, cogs, shift?.id ?? null, o.id);
      else {
        const total = o.total - amount, subtotal = o.subtotal - gross, drinks = o.total - o.delivery_fee, keep = x => Math.round(x * (drinks ? (total - o.delivery_fee) / drinks : 0));
        run('UPDATE orders SET subtotal=?, discount=?, total=?, tax=?, app_fee=?, uncosted=?, cogs=? WHERE id=?', subtotal, subtotal + o.delivery_fee - total, total, o.total ? Math.round(o.tax * total / o.total) : 0, keep(o.app_fee), Math.round(o.uncosted * subtotal / o.subtotal), cogs, o.id);
        for (const i of take) if (i.back === i.qty) run('DELETE FROM order_items WHERE id=?', i.id); else run('UPDATE order_items SET qty=?, total=? WHERE id=?', i.qty - i.back, i.unit_price * (i.qty - i.back), i.id);
      }
      return { ok: true, amount };
    }],
    'GET /api/returns': [MANAGE, c => {
      const f = branchFilter(c), [from, to] = range(c), of = x => f.sql.replace('branch_id', x + '.branch_id');
      return {
        orders: all(`SELECT r.*, o.number, o.day AS sold, o.branch_id, o.type, o.payment, u.name AS user, cu.name AS customer FROM returns r JOIN orders o ON o.id=r.order_id JOIN users u ON u.id=r.user_id LEFT JOIN customers cu ON cu.id=o.customer_id WHERE ${of('o')} AND r.day BETWEEN ? AND ? ORDER BY r.id DESC`, ...f.args, from, to)
          .map(r => ({ ...r, items: all('SELECT * FROM return_items WHERE return_id=?', r.id) })),
        purchases: all(`SELECT r.*, p.branch_id, p.invoice_no, s.name AS supplier, u.name AS user FROM purchase_returns r JOIN purchases p ON p.id=r.purchase_id JOIN suppliers s ON s.id=p.supplier_id JOIN users u ON u.id=r.user_id WHERE ${of('p')} AND r.day BETWEEN ? AND ? ORDER BY r.id DESC`, ...f.args, from, to)
          .map(r => ({ ...r, items: all('SELECT x.*, i.name_en, i.name_ar, i.unit FROM purchase_return_items x JOIN ingredients i ON i.id=x.ingredient_id WHERE return_id=?', r.id) }))
      };
    }],

    // ---- customers: shared by all branches ----
    'GET /api/customers': [MANAGE, () => all(`SELECT c.*, (SELECT COUNT(*) FROM orders WHERE customer_id=c.id AND status='paid') AS orders, (SELECT COALESCE(SUM(total),0) FROM orders WHERE customer_id=c.id AND status='paid') AS spent, (SELECT MAX(day) FROM orders WHERE customer_id=c.id) AS last FROM customers c ORDER BY c.name`).map(x => ({ ...x, balance: owes(x) }))],
    // The till looks customers up by a part of the phone or name; it never gets the whole list.
    'GET /api/customers/find': [ALL, c => {
      const q = text(c.query.get('q'), 60), d = digits(q), like = x => `%${x.replace(/[\\%_]/g, '\\$&')}%`;
      if (q.length < 3) fail('search_short');
      return all("SELECT * FROM customers WHERE active=1 AND (name LIKE ? ESCAPE '\\' OR (?<>'' AND phone LIKE ? ESCAPE '\\')) ORDER BY name LIMIT 8", like(q), d.length > 2 ? d : '', like(d)).map(forTill);
    }],
    'GET /api/customers/statement': [MANAGE, c => {
      const x = exists('customers', Number(c.query.get('id')));
      return {
        customer: { ...x, balance: owes(x) },
        orders: all('SELECT id,number,branch_id,day,at,total,payment,status FROM orders WHERE customer_id=? ORDER BY id', x.id),
        payments: all('SELECT p.*, u.name AS user FROM customer_payments p JOIN users u ON u.id=p.user_id WHERE customer_id=? ORDER BY p.id', x.id),
        items: all("SELECT MAX(i.name_en) AS name_en, MAX(i.name_ar) AS name_ar, i.product_id, SUM(i.qty) AS qty, SUM(i.total) AS total FROM order_items i JOIN orders o ON o.id=i.order_id WHERE o.customer_id=? AND o.status='paid' GROUP BY i.product_id ORDER BY qty DESC LIMIT 10", x.id)
      };
    }],
    'POST /api/customers': [ALL, (c, b) => {
      const phone = digits(text(b.phone, 30)), owner = c.user.role === 'owner';
      if (b.id != null && c.user.role === 'cashier') fail('forbidden', 403);
      if (phone.length < 8 || phone.length > 15) fail('invalid_phone');
      const same = get('SELECT id FROM customers WHERE phone=?', phone);
      if (same && same.id !== b.id) fail('phone_taken');
      const row = { name: text(b.name), phone, address: text(b.address, 200, false), note: text(b.note, 200, false), ...(b.active !== undefined && { active: flag(b.active) }) };
      // Only the owner decides who may buy on account, and what they owed before the system.
      if (owner && b.credit_limit !== undefined) Object.assign(row, { credit_limit: int(b.credit_limit), opening: int(b.opening ?? 0) });
      return forTill(exists('customers', save('customers', b.id, row).id));
    }],
    'POST /api/customers/pay': [MANAGE, (c, b) => {
      const x = exists('customers', b.id), branch = b.branch_id == null && c.user.role === 'owner' ? null : branchFor(c, b.branch_id), by = paidFrom(c, b, branch, today());
      return { id: insert('INSERT INTO customer_payments(customer_id,branch_id,amount,day,at,note,user_id,shift_id,account_id) VALUES(?,?,?,?,?,?,?,?,?)', x.id, branch, int(b.amount, 1, Math.max(0, owes(x))), today(), new Date().toISOString(), text(b.note, 200, false), c.user.id, by.shift, by.account) };
    }],
    'POST /api/customers/unpay': [MANAGE, (c, b) => {
      const p = exists('customer_payments', b.id);
      if (c.user.role !== 'owner' && p.branch_id !== c.user.branch_id) fail('forbidden', 403);
      if (p.voided) fail('already_voided');
      run('UPDATE customer_payments SET voided=1 WHERE id=?', p.id); restate(p.shift_id);
      return { ok: true };
    }],

    // ---- coupons ----
    'GET /api/coupon': [ALL, c => couponFor(c.query.get('code'))],
    'GET /api/coupons': [OWNER, () => all("SELECT c.*, (SELECT COUNT(*) FROM orders WHERE coupon_id=c.id AND status='paid') AS uses, (SELECT COALESCE(SUM(discount),0) FROM orders WHERE coupon_id=c.id AND status='paid') AS given FROM coupons c ORDER BY c.active DESC, c.id DESC")],
    'POST /api/coupons': [OWNER, (c, b) => {
      const code = text(b.code, 30).toUpperCase(), kind = oneOf(b.kind, ['percent', 'amount', 'bogo']), from_day = b.from_day ? date(b.from_day) : '', to_day = b.to_day ? date(b.to_day) : '', same = get('SELECT id FROM coupons WHERE code=?', code);
      if (same && same.id !== b.id) fail('code_taken');
      if (from_day && to_day && from_day > to_day) fail('invalid_date');
      return save('coupons', b.id, { code, kind, value: kind === 'bogo' ? 0 : int(b.value, 1, kind === 'percent' ? 100 : undefined), category_id: b.category_id ? exists('categories', b.category_id).id : null, min_total: int(b.min_total ?? 0), from_day, to_day, max_uses: b.max_uses == null ? null : int(b.max_uses, 1), active: flag(b.active) });
    }],

    // ---- kitchen screen: what is still to be made in a branch, without prices ----
    'GET /api/kitchen': [ALL, c => {
      const branch = branchFor(c, c.query.get('branch') ? Number(c.query.get('branch')) : null), now = new Date();
      const card = o => ({
        id: o.id, number: o.number, at: o.at, type: o.type, status: o.status, kitchen: o.kitchen, started_at: o.started_at, ready_at: o.ready_at,
        app: o.app_id && get('SELECT name FROM apps WHERE id=?', o.app_id).name, customer: o.customer_id && get('SELECT name FROM customers WHERE id=?', o.customer_id).name,
        items: all('SELECT id,product_id,size_id,name_en,name_ar,size_en,size_ar,sugar,ice,toppings,qty FROM order_items WHERE order_id=?', o.id).map(i => ({ ...i, toppings: JSON.parse(i.toppings).map(x => ({ name_en: x.name_en, name_ar: x.name_ar })) }))
      });
      return {
        now: now.toISOString(), orders: all("SELECT * FROM orders WHERE branch_id=? AND kitchen<>'done' AND at>? ORDER BY id", branch, new Date(now - KITCHEN_MS).toISOString()).map(card),
        done: all("SELECT * FROM orders WHERE branch_id=? AND day=? AND kitchen='done' AND ready_at IS NOT NULL AND status='paid' ORDER BY ready_at DESC LIMIT 6", branch, today()).map(card),
        average: get("SELECT AVG(unixepoch(ready_at)-unixepoch(at)) AS v FROM orders WHERE branch_id=? AND day=? AND kitchen='done' AND ready_at IS NOT NULL", branch, today()).v
      };
    }],
    'POST /api/kitchen': [ALL, (c, b) => {
      const o = owned(c, 'orders', b.id), to = oneOf(b.to, ['making', 'done']), now = new Date().toISOString();
      if (to === 'making') run("UPDATE orders SET kitchen='making', started_at=COALESCE(started_at,?), ready_at=NULL WHERE id=?", now, o.id);
      else if (o.kitchen !== 'done') run("UPDATE orders SET kitchen='done', ready_at=? WHERE id=?", now, o.id);
      return { ok: true };
    }],
    // Takes everything off the screen without counting it in the average time.
    'POST /api/kitchen/clear': [ALL, (c, b) => {
      run("UPDATE orders SET kitchen='done' WHERE branch_id=? AND kitchen<>'done' AND id<=?", branchFor(c, b.branch_id), int(b.up_to, 1));
      return { ok: true };
    }],

    // ---- day open and close ----
    'GET /api/shift': [ALL, c => {
      const branch = branchFor(c, c.query.get('branch') ? Number(c.query.get('branch')) : null), s = openShift(branch);
      if (!s) return { open: null, last_left: lastLeft(branch) };
      const d = shiftDetail(s), moves = all('SELECT m.*, u.name AS user FROM drawer_moves m JOIN users u ON u.id=m.user_id WHERE shift_id=? ORDER BY m.id DESC', s.id);
      // The cashier counts the drawer without being told what it should hold.
      const { id, day, opened_at, opened_name, opening, orders } = d;
      return { open: { ...(c.user.role === 'cashier' ? { id, day, opened_at, opened_name, opening, orders } : d), moves, late: day < today() } };
    }],
    'GET /api/shifts': [MANAGE, c => {
      const f = branchFilter(c);
      return all(`SELECT * FROM shifts WHERE ${f.sql} AND (closed_at IS NULL OR day BETWEEN ? AND ?) ORDER BY id DESC`, ...f.args, ...range(c)).map(shiftDetail);
    }],
    'POST /api/shift/open': [ALL, (c, b) => {
      const branch = activeBranch(c, b.branch_id);
      if (openShift(branch)) fail('shift_open', 409);
      if (get('SELECT warehouse FROM branches WHERE id=?', branch).warehouse) fail('warehouse_no_sales');
      return { id: insert('INSERT INTO shifts(branch_id,day,opened_at,opened_by,carried,opening) VALUES(?,?,?,?,?,?)', branch, today(), new Date().toISOString(), c.user.id, lastLeft(branch), int(b.opening)) };
    }],
    'POST /api/shift/cash': [ALL, (c, b) => {
      const s = needShift(branchFor(c, b.branch_id)), amount = int(b.amount, 1) * (oneOf(b.kind, ['in', 'out']) === 'in' ? 1 : -1);
      return { id: insert('INSERT INTO drawer_moves(shift_id,amount,note,user_id,at,account_id) VALUES(?,?,?,?,?,?)', s.id, amount, text(b.note, 200), c.user.id, new Date().toISOString(), b.safe === true ? safeOf(s.branch_id) : null) };
    }],
    'POST /api/shift/close': [ALL, (c, b) => {
      const s = owned(c, 'shifts', b.id), counted = int(b.counted), left = int(b.left);
      if (s.closed_at) fail('shift_closed', 409);
      if (left > counted) fail('left_too_much');
      const totals = shiftTotals(s);
      run('UPDATE shifts SET closed_at=?, closed_by=?, expected=?, counted=?, left_in=?, note=?, totals=?, account_id=? WHERE id=?', new Date().toISOString(), c.user.id, totals.expected, counted, left, text(b.note, 200, false), JSON.stringify(totals), safeOf(s.branch_id), s.id);
      return shiftDetail(get('SELECT * FROM shifts WHERE id=?', s.id));
    }],
    // A mistyped count can be put right; the note keeps what it was before.
    'POST /api/shift/recount': [MANAGE, (c, b) => {
      const s = owned(c, 'shifts', b.id), counted = int(b.counted);
      if (!s.closed_at) fail('shift_open', 409);
      if (s.left_in > counted) fail('left_too_much');
      run('UPDATE shifts SET counted=?, note=? WHERE id=?', counted, `${text(b.note, 200)} (${s.counted / 100} → ${counted / 100}، ${c.user.name})${s.note ? ' · ' + s.note : ''}`, s.id);
      return { ok: true };
    }],

    // ---- kitchen batches: ingredients go out when made, and what they make comes in at their cost ----
    'GET /api/prep': [ALL, c => {
      const staff = c.user.role !== 'cashier', f = branchFilter(c), [from, to] = staff && c.query.get('from') ? range(c) : [today(), today()], batches = new Map();
      for (const m of all(`SELECT m.*, u.name AS user, i.name_en, i.name_ar, i.unit FROM stock_moves m JOIN users u ON u.id=m.user_id JOIN ingredients i ON i.id=m.ingredient_id
        WHERE m.kind='prep' AND ${f.sql.replace('branch_id', 'm.branch_id')} AND m.day BETWEEN ? AND ? ORDER BY m.id`, ...f.args, from, to)) batches.set(m.ref, [...(batches.get(m.ref) || []), m]);
      return [...batches].reverse().map(([ref, moves]) => {
        const voided = cancelled(moves), first = voided ? moves.slice(0, moves.length / 2) : moves, out = first.find(m => m.qty > 0), { branch_id, day, at, user, note } = first[0];
        return { ref, branch_id, day, at, user, note, voided: voided ? 1 : 0, made: out ? { name_en: out.name_en, name_ar: out.name_ar, unit: out.unit, qty: out.qty } : null, ...(staff && { cost: Math.round(-first.reduce((a, m) => a + (m.qty > 0 ? 0 : m.value), 0)) }) };
      });
    }],
    'POST /api/prep': [ALL, (c, b) => {
      const branch = activeBranch(c, b.branch_id), s = exists('sizes', b.size_id), p = exists('products', s.product_id), qty = int(b.qty, 1, 20);
      const recipe = all('SELECT * FROM recipes WHERE size_id=?', s.id);
      if (!s.active || !p.active || p.options !== 'prep' || !recipe.length) fail('item_unavailable');
      if (s.makes_id && b.made == null && !s.makes_qty) fail('made_needed');
      const made = s.makes_id ? real(b.made ?? s.makes_qty * qty, 0.001) : 0;
      const ref = get("SELECT COALESCE(MAX(ref),0)+1 AS n FROM stock_moves WHERE kind='prep'").n, note = `${qty} × ${p.name_en} · ${s.name_ar}`;
      let cost = 0;
      for (const r of recipe) cost -= move(c, branch, r.ingredient_id, 'prep', -r.qty * qty, { ref, note });
      if (made) move(c, branch, s.makes_id, 'prep', made, { value: cost, ref, note });
      return { ok: true };
    }],
    'POST /api/prep/void': [MANAGE, (c, b) => {
      const moves = all("SELECT * FROM stock_moves WHERE kind='prep' AND ref=? ORDER BY id", int(b.ref, 1));
      if (!moves.length) fail('not_found', 404);
      branchFor(c, moves[0].branch_id);
      if (cancelled(moves)) fail('already_voided');
      for (const m of moves) move(c, m.branch_id, m.ingredient_id, 'prep', -m.qty, { value: -m.value, ref: m.ref, note: m.note, day: m.day });
      return { ok: true };
    }],

    // ---- stock ----
    'GET /api/stock': [MANAGE, c => {
      const b = branchFor(c, c.query.get('branch') ? Number(c.query.get('branch')) : null);
      return {
        items: all('SELECT i.*, COALESCE(s.qty,0) AS qty, COALESCE(s.avg_cost,0) AS avg_cost FROM ingredients i LEFT JOIN stock s ON s.ingredient_id=i.id AND s.branch_id=? WHERE i.active=1 OR s.qty<>0 ORDER BY i.id', b),
        moves: all("SELECT m.*, i.name_en, i.name_ar, i.unit, u.name AS user FROM stock_moves m JOIN ingredients i ON i.id=m.ingredient_id JOIN users u ON u.id=m.user_id WHERE m.branch_id=? AND m.kind<>'sale' ORDER BY m.id DESC LIMIT 50", b)
      };
    }],
    'POST /api/stock/adjust': [MANAGE, (c, b) => {
      const branch = branchFor(c, b.branch_id), i = exists('ingredients', b.ingredient_id).id, note = text(b.note, 200, false);
      if (oneOf(b.kind, ['count', 'waste']) === 'count') move(c, branch, i, 'count', real(b.qty) - stockOf(branch, i).qty, { note });
      else move(c, branch, i, 'waste', -real(b.qty, 0.001), { note });
      return { ok: true };
    }],
    // Corrects a wrong average price. It changes what the stock is worth, not the profit.
    'POST /api/stock/cost': [OWNER, (c, b) => {
      const i = exists('ingredients', b.ingredient_id).id, price = real(b.price, 0, 1e8), one = branchFor(c, b.branch_id);
      for (const branch of b.everywhere === true ? all('SELECT id FROM branches').map(x => x.id) : [one]) {
        const s = stockOf(branch, i);
        run('INSERT INTO stock VALUES(?,?,?,?) ON CONFLICT DO UPDATE SET avg_cost=excluded.avg_cost', branch, i, s.qty, price);
        run("INSERT INTO stock_moves(branch_id,ingredient_id,kind,qty,value,note,user_id,day,at) VALUES(?,?,'price',0,?,?,?,?,?)", branch, i, s.qty * (price - s.avg_cost), `${Math.round(s.avg_cost * 10) / 1000} ← ${price / 100}`, c.user.id, today(), new Date().toISOString());
      }
      return { ok: true };
    }],
    'POST /api/stock/transfer': [OWNER, (c, b) => {
      const from = activeBranch(c, b.from), to = activeBranch(c, b.to), i = exists('ingredients', b.ingredient_id).id, qty = real(b.qty, 0.001);
      if (from === to) fail('same_branch');
      if (stockOf(from, i).qty < qty) fail('not_enough_stock');
      const value = move(c, from, i, 'transfer', -qty);
      move(c, to, i, 'transfer', qty, { value: -value });
      return { ok: true };
    }],

    // ---- stock requests: a branch asks, the other side sends, and the branch counts what arrived ----
    // Goods leave the sender when sent and enter the other side when received, at the sender's cost.
    'GET /api/requests': [MANAGE, c => {
      const f = branchFilter(c), side = f.args.length ? '(r.from_id=? OR r.to_id=?)' : '1=1', at = [...f.args, ...f.args];
      const open = "r.status IN ('new','sent')", dated = c.query.get('from') ? range(c) : null;
      return all(`SELECT r.*, u.name AS user, s.name AS sender, v.name AS receiver FROM stock_requests r JOIN users u ON u.id=r.user_id LEFT JOIN users s ON s.id=r.sent_by LEFT JOIN users v ON v.id=r.received_by
        WHERE ${side} AND (${open}${dated ? ' OR r.day BETWEEN ? AND ?' : ''}) ORDER BY r.id DESC`, ...at, ...(dated || [])).map(r => requestDetail(c, r));
    }],
    'POST /api/requests': [MANAGE, (c, b) => {
      const old = b.id != null ? exists('stock_requests', b.id) : null, to = old ? branchFor(c, old.to_id) : activeBranch(c, b.to_id), from = exists('branches', b.from_id);
      if (old && old.status !== 'new') fail('request_moved', 409);
      if (!from.active) fail('branch_inactive');
      if (from.id === to) fail('same_branch');
      const items = list(b.items).map(i => [exists('ingredients', i.ingredient_id).id, real(i.qty, 0.001)]), row = { from_id: from.id, need_day: b.need_day ? date(b.need_day) : '', note: text(b.note, 200, false) };
      const { id } = save('stock_requests', old?.id, old ? row : { ...row, to_id: to, status: 'new', day: today(), user_id: c.user.id });
      run('DELETE FROM stock_request_items WHERE request_id=?', id);
      for (const i of items) run('INSERT INTO stock_request_items(request_id,ingredient_id,qty) VALUES(?,?,?) ON CONFLICT DO UPDATE SET qty=qty+excluded.qty', id, ...i);
      return { id };
    }],
    'POST /api/requests/send': [MANAGE, (c, b) => {
      const r = exists('stock_requests', b.id), asked = new Map(list(b.items).map(x => [x.ingredient_id, x.qty]));
      branchFor(c, r.from_id);
      if (r.status !== 'new') fail('request_moved', 409);
      let any = false;
      for (const i of all('SELECT * FROM stock_request_items WHERE request_id=?', r.id)) {
        const qty = real(asked.get(i.ingredient_id) ?? 0);
        if (!qty) continue;
        if (stockOf(r.from_id, i.ingredient_id).qty < qty) fail('not_enough_stock');
        any = true;
        run('UPDATE stock_request_items SET sent=?, value=? WHERE request_id=? AND ingredient_id=?', qty, -move(c, r.from_id, i.ingredient_id, 'transfer', -qty, { ref: r.id, note: `#${r.id}` }), r.id, i.ingredient_id);
      }
      if (!any) fail('invalid_list');
      run("UPDATE stock_requests SET status='sent', sent_by=? WHERE id=?", c.user.id, r.id);
      return { ok: true };
    }],
    'POST /api/requests/receive': [MANAGE, (c, b) => {
      const r = exists('stock_requests', b.id), got = new Map(list(b.items).map(x => [x.ingredient_id, x.qty])), note = `#${r.id}`;
      branchFor(c, r.to_id);
      if (r.status !== 'sent') fail('request_moved', 409);
      const items = all('SELECT * FROM stock_request_items WHERE request_id=? AND sent>0', r.id).map(i => { const qty = real(got.get(i.ingredient_id) ?? fail('invalid_number'), 0, i.sent); return { ...i, qty, worth: i.value * qty / i.sent }; });
      const short = items.some(i => i.qty < i.sent), lost = short && oneOf(b.missing, ['back', 'lost']) === 'lost';
      for (const i of items) {
        if (i.qty) move(c, r.to_id, i.ingredient_id, 'transfer', i.qty, { value: i.worth, ref: r.id, note });
        run('UPDATE stock_request_items SET received=? WHERE request_id=? AND ingredient_id=?', i.qty, r.id, i.ingredient_id);
        const less = i.sent - i.qty, value = i.value - i.worth;
        if (less < 0.0005) continue;
        // What did not arrive is back with the sender, or is the sender's waste.
        move(c, r.from_id, i.ingredient_id, 'transfer', less, { value, ref: r.id, note });
        if (lost) move(c, r.from_id, i.ingredient_id, 'waste', -less, { value: -value, ref: r.id, note });
      }
      run("UPDATE stock_requests SET status='received', received_by=?, received_note=? WHERE id=?", c.user.id, text(b.note, 200, short), r.id);
      return { ok: true };
    }],
    'POST /api/requests/close': [MANAGE, (c, b) => {
      const r = exists('stock_requests', b.id);
      if (c.user.role !== 'owner' && ![r.from_id, r.to_id].includes(c.user.branch_id)) fail('forbidden', 403);
      if (r.status !== 'new') fail('request_moved', 409);
      run("UPDATE stock_requests SET status='closed' WHERE id=?", r.id);
      return { ok: true };
    }],

    // ---- menu (owner) ----
    'POST /api/categories': [OWNER, (c, b) => save('categories', b.id, { ...names(b), active: flag(b.active) })],
    'POST /api/ingredients': [OWNER, (c, b) => {
      if (b.id != null && exists('ingredients', b.id).unit !== b.unit && get('SELECT 1 FROM stock_moves WHERE ingredient_id=?', b.id)) fail('unit_in_use');
      return save('ingredients', b.id, { ...names(b), unit: oneOf(b.unit, ['g', 'ml', 'pc']), low_level: real(b.low_level), active: flag(b.active) });
    }],
    'POST /api/toppings': [OWNER, (c, b) => save('toppings', b.id, { ...names(b), price: int(b.price), ingredient_id: b.ingredient_id ? exists('ingredients', b.ingredient_id).id : null, qty: real(b.qty ?? 0), active: flag(b.active), std_cost: b.std_cost == null ? null : int(b.std_cost) })],
    'POST /api/apps': [OWNER, (c, b) => save('apps', b.id, { name: text(b.name), percent: real(b.percent, 0, 100), fixed: int(b.fixed), active: flag(b.active) })],
    'POST /api/products': [OWNER, (c, b) => {
      const { id } = save('products', b.id, { ...names(b), category_id: exists('categories', b.category_id).id, options: oneOf(b.options ?? 'full', ['full', 'sugar', 'none', 'prep']), active: flag(b.active) });
      run('UPDATE sizes SET active=0 WHERE product_id=?', id);
      for (const s of list(b.sizes, 1, 10)) {
        if (s.id != null && exists('sizes', s.id).product_id !== id) fail('not_found', 404);
        const sid = save('sizes', s.id, { product_id: id, ...names(s), price: int(s.price), std_cost: s.std_cost == null ? null : int(s.std_cost), active: 1 }).id;
        const makes = b.options === 'prep' && s.makes_id != null ? exists('ingredients', s.makes_id).id : null;
        if ((s.recipe ?? []).some(r => r.ingredient_id === makes)) fail('makes_itself');
        run('UPDATE sizes SET makes_id=?, makes_qty=? WHERE id=?', makes, makes && s.makes_qty != null ? real(s.makes_qty, 0.001) : null, sid);
        run('DELETE FROM recipes WHERE size_id=?', sid);
        for (const r of list(s.recipe ?? [], 0, 50)) run('INSERT INTO recipes VALUES(?,?,?) ON CONFLICT DO UPDATE SET qty=qty+excluded.qty', sid, exists('ingredients', r.ingredient_id).id, real(r.qty, 0.001));
      }
      return { id };
    }],

    // Item photos. The browser shrinks them first; the version in the address lets it keep them.
    'POST /api/products/image': [OWNER, (c, b) => {
      const { id } = exists('products', b.id);
      if (b.image === null) { run('DELETE FROM product_images WHERE product_id=?', id); return { version: null }; }
      const data = typeof b.image === 'string' ? Buffer.from(b.image, 'base64') : Buffer.alloc(0), type = imageType(data);
      if (!type) fail('image_unreadable');
      const version = Math.max(Date.now(), (get('SELECT version FROM product_images WHERE product_id=?', id)?.version || 0) + 1);
      run('INSERT INTO product_images VALUES(?,?,?,?) ON CONFLICT DO UPDATE SET version=excluded.version, type=excluded.type, data=excluded.data', id, version, type, data);
      return { version };
    }],
    'GET /api/products/image': [ALL, c => {
      const p = get('SELECT type, data FROM product_images WHERE product_id=?', Number(c.query.get('id'))) || fail('not_found', 404);
      c.headers = { 'content-type': p.type, 'cache-control': 'private, max-age=31536000, immutable' };
      return Buffer.from(p.data);
    }],
    // What this branch sold most in the last 30 days, for the first page of the cashier screen.
    'GET /api/popular': [ALL, c => all(`SELECT product_id FROM order_items i JOIN orders o ON o.id=i.order_id WHERE branch_id=? AND day>=? AND status='paid' GROUP BY product_id ORDER BY SUM(i.qty) DESC, product_id LIMIT 12`,
      branchFor(c, c.query.get('branch') ? Number(c.query.get('branch')) : null), daysAgo(30)).map(x => x.product_id)],

    // ---- safes and banks ----
    'GET /api/money': [MANAGE, c => {
      const owner = c.user.role === 'owner';
      const accounts = all('SELECT * FROM accounts ORDER BY branch_id IS NULL, kind DESC, id').filter(a => owner || a.branch_id === c.user.branch_id)
        .map(a => ({ ...a, balance: balanceOf(a.id), counted: get("SELECT MAX(day) AS v FROM money_moves WHERE account_id=? AND kind IN ('opening','count') AND voided=0", a.id).v }));
      if (!owner) return { accounts };
      return {
        accounts, awaiting: awaiting(),
        drawers: all('SELECT id FROM branches').reduce((sum, b) => { const s = openShift(b.id); return sum + (s ? shiftTotals(s).expected : lastLeft(b.id) ?? 0); }, 0),
        customers: all('SELECT * FROM customers').reduce((a, x) => a + owes(x), 0),
        stock: Math.round(get('SELECT COALESCE(SUM(qty*avg_cost),0) AS v FROM stock WHERE qty>0').v + get("SELECT COALESCE(SUM(value),0) AS v FROM stock_request_items JOIN stock_requests ON id=request_id WHERE status='sent'").v),
        payable: get(`SELECT (SELECT COALESCE(SUM(opening),0) FROM suppliers)-(SELECT COALESCE(SUM(amount),0) FROM supplier_payments)
          +(SELECT COALESCE(SUM(p.total-(SELECT COALESCE(SUM(amount),0) FROM payments WHERE purchase_id=p.id)),0) FROM purchases p WHERE voided=0) AS v`).v
      };
    }],
    'GET /api/money/ledger': [MANAGE, c => {
      const a = accountFor(c, Number(c.query.get('account'))), [from, to] = range(c);
      return {
        before: get('SELECT COALESCE(SUM(amount),0) AS v FROM ledger WHERE account_id=? AND off=0 AND day<?', a.id, from).v,
        rows: all('SELECT l.*, u.name AS user FROM ledger l JOIN users u ON u.id=l.user_id WHERE account_id=? AND day BETWEEN ? AND ? ORDER BY day, at, l.id', a.id, from, to)
      };
    }],
    'POST /api/accounts': [OWNER, (c, b) => {
      if (b.id != null && exists('accounts', b.id).branch_id !== null) fail('invalid_choice'); // a branch's safe follows the branch
      if (b.id != null && !flag(b.active) && balanceOf(b.id)) fail('account_not_empty');
      return save('accounts', b.id, { name: text(b.name), kind: oneOf(b.kind, ['safe', 'bank']), active: flag(b.active) });
    }],
    'POST /api/money/move': [OWNER, (c, b) => ({ id: moneyMove(c, usable(accountFor(c, b.account_id)).id, oneOf(b.kind, ['in', 'out']), int(b.amount, 1) * (b.kind === 'in' ? 1 : -1), text(b.note, 200)) })],
    'POST /api/money/transfer': [MANAGE, (c, b) => {
      const from = usable(accountFor(c, b.from)), to = usable(exists('accounts', b.to)), amount = int(b.amount, 1), note = text(b.note, 200, false);
      if (from.id === to.id) fail('same_account');
      if (c.user.role !== 'owner' && to.branch_id !== null) fail('forbidden', 403);
      const pair = moneyMove(c, from.id, 'transfer', -amount, note, to.id), other = moneyMove(c, to.id, 'transfer', amount, note, from.id);
      run('UPDATE money_moves SET pair=? WHERE id IN (?,?)', pair, pair, other);
      return { ok: true };
    }],
    // The first count sets the starting balance. Later differences are cash over or short, and count in profit.
    'POST /api/money/count': [OWNER, (c, b) => {
      const a = usable(accountFor(c, b.account_id)), diff = int(b.actual) - balanceOf(a.id);
      const started = get("SELECT 1 FROM money_moves WHERE account_id=? AND kind='opening' AND voided=0", a.id);
      return { id: moneyMove(c, a.id, started ? 'count' : 'opening', diff, text(b.note, 200, false)), diff };
    }],
    'POST /api/money/settle': [OWNER, (c, b) => {
      const method = oneOf(b.method, ['card', 'wallet', 'app']), app = method === 'app' ? exists('apps', b.app_id).id : null, a = usable(accountFor(c, b.account_id)), amount = int(b.amount, 1), fee = int(b.fee ?? 0);
      if (amount + fee > awaiting().find(x => x.method === method && x.app_id === app).due) fail('too_much_settled');
      return { id: insert('INSERT INTO settlements(account_id,method,app_id,amount,fee,note,user_id,day,at) VALUES(?,?,?,?,?,?,?,?,?)', a.id, method, app, amount, fee, text(b.note, 200, false), c.user.id, today(), new Date().toISOString()) };
    }],
    'POST /api/money/void': [OWNER, (c, b) => {
      const [, type, id] = /^([mt])(\d+)$/.exec(b.id) || fail('not_found', 404), table = type === 'm' ? 'money_moves' : 'settlements', x = exists(table, Number(id));
      if (x.voided) fail('already_voided');
      if (x.pair) run('UPDATE money_moves SET voided=1 WHERE pair=?', x.pair); else run(`UPDATE ${table} SET voided=1 WHERE id=?`, x.id);
      return { ok: true };
    }],

    // ---- accounting ----
    'POST /api/suppliers': [MANAGE, (c, b) => save('suppliers', b.id, { name: text(b.name), phone: text(b.phone, 40, false), active: flag(b.active) })],
    // What the shop owes each supplier: the balance brought in, less payments on it, plus unpaid purchases.
    'GET /api/suppliers': [OWNER, () => all(`SELECT s.id, s.opening-(SELECT COALESCE(SUM(amount),0) FROM supplier_payments WHERE supplier_id=s.id) AS opening,
      (SELECT COALESCE(SUM(p.total-(SELECT COALESCE(SUM(amount),0) FROM payments WHERE purchase_id=p.id)),0) FROM purchases p WHERE p.supplier_id=s.id AND voided=0) AS owed FROM suppliers s`)],
    'POST /api/suppliers/pay': [OWNER, (c, b) => {
      const s = exists('suppliers', b.id), left = s.opening - get('SELECT COALESCE(SUM(amount),0) AS v FROM supplier_payments WHERE supplier_id=?', s.id).v;
      run('INSERT INTO supplier_payments(at,supplier_id,amount,day,user_id,account_id) VALUES(?,?,?,?,?,?)', new Date().toISOString(), s.id, int(b.amount, 1, left), today(), c.user.id, paidFrom(c, b, null, today()).account);
      return { ok: true };
    }],
    // ---- purchase orders: a branch asks, the owner approves, and each delivery becomes a purchase ----
    'GET /api/purchase-orders': [MANAGE, c => {
      const f = branchFilter(c);
      return all(`SELECT o.*, s.name AS supplier, u.name AS user FROM purchase_orders o LEFT JOIN suppliers s ON s.id=o.supplier_id JOIN users u ON u.id=o.user_id WHERE ${f.sql.replace('branch_id', 'o.branch_id')} ORDER BY o.id DESC`, ...f.args)
        .map(orderState).filter((o, i) => i < 20 || o.status === 'requested' || o.status === 'ordered');
    }],
    // What to buy: a week of use plus the low-stock level, less what is here and what is already ordered.
    'GET /api/shortages': [MANAGE, c => {
      const branch = branchFor(c, c.query.get('branch') ? Number(c.query.get('branch')) : null), coming = new Map();
      for (const o of all("SELECT * FROM purchase_orders WHERE branch_id=? AND status<>'closed'", branch).map(orderState)) for (const i of o.items) coming.set(i.ingredient_id, (coming.get(i.ingredient_id) || 0) + i.left);
      for (const i of all("SELECT ingredient_id, IIF(status='new',qty,sent) AS v FROM stock_request_items JOIN stock_requests ON id=request_id WHERE to_id=? AND status IN ('new','sent')", branch)) coming.set(i.ingredient_id, (coming.get(i.ingredient_id) || 0) + i.v);
      // Another branch can send what the kitchen makes; a supplier cannot.
      const bought = c.query.get('made') ? '' : 'AND i.id NOT IN (SELECT makes_id FROM sizes WHERE active=1 AND makes_id IS NOT NULL)';
      return all(`SELECT i.*, COALESCE(s.qty,0) AS qty, (SELECT COALESCE(-SUM(qty),0) FROM stock_moves WHERE branch_id=? AND ingredient_id=i.id AND kind IN ('sale','return','prep') AND day>=?) AS used
        FROM ingredients i LEFT JOIN stock s ON s.ingredient_id=i.id AND s.branch_id=? WHERE i.active=1 ${bought}
        AND (i.id IN (SELECT ingredient_id FROM recipes) OR i.id IN (SELECT ingredient_id FROM toppings WHERE ingredient_id IS NOT NULL)) ORDER BY i.id`, branch, new Date(Date.parse(today()) - 6 * 864e5).toISOString().slice(0, 10), branch)
        .map(i => ({ ingredient_id: i.id, on_hand: i.qty, low: i.qty <= i.low_level && !coming.get(i.id), need: Math.max(0, Math.ceil(i.used + i.low_level - Math.max(0, i.qty) - (coming.get(i.id) || 0))) }))
        .filter(i => i.need > 0 || i.low);
    }],
    'POST /api/purchase-orders': [MANAGE, (c, b) => {
      const old = b.id != null ? orderState(owned(c, 'purchase_orders', b.id)) : null, owner = c.user.role === 'owner', approve = b.approve === true;
      if (approve && !owner) fail('forbidden', 403);
      if (old && (old.items.some(i => i.received > 0) || !['requested', ...(owner ? ['ordered'] : [])].includes(old.status))) fail('order_closed');
      const need = b.need_day ? date(b.need_day) : '', supplier = b.supplier_id != null ? exists('suppliers', b.supplier_id).id : null;
      if (approve && !supplier) fail('need_supplier');
      const items = list(b.items).map(i => [exists('ingredients', i.ingredient_id).id, real(i.qty, 0.001)]), row = { supplier_id: supplier, status: approve ? 'ordered' : 'requested', need_day: need, note: text(b.note, 200, false) };
      const { id } = save('purchase_orders', old?.id, old ? row : { ...row, branch_id: activeBranch(c, b.branch_id), day: today(), user_id: c.user.id });
      run('DELETE FROM purchase_order_items WHERE order_id=?', id);
      for (const i of items) run('INSERT INTO purchase_order_items VALUES(?,?,?) ON CONFLICT DO UPDATE SET qty=qty+excluded.qty', id, ...i);
      return { id };
    }],
    'POST /api/purchase-orders/close': [MANAGE, (c, b) => {
      const o = orderState(owned(c, 'purchase_orders', b.id));
      if (o.status !== 'requested' && c.user.role !== 'owner') fail('forbidden', 403);
      if (!['requested', 'ordered'].includes(o.status)) fail('order_closed');
      run("UPDATE purchase_orders SET status='closed' WHERE id=?", o.id);
      return { ok: true };
    }],
    'GET /api/purchases': [MANAGE, c => {
      const f = branchFilter(c), [from, to] = range(c);
      return all(`SELECT p.*, s.name AS supplier, (SELECT COALESCE(SUM(amount),0) FROM payments WHERE purchase_id=p.id) AS paid
        FROM purchases p JOIN suppliers s ON s.id=p.supplier_id WHERE ${f.sql} AND (day BETWEEN ? AND ? OR (voided=0 AND p.total>(SELECT COALESCE(SUM(amount),0) FROM payments WHERE purchase_id=p.id))) ORDER BY day DESC, p.id DESC`, ...f.args, from, to)
        .map(p => ({ ...p, items: all('SELECT pi.rowid AS line, pi.*, i.name_en, i.name_ar, i.unit FROM purchase_items pi JOIN ingredients i ON i.id=pi.ingredient_id WHERE purchase_id=?', p.id) }));
    }],
    'POST /api/purchases': [MANAGE, (c, b) => {
      const branch = activeBranch(c, b.branch_id), day = pastDay(b.day);
      const items = list(b.items).map(i => ({ id: exists('ingredients', i.ingredient_id).id, qty: real(i.qty, 0.001), cost: int(i.cost) }));
      const total = items.reduce((a, i) => a + i.cost, 0), paid = int(b.paid, 0, total);
      const order = b.order_id != null ? orderState(owned(c, 'purchase_orders', b.order_id)) : null;
      if (order && (order.status !== 'ordered' || order.branch_id !== branch || order.supplier_id !== b.supplier_id)) fail('order_closed');
      const id = insert('INSERT INTO purchases(order_id,branch_id,supplier_id,invoice_no,day,total,user_id) VALUES(?,?,?,?,?,?,?)', order?.id ?? null, branch, exists('suppliers', b.supplier_id).id, text(b.invoice_no, 40, false), day, total, c.user.id);
      for (const i of items) {
        run('INSERT INTO purchase_items VALUES(?,?,?,?)', id, i.id, i.qty, i.cost);
        move(c, branch, i.id, 'purchase', i.qty, { value: i.cost, ref: id, day });
      }
      if (paid) { const by = paidFrom(c, b, branch, day); run('INSERT INTO payments(at,purchase_id,amount,day,user_id,shift_id,account_id) VALUES(?,?,?,?,?,?,?)', new Date().toISOString(), id, paid, day, c.user.id, by.shift, by.account); }
      return { id };
    }],
    'POST /api/purchases/pay': [MANAGE, (c, b) => {
      const p = owned(c, 'purchases', b.id);
      if (p.voided) fail('already_voided');
      const paid = get('SELECT COALESCE(SUM(amount),0) AS s FROM payments WHERE purchase_id=?', p.id).s;
      const by = paidFrom(c, b, p.branch_id, today());
      run('INSERT INTO payments(at,purchase_id,amount,day,user_id,shift_id,account_id) VALUES(?,?,?,?,?,?,?)', new Date().toISOString(), p.id, int(b.amount, 1, p.total - paid), today(), c.user.id, by.shift, by.account);
      return { ok: true };
    }],
    'POST /api/purchases/void': [MANAGE, (c, b) => {
      const p = owned(c, 'purchases', b.id);
      if (p.voided) fail('already_voided');
      for (const i of all('SELECT * FROM purchase_items WHERE purchase_id=?', p.id)) move(c, p.branch_id, i.ingredient_id, 'void', -i.qty, { value: -i.cost, ref: p.id });
      run('UPDATE purchases SET voided=1 WHERE id=?', p.id);
      for (const x of all('SELECT DISTINCT shift_id AS s FROM payments WHERE purchase_id=?', p.id)) restate(x.s);
      return { ok: true };
    }],
    // Goods sent back to the supplier: the invoice shrinks, and money already paid for them comes back.
    'POST /api/purchases/return': [MANAGE, (c, b) => {
      const p = owned(c, 'purchases', b.id), items = all('SELECT rowid AS line, * FROM purchase_items WHERE purchase_id=?', p.id), note = text(b.note, 200), asked = new Map(list(b.items).map(x => [x.line, x.qty]));
      if (p.voided) fail('already_voided');
      const take = items.map(i => { const back = real(asked.get(i.line) ?? 0, 0, i.qty); return { ...i, back, value: Math.round(i.cost * back / i.qty) }; }).filter(i => i.back > 0), amount = take.reduce((a, i) => a + i.value, 0);
      if (!take.length) fail('invalid_list');
      const id = insert('INSERT INTO purchase_returns(purchase_id,day,amount,note,user_id) VALUES(?,?,?,?,?)', p.id, today(), amount, note, c.user.id);
      for (const i of take) run('INSERT INTO purchase_return_items VALUES(?,?,?,?)', id, i.ingredient_id, i.back, i.value);
      for (const i of take) {
        move(c, p.branch_id, i.ingredient_id, 'sent_back', -i.back, { value: -i.value, ref: p.id });
        if (i.back === i.qty) run('DELETE FROM purchase_items WHERE rowid=?', i.line); else run('UPDATE purchase_items SET qty=?, cost=? WHERE rowid=?', Math.round((i.qty - i.back) * 1000) / 1000, i.cost - i.value, i.line);
      }
      run('UPDATE purchases SET total=total-? WHERE id=?', amount, p.id);
      const extra = get('SELECT COALESCE(SUM(amount),0) AS v FROM payments WHERE purchase_id=?', p.id).v - (p.total - amount);
      if (extra > 0) { const by = paidFrom(c, b, p.branch_id, today()); run('INSERT INTO payments(at,purchase_id,amount,day,user_id,shift_id,account_id) VALUES(?,?,?,?,?,?,?)', new Date().toISOString(), p.id, -extra, today(), c.user.id, by.shift, by.account); }
      return { ok: true, back: Math.max(0, extra) };
    }],
    'GET /api/expenses': [MANAGE, c => {
      const f = branchFilter(c);
      return all(`SELECT e.*, u.name AS user FROM expenses e JOIN users u ON u.id=e.user_id WHERE ${f.sql.replace('branch_id', 'e.branch_id')} AND day BETWEEN ? AND ? ORDER BY day DESC, e.id DESC`, ...f.args, ...range(c));
    }],
    'POST /api/expenses': [MANAGE, (c, b) => {
      const branch = activeBranch(c, b.branch_id), day = pastDay(b.day), by = paidFrom(c, b, branch, day);
      return { id: insert('INSERT INTO expenses(at,shift_id,account_id,branch_id,category,amount,day,note,user_id) VALUES(?,?,?,?,?,?,?,?,?)', new Date().toISOString(), by.shift, by.account, branch,
        oneOf(b.category, ['rent', 'salaries', 'utilities', 'marketing', 'maintenance', 'other']), int(b.amount, 1), day, text(b.note, 200, false), c.user.id) };
    }],
    'POST /api/expenses/void': [MANAGE, (c, b) => { const e = owned(c, 'expenses', b.id); run('UPDATE expenses SET voided=1 WHERE id=?', e.id); restate(e.shift_id); return { ok: true }; }],

    // ---- reports ----
    // The home page: how today is going, and what is waiting for someone.
    'GET /api/overview': [MANAGE, c => {
      const f = branchFilter(c), day = today(), from = daysAgo(13), owner = c.user.role === 'owner';
      const both = `SELECT branch_id, day, total, 1 AS orders FROM orders WHERE ${f.sql} AND day>=? AND status='paid' UNION ALL SELECT branch_id, day, sales, orders FROM history WHERE ${f.sql} AND day>=?`, args = [...f.args, from, ...f.args, from];
      const sold = new Map(all(`SELECT branch_id, SUM(total) AS total, SUM(orders) AS orders FROM (${both}) WHERE day=? GROUP BY branch_id`, ...args, day).map(x => [x.branch_id, x]));
      const shops = all('SELECT id, warehouse, active FROM branches').filter(b => !f.args.length || b.id === f.args[0]), mine = f.args[0];
      const requests = all("SELECT from_id, to_id, status FROM stock_requests WHERE status IN ('new','sent')").filter(r => !f.args.length || (r.status === 'new' ? r.from_id : r.to_id) === mine).length;
      const lacking = all(`SELECT branch_id, COUNT(*) AS n FROM stock s JOIN ingredients i ON i.id=s.ingredient_id JOIN branches b ON b.id=branch_id WHERE ${f.sql} AND i.active=1 AND b.active=1 AND (s.qty<0 OR (i.low_level>0 AND s.qty<=i.low_level)) GROUP BY branch_id`, ...f.args);
      return {
        day, days: all(`SELECT day, SUM(total) AS total, SUM(orders) AS orders FROM (${both}) GROUP BY day ORDER BY day`, ...args),
        branches: shops.filter(b => b.active && !b.warehouse).map(b => ({ branch_id: b.id, total: sold.get(b.id)?.total || 0, orders: sold.get(b.id)?.orders || 0, open: openShift(b.id)?.day ?? null })).sort((a, b) => b.total - a.total),
        products: all(`SELECT product_id, SUM(i.qty) AS qty FROM order_items i JOIN orders o ON o.id=i.order_id WHERE ${f.sql} AND day=? AND status='paid' GROUP BY product_id ORDER BY qty DESC, product_id LIMIT 5`, ...f.args, day),
        todo: {
          requests, late: shops.filter(b => { const s = openShift(b.id); return s && s.day < day; }).map(b => b.id),
          to_approve: owner ? get(`SELECT COUNT(*) AS n FROM purchase_orders WHERE ${f.sql} AND status='requested'`, ...f.args).n : 0, low: lacking.map(x => ({ branch_id: x.branch_id, n: x.n }))
        }
      };
    }],
    'GET /api/report': [MANAGE, c => {
      const f = branchFilter(c), a = [...f.args, ...range(c)], w = `${f.sql} AND day BETWEEN ? AND ?`;
      const t = profit(w, a, !f.args.length);
      const past = get(`SELECT COALESCE(SUM(sales),0) AS sales, COALESCE(SUM(orders),0) AS orders FROM history WHERE ${w}`, ...a);
      const brought = !f.args.length && get('SELECT (SELECT COALESCE(SUM(opening),0) FROM suppliers)-(SELECT COALESCE(SUM(amount),0) FROM supplier_payments) AS v').v || 0;
      return {
        ...t, past,
        days: all(`SELECT day, SUM(total) AS total, SUM(orders) AS orders FROM (SELECT day, total, 1 AS orders FROM orders WHERE ${w} AND status='paid' UNION ALL SELECT day, sales, orders FROM history WHERE ${w}) GROUP BY day ORDER BY day`, ...a, ...a),
        products: all(`SELECT product_id, MAX(i.name_en) AS name_en, MAX(i.name_ar) AS name_ar, SUM(i.qty) AS qty, SUM(i.total) AS total FROM order_items i JOIN orders o ON o.id=i.order_id WHERE ${w} AND status='paid' GROUP BY product_id ORDER BY qty DESC LIMIT 10`, ...a),
        payments: all(`SELECT payment, SUM(total) AS total, COUNT(*) AS orders FROM orders WHERE ${w} AND status='paid' GROUP BY payment ORDER BY total DESC`, ...a),
        branches: all(`SELECT branch_id, SUM(total) AS total, SUM(orders) AS orders FROM (SELECT branch_id, total, 1 AS orders FROM orders WHERE ${w} AND status='paid' UNION ALL SELECT branch_id, sales, orders FROM history WHERE ${w}) GROUP BY branch_id ORDER BY total DESC`, ...a, ...a),
        types: all(`SELECT type, SUM(total) AS total, COUNT(*) AS orders FROM orders WHERE ${w} AND status='paid' GROUP BY type ORDER BY total DESC`, ...a),
        apps: all(`SELECT (SELECT name FROM apps WHERE id=app_id) AS name, SUM(total) AS total, COUNT(*) AS orders, SUM(app_fee) AS fee FROM orders WHERE ${w} AND status='paid' AND app_id IS NOT NULL GROUP BY app_id ORDER BY total DESC`, ...a),
        categories: all(`SELECT p.category_id, SUM(i.total) AS total, SUM(i.qty) AS qty FROM order_items i JOIN orders o ON o.id=i.order_id JOIN products p ON p.id=i.product_id WHERE ${w} AND status='paid' GROUP BY p.category_id ORDER BY total DESC`, ...a),
        imported: all(`SELECT * FROM history_totals WHERE ${f.sql} ORDER BY sales DESC`, ...f.args),
        payable: get(`SELECT COALESCE(SUM(p.total-(SELECT COALESCE(SUM(amount),0) FROM payments WHERE purchase_id=p.id)),0) AS v FROM purchases p WHERE ${f.sql} AND voided=0`, ...f.args).v + brought
      };
    }],

    // The detailed reports. Sales are paid invoices by the day they were sold, as in the summary above.
    'GET /api/reports': [MANAGE, c => {
      const f = branchFilter(c), days = range(c), a = [...f.args, ...days], w = `${f.sql} AND day BETWEEN ? AND ?`;
      const shift = c.query.get('shift') && owned(c, 'shifts', Number(c.query.get('shift')));
      const METHODS = ['cash', 'card', 'wallet', 'credit', 'app'].map(p => `SUM(total) FILTER(WHERE payment='${p}') AS ${p}`).join();
      const kinds = {
        branches() {
          const by = rows => new Map(rows.map(r => [r.branch_id, r]));
          const paid = by(all(`SELECT branch_id, ${METHODS}, ${['dine_in', 'takeaway', 'delivery'].map(x => `SUM(total) FILTER(WHERE type='${x}') AS ${x}`)} FROM orders WHERE ${w} AND status='paid' GROUP BY branch_id`, ...a));
          const past = by(all(`SELECT branch_id, SUM(sales) AS sales, SUM(orders) AS orders FROM history WHERE ${w} GROUP BY branch_id`, ...a));
          return all('SELECT id AS branch_id, warehouse, active FROM branches').filter(b => !f.args.length || b.branch_id === f.args[0])
            .map(b => ({ ...b, ...paid.get(b.branch_id), ...profit('branch_id=? AND day BETWEEN ? AND ?', [b.branch_id, ...days], false), past: past.get(b.branch_id)?.sales || 0, past_orders: past.get(b.branch_id)?.orders || 0 }));
        },
        // Net is after the invoice discount, shared over its lines by price.
        items() {
          const [q, x] = shift ? ['o.shift_id=?', [shift.id]] : [w, a], from = `FROM order_items i JOIN orders o ON o.id=i.order_id`, net = v => `SUM(${v}*1.0*(o.subtotal-o.discount)/MAX(o.subtotal,1))`;
          return {
            sold: all(`SELECT branch_id, product_id, size_en, MAX(size_ar) AS size_ar, SUM(i.qty) AS qty, SUM(i.total) AS total, ${net('i.total')} AS net ${from} WHERE ${q} AND status='paid' GROUP BY branch_id, product_id, size_en`, ...x),
            toppings: all(`SELECT branch_id, j.value->>'id' AS id, MAX(j.value->>'name_en') AS name_en, MAX(j.value->>'name_ar') AS name_ar, SUM(i.qty) AS qty, SUM(i.qty*(j.value->>'price')) AS total, ${net("i.qty*(j.value->>'price')")} AS net ${from}, json_each(i.toppings) j WHERE ${q} AND status='paid' GROUP BY branch_id, 2`, ...x),
            returned: all(`SELECT o.branch_id, i.product_id, i.size_en, SUM(i.qty) AS qty FROM return_items i JOIN returns r ON r.id=i.return_id JOIN orders o ON o.id=r.order_id WHERE ${shift ? 'r.shift_id=?' : f.sql + ' AND r.day BETWEEN ? AND ?'} GROUP BY o.branch_id, i.product_id, i.size_en`, ...x),
            delivery: get(`SELECT COALESCE(SUM(delivery_fee),0) AS v FROM orders o WHERE ${q} AND status='paid'`, ...x).v
          };
        },
        // A shortage belongs to whoever counted the drawer; a refund to whoever sold the invoice.
        cashiers() {
          const sold = all(`SELECT user_id, branch_id, COUNT(*) FILTER(WHERE status='paid') AS orders, COALESCE(SUM(total) FILTER(WHERE status='paid'),0) AS total, COALESCE(SUM(discount) FILTER(WHERE status='paid'),0) AS discount FROM orders WHERE ${w} GROUP BY user_id, branch_id`, ...a);
          const back = all(`SELECT o.user_id, o.branch_id, COUNT(*) AS refunds, SUM(r.amount) AS refunded FROM returns r JOIN orders o ON o.id=r.order_id WHERE ${f.sql} AND r.day BETWEEN ? AND ? GROUP BY o.user_id, o.branch_id`, ...a);
          const closed = all(`SELECT closed_by AS user_id, branch_id, COUNT(*) AS shifts, SUM(counted-expected) AS diff FROM shifts WHERE ${w} AND closed_at IS NOT NULL GROUP BY closed_by, branch_id`, ...a);
          const rows = new Map();
          for (const r of [...sold, ...back, ...closed]) { const k = `${r.user_id}|${r.branch_id}`; rows.set(k, { orders: 0, total: 0, discount: 0, refunds: 0, refunded: 0, shifts: 0, diff: 0, ...rows.get(k), ...r }); }
          return [...rows.values()].map(r => ({ ...r, name: get('SELECT name FROM users WHERE id=?', r.user_id).name }));
        },
        days: () => all(`SELECT day, branch_id, COUNT(*) AS orders, SUM(total) AS total, SUM(discount) AS discount, ${METHODS}, 0 AS past FROM orders WHERE ${w} AND status='paid' GROUP BY day, branch_id
          UNION ALL SELECT day, branch_id, orders, sales, 0, NULL, NULL, NULL, NULL, NULL, sales FROM history WHERE ${w}`, ...a, ...a),
        hours() {
          const local = new Intl.DateTimeFormat('en-GB', { timeZone: settings().timezone, hour: '2-digit', hourCycle: 'h23' }), rows = new Map();
          // Ten-minute groups fit every time zone; the weekday is that of the working day, so a sale after midnight stays with its evening.
          for (const r of all(`SELECT day, substr(at,1,15) AS slot, COUNT(*) AS orders, SUM(total) AS total FROM orders WHERE ${w} AND status='paid' GROUP BY day, slot`, ...a)) {
            const hour = Number(local.format(new Date(r.slot + '0:00Z'))), weekday = new Date(r.day).getUTCDay(), k = weekday * 24 + hour, x = rows.get(k) || { weekday, hour, orders: 0, total: 0 };
            x.orders += r.orders; x.total += r.total; rows.set(k, x);
          }
          return { start: Number(settings().day_start_hour), rows: [...rows.values()] };
        },
        // What each item costs to make at today's ingredient costs. Unknown when an ingredient has no cost yet.
        costs() {
          const cost = new Map(all(`SELECT ingredient_id, COALESCE(SUM(MAX(qty,0)*avg_cost)/NULLIF(SUM(MAX(qty,0)),0), MAX(avg_cost)) AS v FROM stock WHERE ${f.sql} AND avg_cost>0 GROUP BY ingredient_id`, ...f.args).map(x => [x.ingredient_id, x.v]));
          const recipes = Map.groupBy(all('SELECT * FROM recipes'), x => x.size_id), rate = Number(settings().tax_rate);
          const make = (parts, fixed) => (parts.length ? parts.reduce((v, x) => (v == null || !cost.has(x.ingredient_id) ? null : v + cost.get(x.ingredient_id) * x.qty), 0) : fixed);
          const top = new Map(all('SELECT * FROM toppings').map(x => [x.id, make(x.ingredient_id ? [x] : [], x.std_cost)]));
          const from = `FROM order_items i JOIN orders o ON o.id=i.order_id`, ok = `WHERE ${w} AND status='paid'`;
          const sold = new Map(all(`SELECT size_id, SUM(i.qty) AS qty, SUM(i.total*1.0*(o.subtotal-o.discount)/MAX(o.subtotal,1)) AS net ${from} ${ok} GROUP BY size_id`, ...a).map(x => [x.size_id, x]));
          const extra = Map.groupBy(all(`SELECT size_id, j.value->>'id' AS id, SUM(i.qty) AS qty ${from}, json_each(i.toppings) j ${ok} GROUP BY size_id, 2`, ...a), x => x.size_id);
          return {
            totals: profit(w, a, !f.args.length),
            items: all("SELECT s.id, s.product_id, s.name_en AS size_en, s.name_ar AS size_ar, s.price, s.std_cost, s.active AND p.active AS active FROM sizes s JOIN products p ON p.id=s.product_id WHERE p.options<>'prep'").filter(x => x.active || sold.has(x.id)).map(({ std_cost, ...x }) => {
              const each = make(recipes.get(x.id) || [], std_cost), n = sold.get(x.id), net = (n?.net || 0) * 100 / (100 + rate);
              const spent = !n ? 0 : (extra.get(x.id) || []).reduce((v, y) => (v == null || top.get(y.id) == null ? null : v + top.get(y.id) * y.qty), each == null ? null : each * n.qty);
              return { ...x, cost: each == null ? null : Math.round(each), net_price: Math.round(x.price * 100 / (100 + rate)), qty: n?.qty || 0, net: Math.round(net), spent: spent == null ? null : Math.round(spent) };
            }),
            used: all(`SELECT ingredient_id, -SUM(qty) AS qty, -SUM(value) AS value FROM stock_moves WHERE ${w} AND kind IN ('sale','return','prep') GROUP BY ingredient_id HAVING SUM(value)<0 ORDER BY value DESC`, ...a),
            suppliers: all(`SELECT s.name, COUNT(*) AS n, SUM(p.total) AS total FROM purchases p JOIN suppliers s ON s.id=p.supplier_id WHERE ${w} AND voided=0 GROUP BY s.id ORDER BY total DESC`, ...a)
          };
        },
        stock: () => ({
          now: all(`SELECT ingredient_id, SUM(qty) AS qty FROM stock WHERE ${f.sql} GROUP BY ingredient_id`, ...f.args),
          later: all(`SELECT ingredient_id, SUM(qty) AS qty FROM stock_moves WHERE ${f.sql} AND day>? GROUP BY ingredient_id`, ...f.args, days[1]),
          moves: all(`SELECT ingredient_id, kind, SUM(qty) AS qty, SUM(value) AS value FROM stock_moves WHERE ${w} GROUP BY ingredient_id, kind`, ...a)
        })
      };
      return { past: shift ? 0 : get(`SELECT COALESCE(SUM(sales),0) AS v FROM history WHERE ${w}`, ...a).v, data: kinds[oneOf(c.query.get('kind'), Object.keys(kinds))]() };
    }],

    // Any mix of filters over the invoices. An item filter picks invoices that hold the item, and counts only those lines.
    'GET /api/search': [MANAGE, c => {
      const f = branchFilter(c), days = range(c), q = k => c.query.get(k) || null, num = (k, min, max) => (q(k) == null ? null : int(Number(q(k)), min, max));
      const wo = [f.sql.replace('branch_id', 'o.branch_id'), 'o.day BETWEEN ? AND ?'], ao = [...f.args, ...days], wi = ['1=1'], ai = [];
      const order = (sql, ...v) => { wo.push(sql); ao.push(...v); }, item = (sql, ...v) => { wi.push(sql); ai.push(...v); };
      const clock = new Intl.DateTimeFormat('en-GB', { timeZone: settings().timezone, hour: '2-digit', hourCycle: 'h23' }), seen = new Map();
      hourOf = slot => { if (!seen.has(slot)) seen.set(slot, Number(clock.format(new Date(slot + '0:00Z')))); return seen.get(slot); };
      const HOUR = 'local_hour(substr(o.at,1,15))', status = oneOf(q('status') ?? 'paid', ['paid', 'refunded', 'part']);
      order(status === 'refunded' ? "o.status='refunded'" : "o.status='paid'");
      if (status === 'part') order('EXISTS(SELECT 1 FROM returns WHERE order_id=o.id AND whole=0)');
      if (q('payment')) order('o.payment=?', oneOf(q('payment'), ['cash', 'card', 'wallet', 'credit', 'app']));
      if (q('type')) order('o.type=?', oneOf(q('type'), ['dine_in', 'takeaway', 'delivery']));
      for (const [k, col] of [['app', 'app_id'], ['cashier', 'user_id'], ['number', 'number']]) if (q(k)) order(`o.${col}=?`, num(k, 1));
      if (q('min')) order('o.total>=?', num('min'));
      if (q('max')) order('o.total<=?', num('max'));
      if (q('discounted')) order('o.discount>0');
      if (q('weekday')) order("CAST(strftime('%w',o.day) AS INTEGER)=?", num('weekday', 0, 6));
      const h1 = num('hour_from', 0, 23), h2 = num('hour_to', 0, 24);
      if (h1 != null && h2 != null && h1 >= h2) order(`(${HOUR}>=? OR ${HOUR}<?)`, h1, h2); // through midnight
      else { if (h1 != null) order(`${HOUR}>=?`, h1); if (h2 != null) order(`${HOUR}<?`, h2); }
      if (q('product')) { const ids = list(q('product').split(',').map(Number), 1, 500).map(x => int(x)); item(`i.product_id IN (${ids.map(() => '?')})`, ...ids); }
      if (q('category')) item('i.product_id IN (SELECT id FROM products WHERE category_id=?)', num('category', 1));
      if (q('topping')) item("EXISTS(SELECT 1 FROM json_each(i.toppings) WHERE value->>'id'=?)", num('topping', 1));
      const lines = `FROM order_items i JOIN orders o ON o.id=i.order_id WHERE ${[...wo, ...wi].join(' AND ')}`, a = [...ao, ...ai];
      const sums = 'SUM(i.qty) AS qty, SUM(i.total*1.0*(o.subtotal-o.discount)/MAX(o.subtotal,1)) AS net, COUNT(DISTINCT o.id) AS orders', by = (k, sort) => all(`SELECT ${k}, ${sums} ${lines} GROUP BY 1 ORDER BY ${sort}`, ...a);
      const orders = `FROM orders o WHERE o.id IN (SELECT o.id ${lines})`;
      return {
        totals: { ...get(`SELECT COALESCE(SUM(i.qty),0) AS qty, COALESCE(SUM(i.total*1.0*(o.subtotal-o.discount)/MAX(o.subtotal,1)),0) AS net ${lines}`, ...a), ...get(`SELECT COUNT(*) AS orders, COALESCE(SUM(total),0) AS total, COALESCE(SUM(discount),0) AS discount ${orders}`, ...a) },
        sold: all(`SELECT o.branch_id, i.product_id, i.size_en, MAX(i.size_ar) AS size_ar, SUM(i.total) AS total, ${sums} ${lines} GROUP BY o.branch_id, i.product_id, i.size_en`, ...a),
        branches: by('o.branch_id', 'net DESC'), days: by('o.day', '1'), hours: by(`${HOUR} AS hour`, '1'), payments: by('o.payment', 'net DESC'),
        invoices: all(`SELECT o.* ${orders} ORDER BY o.id DESC LIMIT ?`, ...a, num('limit', 0, 100) ?? 100).map(orderDetail),
        people: all(`SELECT DISTINCT u.id, u.name FROM orders o JOIN users u ON u.id=o.user_id WHERE ${wo[0]} ORDER BY u.name`, ...f.args),
        past: get(`SELECT COALESCE(SUM(sales),0) AS v FROM history WHERE ${f.sql} AND day BETWEEN ? AND ?`, ...f.args, ...days).v
      };
    }],
    'POST /api/assistant': [MANAGE, (c, b) => ask(c.user, { id: text(b.id ?? '', 60, false), question: text(b.question, 1000), view: b.branch_id ? bothNames(exists('branches', branchFor(c, b.branch_id))) : c.user.role === 'owner' ? '' : bothNames(exists('branches', c.user.branch_id)) }, c.signal), 'async'],

    // ---- administration (owner) ----
    'POST /api/branches': [OWNER, (c, b) => {
      const warehouse = b.warehouse === true ? 1 : 0;
      if (warehouse && b.id != null && openShift(b.id)) fail('shift_open', 409);
      return save('branches', b.id, { ...names(b), active: flag(b.active), ...(b.warehouse !== undefined && { warehouse }) });
    }],
    'GET /api/users': [OWNER, () => all('SELECT id,username,name,role,branch_id,active FROM users')],
    'POST /api/users': [OWNER, (c, b) => {
      const role = oneOf(b.role, ALL), active = flag(b.active);
      if (b.id === c.user.id && (role !== 'owner' || !active)) fail('cannot_demote_self');
      const username = text(b.username, 40);
      if (get('SELECT 1 FROM users WHERE username=? AND id<>?', username, b.id ?? 0)) fail('username_taken');
      const row = { username, name: text(b.name), role, branch_id: role === 'owner' ? null : exists('branches', b.branch_id).id, active };
      if (b.id == null || b.password) row.pass = hash(password(b.password));
      const r = save('users', b.id, row);
      if (b.id != null && b.id !== c.user.id && (row.pass || !active)) run('DELETE FROM sessions WHERE user_id=?', b.id);
      return r;
    }],
    'POST /api/import-sheet': [OWNER, (c, b) => {
      let data;
      try { data = parseSheet(b.sheet); } catch { fail('sheet_unreadable'); }
      return loadSheet(db, data, c.user.id, today());
    }],
    'POST /api/settings': [OWNER, (c, b) => {
      const s = { shop_name: text(b.shop_name), currency: text(b.currency, 5), timezone: text(b.timezone, 60), tax_rate: String(real(b.tax_rate, 0, 100)), day_start_hour: String(int(b.day_start_hour, 0, 12)), receipt_note: text(b.receipt_note, 200, false),
        delivery_fees: text(b.delivery_fees ?? '', 200, false).split(/[,،\s]+/).filter(Boolean).map(x => real(Number(x), 0.01, 1e6)).join(',') };
      try { new Intl.DateTimeFormat('en', { timeZone: s.timezone }); } catch { fail('invalid_timezone'); }
      for (const k of Object.keys(DEFAULTS)) run('UPDATE settings SET value=? WHERE key=?', s[k], k);
      return { ok: true };
    }]
  };

  // Claude reads through the same routes, with the same limits, as the person who asks.
  const bothNames = x => (x.name_ar === x.name_en ? x.name_en : `${x.name_ar} / ${x.name_en}`);
  const ask = createAssistant({
    key: aiKey, url: aiUrl,
    read: (user, path, params) => routes['GET /api/' + path][1]({ user, query: new URLSearchParams(Object.entries(params).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)])) }),
    lists: user => Object.fromEntries(['branches', 'categories', 'products', 'toppings', 'apps', 'ingredients'].map(k => [k, all(`SELECT * FROM ${k}`).filter(x => k !== 'branches' || user.role === 'owner' || x.id === user.branch_id).filter(x => x.options !== 'prep').map(x => ({ id: x.id, name: x.name_ar ?? x.name, name_en: x.name_en, category_id: x.category_id, active: x.active }))])),
    now: () => { const s = settings(); return { today: today(), shop: s.shop_name, currency: s.currency, text: `${new Date().toLocaleString('en-GB', { timeZone: s.timezone, weekday: 'long', hour: '2-digit', minute: '2-digit' })}, working day ${today()}` }; }
  });

  // At most 10 tries per 15 minutes for each address and account, and 50 for an account from all addresses: behind a proxy the address can be faked.
  function throttle(c, name) {
    count('*|' + name, 50);
    return count(c.ip + '|' + name, 10);
  }
  function count(key, most) {
    const now = Date.now();
    if (attempts.size > 5000) for (const [k, v] of attempts) if (v.until < now) attempts.delete(k);
    let a = attempts.get(key);
    if (!a || a.until < now) attempts.set(key, a = { n: 0, until: now + 15 * 60e3 });
    if (++a.n > most) fail('too_many_attempts', 429);
    return key;
  }

  function checkCode(c, code) {
    throttle(c, 'setup');
    if (typeof code !== 'string' || digest(code.trim()) !== digest(setupCode)) fail('wrong_setup_code', 403);
  }

  // ---- backup: the whole database in one file, without sign-ins ----
  function backup() {
    const dir = mkdtempSync(join(tmpdir(), 'tlab-')), path = join(dir, 'b.db');
    try {
      run('VACUUM INTO ?', path);
      const d = new DatabaseSync(path);
      try { d.exec('DELETE FROM sessions; VACUUM'); } finally { d.close(); }
      return readFileSync(path);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  // Fills a new, empty system from a backup, which may come from an older version.
  async function restore(req, c) {
    if (!needsSetup()) fail('already_set_up', 403);
    checkCode(c, req.headers['x-setup-code']);
    if (req.headers['content-type'] !== 'application/octet-stream') fail('json_required', 415);
    const dir = mkdtempSync(join(tmpdir(), 'tlab-')), path = join(dir, 'r.db');
    let from;
    try {
      let n = 0;
      await pipeline(req, async function* (parts) { for await (const p of parts) { if ((n += p.length) > 300e6) fail('too_large', 413); yield p; } }, createWriteStream(path));
      try {
        const raw = new DatabaseSync(path);
        try { if (raw.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' || !raw.prepare("SELECT 1 FROM users WHERE role='owner' AND active=1").get()) throw new Error('not a shop'); } finally { raw.close(); }
        from = openDb(path);
      } catch { fail('backup_unreadable'); }
      const read = type => all('SELECT name, sql FROM sqlite_master WHERE type=?', type).filter(x => !x.name.startsWith('sqlite_'));
      db.exec('BEGIN IMMEDIATE');
      try {
        if (!needsSetup()) fail('already_set_up', 403);
        db.exec('PRAGMA defer_foreign_keys=ON');
        const triggers = read('trigger'), tables = read('table').map(x => x.name);
        for (const x of triggers) db.exec(`DROP TRIGGER ${x.name}`);
        for (const x of tables) db.exec(`DELETE FROM ${x}`);
        for (const x of tables.filter(y => y !== 'sessions')) {
          const cols = all(`PRAGMA table_info(${x})`).map(y => y.name), put = db.prepare(`INSERT INTO ${x}(${cols}) VALUES(${cols.map(() => '?')})`);
          for (const r of from.prepare(`SELECT ${cols} FROM ${x}`).iterate()) put.run(...cols.map(y => r[y]));
        }
        for (const x of triggers) db.exec(x.sql);
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      return { ok: true };
    } finally { from?.close(); rmSync(dir, { recursive: true, force: true }); }
  }

  async function body(req, max) {
    if (!/^application\/json\b/.test(req.headers['content-type'] || '')) fail('json_required', 415);
    const parts = []; let n = 0;
    for await (const p of req) { if ((n += p.length) > max) fail('too_large', 413); parts.push(p); }
    try { const v = JSON.parse(Buffer.concat(parts).toString()); if (v && typeof v === 'object' && !Array.isArray(v)) return v; } catch { }
    fail('invalid_json');
  }

  async function api(req, res, url) {
    const send = (code, data, extra) => res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra }).end(Buffer.isBuffer(data) ? data : JSON.stringify(data));
    const c = { query: url.searchParams, ip: String((secure && req.headers['x-forwarded-for']) || req.socket.remoteAddress).slice(0, 200) };
    let status = 200, out;
    try {
      if (req.method === 'POST' && url.pathname === '/api/restore') return send(200, await restore(req, c));
      const route = routes[`${req.method} ${url.pathname}`] || fail('not_found', 404);
      const b = req.method === 'POST' ? await body(req, ['/api/setup', '/api/import-sheet'].includes(url.pathname) ? 3e6 : 200_000) : null;
      const raw = /(?:^|;\s*)sid=([\w-]+)/.exec(req.headers.cookie || '')?.[1];
      if (raw) {
        c.token = digest(raw);
        c.user = get('SELECT u.id,u.username,u.name,u.role,u.branch_id FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>? AND u.active=1', c.token, Date.now());
      }
      if (route[0] && !c.user) fail('login_required', 401);
      if (route[0] && !route[0].includes(c.user.role)) fail('forbidden', 403);
      // Handlers are synchronous, so each write is one uninterrupted transaction.
      if (route[2] === 'async') {
        const gone = new AbortController(); // a closed page stops the question
        res.on('close', () => { if (!res.writableFinished) gone.abort(); });
        c.signal = gone.signal; out = await route[1](c, b);
      } else if (b) {
        db.exec('BEGIN IMMEDIATE');
        try { out = route[1](c, b); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
      } else out = route[1](c);
    } catch (e) {
      const known = e instanceof ApiError || e.ai;
      if (!known) console.error(e);
      status = known ? e.status : 500;
      out = { error: known ? e.message : 'server_error' };
    }
    send(status, out, Buffer.isBuffer(out) ? c.headers || { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="tlab-${today()}.db"` } : c.cookie && status === 200 ? { 'set-cookie': c.cookie } : {});
  }

  const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
  const FILES = new Set(['index.html', 'app.js', 'offers.js', 'assistant.js', 'sounds.js', 'i18n.js', 'icons.js', 'style.css', 'icon.svg', 'rubik-arabic.woff2', 'rubik-latin.woff2']);
  const server = http.createServer(async (req, res) => {
    try {
      res.setHeader('x-content-type-options', 'nosniff');
      res.setHeader('referrer-policy', 'same-origin');
      res.setHeader('content-security-policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
      if (secure) res.setHeader('strict-transport-security', 'max-age=31536000');
      const url = new URL(req.url, 'http://x');
      if (url.pathname.startsWith('/api/')) return await api(req, res, url);
      const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      if (req.method !== 'GET' || !FILES.has(name)) return res.writeHead(404).end('Not found');
      const data = await readFile(join(HERE, 'public', name));
      res.writeHead(200, { 'content-type': TYPES[extname(name)] + '; charset=utf-8', 'cache-control': 'no-cache' }).end(data);
    } catch (e) { console.error(e); if (!res.headersSent) res.writeHead(400); res.end(); }
  });
  return { server, db, setupCode, needsSetup };
}

// One copy a day beside the database; the last 14 are kept.
export function dailyBackup(file, day = new Date().toISOString().slice(0, 10)) {
  const dir = join(dirname(file), 'backups'), path = join(dir, `tlab-${day}.db`);
  if (!existsSync(file) || existsSync(path)) return;
  const d = new DatabaseSync(file);
  try {
    d.exec('PRAGMA busy_timeout=5000');
    if (!d.prepare('SELECT 1 FROM users LIMIT 1').get()) return;
    mkdirSync(dir, { recursive: true });
    rmSync(path + '.part', { force: true });
    d.prepare('VACUUM INTO ?').run(path + '.part');
    renameSync(path + '.part', path);
    for (const x of readdirSync(dir).filter(y => /^tlab-\d{4}-\d\d-\d\d\.db$/.test(y)).sort().slice(0, -14)) rmSync(join(dir, x));
  } finally { d.close(); }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = process.env.DB_FILE || join(HERE, 'data', 'tlab.db');
  const copy = () => { try { dailyBackup(file); } catch (e) { console.error('The daily backup failed:', e.message); } };
  copy(); // before a new version changes anything
  setInterval(copy, 3600e3).unref();
  const app = createApp({ file, secure: process.env.HTTPS === '1', ...(process.env.SETUP_CODE && { setupCode: process.env.SETUP_CODE.trim() }), aiKey: process.env.ANTHROPIC_API_KEY?.trim() });
  // Finish what is running, then put everything in the one database file.
  let closing = false;
  const stop = () => {
    if (closing) return;
    closing = true;
    const end = () => { app.db.close(); process.exit(0); };
    app.server.close(end); app.server.closeIdleConnections(); setTimeout(end, 3000);
  };
  for (const s of ['SIGTERM', 'SIGINT']) process.on(s, stop);
  const port = Number(process.env.PORT || 3000), host = process.env.HOST || '127.0.0.1';
  app.server.listen(port, host, () => {
    console.log(`T-Lab is running at http://${host}:${port}`);
    if (app.needsSetup()) console.log(`First run. Setup code: ${app.setupCode}`);
  });
}
