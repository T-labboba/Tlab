// Database schema and first-run data.
// Money is stored as whole minor units (piastres/cents); stock in g, ml or pieces.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const ORDERS = `id INTEGER PRIMARY KEY, client_id TEXT NOT NULL UNIQUE, branch_id INTEGER NOT NULL REFERENCES branches(id), number INTEGER NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id), day TEXT NOT NULL, at TEXT NOT NULL, subtotal INTEGER NOT NULL, discount INTEGER NOT NULL,
  tax INTEGER NOT NULL, total INTEGER NOT NULL, cogs INTEGER NOT NULL, payment TEXT NOT NULL CHECK(payment IN ('cash','card','wallet','app','credit')),
  status TEXT NOT NULL DEFAULT 'paid' CHECK(status IN ('paid','refunded')), refund_note TEXT, refunded_by INTEGER REFERENCES users(id), refunded_at TEXT,
  type TEXT NOT NULL DEFAULT 'dine_in' CHECK(type IN ('dine_in','takeaway','delivery')), app_id INTEGER REFERENCES apps(id),
  app_fee INTEGER NOT NULL DEFAULT 0, delivery_fee INTEGER NOT NULL DEFAULT 0, uncosted INTEGER NOT NULL DEFAULT 0,
  shift_id INTEGER REFERENCES shifts(id), refund_shift_id INTEGER REFERENCES shifts(id),
  customer_id INTEGER REFERENCES customers(id), coupon_id INTEGER REFERENCES coupons(id),
  kitchen TEXT NOT NULL DEFAULT 'done', started_at TEXT, ready_at TEXT,
  UNIQUE(branch_id, day, number)`;
const SCHEMA = `
CREATE TABLE IF NOT EXISTS apps(id INTEGER PRIMARY KEY, name TEXT NOT NULL, percent REAL NOT NULL DEFAULT 0, fixed INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS history(branch_id INTEGER NOT NULL REFERENCES branches(id), day TEXT NOT NULL, sales INTEGER NOT NULL, orders INTEGER NOT NULL, PRIMARY KEY(branch_id, day));
CREATE TABLE IF NOT EXISTS history_totals(branch_id INTEGER PRIMARY KEY REFERENCES branches(id), day_from TEXT NOT NULL, day_to TEXT NOT NULL,
  sales INTEGER NOT NULL, cash INTEGER NOT NULL, card INTEGER NOT NULL, credit INTEGER NOT NULL, discount INTEGER NOT NULL, orders INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS supplier_payments(id INTEGER PRIMARY KEY, supplier_id INTEGER NOT NULL REFERENCES suppliers(id), amount INTEGER NOT NULL, day TEXT NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id));
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS branches(id INTEGER PRIMARY KEY, name_en TEXT NOT NULL, name_ar TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, warehouse INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL,
  pass TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('owner','manager','cashier')),
  branch_id INTEGER REFERENCES branches(id), active INTEGER NOT NULL DEFAULT 1,
  CHECK(role='owner' OR branch_id IS NOT NULL));
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS categories(id INTEGER PRIMARY KEY, name_en TEXT NOT NULL, name_ar TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS ingredients(id INTEGER PRIMARY KEY, name_en TEXT NOT NULL, name_ar TEXT NOT NULL,
  unit TEXT NOT NULL CHECK(unit IN ('g','ml','pc')), low_level REAL NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS products(id INTEGER PRIMARY KEY, category_id INTEGER NOT NULL REFERENCES categories(id),
  name_en TEXT NOT NULL, name_ar TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, options TEXT NOT NULL DEFAULT 'full');
CREATE TABLE IF NOT EXISTS product_images(product_id INTEGER PRIMARY KEY REFERENCES products(id), version INTEGER NOT NULL, type TEXT NOT NULL, data BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS sizes(id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL REFERENCES products(id),
  name_en TEXT NOT NULL, name_ar TEXT NOT NULL, price INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1, std_cost INTEGER);
CREATE TABLE IF NOT EXISTS recipes(size_id INTEGER NOT NULL REFERENCES sizes(id), ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
  qty REAL NOT NULL, PRIMARY KEY(size_id, ingredient_id));
CREATE TABLE IF NOT EXISTS toppings(id INTEGER PRIMARY KEY, name_en TEXT NOT NULL, name_ar TEXT NOT NULL, price INTEGER NOT NULL,
  ingredient_id INTEGER REFERENCES ingredients(id), qty REAL NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, std_cost INTEGER);
CREATE TABLE IF NOT EXISTS stock(branch_id INTEGER NOT NULL REFERENCES branches(id), ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
  qty REAL NOT NULL DEFAULT 0, avg_cost REAL NOT NULL DEFAULT 0, PRIMARY KEY(branch_id, ingredient_id));
CREATE TABLE IF NOT EXISTS shifts(id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL REFERENCES branches(id), day TEXT NOT NULL,
  opened_at TEXT NOT NULL, opened_by INTEGER NOT NULL REFERENCES users(id), carried INTEGER, opening INTEGER NOT NULL,
  closed_at TEXT, closed_by INTEGER REFERENCES users(id), expected INTEGER, counted INTEGER, left_in INTEGER, note TEXT NOT NULL DEFAULT '', totals TEXT);
CREATE UNIQUE INDEX IF NOT EXISTS one_open_shift ON shifts(branch_id) WHERE closed_at IS NULL;
CREATE TABLE IF NOT EXISTS drawer_moves(id INTEGER PRIMARY KEY, shift_id INTEGER NOT NULL REFERENCES shifts(id), amount INTEGER NOT NULL, note TEXT NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id), at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS stock_moves(id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL REFERENCES branches(id), ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
  kind TEXT NOT NULL, qty REAL NOT NULL, value REAL NOT NULL, ref INTEGER, note TEXT, user_id INTEGER NOT NULL REFERENCES users(id), day TEXT NOT NULL, at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS moves_day ON stock_moves(branch_id, day);
CREATE TABLE IF NOT EXISTS orders(${ORDERS});
CREATE INDEX IF NOT EXISTS orders_day ON orders(day);
CREATE TABLE IF NOT EXISTS order_items(id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), product_id INTEGER NOT NULL REFERENCES products(id),
  size_id INTEGER NOT NULL REFERENCES sizes(id), name_en TEXT NOT NULL, name_ar TEXT NOT NULL, size_en TEXT NOT NULL, size_ar TEXT NOT NULL,
  sugar INTEGER NOT NULL, ice TEXT NOT NULL, toppings TEXT NOT NULL, qty INTEGER NOT NULL, unit_price INTEGER NOT NULL, total INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS items_order ON order_items(order_id);
CREATE TABLE IF NOT EXISTS suppliers(id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1, opening INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS purchases(id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL REFERENCES branches(id), supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  invoice_no TEXT NOT NULL DEFAULT '', day TEXT NOT NULL, total INTEGER NOT NULL, voided INTEGER NOT NULL DEFAULT 0, user_id INTEGER NOT NULL REFERENCES users(id));
CREATE TABLE IF NOT EXISTS purchase_items(purchase_id INTEGER NOT NULL REFERENCES purchases(id), ingredient_id INTEGER NOT NULL REFERENCES ingredients(id), qty REAL NOT NULL, cost INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS payments(id INTEGER PRIMARY KEY, purchase_id INTEGER NOT NULL REFERENCES purchases(id), amount INTEGER NOT NULL, day TEXT NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id));
CREATE TABLE IF NOT EXISTS expenses(id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL REFERENCES branches(id), category TEXT NOT NULL, amount INTEGER NOT NULL,
  day TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', voided INTEGER NOT NULL DEFAULT 0, user_id INTEGER NOT NULL REFERENCES users(id), shift_id INTEGER REFERENCES shifts(id));
CREATE TABLE IF NOT EXISTS accounts(id INTEGER PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('safe','bank')), branch_id INTEGER UNIQUE REFERENCES branches(id), active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS money_moves(id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id), kind TEXT NOT NULL, amount INTEGER NOT NULL, peer_id INTEGER REFERENCES accounts(id), pair INTEGER,
  note TEXT NOT NULL, voided INTEGER NOT NULL DEFAULT 0, user_id INTEGER NOT NULL REFERENCES users(id), day TEXT NOT NULL, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS settlements(id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id), method TEXT NOT NULL CHECK(method IN ('card','wallet','app')), app_id INTEGER REFERENCES apps(id),
  amount INTEGER NOT NULL, fee INTEGER NOT NULL, note TEXT NOT NULL, voided INTEGER NOT NULL DEFAULT 0, user_id INTEGER NOT NULL REFERENCES users(id), day TEXT NOT NULL, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS purchase_orders(id INTEGER PRIMARY KEY, branch_id INTEGER NOT NULL REFERENCES branches(id), supplier_id INTEGER REFERENCES suppliers(id), status TEXT NOT NULL CHECK(status IN ('requested','ordered','closed')),
  need_day TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', day TEXT NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id));
CREATE TABLE IF NOT EXISTS purchase_order_items(order_id INTEGER NOT NULL REFERENCES purchase_orders(id), ingredient_id INTEGER NOT NULL REFERENCES ingredients(id), qty REAL NOT NULL, PRIMARY KEY(order_id, ingredient_id));
CREATE TABLE IF NOT EXISTS customers(id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL UNIQUE, address TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', opening INTEGER NOT NULL DEFAULT 0, credit_limit INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS customer_payments(id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers(id), branch_id INTEGER REFERENCES branches(id), amount INTEGER NOT NULL, day TEXT NOT NULL, at TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '', voided INTEGER NOT NULL DEFAULT 0, user_id INTEGER NOT NULL REFERENCES users(id), shift_id INTEGER REFERENCES shifts(id), account_id INTEGER REFERENCES accounts(id));
CREATE TABLE IF NOT EXISTS coupons(id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, kind TEXT NOT NULL CHECK(kind IN ('percent','amount','bogo')), value INTEGER NOT NULL, category_id INTEGER REFERENCES categories(id), min_total INTEGER NOT NULL DEFAULT 0,
  from_day TEXT NOT NULL DEFAULT '', to_day TEXT NOT NULL DEFAULT '', max_uses INTEGER, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS returns(id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), shift_id INTEGER REFERENCES shifts(id), day TEXT NOT NULL, at TEXT NOT NULL, amount INTEGER NOT NULL, whole INTEGER NOT NULL, restock INTEGER NOT NULL, note TEXT NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id));
CREATE INDEX IF NOT EXISTS returns_order ON returns(order_id);
CREATE TABLE IF NOT EXISTS return_items(return_id INTEGER NOT NULL REFERENCES returns(id), product_id INTEGER NOT NULL REFERENCES products(id), name_en TEXT NOT NULL, name_ar TEXT NOT NULL, size_en TEXT NOT NULL, size_ar TEXT NOT NULL, qty INTEGER NOT NULL, total INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS purchase_returns(id INTEGER PRIMARY KEY, purchase_id INTEGER NOT NULL REFERENCES purchases(id), day TEXT NOT NULL, amount INTEGER NOT NULL, note TEXT NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id));
CREATE TABLE IF NOT EXISTS purchase_return_items(return_id INTEGER NOT NULL REFERENCES purchase_returns(id), ingredient_id INTEGER NOT NULL REFERENCES ingredients(id), qty REAL NOT NULL, cost INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS stock_requests(id INTEGER PRIMARY KEY, from_id INTEGER NOT NULL REFERENCES branches(id), to_id INTEGER NOT NULL REFERENCES branches(id), status TEXT NOT NULL CHECK(status IN ('new','sent','received','closed')),
  need_day TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', day TEXT NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id), sent_by INTEGER REFERENCES users(id), received_by INTEGER REFERENCES users(id), received_note TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS stock_request_items(request_id INTEGER NOT NULL REFERENCES stock_requests(id), ingredient_id INTEGER NOT NULL REFERENCES ingredients(id), qty REAL NOT NULL, sent REAL NOT NULL DEFAULT 0, received REAL NOT NULL DEFAULT 0, value REAL NOT NULL DEFAULT 0, PRIMARY KEY(request_id, ingredient_id));
CREATE TRIGGER IF NOT EXISTS branch_safe AFTER INSERT ON branches BEGIN INSERT INTO accounts(name,kind,branch_id) VALUES('','safe',NEW.id); END;
INSERT INTO accounts(name,kind,branch_id) SELECT '','safe',id FROM branches WHERE id NOT IN (SELECT branch_id FROM accounts WHERE branch_id IS NOT NULL);
`;
// Every movement of a safe or bank account, read from where it was recorded. Balances are sums of this, so a correction anywhere is a correction here.
const LEDGER = `DROP VIEW IF EXISTS ledger; CREATE VIEW ledger AS
  SELECT 'm'||id AS id, account_id, kind, amount, day, at, peer_id AS detail, note, user_id, NULL AS branch_id, voided AS off FROM money_moves
  UNION ALL SELECT 't'||id, account_id, 'settle', amount, day, at, COALESCE((SELECT name FROM apps WHERE id=app_id), method), note, user_id, NULL, voided FROM settlements
  UNION ALL SELECT 's'||id, account_id, 'shift', counted-left_in, day, closed_at, id, '', closed_by, branch_id, 0 FROM shifts WHERE account_id IS NOT NULL AND counted<>left_in
  UNION ALL SELECT 'd'||d.id, d.account_id, 'drawer', -d.amount, s.day, d.at, NULL, d.note, d.user_id, s.branch_id, 0 FROM drawer_moves d JOIN shifts s ON s.id=d.shift_id WHERE d.account_id IS NOT NULL
  UNION ALL SELECT 'e'||id, account_id, 'expense', -amount, day, at, category, note, user_id, branch_id, voided FROM expenses WHERE account_id IS NOT NULL
  UNION ALL SELECT 'p'||p.id, p.account_id, 'supplier', -p.amount, p.day, p.at, s.name, u.invoice_no, p.user_id, u.branch_id, u.voided FROM payments p JOIN purchases u ON u.id=p.purchase_id JOIN suppliers s ON s.id=u.supplier_id WHERE p.account_id IS NOT NULL
  UNION ALL SELECT 'c'||p.id, p.account_id, 'customer', p.amount, p.day, p.at, c.name, p.note, p.user_id, p.branch_id, p.voided FROM customer_payments p JOIN customers c ON c.id=p.customer_id WHERE p.account_id IS NOT NULL
  UNION ALL SELECT 'o'||p.id, p.account_id, 'supplier', -p.amount, p.day, p.at, s.name, '', p.user_id, NULL, 0 FROM supplier_payments p JOIN suppliers s ON s.id=p.supplier_id WHERE p.account_id IS NOT NULL;`;

export const DEFAULTS = { shop_name: 'T-Lab Boba', currency: 'EGP', timezone: 'Africa/Cairo', tax_rate: '0', day_start_hour: '0', receipt_note: '', delivery_fees: '' };

// Brings a database made by the first version up to date. Runs once, all or nothing.
function upgrade(db) {
  const old = db.prepare("SELECT sql FROM sqlite_master WHERE name='orders'").get();
  if (!old || old.sql.includes("'credit'")) return;
  db.exec('PRAGMA foreign_keys=OFF; BEGIN');
  try {
    if (!old.sql.includes("'app'")) db.exec(`ALTER TABLE products ADD COLUMN options TEXT NOT NULL DEFAULT 'full'; ALTER TABLE sizes ADD COLUMN std_cost INTEGER;
      ALTER TABLE toppings ADD COLUMN std_cost INTEGER; ALTER TABLE suppliers ADD COLUMN opening INTEGER NOT NULL DEFAULT 0;`);
    db.exec(`DROP VIEW IF EXISTS ledger; CREATE TABLE orders_new(${ORDERS});`);
    const cols = db.prepare('PRAGMA table_info(orders)').all().map(c => c.name).join();
    db.exec(`INSERT INTO orders_new(${cols}) SELECT ${cols} FROM orders; DROP TABLE orders; ALTER TABLE orders_new RENAME TO orders; COMMIT`);
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

export function openDb(file) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
  upgrade(db);
  const had = db.prepare("SELECT SUM(name='orders') AS orders, SUM(name='returns') AS returns FROM sqlite_master WHERE type='table'").get();
  db.exec(SCHEMA);
  // Columns added after a shop was already set up.
  for (const [table, column] of [['orders', 'shift_id'], ['orders', 'refund_shift_id'], ['expenses', 'shift_id'], ['payments', 'shift_id'], ...['expenses', 'payments', 'supplier_payments', 'drawer_moves', 'shifts'].map(x => [x, 'account_id'])])
    if (!db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} INTEGER REFERENCES ${column === 'account_id' ? 'accounts' : 'shifts'}(id)`);
  for (const table of ['expenses', 'payments', 'supplier_payments'])
    if (!db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === 'at')) db.exec(`ALTER TABLE ${table} ADD COLUMN at TEXT NOT NULL DEFAULT ''`);
  if (!db.prepare('PRAGMA table_info(purchases)').all().some(c => c.name === 'order_id')) db.exec('ALTER TABLE purchases ADD COLUMN order_id INTEGER REFERENCES purchase_orders(id)');
  if (!db.prepare('PRAGMA table_info(branches)').all().some(c => c.name === 'warehouse')) db.exec('ALTER TABLE branches ADD COLUMN warehouse INTEGER NOT NULL DEFAULT 0');
  // Sales from before the kitchen screen count as already made.
  if (!db.prepare('PRAGMA table_info(orders)').all().some(c => c.name === 'kitchen')) db.exec("ALTER TABLE orders ADD COLUMN kitchen TEXT NOT NULL DEFAULT 'done'; ALTER TABLE orders ADD COLUMN started_at TEXT; ALTER TABLE orders ADD COLUMN ready_at TEXT");
  // What a kitchen batch adds to the stock. A batch named like an ingredient it does not use (Milk base) makes that ingredient.
  if (!db.prepare('PRAGMA table_info(sizes)').all().some(c => c.name === 'makes_id')) db.exec(`ALTER TABLE sizes ADD COLUMN makes_id INTEGER REFERENCES ingredients(id); ALTER TABLE sizes ADD COLUMN makes_qty REAL;
    UPDATE sizes SET makes_id=(SELECT i.id FROM ingredients i JOIN products p ON p.id=sizes.product_id WHERE p.options='prep' AND lower(i.name_en)=lower(p.name_en) AND i.id NOT IN (SELECT ingredient_id FROM recipes WHERE size_id=sizes.id) LIMIT 1)`);
  // Refunds made before returns had their own table.
  if (had.orders && !had.returns) db.exec(`INSERT INTO returns(order_id,shift_id,day,at,amount,whole,restock,note,user_id)
      SELECT id,refund_shift_id,COALESCE(date(refunded_at),day),COALESCE(refunded_at,at),total,1,0,COALESCE(refund_note,''),COALESCE(refunded_by,user_id) FROM orders WHERE status='refunded';
    INSERT INTO return_items SELECT r.id,i.product_id,i.name_en,i.name_ar,i.size_en,i.size_ar,i.qty,i.total FROM returns r JOIN order_items i ON i.order_id=r.order_id`);
  db.exec(LEDGER);
  db.exec(`CREATE INDEX IF NOT EXISTS orders_shift ON orders(shift_id); CREATE INDEX IF NOT EXISTS orders_customer ON orders(customer_id); CREATE INDEX IF NOT EXISTS orders_coupon ON orders(coupon_id); CREATE INDEX IF NOT EXISTS orders_kitchen ON orders(branch_id) WHERE kitchen<>'done';
    CREATE INDEX IF NOT EXISTS customer_paid ON customer_payments(customer_id); CREATE INDEX IF NOT EXISTS return_lines ON return_items(return_id);`);
  db.exec('PRAGMA foreign_keys=ON');
  const put = db.prepare('INSERT OR IGNORE INTO settings VALUES(?,?)');
  for (const [k, v] of Object.entries(DEFAULTS)) put.run(k, v);
  return db;
}

// Example menu. Names, prices and recipes are placeholders to be edited by the owner.
export function loadSampleMenu(db) {
  const add = (sql, ...a) => Number(db.prepare(sql).run(...a).lastInsertRowid);
  const ing = {};
  for (const [k, en, ar, unit, low] of [
    ['black', 'Black tea', 'شاي أسود', 'g', 500], ['green', 'Green tea', 'شاي أخضر', 'g', 500], ['milk', 'Milk', 'حليب', 'ml', 5000],
    ['sugar', 'Brown sugar syrup', 'شراب السكر البني', 'ml', 1500], ['taro', 'Taro powder', 'بودرة تارو', 'g', 800], ['matcha', 'Matcha powder', 'بودرة ماتشا', 'g', 200],
    ['mango', 'Mango puree', 'بيوريه مانجو', 'ml', 1500], ['passion', 'Passion fruit syrup', 'شراب باشن فروت', 'ml', 1000],
    ['pearls', 'Tapioca pearls', 'لؤلؤ التابيوكا', 'g', 2000], ['popping', 'Popping boba', 'بوبينج بوبا', 'g', 1500], ['foam', 'Cheese foam', 'رغوة الجبن', 'ml', 800],
    ['cupM', 'Cup, medium', 'كوب وسط', 'pc', 100], ['cupL', 'Cup, large', 'كوب كبير', 'pc', 100], ['straw', 'Wide straw', 'شاليموه عريض', 'pc', 200]])
    ing[k] = add('INSERT INTO ingredients(name_en,name_ar,unit,low_level) VALUES(?,?,?,?)', en, ar, unit, low);
  const cat = [['Milk tea', 'شاي بالحليب'], ['Fruit tea', 'شاي بالفواكه'], ['Specials', 'مشروبات مميزة']]
    .map(c => add('INSERT INTO categories(name_en,name_ar) VALUES(?,?)', ...c));
  for (const [c, en, ar, m, l, r] of [
    [0, 'Classic milk tea', 'شاي بالحليب كلاسيك', 70, 85, { black: 8, milk: 150, sugar: 25, pearls: 50 }],
    [0, 'Taro milk tea', 'شاي تارو بالحليب', 80, 95, { taro: 30, milk: 180, sugar: 15, pearls: 50 }],
    [0, 'Matcha latte', 'ماتشا لاتيه', 90, 105, { matcha: 5, milk: 200, sugar: 20 }],
    [1, 'Mango green tea', 'شاي أخضر بالمانجو', 75, 90, { green: 6, mango: 60, popping: 40 }],
    [1, 'Passion fruit tea', 'شاي باشن فروت', 75, 90, { green: 6, passion: 40, popping: 40 }],
    [2, 'Brown sugar boba milk', 'حليب بوبا بالسكر البني', 85, 100, { milk: 220, sugar: 40, pearls: 60 }],
    [2, 'Cheese foam black tea', 'شاي أسود برغوة الجبن', 80, 95, { black: 8, sugar: 20, foam: 50 }]]) {
    const p = add('INSERT INTO products(category_id,name_en,name_ar) VALUES(?,?,?)', cat[c], en, ar);
    for (const [sen, sar, price, k, cup] of [['Medium', 'وسط', m, 1, 'cupM'], ['Large', 'كبير', l, 1.4, 'cupL']]) {
      const s = add('INSERT INTO sizes(product_id,name_en,name_ar,price) VALUES(?,?,?,?)', p, sen, sar, price * 100);
      for (const [i, q] of Object.entries(r)) add('INSERT INTO recipes VALUES(?,?,?)', s, ing[i], Math.round(q * k * 10) / 10);
      for (const i of [cup, 'straw']) add('INSERT INTO recipes VALUES(?,?,1)', s, ing[i]);
    }
  }
  for (const [en, ar, price, i, q] of [['Extra pearls', 'لؤلؤ إضافي', 15, 'pearls', 40], ['Popping boba', 'بوبينج بوبا', 20, 'popping', 40], ['Cheese foam', 'رغوة الجبن', 25, 'foam', 40]])
    add('INSERT INTO toppings(name_en,name_ar,price,ingredient_id,qty) VALUES(?,?,?,?,?)', en, ar, price * 100, ing[i], q);
}
