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
