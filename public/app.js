import { t, nm, lang, setLang, applyLang, errText } from './i18n.js';

// ---- helpers ----
// Text always goes in as text nodes, so names typed by staff can never run as code.
const NS = 'http://www.w3.org/2000/svg', SVG = new Set(['svg', 'g', 'rect', 'path', 'line', 'text']);
function h(tag, props, ...kids) {
  const e = SVG.has(tag) ? document.createElementNS(NS, tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked') e[k] = v;
    else if (k === 'width%') e.style.width = v + '%';
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat(3).filter(x => x != null && x !== false));
  return e;
}
const btn = (label, onclick, cls = '', props = {}) => h('button', { type: 'button', class: cls, onclick, ...props }, label);
const root = document.getElementById('app');
let S = null; // data from the server
let branch = null, cart = [], discount = 0, percent = false, orderKey = null;
// The open order and chosen branch survive a page refresh in this tab, for the same user only.
const keep = () => sessionStorage.setItem('open', JSON.stringify({ user: S.user.id, branch, cart, discount, percent, orderKey }));
function restore() {
  try {
    const o = JSON.parse(sessionStorage.getItem('open'));
    if (o?.user === S.user.id) ({ branch, cart, discount, percent, orderKey } = o);
  } catch { sessionStorage.removeItem('open'); }
}

async function api(path, data) {
  let r;
  try { r = await fetch('/api/' + path, data ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) } : {}); }
  catch { throw new Error('network'); }
  const out = await r.json().catch(() => ({ error: 'other' }));
  if (r.ok) return out;
  if (out.error === 'login_required' && S) { S = null; gate(); }
  throw new Error(out.error);
}
const locale = () => (lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB');
const n = (v, d = 0) => v.toLocaleString(locale(), { maximumFractionDigits: d });
const amount = v => (v / 100).toLocaleString(locale(), { minimumFractionDigits: v % 100 ? 2 : 0, maximumFractionDigits: 2 });
const money = v => h('bdi', { class: 'num' }, `${amount(v)} ${S.settings.currency}`);
const measure = (v, unit) => h('bdi', { class: 'num' }, `${n(v, 1)} ${t(unit)}`);
const minor = v => Math.round(Number(v) * 100);
const clock = iso => new Date(iso).toLocaleTimeString(locale(), { timeZone: S.settings.timezone, hour: '2-digit', minute: '2-digit' });
const dayName = d => new Date(d + 'T00:00Z').toLocaleDateString(locale(), { timeZone: 'UTC', day: 'numeric', month: 'short' });
const addDays = (d, k) => new Date(Date.parse(d) + k * 864e5).toISOString().slice(0, 10);
const find = (list, id) => list.find(x => x.id === Number(id));
const on = list => list.filter(x => x.active);
let toastTimer;
function toast(msg) { const e = document.getElementById('toast'); e.textContent = msg; e.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => e.classList.remove('on'), 3500); }
const errorBox = e => h('p', { class: 'err', role: 'alert' }, errText(e.message));

function table(heads, rows, empty) {
  if (!rows.length) return h('p', { class: 'empty' }, empty);
  const end = x => (typeof x === 'object' && x.end ? 'end' : null), label = x => (typeof x === 'object' ? x.end : x);
  return h('div', { class: 'scroll' }, h('table', null, h('thead', null, h('tr', null, heads.map(x => h('th', { class: end(x), scope: 'col' }, label(x))))),
    h('tbody', null, rows.map(r => h('tr', { class: r.off ? 'off' : null }, (r.cells || r).map((c, i) => h('td', { class: end(heads[i]) }, c)))))));
}
const card = (title, actions, ...body) => h('section', { class: 'card' }, h('header', null, h('h2', null, title), actions), body);
const plain = s => String(s).toLowerCase().normalize('NFKD').replace(/[\u064b-\u065f\u0300-\u036f\u0654]/g, '').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
const match = (q, ...texts) => texts.some(x => plain(x).includes(plain(q.trim())));
const searchBox = oninput => h('input', { type: 'search', class: 'search', placeholder: t('search'), 'aria-label': t('search'), oninput: e => oninput(e.target.value) });
// Hides table rows that do not contain the typed text.
const filterRows = box => searchBox(q => box.querySelectorAll('tbody tr').forEach(r => { r.hidden = !match(q, r.textContent); }));
const totals = pairs => h('div', { class: 'totals' }, pairs.map(([a, b]) => h('span', null, a, ' ', h('b', null, b))));
const activeTag = x => h('span', { class: 'tag ' + (x.active ? 'good' : 'off') }, t(x.active ? 'active' : 'inactive'));

// ---- dialogs and forms ----
function dialog(title, body, { submit, action, wide, cancel = t('cancel'), extra, after } = {}) {
  const errors = h('div');
  const d = h('dialog', { class: wide ? 'wide' : null, 'aria-label': title, onclose: () => d.remove() },
    h('form', {
      novalidate: false, onsubmit: async e => {
        e.preventDefault();
        if (!submit) return d.close();
        const b = d.querySelector('button.primary'); b.disabled = true; errors.replaceChildren();
        try { await submit(e.target); d.close(); } catch (x) { if (!(x instanceof Error) || !x.message) throw x; errors.replaceChildren(errorBox(x)); errors.scrollIntoView({ block: 'nearest' }); }
        b.disabled = false;
      }
    }, h('h2', null, title), body, errors, h('div', { class: 'actions' }, extra, btn(cancel, () => d.close()), action && h('button', { class: 'primary' }, action))));
  root.append(d); after?.(d); d.showModal();
  return d;
}
// type: text | number | money | date | password | select | check
function field(f) {
  const common = { name: f.k, required: !f.optional && f.type !== 'check' };
  if (f.type === 'check') return h('label', { class: 'check' }, h('input', { type: 'checkbox', name: f.k, checked: f.value !== 0 && f.value !== false }), f.label);
  const input = f.type === 'select'
    ? h('select', { ...common, onchange: f.onchange }, f.options.map(([v, l]) => h('option', { value: v, selected: String(v) === String(f.value ?? '') }, l)))
    : h('input', {
      ...common, value: f.value ?? '', max: f.max, minlength: f.type === 'password' && !f.any ? 8 : null, maxlength: f.type ? null : 200, dir: f.dir, autocomplete: f.auto || 'off',
      ...(f.type === 'money' ? { type: 'number', min: 0, step: '0.01', inputmode: 'decimal' } : f.type === 'number' ? { type: 'number', min: 0, step: f.step || 'any', inputmode: 'decimal' } : { type: f.type || 'text' })
    });
  return h('label', { class: 'f' }, f.label, input, f.hint && h('span', { class: 'hint' }, f.hint));
}
function values(form, fields) {
  return Object.fromEntries(fields.map(f => {
    const v = form.elements[f.k];
    return [f.k, f.type === 'check' ? v.checked : f.type === 'money' ? minor(v.value) : f.type === 'number' || f.num ? (v.value === '' ? null : Number(v.value)) : v.value];
  }));
}
const formDialog = (title, fields, submit, opts = {}) => dialog(title, h('div', { class: 'two' }, fields.map(field)), { action: t('save'), submit: f => submit(values(f, fields)), ...opts });
const nameFields = x => [{ k: 'name_en', label: t('name_en'), value: x?.name_en, dir: 'ltr' }, { k: 'name_ar', label: t('name_ar'), value: x?.name_ar, dir: 'rtl' }];
const activeField = x => ({ k: 'active', type: 'check', label: t('active'), value: x?.active ?? 1 });
const ingredientOptions = keep => S.ingredients.filter(i => i.active || i.id === keep).map(i => [i.id, `${nm(i)} (${t(i.unit)})`]);
async function saved(refresh = true) { if (refresh) await load(); render(); toast(t('saved')); }
const confirmDialog = (title, msg, action, submit) => dialog(title, h('p', null, msg), { action, submit, cancel: t('keep') });
const oneBranch = () => branch || (S.branches.length === 1 ? S.branches[0].id : null);
const needBranch = f => () => (oneBranch() ? f(oneBranch()) : toast(t('choose_branch')));

// ---- sign in and first run ----
const langButton = () => btn(t('language'), () => { setLang(lang === 'ar' ? 'en' : 'ar'); S ? render() : gate(); }, '', { lang: lang === 'ar' ? 'en' : 'ar' });
async function gate() {
  let st;
  try { st = await api('status'); } catch (e) { root.replaceChildren(h('div', { class: 'gate' }, h('form', null, errorBox(e), btn(t('retry'), gate, 'primary')))); return; }
  const user = { k: 'username', label: t('username'), dir: 'ltr', auto: 'username' };
  const fields = st.setup
    ? [{ k: 'code', label: t('setup_code'), hint: t('setup_code_hint'), dir: 'ltr' }, { k: 'name', label: t('your_name') }, user, { k: 'password', type: 'password', label: t('password'), hint: t('password_hint'), auto: 'new-password' },
      { k: 'branch_en', label: t('first_branch_en'), dir: 'ltr' }, { k: 'branch_ar', label: t('first_branch_ar'), dir: 'rtl' }, { k: 'sample', type: 'check', label: t('sample_menu'), value: 1 }]
    : [user, { k: 'password', type: 'password', any: true, label: t('password'), auto: 'current-password' }];
  const errors = h('div');
  root.replaceChildren(h('div', { class: 'gate' }, h('form', {
    onsubmit: async e => {
      e.preventDefault(); const b = e.target.querySelector('.primary'); b.disabled = true; errors.replaceChildren();
      try { await api(st.setup ? 'setup' : 'login', values(e.target, fields)); await start(); } catch (x) { errors.replaceChildren(errorBox(x)); b.disabled = false; }
    }
  }, h('div', { class: 'brand' }, h('span', { class: 'row' }, h('img', { src: 'icon.svg', alt: '' }), st.shop_name), langButton()), h('h1', null, t(st.setup ? 'setup_title' : 'sign_in')), fields.map(field), errors, h('button', { class: 'primary' }, t(st.setup ? 'create_shop' : 'sign_in')))));
}

// ---- frame ----
const VIEWS = { pos: [posView, 'cashier'], orders: [ordersView, 'cashier'], stock: [stockView, 'manager'], purchases: [purchasesView, 'manager'], expenses: [expensesView, 'manager'], reports: [reportsView, 'manager'], menu: [menuView, 'owner'], settings: [settingsView, 'owner'] };
const RANK = { cashier: 0, manager: 1, owner: 2 };
const allowed = v => VIEWS[v] && RANK[S.user.role] >= RANK[VIEWS[v][1]];
let view, renderId = 0;
async function render() {
  if (!S) return;
  const v = location.hash.slice(1);
  view = allowed(v) ? v : S.user.role === 'cashier' ? 'pos' : 'reports';
  const id = ++renderId, body = h('div', null, h('p', { class: 'empty' }, t('loading')));
  document.title = `${t(view)} · ${S.settings.shop_name}`;
  const pickBranch = S.branches.length > 1 && !['menu', 'settings'].includes(view)
    ? h('select', { 'aria-label': t('branch'), onchange: e => { branch = Number(e.target.value) || null; keep(); render(); } }, h('option', { value: '' }, t('all_branches')), on(S.branches).map(b => h('option', { value: b.id, selected: b.id === branch }, nm(b))))
    : S.user.role !== 'owner' && h('span', { class: 'hint' }, nm(S.branches[0]));
  const tools = h('div', { class: 'row wrap' });
  root.replaceChildren(h('div', { class: 'shell' },
    h('nav', { class: 'side' }, h('div', { class: 'brand' }, h('img', { src: 'icon.svg', alt: '' }), h('span', null, S.settings.shop_name)),
      Object.keys(VIEWS).filter(allowed).map(k => h('a', { href: '#' + k, 'aria-current': k === view ? 'page' : null }, t(k))),
      h('div', { class: 'foot' }, h('div', { class: 'who' }, S.user.name, h('br'), t(S.user.role)), langButton(), btn(t('change_password'), passwordDialog), btn(t('sign_out'), async () => { try { await api('logout', {}); } catch (e) { return toast(errText(e.message)); } S = null; cart = []; discount = 0; orderKey = null; branch = null; sessionStorage.removeItem('open'); gate(); }))),
    h('main', null, h('div', { class: 'top' }, h('h1', null, t(view)), tools, pickBranch), body)));
  root.querySelector('.side [aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  try { const out = await VIEWS[view][0](tools); if (id === renderId) body.replaceChildren(...[out].flat().filter(Boolean)); }
  catch (e) { if (id === renderId && S) body.replaceChildren(errorBox(e), btn(t('retry'), render)); if (!errKnown(e)) console.error(e); }
}
const errKnown = e => /^[a-z_]+$/.test(e.message);
function passwordDialog() {
  formDialog(t('change_password'), [{ k: 'current', type: 'password', any: true, label: t('current_password'), auto: 'current-password' }, { k: 'password', type: 'password', label: t('new_password'), hint: t('password_hint'), auto: 'new-password' }], async v => { await api('password', v); toast(t('saved')); });
}

// ---- cashier ----
let category = null;
const cartTotal = () => cart.reduce((a, l) => a + l.unit * l.qty, 0);
const touch = () => { orderKey = null; }; // an edited order is a new order
function posView() {
  if (!oneBranch()) return card(t('choose_branch_sell'), null, h('div', { class: 'grid' }, on(S.branches).map(b => btn(nm(b), () => { branch = b.id; keep(); render(); }, 'drink'))));
  const sold = on(S.products).filter(p => p.sizes.length && find(S.categories, p.category_id).active);
  if (!sold.length) return h('p', { class: 'empty' }, t('no_menu'));
  const cats = on(S.categories).filter(c => sold.some(p => p.category_id === c.id));
  let q = '';
  const search = searchBox(v => { q = v; draw(); });
  const grid = h('div', { class: 'grid' }), bar = h('div', { class: 'cats' }), cartBox = h('section', { class: 'card cart', 'aria-label': t('order') });
  const draw = () => {
    bar.replaceChildren(...[{ id: null }, ...cats].map(c => btn(c.id ? nm(c) : t('all'), () => { category = c.id; draw(); }, '', { 'aria-pressed': String(category === c.id) })));
    const shown = sold.filter(p => (q ? match(q, p.name_en, p.name_ar) : !category || p.category_id === category));
    grid.replaceChildren(...shown.length ? shown.map(p => h('button', { type: 'button', class: 'drink', onclick: () => drinkDialog(p, drawCart) }, h('b', null, nm(p)), h('span', null, money(p.sizes[0].price)))) : [h('p', { class: 'empty' }, t('no_match'))]);
  };
  const drawCart = () => drawCartInto(cartBox, drawCart);
  draw(); drawCart();
  return h('div', { class: 'pos' }, h('div', null, search, bar, grid), cartBox);
}
const describe = l => [nm(l, 'size'), `${t('sugar')} ${l.sugar}%`, t('ice_' + l.ice), ...l.toppings.map(x => nm(x))].join(lang === 'ar' ? '، ' : ', ');
const stepper = (get, set) => { const s = h('span', { class: 'num' }, get()); const go = d => { set(Math.min(100, Math.max(1, get() + d))); s.textContent = get(); }; return h('div', { class: 'step', role: 'group', 'aria-label': t('qty') }, btn('−', () => go(-1), '', { 'aria-label': '−1' }), s, btn('+', () => go(1), '', { 'aria-label': '+1' })); };
const chips = (label, name, opts, chosen, type = 'radio') => h('fieldset', null, h('legend', null, label), h('div', { class: 'chips' }, opts.map(([v, l]) => h('label', null, h('input', { type, name, value: v, checked: Array.isArray(chosen) ? chosen.includes(v) : v === chosen }), h('span', null, l)))));
function drinkDialog(p, done, old) {
  let qty = old?.qty || 1;
  dialog(nm(p), [
    chips(t('size'), 'size', p.sizes.map(s => [s.id, [nm(s), ' · ', money(s.price)]]), old?.size_id || p.sizes[0].id),
    chips(t('sugar'), 'sugar', [0, 25, 50, 75, 100].map(x => [x, x + '%']), old ? old.sugar : 100),
    chips(t('ice'), 'ice', ['none', 'less', 'normal'].map(x => [x, t('ice_' + x)]), old?.ice || 'normal'),
    on(S.toppings).length && chips(t('toppings'), 'top', on(S.toppings).map(x => [x.id, [nm(x), ' +', money(x.price)]]), old?.toppings.map(x => x.id) || [], 'checkbox'),
    h('div', { class: 'row' }, h('b', null, t('qty')), stepper(() => qty, v => { qty = v; }))
  ].filter(Boolean), {
    action: t(old ? 'save' : 'add_to_order'), submit: f => {
      const d = new FormData(f), s = find(p.sizes, d.get('size')), toppings = d.getAll('top').map(id => find(S.toppings, id));
      const line = { product_id: p.id, size_id: s.id, name_en: p.name_en, name_ar: p.name_ar, size_en: s.name_en, size_ar: s.name_ar, sugar: Number(d.get('sugar')), ice: d.get('ice'), toppings, unit: s.price + toppings.reduce((a, x) => a + x.price, 0), qty };
      if (old) { cart[cart.indexOf(old)] = line; touch(); done(); return; }
      const key = l => JSON.stringify([l.size_id, l.sugar, l.ice, l.toppings.map(x => x.id)]), same = cart.find(l => key(l) === key(line) && l.qty + qty <= 100);
      same ? same.qty += qty : cart.push(line);
      touch(); done();
    }
  });
}
// `discount` holds money in minor units, or hundredths of a percent when `percent` is on.
const discountOf = sub => (percent ? Math.round(sub * discount / 10000) : Math.min(discount, sub));
function drawCartInto(box, redraw) {
  const sub = cartTotal(), cut = () => discountOf(sub);
  if (!cart.length) { discount = 0; percent = false; }
  keep();
  const total = () => sub - cut(), big = h('span', null, money(total()));
  box.replaceChildren(h('header', null, h('h2', null, t('order')), cart.length ? btn(t('clear'), () => confirmDialog(t('clear_order'), t('clear_order_q'), t('clear'), async () => { cart = []; touch(); redraw(); }), 'small danger') : ''),
    h('div', { class: 'lines' }, cart.length ? cart.map((l, i) => h('div', { class: 'line' }, h('div', { class: 'row' }, h('b', null, nm(l)), money(l.unit * l.qty)), h('small', null, describe(l)),
      h('div', { class: 'row' }, stepper(() => l.qty, v => { l.qty = v; touch(); queueMicrotask(redraw); }), h('div', { class: 'row' }, btn(t('edit'), () => { const p = find(S.products, l.product_id); if (p?.sizes.some(s => s.id === l.size_id)) drinkDialog(p, redraw, l); else toast(errText('item_unavailable')); }, 'small'), btn(t('remove'), () => { cart.splice(i, 1); touch(); redraw(); }, 'small danger'))))) : h('p', { class: 'empty' }, t('empty_order'))),
    h('div', { class: 'sum' }, h('div', null, t('subtotal'), money(sub)),
      S.user.role !== 'cashier' && cart.length > 0 && h('div', null, h('label', { for: 'disc' }, t('discount')), h('div', { class: 'row' }, h('input', { id: 'disc', type: 'number', min: 0, step: '0.01', inputmode: 'decimal', value: discount ? discount / 100 : '', oninput: e => { discount = Math.min(percent ? 10000 : sub, Math.max(0, minor(e.target.value) || 0)); touch(); keep(); big.replaceChildren(money(total())); }, onchange: e => { e.target.value = discount ? discount / 100 : ''; } }),
        h('select', { 'aria-label': t('discount_type'), onchange: e => { percent = e.target.value === '%'; discount = Math.min(percent ? 10000 : sub, discount); touch(); redraw(); } }, h('option', { value: '', selected: !percent }, S.settings.currency), h('option', { value: '%', selected: percent }, '%')))),
      h('div', { class: 'big' }, t('total'), big), h('button', { class: 'primary', type: 'button', disabled: !cart.length, onclick: () => payDialog(total(), redraw) }, t('pay'))));
}
function payDialog(total, done) {
  const at = oneBranch(), out = h('b'), cash = h('div', { class: 'two' }, h('label', { class: 'f' }, t('received'), h('input', { name: 'got', type: 'number', min: 0, step: '0.01', inputmode: 'decimal', oninput: () => calc() })), h('div', null, out));
  const notes = [...new Set([total, ...[5000, 10000, 20000].map(x => Math.ceil(total / x) * x)])];
  const quick = h('div', { class: 'cats', role: 'group', 'aria-label': t('received') }, notes.map((x, i) => btn(i ? money(x) : t('exact'), () => { d.querySelector('[name=got]').value = x / 100; calc(); })));
  const d = dialog(t('payment'), [h('p', { class: 'sum' }, h('span', { class: 'big' }, money(total))), chips(t('payment'), 'pay', ['cash', 'card', 'wallet'].map(x => [x, t(x)]), 'cash'), cash, quick], {
    action: t('confirm_payment'), submit: async f => {
      const payment = new FormData(f).get('pay'), got = f.elements.got.value === '' ? null : minor(f.elements.got.value);
      if (payment === 'cash' && got !== null && got < total) throw new Error('cash_short');
      orderKey ||= Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, '0')).join('');
      keep();
      const o = await api('orders', { client_id: orderKey, branch_id: at, payment, discount: discountOf(cartTotal()), expected_total: total, items: cart.map(l => ({ size_id: l.size_id, sugar: l.sugar, ice: l.ice, qty: l.qty, toppings: l.toppings.map(x => x.id) })) });
      cart = []; touch(); done();
      receiptDialog(o, payment === 'cash' && got !== null ? got : null, true);
    }
  });
  const calc = () => { d.querySelector('.err')?.remove(); const v = d.querySelector('[name=got]').value, diff = minor(v) - total; out.replaceChildren(...(v === '' ? [] : [t(diff < 0 ? 'short_by' : 'change'), ' ', money(Math.abs(diff))])); };
  d.addEventListener('change', () => { quick.hidden = cash.hidden = d.querySelector('[name=pay]:checked').value !== 'cash'; if (cash.hidden) d.querySelector('[name=got]').value = ''; calc(); });
}
function receiptDialog(o, got, fresh) {
  const r = (a, b) => h('div', { class: 'r' }, h('span', null, a), b);
  dialog(`${t('order')} #${o.number}`, h('div', { class: 'receipt' }, h('h2', null, S.settings.shop_name), h('p', { class: 'c' }, `${o[`branch_${lang}`]} · #${o.number}`), h('p', { class: 'c' }, h('bdi', null, `${o.day} ${clock(o.at)}`)), h('p', { class: 'c' }, `${t('cashier')}: ${o.cashier}`), h('hr'),
    o.items.map(i => [r(`${i.qty} × ${nm(i)}`, money(i.total)), h('small', null, describe(i))]), h('hr'),
    o.discount > 0 && [r(t('subtotal'), money(o.subtotal)), r(t('discount'), money(-o.discount))], r(h('b', null, t('total')), h('b', null, money(o.total))), o.tax > 0 && r(t('tax_included'), money(o.tax)), r(t('payment'), t(o.payment)),
    got !== null && [r(t('received'), money(got)), r(t('change'), money(got - o.total))], o.status === 'refunded' && [h('hr'), r(h('b', null, t('refunded')), o.refund_note)], S.settings.receipt_note && [h('hr'), h('p', { class: 'c' }, S.settings.receipt_note)]),
    { cancel: t(fresh ? 'new_order' : 'close'), extra: btn(t('print'), () => print(), fresh ? 'primary' : '') });
}

// ---- orders ----
let orderDay = null;
async function ordersView(tools) {
  const day = orderDay || S.today, rows = await api(`orders?day=${day}${branch ? '&branch=' + branch : ''}`);
  tools.append(h('input', { type: 'date', 'aria-label': t('day'), value: day, max: S.today, onchange: e => { orderDay = e.target.value || null; render(); } }));
  const good = rows.filter(o => o.status === 'paid'), sum = l => l.reduce((a, o) => a + o.total, 0);
  const box = h('section', { class: 'card' }, rows.length > 0 && totals([[t('total'), money(sum(good))], ...['cash', 'card', 'wallet'].map(x => [t(x), money(sum(good.filter(o => o.payment === x)))])]), table(['#', t('time'), ...(S.branches.length > 1 && !branch ? [t('branch')] : []), t('items'), t('payment'), t('status'), { end: t('total') }, { end: t('action') }],
    rows.map(o => [n(o.number), h('bdi', null, clock(o.at)), ...(S.branches.length > 1 && !branch ? [nm(o, 'branch')] : []), o.items.map(i => `${i.qty} × ${nm(i)}`).join(lang === 'ar' ? '، ' : ', '), t(o.payment), h('span', { class: 'tag ' + (o.status === 'paid' ? 'good' : 'bad') }, t(o.status)), money(o.total),
      h('div', { class: 'row' }, btn(t('view'), () => receiptDialog(o, null), 'small'), S.user.role !== 'cashier' && o.status === 'paid' && btn(t('refund'), () => formDialog(`${t('refund_order')} #${o.number}`, [{ k: 'note', label: t('reason') }, { k: 'restock', type: 'check', label: t('restock'), value: 0 }], async v => { await api('orders/refund', { id: o.id, ...v }); await saved(false); }, { action: t('refund') }), 'small danger'))]), t('no_orders')));
  if (rows.length) tools.prepend(filterRows(box));
  return box;
}

// ---- stock ----
async function stockView(tools) {
  const b = oneBranch();
  if (!b) return h('p', { class: 'empty' }, t('choose_branch'));
  const { items, moves } = await api('stock?branch=' + b);
  const adjust = kind => () => formDialog(t(kind === 'count' ? 'count_stock' : 'record_waste'), [{ k: 'ingredient_id', type: 'select', num: true, label: t('ingredient'), options: ingredientOptions() }, { k: 'qty', type: 'number', label: t(kind === 'count' ? 'counted_qty' : 'wasted_qty') }, { k: 'note', label: t('note'), optional: true }], async v => { await api('stock/adjust', { ...v, kind, branch_id: b }); await saved(false); }, { after: d => {
    const sel = d.querySelector('select'), info = h('span', { class: 'hint' }), show = () => { const i = find(items, sel.value); info.replaceChildren(t('system_qty'), ': ', i ? measure(i.qty, i.unit) : '0'); };
    sel.after(info); sel.addEventListener('change', show); show();
  } });
  const opts = on(S.branches).map(x => [x.id, nm(x)]);
  tools.append(btn(t('count_stock'), adjust('count')), btn(t('record_waste'), adjust('waste')));
  if (opts.length > 1) tools.append(btn(t('transfer'), () => formDialog(t('transfer'), [{ k: 'from', type: 'select', num: true, label: t('from'), options: opts, value: b }, { k: 'to', type: 'select', num: true, label: t('to'), options: opts, value: opts.find(o => o[0] !== b)[0] }, { k: 'ingredient_id', type: 'select', num: true, label: t('ingredient'), options: ingredientOptions() }, { k: 'qty', type: 'number', label: t('qty') }], async v => { await api('stock/transfer', v); await saved(false); })));
  const tag = i => (i.qty < 0 ? ['bad', 'negative'] : i.qty <= i.low_level ? ['warn', 'low'] : ['good', 'ok']);
  const box = h('section', { class: 'card' }, totals([[t('stock_value'), money(items.reduce((a, i) => a + Math.round(Math.max(0, i.qty) * i.avg_cost), 0))], [t('needs_attention'), n(items.filter(i => i.qty <= i.low_level).length)]]), table([t('ingredient'), t('status'), { end: t('on_hand') }, { end: t('low_level') }, { end: t('value') }], items.map(i => [nm(i), h('span', { class: 'tag ' + tag(i)[0] }, t(tag(i)[1])), measure(i.qty, i.unit), measure(i.low_level, i.unit), money(Math.round(Math.max(0, i.qty) * i.avg_cost))]), t('no_changes')));
  tools.prepend(filterRows(box));
  return [box,
    card(t('recent_changes'), null, table([t('day'), t('type'), t('ingredient'), { end: t('qty') }, t('by'), t('note')], moves.map(m => [dayName(m.day), t('k_' + m.kind), nm(m), h('bdi', { class: 'num' }, `${m.qty > 0 ? '+' : ''}${n(m.qty, 1)} ${t(m.unit)}`), m.user, m.note]), t('no_changes')))];
}

// ---- period picker shared by purchases, expenses and reports ----
let period = 7;
const dates = () => (Array.isArray(period) ? period : [addDays(S.today, 1 - period), S.today]);
const query = () => { const [a, b] = dates(); return `from=${a}&to=${b}${branch ? '&branch=' + branch : ''}`; };
function periodPicker(tools) {
  const [a, b] = dates(), set = i => e => { const d = dates(); if (!e.target.value) return; d[i] = e.target.value; if (d[0] > d[1]) d[1 - i] = d[i]; period = [...d]; render(); };
  tools.append(h('div', { class: 'cats row' }, [[1, 'today'], [7, 'last7'], [30, 'last30']].map(([k, l]) => btn(t(l), () => { period = k; render(); }, '', { 'aria-pressed': String(period === k) }))), h('input', { type: 'date', 'aria-label': t('from'), value: a, max: S.today, onchange: set(0) }), h('input', { type: 'date', 'aria-label': t('to'), value: b, max: S.today, onchange: set(1) }));
  tools.firstChild.style.marginBottom = 0;
}

// ---- purchases and suppliers ----
const branchCell = id => (S.branches.length > 1 && !branch ? [nm(find(S.branches, id))] : []);
const live = rows => rows.filter(x => !x.voided);
const branchHead = () => (S.branches.length > 1 && !branch ? [t('branch')] : []);
const supplierDialog = s => formDialog(t('supplier'), [{ k: 'name', label: t('name'), value: s?.name }, { k: 'phone', type: 'tel', label: t('phone'), value: s?.phone, optional: true, dir: 'ltr' }, activeField(s)], async v => { await api('suppliers', { id: s?.id, ...v }); await saved(); });
function purchaseDialog(b) {
  if (!on(S.suppliers).length) return toast(t('need_supplier'));
  const lines = h('div'), sum = h('b'), paid = field({ k: 'paid', type: 'money', label: t('paid_now'), value: 0 });
  const read = () => [...lines.children].map(r => ({ ingredient_id: Number(r.querySelector('select').value), qty: Number(r.querySelector('[name=q]').value), cost: minor(r.querySelector('[name=c]').value || 0) }));
  const total = () => sum.replaceChildren(t('total'), ' ', money(read().reduce((a, x) => a + x.cost, 0)));
  const add = () => { const r = h('div', { class: 'cells four', style: null }, field({ k: 'i', type: 'select', label: t('ingredient'), options: ingredientOptions() }), field({ k: 'q', type: 'number', label: t('qty') }), field({ k: 'c', type: 'money', label: t('cost') }), btn('×', () => { r.remove(); total(); }, 'danger', { 'aria-label': t('remove') })); lines.append(r); };
  add(); total(); lines.addEventListener('input', total);
  const fields = [{ k: 'supplier_id', type: 'select', num: true, label: t('supplier'), options: on(S.suppliers).map(s => [s.id, s.name]) }, { k: 'day', type: 'date', label: t('day'), value: S.today, max: S.today }, { k: 'invoice_no', label: t('invoice_no'), optional: true }];
  dialog(`${t('add_purchase')} · ${nm(find(S.branches, b))}`, [h('div', { class: 'two' }, fields.map(field)), lines, h('div', { class: 'row' }, btn(t('add_ingredient'), add), sum), paid], { wide: true, action: t('save'), submit: async f => { await api('purchases', { branch_id: b, ...values(f, fields), items: read(), paid: minor(f.elements.paid.value) }); await saved(false); } });
}
async function purchasesView(tools) {
  periodPicker(tools);
  const rows = await api('purchases?' + query());
  return [card(t('purchases'), btn(t('add_purchase'), needBranch(purchaseDialog), 'primary'), rows.length > 0 && totals([[t('total'), money(live(rows).reduce((a, p) => a + p.total, 0))], [t('owed'), money(live(rows).reduce((a, p) => a + p.total - p.paid, 0))]]), table([t('day'), ...branchHead(), t('supplier'), t('invoice_no'), t('items'), { end: t('total') }, { end: t('owed') }, { end: t('action') }],
    rows.map(p => ({ off: p.voided, cells: [dayName(p.day), ...branchCell(p.branch_id), p.supplier, p.invoice_no, p.items.map(i => `${nm(i)} ${n(i.qty, 1)} ${t(i.unit)}`).join(lang === 'ar' ? '، ' : ', '), money(p.total), p.voided ? h('span', { class: 'tag off' }, t('cancelled')) : p.total > p.paid ? money(p.total - p.paid) : h('span', { class: 'tag good' }, t('paid')),
      !p.voided && h('div', { class: 'row' }, p.total > p.paid && btn(t('pay_supplier'), () => formDialog(`${t('pay_supplier')} · ${p.supplier}`, [{ k: 'amount', type: 'money', label: t('amount'), value: (p.total - p.paid) / 100 }], async v => { await api('purchases/pay', { id: p.id, ...v }); await saved(false); }, { action: t('pay_supplier') }), 'small'), btn(t('cancel'), () => confirmDialog(t('cancel_purchase'), t('cancel_purchase_q'), t('cancel_purchase'), async () => { await api('purchases/void', { id: p.id }); await saved(false); }), 'small danger'))] })), t('no_purchases'))),
    card(t('suppliers'), btn(t('add'), () => supplierDialog()), table([t('name'), t('phone'), t('status'), { end: t('action') }], S.suppliers.map(s => [s.name, h('bdi', null, s.phone), activeTag(s), btn(t('edit'), () => supplierDialog(s), 'small')]), t('need_supplier')))];
}

// ---- expenses ----
async function expensesView(tools) {
  periodPicker(tools);
  const rows = await api('expenses?' + query());
  const add = b => formDialog(`${t('add_expense')} · ${nm(find(S.branches, b))}`, [{ k: 'category', type: 'select', label: t('category'), options: ['rent', 'salaries', 'utilities', 'marketing', 'maintenance', 'other'].map(x => [x, t('x_' + x)]) }, { k: 'amount', type: 'money', label: t('amount') }, { k: 'day', type: 'date', label: t('day'), value: S.today, max: S.today }, { k: 'note', label: t('note'), optional: true }], async v => { await api('expenses', { branch_id: b, ...v }); await saved(false); });
  return card(t('expenses'), btn(t('add_expense'), needBranch(add), 'primary'), rows.length > 0 && totals([[t('total'), money(live(rows).reduce((a, e) => a + e.amount, 0))]]), table([t('day'), ...branchHead(), t('category'), t('note'), t('by'), { end: t('amount') }, { end: t('action') }],
    rows.map(e => ({ off: e.voided, cells: [dayName(e.day), ...branchCell(e.branch_id), t('x_' + e.category), e.note, e.user, money(e.amount), e.voided ? h('span', { class: 'tag off' }, t('cancelled')) : btn(t('cancel'), () => confirmDialog(t('cancel_expense'), t('cancel_expense_q'), t('cancel_expense'), async () => { await api('expenses/void', { id: e.id }); await saved(false); }), 'small danger')] })), t('no_expenses')));
}

// ---- reports ----
function columns(days) {
  const [from, to] = dates(), by = new Map(days.map(d => [d.day, d])), all = [];
  for (let d = from; d <= to && all.length < 400; d = addDays(d, 1)) all.push(by.get(d) || { day: d, total: 0, orders: 0 });
  const narrow = innerWidth < 760, W = narrow ? 400 : 900, H = narrow ? 210 : 240, L = 58, B = 26, T = 22, max = Math.max(...all.map(d => d.total)) / 100, p = 10 ** Math.floor(Math.log10(max || 1)), top = [1, 2, 2.5, 5, 10].map(x => x * p).find(x => x >= max) || 1;
  const slot = (W - L) / all.length, w = Math.min(24, Math.max(1, slot - 2)), y = v => H - B - v / 100 / top * (H - B - T), rtl = lang === 'ar', every = Math.ceil(all.length / (narrow ? 4 : 10)), peak = all.reduce((a, d) => (d.total > a.total ? d : a));
  const tip = h('div', { class: 'tip', hidden: true });
  const svg = h('svg', { viewBox: `0 0 ${W} ${H}`, role: 'group', 'aria-label': t('daily_sales') }, [0, .5, 1].map(k => [h('line', { x1: L, x2: W, y1: y(k * top * 100), y2: y(k * top * 100), stroke: '#dfdae8' }), h('text', { x: L - 8, y: y(k * top * 100) + 4, 'text-anchor': 'end' }, n(k * top, 1))]),
    all.map((d, i) => {
      const cx = L + slot * (rtl ? all.length - 1 - i : i) + slot / 2, yy = y(d.total), hh = H - B - yy, r = Math.min(4, w / 2, hh);
      const show = () => { tip.hidden = false; tip.style.left = cx / W * 100 + '%'; tip.style.transform = `translateX(${-cx / W * 100}%)`; tip.replaceChildren(dayName(d.day), ' · ', money(d.total), ` · ${n(d.orders)} ${t('orders')}`); };
      return h('g', { class: 'hit', tabindex: 0, role: 'img', 'aria-label': `${dayName(d.day)}: ${amount(d.total)} ${S.settings.currency}`, onmouseenter: show, onfocus: show, onmouseleave: () => { tip.hidden = true; }, onblur: () => { tip.hidden = true; } },
        h('rect', { x: cx - slot / 2, y: 0, width: slot, height: H, fill: 'transparent' }), hh > 0 && h('path', { class: 'bar', d: `M${cx - w / 2},${H - B}v${r - hh}q0,${-r} ${r},${-r}h${w - 2 * r}q${r},0 ${r},${r}v${hh - r}z` }),
        i % every === 0 && h('text', { x: Math.min(W - 26, cx), y: H - 7, 'text-anchor': 'middle' }, dayName(d.day)), d === peak && d.total > 0 && h('text', { x: Math.min(W - 30, cx), y: yy - 6, 'text-anchor': 'middle' }, amount(d.total)));
    }));
  return [h('div', { class: 'chart' }, svg, tip), h('details', null, h('summary', null, t('show_table')), table([t('day'), { end: t('orders') }, { end: t('sales') }], all.map(d => [d.day, n(d.orders), money(d.total)]), ''))];
}
const barTable = (title, rows, label) => { const max = Math.max(...rows.map(r => r.total)); return card(title, null, table([title, { end: t('orders') }, { end: t('sales') }], rows.map(r => [[label(r), h('span', { class: 'hb', 'width%': r.total / max * 100 })], n(r.orders), money(r.total)]), t('no_sales'))); };
function csv(r) {
  const cell = v => { const s = String(v); return /^[=+\-@\t]/.test(s) && isNaN(s) ? `"'${s.replaceAll('"', '""')}"` : `"${s.replaceAll('"', '""')}"`; };
  const m = v => (v / 100).toFixed(2), rows = [[t('day'), t('orders'), `${t('sales')} (${S.settings.currency})`], ...r.days.map(d => [d.day, d.orders, m(d.total)]), [], [t('best_sellers'), t('sold'), t('before_discount')], ...r.products.map(p => [nm(p), p.qty, m(p.total)]), [], [t('profit_loss')], ...statement(r).map(([a, b]) => [a, '', m(b)])];
  const url = URL.createObjectURL(new Blob(['\ufeff' + rows.map(x => x.map(cell).join(',')).join('\r\n')], { type: 'text/csv' }));
  h('a', { href: url, download: `tlab-${dates().join('-to-')}.csv` }).click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const statement = r => [[t('sales'), r.sales], [t('sales_tax'), -r.tax], [t('net_sales'), r.net, 1], [t('cogs'), -r.cogs], [t('gross_profit'), r.gross_profit, 1], [t('losses'), -r.losses], ...r.expenses.map(e => [t('x_' + e.category), -e.total]), [t('net_profit'), r.profit, 1]].map(([a, b, c]) => [a, b || 0, c]);
async function reportsView(tools) {
  periodPicker(tools);
  const r = await api('report?' + query());
  tools.append(btn(t('csv'), () => csv(r)));
  const stat = (l, v) => h('div', { class: 'card' }, h('span', null, l), h('b', null, v));
  return [h('div', { class: 'stats' }, stat(t('sales'), money(r.sales)), stat(t('orders'), n(r.orders)), stat(t('avg_order'), money(r.orders ? Math.round(r.sales / r.orders) : 0)), stat(t('net_profit'), money(r.profit))),
    dates()[0] !== dates()[1] && card(`${t('daily_sales')} (${S.settings.currency})`, null, r.days.length ? columns(r.days) : h('p', { class: 'empty' }, t('no_sales'))),
    h('div', { class: 'halves' }, card(t('best_sellers'), null, table([t('drinks'), { end: t('sold') }, { end: t('before_discount') }], r.products.map(p => [nm(p), n(p.qty), money(p.total)]), t('no_sales'))),
      card(t('profit_loss'), null, h('table', { class: 'pl' }, h('tbody', null, statement(r).map(([a, b, bold]) => h('tr', { class: bold ? 't' : null }, h('td', null, a), h('td', null, money(b)))))), h('p', { class: 'hint' }, t('refunds_note'), ': ', money(r.refunds)), h('p', { class: 'hint' }, t('payable_note'), ': ', money(r.payable))),
      S.branches.length > 1 && !branch && barTable(t('branches'), r.branches, x => nm(find(S.branches, x.branch_id))), barTable(t('payment'), r.payments, x => t(x.payment)))];
}

// ---- menu ----
function productDialog(p) {
  const sizes = h('div');
  const recipeRow = r => { const e = h('div', { class: 'cells' }, field({ k: 'ri', type: 'select', label: t('ingredient'), options: ingredientOptions(r?.ingredient_id), value: r?.ingredient_id }), field({ k: 'rq', type: 'number', label: t('amount_used'), value: r?.qty }), btn('×', () => e.remove(), 'danger', { 'aria-label': t('remove') })); return e; };
  const sizeBox = s => {
    const recipe = h('div', null, (s?.recipe || []).map(recipeRow));
    const e = h('div', { class: 'box' }, h('div', { class: 'two' }, field({ k: 'sen', label: t('name_en'), value: s?.name_en, dir: 'ltr' }), field({ k: 'sar', label: t('name_ar'), value: s?.name_ar, dir: 'rtl' }), field({ k: 'sp', type: 'money', label: t('price'), value: s ? s.price / 100 : '' })), h('details', { open: !s }, h('summary', null, t('recipe')), recipe, btn(t('add_ingredient'), () => recipe.append(recipeRow()), 'small')), h('div', null, btn(t('remove'), () => e.remove(), 'small danger')));
    e.read = () => { const v = k => e.querySelector(`[name=${k}]`).value; return { id: s?.id, name_en: v('sen'), name_ar: v('sar'), price: minor(v('sp')), recipe: [...recipe.children].map(x => ({ ingredient_id: Number(x.querySelector('select').value), qty: Number(x.querySelector('input').value) })) }; };
    return e;
  };
  sizes.append(...(p?.sizes.length ? p.sizes : [null]).map(sizeBox));
  const fields = [...nameFields(p), { k: 'category_id', type: 'select', num: true, label: t('category'), options: S.categories.map(c => [c.id, nm(c)]), value: p?.category_id }, activeField(p)];
  dialog(p ? nm(p) : t('drinks'), [h('div', { class: 'two' }, fields.map(field)), h('h2', null, t('sizes_prices')), sizes, h('div', null, btn(t('add_size'), () => sizes.append(sizeBox(null))))], { wide: true, action: t('save'), submit: async f => { await api('products', { id: p?.id, ...values(f, fields), sizes: [...sizes.children].map(e => e.read()) }); await saved(); } });
}
const catalogDialog = (path, title, fields) => x => formDialog(title, fields(x), async v => { await api(path, { id: x?.id, ...v }); await saved(); });
async function menuView() {
  const cat = catalogDialog('categories', t('category'), x => [...nameFields(x), activeField(x)]);
  const ing = catalogDialog('ingredients', t('ingredient'), x => [...nameFields(x), { k: 'unit', type: 'select', label: t('unit'), options: ['g', 'ml', 'pc'].map(u => [u, t(u)]), value: x?.unit }, { k: 'low_level', type: 'number', label: t('low_level'), value: x?.low_level ?? 0 }, activeField(x)]);
  const top = catalogDialog('toppings', t('toppings'), x => [...nameFields(x), { k: 'price', type: 'money', label: t('price'), value: x ? x.price / 100 : '' }, { k: 'ingredient_id', type: 'select', num: true, optional: true, label: t('ingredient'), options: [['', t('none')], ...ingredientOptions(x?.ingredient_id)], value: x?.ingredient_id }, { k: 'qty', type: 'number', label: t('amount_used'), value: x?.qty ?? 0 }, activeField(x)]);
  const edit = f => x => btn(t('edit'), () => f(x), 'small');
  const drinks = h('div');
  drinks.append(table([t('drinks'), t('category'), t('price'), t('status'), { end: t('action') }], S.products.map(p => ({ off: !p.active, cells: [nm(p), nm(find(S.categories, p.category_id)), h('div', { class: 'row wrap' }, p.sizes.map(s => h('span', null, nm(s), ' ', money(s.price)))), activeTag(p), edit(productDialog)(p)] })), t('no_menu')));
  return [card(t('drinks'), [S.products.length > 0 && filterRows(drinks), S.categories.length > 0 && btn(t('add'), () => productDialog(), 'primary')], drinks),
    h('div', { class: 'halves' }, card(t('categories'), btn(t('add'), () => cat()), table([t('name'), t('status'), { end: t('action') }], S.categories.map(c => [nm(c), activeTag(c), edit(cat)(c)]), '—')),
      card(t('toppings'), btn(t('add'), () => top()), table([t('name'), t('price'), t('status'), { end: t('action') }], S.toppings.map(x => [nm(x), money(x.price), activeTag(x), edit(top)(x)]), '—'))),
    card(t('ingredients'), btn(t('add'), () => ing()), table([t('name'), t('unit'), { end: t('low_level') }, t('status'), { end: t('action') }], S.ingredients.map(i => [nm(i), t(i.unit), measure(i.low_level, i.unit), activeTag(i), edit(ing)(i)]), '—'))];
}

// ---- settings ----
async function settingsView() {
  const users = await api('users'), s = S.settings;
  const shop = [{ k: 'shop_name', label: t('shop_name'), value: s.shop_name }, { k: 'currency', label: t('currency'), value: s.currency, dir: 'ltr' }, { k: 'timezone', label: t('timezone'), value: s.timezone, dir: 'ltr' }, { k: 'tax_rate', type: 'number', label: t('tax_rate'), value: s.tax_rate, max: 100 }, { k: 'day_start_hour', type: 'number', step: 1, max: 12, label: t('day_start_hour'), hint: t('day_start_hint'), value: s.day_start_hour }, { k: 'receipt_note', label: t('receipt_note'), value: s.receipt_note, optional: true }];
  const br = catalogDialog('branches', t('branch'), x => [...nameFields(x), activeField(x)]);
  const staff = u => formDialog(t('staff'), [{ k: 'name', label: t('name'), value: u?.name }, { k: 'username', label: t('username'), value: u?.username, dir: 'ltr' }, { k: 'role', type: 'select', label: t('role'), options: ['cashier', 'manager', 'owner'].map(r => [r, t(r)]), value: u?.role }, { k: 'branch_id', type: 'select', num: true, label: t('branch'), options: S.branches.map(b => [b.id, nm(b)]), value: u?.branch_id }, { k: 'password', type: 'password', label: t(u ? 'new_password_optional' : 'password'), hint: t('password_hint'), optional: !!u, auto: 'new-password' }, activeField(u)], async v => { await api('users', { id: u?.id, ...v }); await saved(); }, { after: d => { const role = d.querySelector('[name=role]'), show = () => { d.querySelector('[name=branch_id]').closest('label').hidden = role.value === 'owner'; }; role.addEventListener('change', show); show(); } });
  return [card(t('shop'), btn(t('edit'), () => formDialog(t('shop'), shop, async v => { await api('settings', v); await saved(); })), h('table', null, h('tbody', null, shop.map(f => h('tr', null, h('td', null, f.label), h('td', null, h('bdi', null, f.value || '—'))))))),
    card(t('branches'), btn(t('add'), () => br()), table([t('name'), t('status'), { end: t('action') }], S.branches.map(b => [nm(b), activeTag(b), btn(t('edit'), () => br(b), 'small')]), '')),
    card(t('staff'), btn(t('add'), () => staff()), table([t('name'), t('username'), t('role'), t('branch'), t('status'), { end: t('action') }], users.map(u => [u.name, h('bdi', null, u.username), t(u.role), u.branch_id ? nm(find(S.branches, u.branch_id)) : t('all_branches'), activeTag(u), btn(t('edit'), () => staff(u), 'small')]), ''))];
}

// ---- start ----
async function load() { S = await api('bootstrap'); if (branch && !on(S.branches).some(b => b.id === branch)) branch = null; }
async function start() { await load(); restore(); if (branch && !on(S.branches).some(b => b.id === branch)) branch = null; if (S.user.role !== 'owner') branch = S.user.branch_id; await render(); }
addEventListener('hashchange', render);
// Tablets stay open for days: pick up the new date and menu changes when the screen is used again.
document.addEventListener('visibilitychange', async () => { if (!document.hidden && S && !cart.length && !document.querySelector('dialog')) try { await load(); render(); } catch { } });
applyLang();
start().catch(gate);
