import { inflateRawSync } from 'node:zlib';

// Reads the read-only Easacc copy (an HTML page saved by the owner) and loads it into a new, empty shop.
// The page is only ever treated as text: nothing in it is run. Never commit a real copy to git.
const minor = v => Math.round(Number(v) * 100);
const bad = () => { throw new Error('import_unreadable'); };
const num = v => (v !== '' && Number.isFinite(Number(v)) ? Number(v) : bad());
const block = (html, name) => new RegExp('\\b' + name + '=`([^`]*)`').exec(html)?.[1].trim().split('\n').map(l => l.trim()).filter(Boolean) || [];
const pairs = s => [...(s || '').matchAll(/\[(["'])(.*?)\1,\s*(?:'([^']*)'|(-?[\d.]+))\]/g)].map(m => [m[2], m[3] ?? m[4]]);

export function parseCopy(html) {
  if (typeof html !== 'string') bad();
  const totals = block(html, 'BR').map(l => l.split('|')).map(r => ({ name: r[0].replace(/\s*\(.*\)/, ''), sales: minor(num(r[1])), cash: minor(num(r[2])), card: minor(num(r[3])), credit: minor(num(r[4])), discount: minor(num(r[5])), orders: num(r[6]) }));
  if (!totals.length || totals.length > 100) bad();

  // Daily sales. The column titles may be short forms of the branch names.
  const heads = [.../'الإجمالي',((?:'[^']+',?)+)\]\.map/.exec(html)?.[1].matchAll(/'([^']+)'/g) || []].map(m => totals.find(b => b.name === m[1]) || totals.find(b => b.name.includes(m[1])));
  const rows = block(html, 'D').map(l => l.split(' '));
  const year = Number(/<title>[\s\S]*?\b(20\d\d)\b/.exec(html)?.[1]) || new Date().getUTCFullYear();
  const newest = rows.reduce((a, r) => (r[0] > a ? r[0] : a), ''), first = rows[0]?.[0] || newest;
  const days = rows.flatMap(([d, ...cells]) => {
    if (!/^\d\d-\d\d$/.test(d) || cells.length !== heads.length || heads.includes(undefined)) bad();
    return cells.flatMap((x, i) => (x === '-' ? [] : [{ branch: heads[i].name, day: `${d > first ? year - 1 : year}-${d}`, sales: minor(num(x.split(':')[0])), orders: num(x.split(':')[1]) }]));
  });

  // Items priced 'A' or 'P' use a shared price list written once in the page.
  const shared = Object.fromEntries([...html.matchAll(/p==='([A-Z])'\?'([^']+)'/g)].map(m => [m[1], m[2]]));
  const menu = [], toppings = new Map(), skipped = [], review = [], fees = [];
  let category = '';
  for (const line of block(html, 'M')) {
    if (line[0] === '#') { category = line.slice(1).trim(); continue; }
    const [rawName, price = '', costs = '', mark] = line.split('|');
    const name = rawName.replace(/\*$/, '').replace(/\s*\([^)]*\)$/, '').trim();
    const list = (shared[price] || price).split(',').map(x => { const k = x.lastIndexOf(':'); return [x.slice(0, k), x.slice(k + 1)]; });
    if (/^Delivery fees/i.test(name)) { fees.push(...new Set(list.map(x => num(x[1])))); continue; }
    // Offers, staff meals and tests are entered in Easacc as items with a zero or negative price.
    if (/^(PREPARATION|Events|bundles)/i.test(category) || /^(bundles|Perishment|printer test)/i.test(name) || list.some(([, v]) => v === '' || !(Number(v) >= 0))) { skipped.push(`${category}: ${name}`); continue; }
    const cost = costs.split(',');
    const sizes = list.map(([size, v], i) => {
      let c = cost[i] ? minor(num(cost[i])) : null;
      // Costs that Easacc itself marks for review are dropped when they are zero or above the price.
      if (c !== null && mark === '!' && (c === 0 || c > minor(v))) { c = null; review.push(`${category}: ${name}`); }
      return { name: size === 'سعر' ? '' : size, price: minor(v), cost: c };
    });
    const extra = /^extras$/i.test(category) || /^Extra (Boba|Sago)$/i.test(name);
    if (extra && sizes.length === 1) { toppings.set(name.toLowerCase(), { ...sizes[0], title: name }); continue; }
    const top = Math.max(...sizes.map(s => s.price));
    const options = /ice cream|bakery|general|spiro/i.test(category) ? 'none' : /hot/i.test(category) ? 'sugar' : top < 10000 ? 'none' : 'full';
    menu.push({ category, name, sizes, options });
  }

  const units = { ml: 'ml', gm: 'g' };
  const stock = block(html, 'W').map(l => l.split('|')).map(([, name, unit, qty, avg, total]) => ({
    name, unit: units[unit.toLowerCase()] || 'pc', qty: num(qty),
    avg: (num(qty) > 0 ? num(total) / num(qty) : num(avg)) * 100 // the listed average is rounded, the total is not
  }));
  for (const s of stock) if (s.qty < 0 || s.avg < 0) review.push(s.name);
  const stockBranch = /مخزون ([^:<]+):/.exec(html)?.[1].trim();

  // The first pair in each table is its heading row.
  const table = id => pairs(html.split('\n').find(l => l.startsWith(`$('${id}').innerHTML=`))).slice(1);
  const suppliers = table('sp').flatMap(([name, v]) => (Number(v) === 0
    ? name.split('،').map(x => ({ name: x.replace(/\(.*?\)/, '').trim(), balance: 0 }))
    : [{ name, balance: minor(num(v)) }]));
  const apps = table('ap').map(([name, v]) => (/%/.test(v) ? { name, percent: parseFloat(v), fixed: 0 } : { name, percent: 0, fixed: minor(parseFloat(v)) }));
  return { totals, days, menu, toppings: [...toppings.values()].map(x => ({ name: x.title, price: x.price, cost: x.cost })), skipped: [...new Set(skipped)], review: [...new Set(review)], fees, stock, stockBranch, suppliers, apps };
}

// Must run inside a transaction, on a shop that has no branches yet.
export function loadCopy(db, data, userId, today) {
  const add = (sql, ...a) => Number(db.prepare(sql).run(...a).lastInsertRowid);
  const now = new Date().toISOString(), branches = new Map();
  for (const b of data.totals) branches.set(b.name, add('INSERT INTO branches(name_en,name_ar) VALUES(?,?)', b.name, b.name));
  const dates = data.days.map(d => d.day).sort();
  for (const d of data.days) add('INSERT INTO history(branch_id,day,sales,orders) VALUES(?,?,?,?)', branches.get(d.branch), d.day, d.sales, d.orders);
  if (dates.length) for (const b of data.totals) add('INSERT INTO history_totals VALUES(?,?,?,?,?,?,?,?,?)', branches.get(b.name), dates[0], dates.at(-1), b.sales, b.cash, b.card, b.credit, b.discount, b.orders);

  const cats = new Map();
  for (const p of data.menu) {
    if (!cats.has(p.category)) cats.set(p.category, add('INSERT INTO categories(name_en,name_ar) VALUES(?,?)', p.category, p.category));
    const id = add('INSERT INTO products(category_id,name_en,name_ar,options) VALUES(?,?,?,?)', cats.get(p.category), p.name, p.name, p.options);
    for (const s of p.sizes) add('INSERT INTO sizes(product_id,name_en,name_ar,price,std_cost) VALUES(?,?,?,?,?)', id, s.name || 'Regular', s.name || 'عادي', s.price, s.cost);
  }
  for (const t of data.toppings) add('INSERT INTO toppings(name_en,name_ar,price,std_cost) VALUES(?,?,?,?)', t.name, t.name, t.price, t.cost);
  const at = branches.get(data.stockBranch);
  for (const s of data.stock) {
    const id = add('INSERT INTO ingredients(name_en,name_ar,unit) VALUES(?,?,?)', s.name, s.name, s.unit), avg = Math.max(0, s.avg);
    if (!at) continue;
    add('INSERT INTO stock VALUES(?,?,?,?)', at, id, s.qty, avg);
    if (s.qty) add("INSERT INTO stock_moves(branch_id,ingredient_id,kind,qty,value,user_id,day,at) VALUES(?,?,'opening',?,?,?,?,?)", at, id, s.qty, s.qty * avg, userId, today, now);
  }
  for (const s of data.suppliers) add('INSERT INTO suppliers(name,opening) VALUES(?,?)', s.name, s.balance);
  for (const a of data.apps) add('INSERT INTO apps(name,percent,fixed) VALUES(?,?,?)', a.name, a.percent, a.fixed);
  if (data.fees.length) add("UPDATE settings SET value=? WHERE key='delivery_fees'", data.fees.toSorted((a, b) => a - b).join(','));
  return {
    branches: data.totals.length, sales: data.days.reduce((a, d) => a + d.sales, 0), orders: data.days.reduce((a, d) => a + d.orders, 0),
    products: data.menu.length, toppings: data.toppings.length, ingredients: data.stock.length, suppliers: data.suppliers.length, apps: data.apps.length,
    no_cost: data.menu.filter(p => p.sizes.some(s => s.cost === null)).length, skipped: data.skipped, review: data.review
  };
}

// ---- the recipes and branch stock sheet (.xlsx) ----
const xml = s => s.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (m, d, x, k) => (k ? { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }[k] ?? m : String.fromCodePoint(d ? Number(d) : parseInt(x, 16))));
const words = s => [...s.matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map(m => xml(m[1])).join('');
function unzip(buf) {
  const files = new Map(), end = buf.lastIndexOf('PK\x05\x06', undefined, 'latin1');
  if (end < 0) bad();
  for (let i = buf.readUInt16LE(end + 10), p = buf.readUInt32LE(end + 16); i > 0; i--) {
    const [n, x, c] = [28, 30, 32].map(o => buf.readUInt16LE(p + o)), at = buf.readUInt32LE(p + 42), start = at + 30 + buf.readUInt16LE(at + 26) + buf.readUInt16LE(at + 28);
    const raw = buf.subarray(start, start + buf.readUInt32LE(p + 20)), method = buf.readUInt16LE(p + 10);
    files.set(buf.toString('utf8', p + 46, p + 46 + n), () => (method ? inflateRawSync(raw, { maxOutputLength: 20e6 }) : raw).toString('utf8'));
    p += 46 + n + x + c;
  }
  return name => files.get(name)?.() ?? '';
}
// Every sheet as { name, rows }, where a row is a list of texts and numbers.
function readXlsx(buf) {
  const file = unzip(buf), attr = (s, k) => xml(new RegExp(`\\b${k}="([^"]*)"`).exec(s)?.[1] ?? '');
  const shared = [...file('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => words(m[1]));
  const paths = new Map([...file('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\s[^>]*>/g)].map(([r]) => [attr(r, 'Id'), attr(r, 'Target').replace(/^\/?(xl\/)?/, 'xl/')]));
  return [...file('xl/workbook.xml').matchAll(/<sheet\s[^>]*>/g)].map(([s]) => ({
    name: attr(s, 'name'), rows: [...file(paths.get(attr(s, 'r:id'))).matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)].map(([, r = '']) => {
      const row = [];
      for (const [, a, body = ''] of r.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const col = [...attr(a, 'r').replace(/\d/g, '')].reduce((k, l) => k * 26 + l.charCodeAt(0) - 64, 0) - 1, v = /<v>([^<]*)<\/v>/.exec(body)?.[1], type = attr(a, 't');
        row[col] = type === 'inlineStr' ? words(body) : v === undefined ? '' : type === 's' ? shared[v] : type ? xml(v) : Number(v);
      }
      return Array.from(row, x => (typeof x === 'string' ? x.trim() : x ?? ''));
    })
  }));
}

export function parseSheet(base64) {
  if (typeof base64 !== 'string') bad();
  const sheets = readXlsx(Buffer.from(base64, 'base64')), called = w => sheets.find(s => s.name.includes(w)) || bad();
  const col = (s, name) => { const i = (s.rows[0] || []).indexOf(name); return i < 0 ? bad() : i; };
  const r = called('المقادير'), at = ['الفئة', 'الصنف', 'الحجم', 'الخامة', 'الكمية', 'الوحدة', 'سعر الوحدة (ج.م)'].map(x => col(r, x));
  const recipes = r.rows.slice(1).map(row => at.map(i => row[i] ?? '')).filter(x => x[1]).map(([category, item, size, ingredient, qty, unit, price]) => ({ category, item: String(item), size: size === 'حجم واحد' ? '' : String(size), ingredient, qty: num(qty), unit, price: num(price) * 100 }));
  const q = called('كمية'), v = called('قيمة'), from = col(q, 'الوحدة') + 1, branches = q.rows[0].slice(from, col(q, 'الإجمالي'));
  const values = new Map(v.rows.slice(1).map(x => [x[0], x])), where = branches.map(b => col(v, b));
  const stock = q.rows.slice(1).filter(x => x[0]).map(x => ({ name: x[0], unit: x[from - 1], cells: branches.map((b, i) => ({ qty: num(x[from + i]), value: num((values.get(x[0]) || bad())[where[i]]) * 100 })) }));
  if (!recipes.length || !stock.length) bad();
  return { recipes, branches, stock };
}

const UNITS = { ml: 'ml', gm: 'g' };
// Packs used in recipes, in the g or ml of the stock item. Easacc counts a 330 ml can.
const PACKS = { '1.5l bottle': 1500, 'bag 1kg': 1000, can: 330 };
const median = a => a.toSorted((x, y) => x - y)[Math.floor(a.length / 2)] ?? 0;

// Must run inside a transaction. Matches items by their Easacc names; may be run again with a newer sheet.
export function loadSheet(db, data, userId, today) {
  const all = (sql, ...a) => db.prepare(sql).all(...a), run = (sql, ...a) => db.prepare(sql).run(...a), add = (sql, ...a) => Number(run(sql, ...a).lastInsertRowid);
  const low = s => s.toLowerCase(), review = [], skipped = [], units = new Map(data.stock.map(s => [s.name, low(s.unit)]));
  const ingredients = new Map(all('SELECT id,name_en FROM ingredients').map(i => [low(i.name_en), i.id]));
  for (const s of data.stock) if (!ingredients.has(low(s.name))) ingredients.set(low(s.name), add('INSERT INTO ingredients(name_en,name_ar,unit) VALUES(?,?,?)', s.name, s.name, UNITS[low(s.unit)] || 'pc'));

  // One recipe for each item and size. Repeated lines add up, as they do in Easacc.
  const groups = new Map(), listed = new Map(); // listed: the price used in recipes, for one g, ml or piece
  for (const r of data.recipes) {
    const key = JSON.stringify([r.category, r.item, r.size]), unit = low(r.unit), own = units.get(r.ingredient), id = ingredients.get(low(r.ingredient)), label = `${r.category}: ${[r.item, r.size].filter(Boolean).join(' ')}`;
    if (!groups.has(key)) groups.set(key, { ...r, label, use: new Map() });
    const k = !unit || unit === own ? 1 : UNITS[own] && PACKS[unit];
    if (!id || !k) { review.push(`${label}: ${r.ingredient} (${r.qty} ${r.unit})`); continue; }
    if (r.price > 0) listed.set(r.ingredient, r.price / k);
    const use = groups.get(key).use; use.set(id, (use.get(id) || 0) + r.qty * k);
  }
  const write = (size, use) => { run('DELETE FROM recipes WHERE size_id=?', size); for (const [i, q] of use) if (q > 0) run('INSERT INTO recipes VALUES(?,?,?)', size, i, q); };
  const sizes = all("SELECT s.id, s.name_en AS size, p.id AS product, p.name_en AS item, c.name_en AS category FROM sizes s JOIN products p ON p.id=s.product_id JOIN categories c ON c.id=p.category_id WHERE s.active=1 AND p.active=1 AND p.options<>'prep'");
  const toppings = all('SELECT id,name_en FROM toppings'), taken = new Set(), count = { recipes: 0, toppings: 0, preps: 0 }, left = [];
  const place = (g, same) => {
    const mine = sizes.filter(s => same(s.category, g.category) && same(s.item, g.item));
    const s = mine.find(x => same(x.size, g.size || 'Regular')) || (mine.length === 1 && [...groups.values()].filter(x => x.category === g.category && x.item === g.item).length === 1 ? mine[0] : null);
    if (!s || taken.has(s.id)) return false;
    taken.add(s.id); write(s.id, g.use); count.recipes++; return true;
  };
  for (const g of groups.values()) if (g.use.size && g.category !== 'PREPARATION' && !place(g, (a, b) => a === b)) left.push(g);
  for (const g of left) {
    if (place(g, (a, b) => low(a) === low(b))) continue;
    const top = /^extras$/i.test(g.category) && toppings.find(x => low(x.name_en) === low(g.item));
    if (!top) { skipped.push(g.label); continue; }
    if (g.use.size > 1) { review.push(`${g.label} (${g.use.size} خامات)`); continue; } // an extra holds one ingredient; its fixed cost stays
    const [[i, q]] = g.use; run('UPDATE toppings SET ingredient_id=?, qty=? WHERE id=?', i, q, top.id); count.toppings++;
  }

  // Kitchen batches (a boba pot, brewed tea) take ingredients when they are made, not when a drink is sold.
  for (const g of groups.values()) {
    if (g.category !== 'PREPARATION' || !g.use.size) continue;
    const cat = all('SELECT id FROM categories WHERE name_en=?', g.category)[0]?.id ?? add("INSERT INTO categories(name_en,name_ar) VALUES(?,'تحضير')", g.category);
    const product = all("SELECT id FROM products WHERE category_id=? AND name_en=? AND options='prep'", cat, g.item)[0]?.id ?? add("INSERT INTO products(category_id,name_en,name_ar,options) VALUES(?,?,?,'prep')", cat, g.item, g.item);
    const name = g.size || 'Regular';
    // A batch named like an ingredient it does not use makes that ingredient.
    const own = ingredients.get(low(g.item)), makes = own && !g.use.has(own) ? own : null;
    write(all('SELECT id FROM sizes WHERE product_id=? AND name_en=?', product, name)[0]?.id ?? add('INSERT INTO sizes(product_id,name_en,name_ar,price,makes_id) VALUES(?,?,?,0,?)', product, name, g.size || 'عادي', makes), g.use);
    count.preps++;
  }

  // Stock is loaded only where nothing has moved yet, so a later run never undoes real work.
  const branches = new Map(all('SELECT id,name_en FROM branches').map(b => [low(b.name_en), b.id])), loaded = [], kept = [], odd = new Map(), now = new Date().toISOString();
  data.branches.forEach((name, b) => {
    const at = branches.get(low(name));
    if (!at || all("SELECT 1 FROM stock_moves WHERE branch_id=? AND kind<>'opening' LIMIT 1", at).length) { kept.push(name); return; }
    run('DELETE FROM stock_moves WHERE branch_id=?', at); run('DELETE FROM stock WHERE branch_id=?', at);
    for (const s of data.stock) {
      const { qty, value } = s.cells[b], id = ingredients.get(low(s.name)), usual = median(s.cells.filter(c => c.qty > 0 && c.value > 0).map(c => c.value / c.qty)) || listed.get(s.name) || 0;
      // With nothing on hand, or a price below zero, use the usual price of the other branches, or the one in the recipes.
      const avg = qty > 0 && value >= 0 ? value / qty : value / qty > 0 ? value / qty : usual;
      // Worth a look: a price below zero, missing, far above the other branches, or over 5 for one g or ml.
      if (value / qty < 0 || (qty > 0 && !value && usual) || (usual && avg > usual * 5) || (qty && UNITS[low(s.unit)] && avg > 500)) odd.set(s, [...(odd.get(s) || []), `${name} ${Math.round(value / qty * 10) / 1000 || 0}`]);
      run('INSERT INTO stock VALUES(?,?,?,?)', at, id, qty, avg);
      if (qty) run("INSERT INTO stock_moves(branch_id,ingredient_id,kind,qty,value,user_id,day,at) VALUES(?,?,'opening',?,?,?,?,?)", at, id, qty, qty * avg, userId, today, now);
    }
    loaded.push(name);
  });
  for (const [s, where] of odd) review.push(`${s.name} (${s.unit}): ${where.join('، ')}`);
  return { ...count, loaded, kept, review, skipped, no_recipe: sizes.filter(s => !taken.has(s.id)).map(s => `${s.category}: ${s.item}${s.size === 'Regular' ? '' : ' ' + s.size}`) };
}
