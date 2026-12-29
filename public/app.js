import { t, nm, lang, setLang, applyLang, errText } from './i18n.js';
import { couponCut } from './offers.js';
import { icon, art } from './icons.js';
import { createChat } from './assistant.js';
import { findItems } from './sounds.js';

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
// The item's photo, or a drawing of it until there is one.
const picture = p => { const c = find(S.categories, p.category_id); return h('span', { class: 'pic' }, p.image ? h('img', { src: `/api/products/image?id=${p.id}&v=${p.image}`, alt: '', loading: 'lazy' }) : art(`${p.name_en} ${p.name_ar}`, c ? `${c.name_en} ${c.name_ar}` : '')); };
const btn = (label, onclick, cls = '', props = {}) => h('button', { type: 'button', class: cls, onclick, ...props }, label);
const root = document.getElementById('app');
let S = null; // data from the server
const chat = createChat({ h, btn, icon, t, api, errText, info: () => ({ on: S?.assistant, branch }) });
let branch = null, cart = [], discount = 0, percent = false, orderKey = null, sale = { type: 'dine_in', app: null, fee: 0 };
// The open order and chosen branch survive a page refresh in this tab, for the same user only.
const keep = () => sessionStorage.setItem('open', JSON.stringify({ user: S.user.id, branch, cart, discount, percent, orderKey, sale }));
function restore() {
  try {
    const o = JSON.parse(sessionStorage.getItem('open'));
    if (o?.user === S.user.id) ({ branch, cart, discount, percent, orderKey, sale = sale } = o);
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
const measure = (v, unit) => h('bdi', { class: 'num' }, `${v < 0 ? '\u200e' : ''}${n(v, 1)} ${t(unit)}`);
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
  const end = x => (typeof x === 'object' && x.end ? 'end' : null), label = x => x.end ?? x;
  return h('div', { class: 'scroll' }, h('table', null, h('thead', null, h('tr', null, heads.map(x => h('th', { class: end(x), scope: 'col' }, label(x))))),
    h('tbody', null, rows.map(r => h('tr', { class: r.off ? 'off' : r.kind }, (r.cells || r).map((c, i) => h('td', { class: end(heads[i]) }, c)))))));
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
function dialog(title, body, { submit, action, wide, cancel = t('cancel'), extra, after, head } = {}) {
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
    }, head || h('h2', null, title), body, errors, h('div', { class: 'actions' }, extra, btn(cancel, () => d.close()), action && h('button', { class: 'primary' }, action))));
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
    return [f.k, f.type === 'check' ? v.checked : f.type === 'money' ? (f.optional && v.value === '' ? null : minor(v.value)) : f.type === 'number' || f.num ? (v.value === '' ? null : Number(v.value)) : v.value];
  }));
}
const formDialog = (title, fields, submit, opts = {}) => dialog(title, h('div', { class: 'two' }, fields.map(field)), { action: t('save'), submit: f => submit(values(f, fields)), ...opts });
const nameFields = x => [{ k: 'name_en', label: t('name_en'), value: x?.name_en, dir: 'ltr' }, { k: 'name_ar', label: t('name_ar'), value: x?.name_ar, dir: 'rtl' }];
const activeField = x => ({ k: 'active', type: 'check', label: t('active'), value: x?.active ?? 1 });
const ingredientOptions = keep => S.ingredients.filter(i => i.active || i.id === keep).map(i => [i.id, `${nm(i)} (${t(i.unit)})`]);
const base64 = async file => { const u = new Uint8Array(await file.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
const fileField = (label, hint, accept, required) => { const input = h('input', { type: 'file', accept, required }); return Object.assign(h('label', { class: 'f' }, label, input, h('span', { class: 'hint' }, hint)), { input }); };
const sheetField = required => fileField(t('sheet_file'), t('sheet_hint'), '.xlsx', required);
async function saved(refresh = true) { if (refresh) await load(); render(); toast(t('saved')); }
const confirmDialog = (title, msg, action, submit) => dialog(title, h('p', null, msg), { action, submit, cancel: t('keep') });
const oneBranch = () => branch || (S.branches.length === 1 ? S.branches[0].id : null);
const sells = b => !find(S.branches, b)?.warehouse;
const branchTiles = (title, list = on(S.branches)) => card(title, null, h('div', { class: 'grid' }, list.map(b => btn([icon('branch'), h('b', null, nm(b))], () => { branch = b.id; keep(); render(); }, 'place'))));
const needBranch = f => () => (oneBranch() ? f(oneBranch()) : toast(t('choose_branch')));

// ---- sign in and first run ----
const langButton = () => btn(t('language'), () => { setLang(lang === 'ar' ? 'en' : 'ar'); S ? render() : gate(); }, '', { lang: lang === 'ar' ? 'en' : 'ar' });
async function gate() {
  chat.end();
  let st;
  try { st = await api('status'); } catch (e) { root.replaceChildren(h('div', { class: 'gate' }, h('form', null, errorBox(e), btn(t('retry'), gate, 'primary')))); return; }
  const user = { k: 'username', label: t('username'), dir: 'ltr', auto: 'username' };
  const fields = st.setup
    ? [{ k: 'code', label: t('setup_code'), hint: t('setup_code_hint'), dir: 'ltr' }, { k: 'name', label: t('your_name') }, user, { k: 'password', type: 'password', label: t('password'), hint: t('password_hint'), auto: 'new-password' },
      { k: 'branch_en', label: t('first_branch_en'), dir: 'ltr' }, { k: 'branch_ar', label: t('first_branch_ar'), dir: 'rtl' }, { k: 'start', type: 'select', label: t('start_with'), options: ['copy', 'backup', 'sample', 'empty'].map(x => [x, t('start_' + x)]) }]
    : [user, { k: 'password', type: 'password', any: true, label: t('password'), auto: 'current-password' }];
  const errors = h('div'), fileBox = fileField(t('copy_file'), t('copy_hint'), '.html,text/html', true), sheetBox = sheetField(false), backupBox = fileField(t('backup_file'), t('backup_file_hint'), '.db', true);
  const sync = form => { // only the inputs for the chosen start are shown and required
    const copy = form.elements.start.value === 'copy', old = form.elements.start.value === 'backup';
    backupBox.hidden = backupBox.input.disabled = !old;
    for (const k of ['name', 'username', 'password']) { const e = form.elements[k]; e.disabled = e.closest('label').hidden = old; }
    for (const x of [fileBox, sheetBox]) x.hidden = x.input.disabled = !copy;
    for (const k of ['branch_en', 'branch_ar']) { const e = form.elements[k]; e.disabled = e.closest('label').hidden = copy || old; }
  };
  root.replaceChildren(h('div', { class: 'gate' }, h('form', {
    onchange: e => st.setup && sync(e.currentTarget),
    onsubmit: async e => {
      e.preventDefault(); const b = e.target.querySelector('.primary'); b.disabled = true; errors.replaceChildren();
      try {
        const v = values(e.target, fields);
        if (v.start === 'backup') {
          let r;
          try { r = await fetch('/api/restore', { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-setup-code': encodeURI(v.code.trim()) }, body: backupBox.input.files[0] }); } catch { throw new Error('network'); }
          if (!r.ok) throw new Error((await r.json().catch(() => ({ error: 'other' }))).error);
          await gate(); return toast(t('restored'));
        }
        if (st.setup) { v.sample = v.start === 'sample'; if (v.start === 'copy') v.copy = await fileBox.input.files[0].text(); }
        const sheet = !fileBox.hidden && st.setup && sheetBox.input.files[0] && await base64(sheetBox.input.files[0]);
        const r = await api(st.setup ? 'setup' : 'login', v);
        let more = null, failed = null;
        if (sheet) try { more = await api('import-sheet', { sheet }); } catch (x) { failed = x; } // the shop exists by now; the sheet can be loaded again from Settings
        await start();
        if (r.imported) importedDialog(r.imported, more, failed);
      } catch (x) { errors.replaceChildren(errorBox(x)); b.disabled = false; }
    }
  }, h('div', { class: 'brand' }, h('span', { class: 'row' }, h('img', { src: 'icon.svg', alt: '' }), st.shop_name), langButton()), h('h1', null, t(st.setup ? 'setup_title' : 'sign_in')), fields.map(field), st.setup && [fileBox, sheetBox, backupBox], errors, h('button', { class: 'primary' }, t(st.setup ? 'create_shop' : 'sign_in')))));
  if (st.setup) sync(root.querySelector('form'));
}
const names = (title, list) => list.length > 0 && h('details', null, h('summary', null, `${title} (${n(list.length)})`), h('ul', null, list.map(x => h('li', { dir: 'auto' }, x))));
const sheetSummary = r => [h('h2', null, t('sheet_title')), table([t('items'), { end: t('qty') }], [[t('with_recipe'), n(r.recipes)], [t('toppings'), n(r.toppings)], [t('prep'), n(r.preps)], [t('stock_loaded'), n(r.loaded.length)]], ''),
  names(t('stock_kept'), r.kept), names(t('review_sheet'), r.review), names(t('no_recipe_list'), r.no_recipe), names(t('skipped_sheet'), r.skipped)];
function importedDialog(r, more, failed) {
  dialog(t('imported_title'), [table([t('items'), { end: t('qty') }], [[t('sales'), money(r.sales)], [t('invoices'), n(r.orders)], ...['branches', 'products', 'toppings', 'ingredients', 'suppliers', 'apps'].map(k => [t(k === 'products' ? 'drinks' : k), n(r[k])]), [t('no_cost'), n(r.no_cost)]], ''),
    names(t('review_list'), r.review), names(t('skipped_list'), r.skipped), failed && errorBox(failed), more ? sheetSummary(more) : h('p', { class: 'hint' }, t('no_recipes'))], { cancel: t('close') });
}

// ---- frame ----
const VIEWS = { home: [homeView, 'manager'], shift: [shiftView, 'cashier'], pos: [posView, 'cashier'], kitchen: [kitchenView, 'cashier'], prep: [prepView, 'cashier'], orders: [ordersView, 'cashier'], stock: [stockView, 'manager'], requests: [requestsView, 'manager'], purchases: [purchasesView, 'manager'], expenses: [expensesView, 'manager'], money: [moneyView, 'manager'], customers: [customersView, 'manager'], returns: [returnsView, 'manager'], reports: [reportsView, 'manager'], menu: [menuView, 'owner'], settings: [settingsView, 'owner'] };
// The menu follows the work: sell, stock, money, set-up.
const GROUPS = [['', ['home']], ['g_sell', ['pos', 'kitchen', 'orders', 'shift', 'returns', 'customers']], ['g_stock', ['stock', 'requests', 'purchases', 'prep']], ['g_money', ['money', 'expenses', 'reports']], ['g_setup', ['menu', 'settings']]];
const TABS = { cashier: ['pos', 'kitchen', 'orders', 'shift'], manager: ['home', 'pos', 'stock', 'orders'], owner: ['home', 'reports', 'stock', 'money'] };
const slim = matchMedia('(max-width:1100px)'), railed = () => S.user.role === 'cashier' || slim.matches;
slim.addEventListener('change', () => { if (S) root.querySelector('.shell')?.classList.toggle('rail', railed()); });
const RANK = { cashier: 0, manager: 1, owner: 2 };
const allowed = v => VIEWS[v] && RANK[S.user.role] >= RANK[VIEWS[v][1]] && (v !== 'requests' || S.places.length > 1);
let view, renderId = 0;
async function render() {
  if (!S) return;
  const v = location.hash.slice(1).split('/')[0];
  view = allowed(v) ? v : S.user.role === 'cashier' ? 'pos' : 'home';
  if (view !== 'customers') customer = null;
  const id = ++renderId, body = h('div', null, h('p', { class: 'empty' }, t('loading')));
  document.title = `${t(view)} · ${S.settings.shop_name}`;
  const pickBranch = S.branches.length > 1 && !['menu', 'settings', 'money', 'customers'].includes(view)
    ? h('select', { 'aria-label': t('branch'), onchange: e => { branch = Number(e.target.value) || null; keep(); render(); } }, h('option', { value: '' }, t('all_branches')), on(S.branches).map(b => h('option', { value: b.id, selected: b.id === branch }, nm(b))))
    : S.user.role !== 'owner' && h('span', { class: 'hint' }, nm(S.branches[0]));
  const tools = h('div', { class: 'row wrap' });
  root.replaceChildren(h('div', { class: 'shell' + (railed() ? ' rail' : '') },
    h('nav', { class: 'side', 'aria-label': t('menu_word') }, h('div', { class: 'brand' }, h('img', { src: 'icon.svg', alt: '' }), h('span', null, S.settings.shop_name)),
      GROUPS.map(([g, list]) => [g && S.user.role !== 'cashier' && list.some(allowed) && h('span', { class: 'group' }, t(g)), list.filter(allowed).map(navLink)]),
      h('button', { type: 'button', class: 'me', onclick: meDialog }, h('span', { class: 'face', 'aria-hidden': 'true' }, S.user.name.trim()[0]), h('span', null, h('b', null, S.user.name), h('small', null, t(S.user.role))))),
    h('nav', { class: 'tabs', 'aria-label': t('menu_word') }, TABS[S.user.role].map(navLink), btn([icon('more'), h('span', null, t('more'))], moreDialog, TABS[S.user.role].includes(view) ? '' : 'on')),
    h('main', { class: 'v-' + view }, h('div', { class: 'top' }, h('h1', null, t(view)), tools, pickBranch), body), chatty() && chat.button()));
  root.querySelector('.side [aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  try { const out = await VIEWS[view][0](tools); if (id === renderId) { body.replaceChildren(...[out].flat().filter(Boolean)); body.querySelector('.rtabs [aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' }); } }
  catch (e) { if (id === renderId && S) body.replaceChildren(errorBox(e), btn(t('retry'), render)); if (!errKnown(e)) console.error(e); }
}
// Not on the selling screens, and not for a manager until the owner has turned it on.
const chatty = () => !['pos', 'kitchen'].includes(view) && (S.assistant || (S.user.role === 'owner' && S.assistant === false));
const navLink = k => h('a', { href: '#' + k, 'aria-current': k === view ? 'page' : null }, icon(k), h('span', null, t(k)));
const signOut = async () => { try { await api('logout', {}); } catch (e) { return toast(errText(e.message)); } S = null; cart = []; discount = 0; orderKey = null; branch = null; sale = freshSale(); sessionStorage.removeItem('open'); gate(); };
const accountButtons = close => h('div', { class: 'account' }, btn([icon('lang'), t('language')], () => { close(); setLang(lang === 'ar' ? 'en' : 'ar'); chat.relabel(); render(); }, '', { lang: lang === 'ar' ? 'en' : 'ar' }), btn([icon('key'), t('change_password')], () => { close(); passwordDialog(); }), btn([icon('out'), t('sign_out')], () => { close(); signOut(); }, 'danger'));
function meDialog() { const d = dialog(`${S.user.name} · ${t(S.user.role)}`, accountButtons(() => d.close()), { cancel: t('close') }); }
function moreDialog() { const d = dialog(t('more'), [GROUPS.map(([, list]) => list.filter(allowed)).filter(x => x.length).map(list => h('div', { class: 'pages', onclick: e => { if (e.target.closest('a')) d.close(); } }, list.map(navLink))), accountButtons(() => d.close())], { cancel: t('close') }); }
const errKnown = e => /^[a-z_]+$/.test(e.message);
function passwordDialog() {
  formDialog(t('change_password'), [{ k: 'current', type: 'password', any: true, label: t('current_password'), auto: 'current-password' }, { k: 'password', type: 'password', label: t('new_password'), hint: t('password_hint'), auto: 'new-password' }], async v => { await api('password', v); toast(t('saved')); });
}

// ---- home: how today is going and what is waiting ----
async function homeView() {
  const r = await api('overview' + (branch ? '?branch=' + branch : '')), of = d => r.days.find(x => x.day === d) || { total: 0, orders: 0 }, now = of(r.day), week = Array.from({ length: 7 }, (_, i) => of(addDays(r.day, -1 - i)).total);
  const branchName = id => nm(find(S.branches, id)), go = (k, label, hint, tone = 'warn') => h('a', { href: '#' + k, class: 'todo ' + tone }, icon(k), h('span', null, h('b', null, label), hint && h('small', null, hint)));
  const { todo } = r, short = todo.low.reduce((a, x) => a + x.n, 0), closed = r.branches.filter(b => !b.open);
  const waiting = [
    todo.late.length > 0 && go('shift', `${t('not_closed')}: ${n(todo.late.length)}`, todo.late.map(branchName).join('، '), 'bad'),
    todo.requests > 0 && allowed('requests') && go('requests', `${t('requests_waiting')}: ${n(todo.requests)}`),
    todo.to_approve > 0 && go('purchases', `${t('orders_to_approve')}: ${n(todo.to_approve)}`),
    short > 0 && go('stock', `${t('short_items')}: ${n(short)}`, S.branches.length > 1 && !branch ? todo.low.sort((a, b) => b.n - a.n).slice(0, 3).map(x => `${branchName(x.branch_id)} ${n(x.n)}`).join('، ') : null)
  ].filter(Boolean);
  const top = Math.max(1, ...r.branches.map(b => b.total)), small = (l, v) => h('div', null, h('span', null, l), h('b', null, v));
  return [h('div', { class: 'home' },
    h('section', { class: 'card hero' }, h('span', null, t('sales_today')), h('strong', null, money(now.total)), h('div', { class: 'facts' }, small(t('invoices'), n(now.orders)), small(t('avg_order'), money(now.orders ? Math.round(now.total / now.orders) : 0)), small(t('all_yesterday'), money(of(addDays(r.day, -1)).total)), small(t('day_average'), money(Math.round(week.reduce((a, x) => a + x, 0) / 7))))),
    h('section', { class: 'card' }, h('header', null, h('h2', null, t('needs_you'))), waiting.length ? waiting : h('p', { class: 'fine' }, icon('check'), t('all_good')))),
  h('div', { class: 'quick' }, ['pos', 'purchases', 'expenses', 'orders', 'reports'].map(k => h('a', { href: '#' + k }, icon(k), h('span', null, t('q_' + k))))),
  h('div', { class: 'home' }, h('div', { class: 'stack' }, card(`${t('last14')} (${S.settings.currency})`, h('a', { href: '#reports' }, t('all_reports')), r.days.length ? columns(r.days, addDays(r.day, -13), r.day) : h('p', { class: 'empty' }, t('no_sales'))), card(t('best_today'), null, bestList(r.products))),
    r.branches.length > 1 && card(t('branches_today'), closed.length > 0 && h('span', { class: 'hint' }, `${n(r.branches.length - closed.length)} / ${n(r.branches.length)} ${t('open_now')}`), h('div', { class: 'shops' }, r.branches.map(b => h('button', { type: 'button', onclick: () => { branch = b.branch_id; keep(); render(); } }, h('span', { class: 'row' }, h('b', null, branchName(b.branch_id)), h('span', { class: 'tag ' + (b.open ? 'good' : 'off') }, t(b.open ? 'open_now' : 'closed_now')), money(b.total)), h('span', { class: 'track' }, b.total > 0 && h('span', { class: 'hb', 'width%': b.total / top * 100 })), h('small', null, `${n(b.orders)} ${t('invoice_n')}`))))))];
}
const bestList = list => (list.length ? h('div', { class: 'best' }, list.map(x => { const p = find(S.products, x.product_id); return h('div', null, picture(p), h('span', null, h('b', null, nm(p)), h('small', null, `${t('sold_n')}: ${n(x.qty)} · ${catOf(p.id)}`))); })) : h('p', { class: 'empty' }, t('no_sales_today')));

// ---- cashier ----
const freshSale = () => ({ type: 'dine_in', app: null, fee: 0 });
// Drinks in different categories often share a name, so the category is shown with it.
const catOf = id => { const c = find(S.categories, find(S.products, id)?.category_id); return c ? nm(c) : ''; };
const heldKey = () => 'held:' + S.user.id;
const held = () => { try { return JSON.parse(localStorage.getItem(heldKey())) || []; } catch { return []; } };
const setHeld = l => localStorage.setItem(heldKey(), JSON.stringify(l));
let category; // the tab the cashier chose; until then the page opens on what sells most
const cartTotal = () => cart.reduce((a, l) => a + l.unit * l.qty, 0);
const touch = () => { orderKey = null; }; // an edited order is a new order
async function posView(tools) {
  if (S.branches.length === 1 && !sells(oneBranch())) return h('p', { class: 'empty' }, t('warehouse_note'));
  if (!oneBranch() || !sells(oneBranch())) return branchTiles(t('choose_branch_sell'), on(S.branches).filter(x => !x.warehouse));
  const [{ open, last_left }, popular] = await Promise.all([api('shift?branch=' + oneBranch()), api('popular?branch=' + oneBranch())]);
  if (!open) return closedCard(last_left);
  const sold = on(S.products).filter(p => p.options !== 'prep' && p.sizes.length && find(S.categories, p.category_id).active);
  if (!sold.length) return h('p', { class: 'empty' }, t('no_menu'));
  const cats = on(S.categories).filter(c => sold.some(p => p.category_id === c.id));
  const best = popular.map(id => sold.find(p => p.id === id)).filter(Boolean);
  let tab = category === 'all' || cats.some(c => c.id === category) ? category : best.length < 4 ? 'all' : 'top';
  let q = '';
  const search = searchBox(v => { q = v; draw(); });
  const grid = h('div', { class: 'grid' }), bar = h('div', { class: 'cats kinds' }), cartBox = h('section', { class: 'card cart', 'aria-label': t('order') });
  const draw = () => {
    const pick = (id, label, pic) => btn([pic, label], () => { tab = category = id; q = search.value = ''; draw(); scrollTo(0, 0); }, '', { 'aria-pressed': String(!q && tab === id) });
    bar.replaceChildren(...[best.length >= 4 && pick('top', t('most_sold'), icon('star')), pick('all', t('all'), icon('grid')), ...cats.map(c => pick(c.id, nm(c), picture(sold.find(p => p.category_id === c.id))))].filter(Boolean));
    const shown = !q && tab === 'top' ? best : q ? findItems(sold, p => match(q, p.name_en, p.name_ar, catOf(p.id)), q, p => p.name_en) : sold.filter(p => tab === 'all' || p.category_id === tab);
    grid.replaceChildren(...shown.length ? shown.map(p => h('button', { type: 'button', class: 'drink', 'data-id': p.id, onclick: () => (p.options === 'none' && p.sizes.length === 1 ? addLine(plainLine(p), drawCart) : drinkDialog(p, drawCart)) }, picture(p), h('b', null, nm(p)), (q || !cats.some(c => c.id === tab)) && h('small', null, catOf(p.id)), h('span', { class: 'price' }, p.sizes.length > 1 && h('small', null, t('from_price'), ' '), money(Math.min(...p.sizes.map(x => x.price)))))) : [h('p', { class: 'empty' }, t('no_match'))]);
    marks();
  };
  // How many of each item are in the order, shown on its picture.
  const marks = () => grid.querySelectorAll('.drink').forEach(e => { const k = cart.filter(l => l.product_id === Number(e.dataset.id)).reduce((a, l) => a + l.qty, 0); e.querySelector('.count')?.remove(); if (k) e.append(h('span', { class: 'count' }, n(k))); });
  const showCart = on => { cartBox.classList.toggle('open', on); document.body.classList.toggle('locked', on); };
  const cartBar = h('button', { type: 'button', class: 'cartbar', onclick: () => showCart(true) });
  tools.append(search);
  const drawCart = () => { drawCartInto(cartBox, drawCart, () => showCart(false)); marks(); const k = cart.reduce((a, l) => a + l.qty, 0); cartBar.hidden = !k; if (!k) showCart(false); cartBar.replaceChildren(h('span', { class: 'count' }, n(k)), h('b', null, t('show_order')), money(cartTotal())); };
  draw(); drawCart();
  return [open.late && h('p', { class: 'note gap' }, `${t('shift_late')} ${dayName(open.day)}. `, h('a', { href: '#shift' }, t('close_day'))), h('div', { class: 'pos' }, h('div', null, bar, grid), cartBox), cartBar];
}
const describe = (l, brief) => { const o = find(S.products, l.product_id)?.options || 'full'; return [catOf(l.product_id), nm(l, 'size'), o !== 'none' && !(brief && l.sugar === 100) && `${t('sugar')} ${l.sugar}%`, o === 'full' && !(brief && l.ice === 'normal') && t('ice_' + l.ice), ...l.toppings.map(x => nm(x))].filter(Boolean).join(lang === 'ar' ? '، ' : ', '); };
const stepper = (get, set) => { const s = h('span', { class: 'num' }, get()); const go = d => { set(Math.min(100, Math.max(1, get() + d))); s.textContent = get(); }; return h('div', { class: 'step', role: 'group', 'aria-label': t('qty') }, btn('−', () => go(-1), '', { 'aria-label': '−1' }), s, btn('+', () => go(1), '', { 'aria-label': '+1' })); };
const chips = (label, name, opts, chosen, type = 'radio', cls = '') => h('fieldset', null, h('legend', null, label), h('div', { class: 'chips ' + cls }, opts.map(([v, l]) => h('label', null, h('input', { type, name, value: v, checked: Array.isArray(chosen) ? chosen.includes(v) : v === chosen }), h('span', null, l)))));
const plainLine = p => { const s = p.sizes[0]; return { product_id: p.id, size_id: s.id, name_en: p.name_en, name_ar: p.name_ar, size_en: s.name_en, size_ar: s.name_ar, sugar: 100, ice: 'normal', toppings: [], unit: s.price, qty: 1 }; };
function addLine(line, done) {
  const key = l => JSON.stringify([l.size_id, l.sugar, l.ice, l.toppings.map(x => x.id)]), same = cart.find(l => key(l) === key(line) && l.qty + line.qty <= 100);
  same ? same.qty += line.qty : cart.push(line);
  touch(); done();
}
function drinkDialog(p, done, old) {
  let qty = old?.qty || 1;
  const read = f => { const d = new FormData(f), s = find(p.sizes, d.get('size')), toppings = d.getAll('top').map(id => find(S.toppings, id)); return { d, s, toppings, unit: s.price + toppings.reduce((a, x) => a + x.price, 0) }; };
  const d = dialog(nm(p), [
    chips(t('size'), 'size', p.sizes.map(s => [s.id, [h('b', null, nm(s)), money(s.price)]]), old?.size_id || p.sizes[0].id, 'radio', 'big'),
    p.options !== 'none' && chips(t('sugar'), 'sugar', [0, 25, 50, 75, 100].map(x => [x, x + '%']), old ? old.sugar : 100, 'radio', 'even'),
    p.options === 'full' && chips(t('ice'), 'ice', ['none', 'less', 'normal'].map(x => [x, t('ice_' + x)]), old?.ice || 'normal', 'radio', 'even'),
    p.options !== 'none' && on(S.toppings).length > 0 && chips(t('toppings'), 'top', on(S.toppings).map(x => [x.id, [h('b', null, nm(x)), h('small', null, '+', amount(x.price))]]), old?.toppings.map(x => x.id) || [], 'checkbox', 'extra'),
    ].filter(Boolean), {
    head: h('header', { class: 'dh' }, picture(p), h('div', null, h('h2', null, nm(p)), h('small', null, catOf(p.id)))), extra: stepper(() => qty, v => { qty = v; price(); }),
    action: t(old ? 'save' : 'add_to_order'), submit: f => {
      const { d, s, toppings, unit } = read(f);
      const line = { product_id: p.id, size_id: s.id, name_en: p.name_en, name_ar: p.name_ar, size_en: s.name_en, size_ar: s.name_ar, sugar: Number(d.get('sugar') ?? 100), ice: d.get('ice') ?? 'normal', toppings, unit, qty };
      if (old) { cart[cart.indexOf(old)] = line; touch(); done(); return; }
      addLine(line, done);
    }
  });
  const price = () => d.querySelector('button.primary').replaceChildren(t(old ? 'save' : 'add_to_order'), ' · ', money(read(d.querySelector('form')).unit * qty));
  d.classList.add('drinkd'); d.addEventListener('change', price); price();
}
// `discount` holds money in minor units, or hundredths of a percent when `percent` is on.
const discountOf = sub => sale.coupon ? couponCut(sale.coupon, cart.map(l => { const p = find(S.products, l.product_id); return { category_id: p?.category_id, price: p?.sizes.find(s => s.id === l.size_id)?.price ?? l.unit, unit: l.unit, qty: l.qty }; })) : (percent ? Math.round(sub * discount / 10000) : Math.min(discount, sub));
function drawCartInto(box, redraw, back) {
  const sub = cartTotal(), cut = () => discountOf(sub);
  if (!cart.length) { discount = 0; percent = false; sale.coupon = null; }
  const app = sale.type === 'delivery' && find(on(S.apps), sale.app), fees = S.settings.delivery_fees.split(',').filter(Boolean).map(x => minor(x));
  if (!app) sale.app = null;
  if (sale.type !== 'delivery' || app || !fees.includes(sale.fee)) sale.fee = 0;
  const set = x => { Object.assign(sale, x); touch(); redraw(); }, list = held().filter(x => x.branch === oneBranch());
  keep();
  const total = () => sub - cut() + sale.fee, big = h('span', null, money(total()));
  const askCoupon = () => formDialog(t('add_coupon'), [{ k: 'code', label: t('coupon_code'), dir: 'ltr' }], async v => { const x = await api('coupon?code=' + encodeURIComponent(v.code)); discount = 0; set({ coupon: x }); }, { action: t('apply') });
  const hold = () => { setHeld([...held(), { branch: oneBranch(), at: new Date().toISOString(), cart, discount, percent, sale }]); cart = []; sale = freshSale(); touch(); redraw(); toast(t('held_ok')); };
  const extra = (k, label, act, props) => btn([icon(k), h('span', null, label)], act, '', props);
  const editLine = l => { const p = find(S.products, l.product_id); if (p?.sizes.some(s => s.id === l.size_id)) drinkDialog(p, redraw, l); else toast(errText('item_unavailable')); };
  const setQty = (l, i, v) => { if (v < 1) cart.splice(i, 1); else l.qty = Math.min(100, v); touch(); redraw(); };
  box.replaceChildren(h('header', null, btn(t('back_to_items'), back, 'small back'), h('h2', null, t('order')), cart.length ? btn(t('clear'), () => confirmDialog(t('clear_order'), t('clear_order_q'), t('clear'), async () => { cart = []; sale = freshSale(); touch(); redraw(); }), 'small danger') : ''),
    h('div', { class: 'types', role: 'group', 'aria-label': t('order_type') }, ['dine_in', 'takeaway', 'delivery'].map(x => btn([icon(x), t(x)], () => set({ type: x }), '', { 'aria-pressed': String(sale.type === x) }))),
    sale.type === 'delivery' && h('div', { class: 'two tight' }, h('label', { class: 'f' }, t('app'), h('select', { onchange: e => set({ app: Number(e.target.value) || null }) }, h('option', { value: '' }, t('no_app')), on(S.apps).map(x => h('option', { value: x.id, selected: x.id === sale.app }, x.name)))),
      !app && fees.length > 0 && h('label', { class: 'f' }, t('delivery_fee'), h('select', { onchange: e => set({ fee: Number(e.target.value) }) }, [0, ...fees].map(x => h('option', { value: x, selected: x === sale.fee }, amount(x)))))) || '',
    sale.customer && h('div', { class: 'row who' }, [icon('user'), h('span', null, h('b', null, h('bdi', null, sale.customer.name)), ' ', h('bdi', { class: 'hint' }, sale.customer.phone)), btn('×', () => set({ customer: null }), 'small', { 'aria-label': t('remove_customer') })]) || '',
    h('div', { class: 'lines' }, cart.length ? cart.map((l, i) => h('div', { class: 'line' }, picture(find(S.products, l.product_id) || l), h('button', { type: 'button', class: 'what', onclick: () => editLine(l), 'aria-label': `${t('edit')} ${nm(l)}` }, h('b', null, nm(l)), h('small', null, describe(l, true))), h('b', { class: 'cost' }, money(l.unit * l.qty)),
      h('div', { class: 'step', role: 'group', 'aria-label': t('qty') }, btn(l.qty === 1 ? icon('trash') : '−', () => setQty(l, i, l.qty - 1), '', { 'aria-label': l.qty === 1 ? t('remove') : '−1' }), h('span', { class: 'num' }, l.qty), btn('+', () => setQty(l, i, l.qty + 1), '', { 'aria-label': '+1' })))) : h('div', { class: 'none' }, icon('pos'), t('empty_order'))),
    h('div', { class: 'extras' }, !sale.customer && extra('user', t('customer'), () => customerPicker(x => set({ customer: x }))), !sale.coupon && extra('coupon', t('coupon'), askCoupon, { disabled: !cart.length }), extra('hold', t('hold'), hold, { disabled: !cart.length }), list.length > 0 && extra('orders', `${t('held')} (${n(list.length)})`, () => heldDialog(list, redraw))),
    h('div', { class: 'sum' }, (cut() > 0 || sale.fee > 0 || S.user.role !== 'cashier') && h('div', null, t('subtotal'), money(sub)),
      cart.length > 0 && sale.coupon && h('div', null, h('span', null, t('coupon'), ' ', h('bdi', null, sale.coupon.code)), h('div', { class: 'row' }, cut() ? money(-cut()) : h('span', { class: 'tag warn' }, t('coupon_no_cut')), btn('×', () => set({ coupon: null }), 'small', { 'aria-label': t('remove') }))),
      S.user.role !== 'cashier' && cart.length > 0 && !sale.coupon && h('div', null, h('label', { for: 'disc' }, t('discount')), h('div', { class: 'row' }, h('input', { id: 'disc', type: 'number', min: 0, step: '0.01', inputmode: 'decimal', value: discount ? discount / 100 : '', oninput: e => { discount = Math.min(percent ? 10000 : sub, Math.max(0, minor(e.target.value) || 0)); touch(); keep(); big.replaceChildren(money(total())); }, onchange: e => { e.target.value = discount ? discount / 100 : ''; } }),
        h('select', { 'aria-label': t('discount_type'), onchange: e => { percent = e.target.value === '%'; discount = Math.min(percent ? 10000 : sub, discount); touch(); redraw(); } }, h('option', { value: '', selected: !percent }, S.settings.currency), h('option', { value: '%', selected: percent }, '%')))),
      sale.fee > 0 && h('div', null, t('delivery_fee'), money(sale.fee)),
      h('div', { class: 'big' }, t('total'), big), h('button', { class: 'primary', type: 'button', disabled: !cart.length, onclick: () => payDialog(total(), redraw) }, t('pay'))));
}
function heldDialog(list, redraw) {
  const drop = x => setHeld(held().filter(y => y.at !== x.at));
  const d = dialog(t('held'), table([t('time'), t('items'), { end: t('total') }, { end: t('action') }], list.map(x => [h('bdi', null, clock(x.at)), x.cart.map(l => `${l.qty} × ${nm(l)}`).join(lang === 'ar' ? '، ' : ', '), money(x.cart.reduce((a, l) => a + l.unit * l.qty, 0)),
    h('div', { class: 'row' }, btn(t('open'), () => { if (cart.length) return toast(t('finish_first')); ({ cart, discount, percent, sale } = x); touch(); drop(x); d.close(); redraw(); }, 'small'), btn(t('remove'), () => confirmDialog(t('clear_order'), t('clear_order_q'), t('remove'), async () => { drop(x); d.close(); redraw(); }), 'small danger'))]), ''), { cancel: t('close'), wide: true });
}
function payDialog(total, done) {
  const at = oneBranch(), out = h('b', { class: 'change' }), cash = h('div', { class: 'two' }, h('label', { class: 'f' }, t('received'), h('input', { name: 'got', type: 'number', min: 0, step: '0.01', inputmode: 'decimal', oninput: () => calc() })), h('div', null, out));
  const notes = [...new Set([total, ...[5000, 10000, 20000].map(x => Math.ceil(total / x) * x)])];
  const quick = h('div', { class: 'cats notes', role: 'group', 'aria-label': t('received') }, notes.map((x, i) => btn(i ? money(x) : t('exact'), e => { quick.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b === e.currentTarget))); d.querySelector('[name=got]').value = x / 100; calc(); })));
  const d = dialog(t('payment'), [h('p', { class: 'due' }, h('span', null, t('total')), money(total)), chips(t('payment'), 'pay', [...(sale.app ? ['app'] : []), 'cash', 'card', 'wallet', ...(!sale.app && sale.customer?.credit_left ? ['credit'] : [])].map(x => [x, [icon(x), h('b', null, t('p_' + x))]]), sale.app ? 'app' : 'cash', 'radio', 'big'), quick, cash], {
    action: t('confirm_payment'), submit: async f => {
      const payment = new FormData(f).get('pay'), got = f.elements.got.value === '' ? null : minor(f.elements.got.value);
      if (payment === 'cash' && got !== null && got < total) throw new Error('cash_short');
      orderKey ||= Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, '0')).join('');
      keep();
      const o = await api('orders', { client_id: orderKey, branch_id: at, payment, type: sale.type, app_id: sale.app, delivery_fee: sale.fee, customer_id: sale.customer?.id, coupon: sale.coupon?.code, discount: sale.coupon ? 0 : discountOf(cartTotal()), expected_total: total, items: cart.map(l => ({ size_id: l.size_id, sugar: l.sugar, ice: l.ice, qty: l.qty, toppings: l.toppings.map(x => x.id) })) });
      cart = []; sale = freshSale(); touch(); done();
      receiptDialog(o, payment === 'cash' && got !== null ? got : null, true);
    }
  });
  const calc = () => { d.querySelector('.err')?.remove(); const v = d.querySelector('[name=got]').value, diff = minor(v) - total; out.replaceChildren(...(v === '' ? [] : [t(diff < 0 ? 'short_by' : 'change'), ' ', money(Math.abs(diff))])); };
  const sync = () => { quick.hidden = cash.hidden = d.querySelector('[name=pay]:checked').value !== 'cash'; if (cash.hidden) d.querySelector('[name=got]').value = ''; calc(); };
  d.addEventListener('change', sync); sync();
}
const typeOf = o => t(o.type) + (o.app ? ` · ${o.app}` : '');
function receiptDialog(o, got, fresh) {
  const r = (a, b) => h('div', { class: 'r' }, h('span', null, a), b);
  dialog(`${t('order')} #${o.number}`, [fresh && h('div', { class: 'won' }, icon('check'), h('strong', null, `#${o.number}`), h('span', null, t('order_done')), got !== null && got > o.total && h('b', null, t('change'), ' ', money(got - o.total))), h('div', { class: 'receipt' }, h('h2', null, S.settings.shop_name), h('p', { class: 'c' }, `${o[`branch_${lang}`]} · #${o.number}`), h('p', { class: 'c' }, h('bdi', null, `${o.day} ${clock(o.at)}`)), h('p', { class: 'c' }, `${t('cashier')}: ${o.cashier}`), h('p', { class: 'c' }, h('b', null, typeOf(o))), o.customer && [r(t('customer'), h('bdi', null, o.customer.name)), r(t('phone'), h('bdi', null, o.customer.phone)), o.type === 'delivery' && o.customer.address && h('p', null, o.customer.address)], h('hr'),
    o.items.map(i => [r(`${i.qty} × ${nm(i)}`, money(i.total)), h('small', null, describe(i))]), h('hr'),
    o.discount > 0 && [r(t('subtotal'), money(o.subtotal)), r(o.coupon ? [t('coupon'), ' ', h('bdi', null, o.coupon)] : t('discount'), money(-o.discount))], o.delivery_fee > 0 && r(t('delivery_fee'), money(o.delivery_fee)), r(h('b', null, t('total')), h('b', null, money(o.total))), o.tax > 0 && r(t('tax_included'), money(o.tax)), r(t('payment'), t('p_' + o.payment)),
    o.returned.length > 0 && [h('hr'), h('b', null, t('returned_items')), o.returned.map(i => r(`${i.qty} × ${nm(i)}`, money(-i.total)))],
    got !== null && [r(t('received'), money(got)), r(t('change'), money(got - o.total))], o.status === 'refunded' && [h('hr'), r(h('b', null, t('refunded')), o.refund_note)], S.settings.receipt_note && [h('hr'), h('p', { class: 'c' }, S.settings.receipt_note)])],
    { cancel: t(fresh ? 'new_order' : 'close'), extra: btn(t('print'), () => print(), fresh ? 'primary' : '') });
}

// ---- day open and close ----
const signed = v => h('span', { class: 'tag ' + (v === 0 ? 'good' : v > 0 ? 'warn' : 'bad') }, t(v === 0 ? 'balanced' : v > 0 ? 'over' : 'short'), v !== 0 && [' ', money(Math.abs(v))]);
function closedCard(left) {
  const b = oneBranch();
  return h('section', { class: 'card hello' }, icon('shift'), h('h2', null, `${t('day_closed')} · ${nm(find(S.branches, b))}`), h('p', { class: 'hint' }, t('closed_hint')), btn(t('open_day'), () => formDialog(t('open_day'), [{ k: 'opening', type: 'money', label: t('opening_cash'), value: left === null ? '' : left / 100, hint: left === null ? t('opening_hint') : [t('left_before'), ' ', money(left)] }], async v => { await api('shift/open', { branch_id: b, ...v }); await saved(false); }, { action: t('open_day') }), 'primary'));
}
function shiftReceipt(s, cancel = 'close') {
  const r = (a, v, bold) => h('div', { class: 'r' }, h(bold ? 'b' : 'span', null, a), h(bold ? 'b' : 'span', null, money(v))), some = (k, v) => v !== 0 && r(t(k), v);
  dialog(`${t('close_day')} #${s.id}`, h('div', { class: 'receipt' }, h('h2', null, S.settings.shop_name), h('p', { class: 'c' }, `${nm(s, 'branch')} · ${t('shift_no')} #${s.id}`), h('p', { class: 'c' }, h('bdi', null, s.day)), h('p', { class: 'c' }, h('bdi', null, `${clock(s.opened_at)} – ${clock(s.closed_at)}`)), h('p', { class: 'c' }, `${t('cashier')}: ${s.closed_name}`), h('hr'),
    h('div', { class: 'r' }, t('invoices'), h('span', null, n(s.orders))), ['cash', 'card', 'wallet', 'app', 'credit'].map(x => some('p_' + x, s.paid[x] || 0)), r(t('sales'), s.sales, true), some('discounts', s.discounts), some('refunded', -s.refunds), h('hr'),
    r(t('opening_cash'), s.opening), r(t('cash_sales'), s.paid.cash || 0), some('cash_refunds', -s.cash_refunds), some('cash_in', s.cash_in), some('cash_out', -s.cash_out), some('drawer_expenses', -s.expenses), some('drawer_suppliers', -(s.suppliers || 0)), some('drawer_customers', s.customers || 0), r(t('expected_cash'), s.expected, true), r(t('counted_cash'), s.counted, true), h('div', { class: 'r' }, h('b', null, t('difference')), signed(s.counted - s.expected)), h('hr'),
    r(t('left_in'), s.left_in), r(t('handed'), s.counted - s.left_in, true), s.note && h('p', null, s.note)),
    { cancel: t(cancel), extra: btn(t('print'), () => print(), cancel === 'close' ? '' : 'primary') });
}
function closeDialog(s) {
  const waiting = held().filter(x => x.branch === oneBranch()).length + (cart.length ? 1 : 0), fields = [{ k: 'counted', type: 'money', label: t('counted_cash'), hint: t('count_hint') }, { k: 'left', type: 'money', label: t('left_in'), hint: t('left_hint'), value: 0 }, { k: 'note', label: t('note'), optional: true }], hand = h('b');
  const d = dialog(t('close_day'), [waiting > 0 && h('p', { class: 'note' }, t('unpaid_waiting')), h('div', { class: 'two' }, fields.map(field)), h('p', null, t('handed'), ': ', hand)].filter(Boolean), { action: t('close_day'), submit: async f => {
    const done = await api('shift/close', { id: s.id, ...values(f, fields) });
    await saved(false); shiftReceipt(done, 'done');
  } });
  const show = () => { const v = k => minor(d.querySelector(`[name=${k}]`).value || 0); hand.replaceChildren(money(v('counted') - v('left'))); };
  d.addEventListener('input', show); show();
}
async function shiftView(tools) {
  const b = oneBranch(), staff = S.user.role !== 'cashier', out = [];
  if (b && !sells(b)) out.push(card(nm(find(S.branches, b)), null, h('p', { class: 'hint' }, t('warehouse_note'))));
  else if (b) {
    const { open: s, last_left } = await api('shift?branch=' + b);
    const move = kind => () => formDialog(t(kind === 'in' ? 'cash_in' : 'cash_out'), [{ k: 'amount', type: 'money', label: t('amount') }, { k: 'note', label: t('reason'), hint: kind === 'out' ? t('cash_out_hint') : null }, { k: 'safe', type: 'check', label: t(kind === 'in' ? 'from_safe' : 'to_safe'), value: 0 }], async v => { await api('shift/cash', { branch_id: b, kind, ...v }); await saved(false); });
    out.push(!s ? closedCard(last_left) : card(`${t('day_open')} · ${dayName(s.day)}`, [btn(t('cash_in'), move('in')), btn(t('cash_out'), move('out')), btn(t('close_day'), () => closeDialog(s), 'primary')],
      s.late && h('p', { class: 'note' }, `${t('shift_late')} ${dayName(s.day)}.`),
      totals([[t('opened_by'), [h('bdi', null, s.opened_name), ' · ', h('bdi', null, clock(s.opened_at))]], [t('opening_cash'), money(s.opening)], [t('invoices'), n(s.orders)], ...(staff ? [[t('sales'), money(s.sales)], [t('expected_cash'), money(s.expected)]] : [])]),
      s.moves.length > 0 && table([t('time'), t('reason'), t('by'), { end: t('amount') }], s.moves.map(m => [h('bdi', null, clock(m.at)), m.note, m.user, money(m.amount)]), '')));
  }
  if (!staff) return out;
  periodPicker(tools);
  const rows = await api('shifts?' + query()), open = rows.filter(s => !s.closed_at), closed = rows.filter(s => s.closed_at), sum = f => closed.reduce((a, s) => a + f(s), 0);
  if (!b) out.push(card(t('branches'), null, table([t('branch'), t('status'), t('opened_by'), { end: t('invoices') }, { end: t('sales') }, { end: t('expected_cash') }, { end: t('action') }], on(S.branches).filter(x => !x.warehouse).map(x => { const s = open.find(o => o.branch_id === x.id); return [nm(x), h('span', { class: 'tag ' + (s ? 'good' : 'off') }, t(s ? 'open_now' : 'closed_now')), s ? [h('bdi', null, s.opened_name), ' · ', dayName(s.day), ' ', h('bdi', null, clock(s.opened_at))] : '', s ? n(s.orders) : '', s ? money(s.sales) : '', s ? money(s.expected) : '', btn(t(s ? 'view' : 'open_day'), () => { branch = x.id; keep(); render(); }, 'small')]; }), '')));
  const recount = s => formDialog(`${t('recount')} #${s.id}`, [{ k: 'counted', type: 'money', label: t('counted_cash'), value: s.counted / 100 }, { k: 'note', label: t('reason') }], async v => { await api('shift/recount', { id: s.id, ...v }); await saved(false); });
  out.push(card(t('shifts'), null, closed.length > 0 && totals([[t('sales'), money(sum(s => s.sales - s.refunds))], [t('handed'), money(sum(s => s.counted - s.left_in))], [t('difference'), signed(sum(s => s.counted - s.expected))]]),
    table(['#', ...branchHead(), t('day'), t('from'), t('to'), t('cashier'), { end: t('sales') }, { end: t('p_cash') }, { end: t('p_card') }, t('difference'), { end: t('handed') }, { end: t('action') }], closed.map(s => [n(s.id), ...branchCell(s.branch_id), dayName(s.day), h('bdi', null, clock(s.opened_at)), h('bdi', null, clock(s.closed_at)), s.closed_name, money(s.sales - s.refunds), money((s.paid.cash || 0) - s.cash_refunds), money(s.paid.card || 0), [signed(s.counted - s.expected), s.carried !== null && s.carried !== s.opening && h('small', { class: 'sub bad' }, t('opening_changed'), ' ', money(s.carried), ' ← ', money(s.opening))], money(s.counted - s.left_in), h('div', { class: 'row' }, btn(t('view'), () => shiftReceipt(s), 'small'), btn(t('recount'), () => recount(s), 'small'))]), t('no_shifts'))));
  return out;
}

// ---- kitchen batches ----
async function prepView(tools) {
  const b = oneBranch(), staff = S.user.role !== 'cashier', made = on(S.products).filter(p => p.options === 'prep' && p.sizes.length);
  if (!made.length) return h('p', { class: 'empty' }, t('no_prep'));
  if (staff) periodPicker(tools);
  const rows = await api('prep?' + (staff ? query() : 'branch=' + b));
  const open = p => {
    let qty = 1, typed = false;
    const box = h('div'), size = d => find(p.sizes, Number(d.querySelector('[name=size]:checked').value));
    const show = d => {
      const s = size(d), i = s.makes_id && find(S.ingredients, s.makes_id), was = box.querySelector('input');
      if (!i) return box.replaceChildren();
      if (typed && was) return;
      box.replaceChildren(field({ k: 'made', type: 'number', label: `${t('made_qty')} · ${nm(i)} (${t(i.unit)})`, hint: t(s.makes_qty ? 'made_hint' : 'made_first'), value: s.makes_qty ? s.makes_qty * qty : '' }));
      box.querySelector('input').addEventListener('input', () => { typed = true; });
    };
    const d = dialog(nm(p), [chips(t('size'), 'size', p.sizes.map(s => [s.id, nm(s)]), p.sizes[0].id), h('div', { class: 'row' }, h('b', null, t('batches')), stepper(() => qty, v => { qty = Math.min(20, v); typed = false; show(d); })), box],
      { action: t('record_prep'), after: x => { show(x); x.addEventListener('change', e => { if (e.target.name === 'size') { typed = false; show(x); } }); }, submit: async f => { const m = f.elements.made; await api('prep', { branch_id: b, size_id: Number(new FormData(f).get('size')), qty, made: m ? Number(m.value) : null }); await saved(false); } });
  };
  const cost = live(rows).reduce((a, x) => a + x.cost, 0);
  return [...(b ? [h('p', { class: 'hint gap' }, t('prep_hint')), h('div', { class: 'grid gap' }, made.map(p => btn([h('b', null, nm(p)), p.sizes.length > 1 && h('small', null, p.sizes.map(x => nm(x)).join(lang === 'ar' ? '، ' : ', '))].filter(Boolean), () => open(p), 'drink')))] : [branchTiles(t('which_prep'))]),
    card(t(staff ? 'made_list' : 'prep_today'), null, staff && rows.length > 0 && totals([[t('batches_n'), n(live(rows).length)], [t('ingredients_cost'), money(cost)]]),
      table([t('time'), ...(staff ? branchHead() : []), t('items'), { end: t('made_qty') }, ...(staff ? [{ end: t('ingredients_cost') }, { end: t('unit_cost') }] : []), t('by'), { end: t('action') }], rows.map(x => ({ off: x.voided, cells: [h('bdi', null, `${staff ? dayName(x.day) + ' ' : ''}${clock(x.at)}`), ...(staff ? branchCell(x.branch_id) : []), h('bdi', null, x.note), x.made ? measure(x.made.qty, x.made.unit) : h('span', { class: 'hint' }, t('not_stocked')), ...(staff ? [money(x.cost), x.made ? h('bdi', { class: 'num' }, n(x.cost / x.made.qty / 100, 3)) : ''] : []), x.user, x.voided ? h('span', { class: 'tag off' }, t('cancelled')) : staff && btn(t('cancel'), () => confirmDialog(t('cancel_prep'), x.note, t('cancel_prep'), async () => { await api('prep/void', { ref: x.ref }); await saved(false); }), 'small danger')] })), t('no_prep_today')))];
}

// ---- kitchen screen ----
let kitchenShow = 'all', kitchenBy = 'order', audio = null;
const soundOn = () => localStorage.getItem('kitchen-sound') === '1';
// Browsers allow sound only after a touch.
addEventListener('pointerdown', () => { if (soundOn()) { audio ||= new AudioContext(); if (audio.state === 'suspended') audio.resume(); } });
function beep() {
  if (!soundOn() || !audio) return;
  for (const [i, f] of [880, 1175].entries()) { const o = audio.createOscillator(), g = audio.createGain(), at = audio.currentTime + i * 0.18; o.frequency.value = f; g.gain.setValueAtTime(0.25, at); g.gain.exponentialRampToValueAtTime(0.001, at + 0.3); o.connect(g).connect(audio.destination); o.start(at); o.stop(at + 0.3); }
}
async function kitchenView(tools) {
  const b = oneBranch(), mine = renderId;
  if (S.branches.length === 1 && !sells(b)) return h('p', { class: 'empty' }, t('warehouse_note'));
  if (!b || !sells(b)) return branchTiles(t('which_kitchen'), on(S.branches).filter(x => !x.warehouse));
  let data = null, shot = '', known = null, ahead = 0, busy = false;
  const bar = h('div', { class: 'cats' }), grid = h('div'), offline = h('p', { class: 'err gap', role: 'status', hidden: true }, t('kitchen_offline'));
  const load = async () => {
    try { data = await api('kitchen?branch=' + b); offline.hidden = true; } catch (e) { if (!S || !data) throw e; offline.hidden = false; return; }
    ahead = Date.parse(data.now) - Date.now();
    const fresh = data.orders.filter(o => known && !known.has(o.id)); known = new Set(data.orders.map(o => o.id));
    if (fresh.length) beep();
    const { now, ...rest } = data, next = JSON.stringify(rest);
    if (next !== shot) { shot = next; draw(); }
  };
  const act = (path, body) => async () => { if (busy) return; busy = true; try { await api(path, body); await load(); } catch (e) { if (S) toast(errText(e.message)); } finally { busy = false; } };
  const time = o => h('b', { class: 'clock num', 'data-at': o.at });
  const extras = i => { const o = find(S.products, i.product_id)?.options || 'full'; return h('div', { class: 'row wrap' }, o !== 'none' && h('span', { class: 'tag ' + (i.sugar === 100 ? 'off' : 'warn') }, `${t('sugar')} ${i.sugar}%`), o === 'full' && h('span', { class: 'tag ' + (i.ice === 'normal' ? 'off' : 'warn') }, t('ice_' + i.ice)), i.toppings.map(x => h('span', { class: 'tag plus' }, '+ ', h('bdi', null, nm(x))))); };
  const ticket = o => h('article', { class: `ticket ${o.status === 'refunded' ? 'gone' : o.kitchen}`, 'aria-label': `${t('order')} ${o.number}` }, h('header', null, h('span', { class: 'no' }, `#${o.number}`), h('span', { class: 'hint' }, typeOf(o), o.customer && [h('br'), h('bdi', null, o.customer)]), time(o)),
    o.items.map(i => h('div', { class: 'cup' }, h('div', { class: 'row' }, h('b', { class: 'many' + (i.qty > 1 ? ' multi' : '') }, `${i.qty}×`), h('b', null, h('bdi', null, nm(i)), ' ', h('bdi', { class: 'hint' }, nm(i, 'size')))), h('small', { class: 'sub' }, catOf(i.product_id)), extras(i))),
    o.status === 'refunded' ? h('footer', null, h('p', { class: 'err' }, t('kitchen_cancelled')), btn(t('kitchen_ok'), act('kitchen', { id: o.id, to: 'done' })))
      : h('footer', null, o.kitchen === 'new' ? [btn(t('kitchen_start'), act('kitchen', { id: o.id, to: 'making' }), 'primary'), btn(t('kitchen_ready'), act('kitchen', { id: o.id, to: 'done' }))] : btn(t('kitchen_ready'), act('kitchen', { id: o.id, to: 'done' }), 'ready')));
  const SHOWS = { all: () => true, new: o => o.kitchen === 'new', making: o => o.kitchen === 'making', dine_in: o => o.type === 'dine_in', takeaway: o => o.type === 'takeaway', delivery: o => o.type === 'delivery' };
  const draw = () => {
    const live = data.orders.filter(o => o.status === 'paid'), shown = data.orders.filter(SHOWS[kitchenShow]), pick = f => () => { f(); draw(); };
    bar.replaceChildren(...Object.keys(SHOWS).filter(k => k === kitchenShow || ['all', 'new', 'making'].includes(k) || live.some(SHOWS[k])).map(k => btn(`${t({ all: 'all', new: 'r_new', making: 'kitchen_making' }[k] || k)} (${n(live.filter(SHOWS[k]).length)})`, pick(() => { kitchenShow = k; }), '', { 'aria-pressed': String(k === kitchenShow) })));
    const kinds = new Map();
    for (const o of shown.filter(x => x.status === 'paid')) for (const i of o.items) { const k = `${i.product_id}|${i.size_id}`, x = kinds.get(k) || { ...i, qty: 0, orders: new Set() }; x.qty += i.qty; x.orders.add(o.number); kinds.set(k, x); }
    grid.replaceChildren(!shown.length ? h('p', { class: 'empty big' }, t(data.orders.length ? 'no_match' : 'kitchen_empty')) : kitchenBy === 'order' ? h('div', { class: 'tickets' }, shown.map(ticket))
      : card(t('kitchen_items'), null, table([t('drinks'), t('size'), { end: t('qty') }, t('orders_list')], [...kinds.values()].sort((x, y) => y.qty - x.qty).map(i => [[h('b', null, nm(i)), h('small', { class: 'sub' }, catOf(i.product_id))], nm(i, 'size'), h('b', { class: 'many' }, n(i.qty)), h('bdi', null, [...i.orders].map(x => '#' + x).join('  '))]), '')),
      data.done.length > 0 && card(t('kitchen_last'), data.average != null && h('span', { class: 'hint' }, `${t('kitchen_average')}: `, h('bdi', null, `${n(data.average / 60, 1)} ${t('minutes')}`)), h('div', { class: 'cats' }, data.done.map(o => btn([`#${o.number} · `, h('bdi', null, clock(o.ready_at)), ' ↺'], act('kitchen', { id: o.id, to: 'making' }), '', { 'aria-label': `${t('kitchen_back')} #${o.number}`, title: t('kitchen_back') })))) || '');
    for (const x of mode.children) x.setAttribute('aria-pressed', String(x.value === kitchenBy));
    clear.hidden = !data.orders.length; tick();
  };
  const tick = () => { for (const e of grid.querySelectorAll('[data-at]')) { const s = Math.max(0, Math.floor((Date.now() + ahead - Date.parse(e.dataset.at)) / 1000)); e.textContent = s < 3600 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; e.className = 'clock num ' + (s >= 600 ? 'late' : s >= 300 ? 'slow' : ''); } };
  const mode = h('div', { class: 'cats row' }, ['order', 'item'].map(x => btn(t('kitchen_by_' + x), () => { kitchenBy = x; draw(); }, '', { value: x }))); mode.style.marginBottom = 0;
  const sound = btn(t('kitchen_sound'), () => { localStorage.setItem('kitchen-sound', soundOn() ? '0' : '1'); sound.setAttribute('aria-pressed', String(soundOn())); if (soundOn()) { audio ||= new AudioContext(); audio.resume().then(beep); } }, '', { 'aria-pressed': String(soundOn()) });
  const clear = btn(t('kitchen_clear'), () => { const up_to = Math.max(...data.orders.map(o => o.id)); confirmDialog(t('kitchen_clear'), t('kitchen_clear_q'), t('kitchen_clear'), async () => { await api('kitchen/clear', { branch_id: b, up_to }); await load(); }); }, 'danger', { hidden: true });
  tools.append(mode, sound, btn(t('full_screen'), () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => { })), clear);
  await load();
  const every = (ms, f) => { const id = setInterval(() => { if (mine !== renderId || !S) return clearInterval(id); f(); }, ms); };
  every(1000, tick); every(4000, () => { if (!busy) load().catch(() => { }); });
  return [offline, bar, grid];
}

// ---- customers ----
function customerDialog(x, done, start = {}) {
  const owner = S.user.role === 'owner' && !start.till, fields = [{ k: 'name', label: t('name'), value: x?.name ?? start.name }, { k: 'phone', type: 'tel', label: t('phone'), value: x?.phone ?? start.phone, dir: 'ltr' }, { k: 'address', label: t('address'), value: x?.address, optional: true }, { k: 'note', label: t('note'), value: x?.note, optional: true },
    ...(owner ? [{ k: 'credit_limit', type: 'money', label: t('credit_limit'), hint: t('credit_limit_hint'), value: (x?.credit_limit ?? 0) / 100 }, { k: 'opening', type: 'money', label: t('owed_before'), hint: t('owed_before_hint'), value: (x?.opening ?? 0) / 100 }] : []), ...(x ? [activeField(x)] : [])];
  formDialog(t(x ? 'customer' : 'new_customer'), fields, async v => { const got = await api('customers', { id: x?.id, ...v }); done ? done(got) : await saved(false); });
}
function customerPicker(pick) {
  const out = h('div', { class: 'lines' }), input = searchBox(v => find(v)); let last = 0;
  const choose = x => { d.close(); pick(x); };
  const find = async v => {
    const id = ++last; if (v.trim().length < 3) return out.replaceChildren(h('p', { class: 'hint' }, t('customer_search')));
    try { const rows = await api('customers/find?q=' + encodeURIComponent(v)); if (id !== last) return; out.replaceChildren(...(rows.length ? rows.map(x => btn([h('b', null, h('bdi', null, x.name)), ' ', h('bdi', { class: 'hint' }, x.phone)], () => choose(x), 'grow')) : [h('p', { class: 'hint' }, t('no_match'))])); } catch (e) { out.replaceChildren(errorBox(e)); }
  };
  const d = dialog(t('customer'), [input, out, h('div', null, btn(t('new_customer'), () => { const v = input.value.trim(), num = /^[\d٠-٩+ ]+$/.test(v); customerDialog(null, choose, { till: true, [num ? 'phone' : 'name']: v }); }))]);
  find(''); input.focus();
}
let customer = null;
async function customersView(tools) {
  if (customer) return customerView(tools);
  const rows = await api('customers'), box = h('div');
  if (rows.length) tools.append(filterRows(box));
  box.append(card(t('customers'), btn(t('new_customer'), () => customerDialog(), 'primary'), rows.length > 0 && totals([[t('customers'), n(rows.length)], [t('sales'), money(rows.reduce((a, x) => a + x.spent, 0))], [t('owed_by'), money(rows.reduce((a, x) => a + x.balance, 0))]]),
    table([t('name'), t('phone'), { end: t('invoices') }, { end: t('sales') }, { end: t('avg_order') }, t('last_visit'), { end: t('account_balance') }, { end: t('action') }], rows.map(x => ({ off: !x.active, cells: [h('bdi', null, x.name), h('bdi', null, x.phone), n(x.orders), money(x.spent), money(x.orders ? Math.round(x.spent / x.orders) : 0), x.last ? dayName(x.last) : '—', x.balance ? h('span', { class: 'tag warn' }, money(x.balance)) : money(0), h('div', { class: 'row' }, btn(t('statement'), () => { customer = x.id; render(); }, 'small'), btn(t('edit'), () => customerDialog(x), 'small'))] })), t('no_customers'))));
  return box;
}
async function customerView(tools) {
  let d; try { d = await api('customers/statement?id=' + customer); } catch (e) { customer = null; throw e; }
  const x = d.customer, b = oneBranch() || (S.user.role === 'owner' ? null : S.user.branch_id);
  tools.append(btn(t('all_customers'), () => { customer = null; render(); }));
  // Only invoices on account and payments move the balance; the rest are shown for the record.
  let run = x.opening; const rows = [...d.orders.map(o => ({ ...o, order: 1 })), ...d.payments].sort((p, q) => (p.at < q.at ? -1 : 1)).map(r => {
    const off = r.order ? r.status !== 'paid' : r.voided, add = off ? 0 : r.order ? (r.payment === 'credit' ? r.total : 0) : -r.amount; run += add;
    return { off, cells: [dayName(r.day), r.order ? `${t('order')} #${r.number} · ${nm(find(S.branches, r.branch_id)) || ''}` : [t('customer_paid'), h('small', { class: 'sub' }, h('bdi', null, r.user), r.note && ` · ${r.note}`)], r.order ? t('p_' + r.payment) : '', r.order ? money(r.total) : '', r.order ? '' : money(r.amount), off ? h('span', { class: 'tag off' }, t(r.order ? 'refunded' : 'cancelled')) : money(run), !r.order && !off && btn(t('cancel'), () => confirmDialog(t('cancel_receipt'), t('cancel_receipt_q'), t('cancel_receipt'), async () => { await api('customers/unpay', { id: r.id }); await saved(false); }), 'small danger')] };
  }).reverse();
  const pay = () => formDialog(`${t('receive_money')} · ${x.name}`, [{ k: 'amount', type: 'money', label: t('amount'), value: x.balance / 100 }, { ...sourceField(b), label: t('into'), hint: null }, { k: 'note', label: t('note'), optional: true }], async v => { await api('customers/pay', { id: x.id, branch_id: b, ...withSource(v) }); await saved(false); });
  return [card(h('bdi', null, x.name), [btn(t('edit'), () => customerDialog(x)), x.balance > 0 && btn(t('receive_money'), pay, 'primary')], totals([[t('phone'), h('bdi', null, x.phone)], ...(x.address ? [[t('address'), x.address]] : []), [t('account_balance'), money(x.balance)], [t('credit_limit'), x.credit_limit ? money(x.credit_limit) : t('cash_only')], ...(x.opening ? [[t('owed_before'), money(x.opening)]] : [])]),
      table([t('day'), t('details'), t('payment'), { end: t('invoice') }, { end: t('received_money') }, { end: t('account_balance') }, { end: '' }], rows, t('no_moves'))),
    d.items.length > 0 && card(t('favourites'), null, table([t('drinks'), { end: t('sold') }, { end: t('before_discount') }], d.items.map(i => [[nm(i), h('small', { class: 'sub' }, catOf(i.product_id))], n(i.qty), money(i.total)]), ''))];
}

// ---- returns ----
function refundDialog(o) {
  const one = o.items.length === 1 && o.items[0].qty === 1, sum = h('b'), qty = (d, i) => (one ? 1 : Math.min(i.qty, Math.max(0, Math.floor(Number(d.querySelector(`[name=r${i.id}]`).value) || 0))));
  const fields = [{ k: 'note', label: t('reason') }, { k: 'restock', type: 'check', label: t('restock'), value: 0 }];
  const show = d => { const gross = o.items.reduce((a, i) => a + i.unit_price * qty(d, i), 0), all = o.items.every(i => qty(d, i) === i.qty); sum.replaceChildren(t('goes_back'), ' ', money(all ? o.total : o.subtotal ? Math.round(gross * (o.subtotal - o.discount) / o.subtotal) : 0), ' · ', t('p_' + o.payment)); };
  dialog(`${t('refund_order')} #${o.number}`, [!one && h('p', { class: 'hint' }, t('refund_hint')), !one && h('div', null, o.items.map(i => h('div', { class: 'row pick' }, h('span', null, h('b', null, h('bdi', null, nm(i))), h('small', { class: 'sub' }, describe(i))), h('label', { class: 'row' }, h('input', { type: 'number', name: 'r' + i.id, min: 0, max: i.qty, step: 1, value: i.qty, required: true, inputmode: 'numeric', 'aria-label': nm(i) }), h('span', { class: 'hint' }, `${t('of')} ${n(i.qty)}`))))), h('div', { class: 'two' }, fields.map(field)), h('p', null, sum)], {
    action: t('refund'), after: d => { show(d); d.addEventListener('input', () => show(d)); }, submit: async f => { const items = o.items.map(i => ({ id: i.id, qty: qty(f, i) })).filter(i => i.qty); await api('orders/refund', { id: o.id, ...values(f, fields), items }); await saved(false); }
  });
}
function sendBackDialog(p) {
  const fields = [{ k: 'note', label: t('reason') }, ...(p.paid > 0 ? [{ ...sourceField(p.branch_id), label: t('money_back_to'), hint: t('money_back_hint') }] : [])];
  dialog(`${t('send_back')} · ${p.supplier}`, [h('p', { class: 'hint' }, t('send_back_hint')), h('div', null, p.items.map(i => h('div', { class: 'row pick' }, h('b', null, h('bdi', null, nm(i))), h('label', { class: 'row' }, h('input', { type: 'number', name: 'r' + i.line, min: 0, max: i.qty, step: 'any', value: 0, required: true, inputmode: 'decimal', 'aria-label': nm(i) }), h('span', { class: 'hint' }, t('of'), ' ', measure(i.qty, i.unit)))))), h('div', { class: 'two' }, fields.map(field))],
    { action: t('send_back'), submit: async f => { const v = values(f, fields); await api('purchases/return', { id: p.id, ...(p.paid > 0 ? withSource(v) : v), items: p.items.map(i => ({ line: i.line, qty: Number(f.elements['r' + i.line].value) })).filter(i => i.qty > 0) }); await saved(false); } });
}
async function returnsView(tools) {
  periodPicker(tools);
  const d = await api('returns?' + query()), sum = l => l.reduce((a, r) => a + r.amount, 0), by = new Map();
  for (const i of d.orders.flatMap(r => r.items)) { const k = `${i.product_id}|${i.size_en}`, x = by.get(k) || { ...i, qty: 0, total: 0 }; x.qty += i.qty; x.total += i.total; by.set(k, x); }
  return [card(t('returned_invoices'), null, d.orders.length > 0 && totals([[t('returns_n'), n(d.orders.length)], [t('total'), money(sum(d.orders))]]), table([t('day'), t('invoice'), ...branchHead(), t('items'), t('order_type'), t('reason'), t('by'), t('payment'), { end: t('amount') }], d.orders.map(r => [dayName(r.day), [`#${r.number}`, r.sold !== r.day && h('small', { class: 'sub' }, dayName(r.sold)), r.customer && h('small', { class: 'sub' }, h('bdi', null, r.customer))], ...branchCell(r.branch_id), r.items.map((i, k) => [k > 0 && (lang === 'ar' ? '، ' : ', '), h('bdi', null, `${i.qty} × ${nm(i)}`)]), t(r.type), [r.note, h('small', { class: 'sub' }, t(r.restock ? 'not_made' : 'was_made'))], r.user, t('p_' + r.payment), money(r.amount)]), t('no_returns'))),
    by.size > 0 && card(t('returned_items'), null, table([t('drinks'), t('size'), { end: t('qty') }, { end: t('total') }], [...by.values()].sort((a, b) => b.qty - a.qty).map(i => [[nm(i), h('small', { class: 'sub' }, catOf(i.product_id))], nm(i, 'size'), n(i.qty), money(i.total)]), '')),
    card(t('returned_purchases'), null, d.purchases.length > 0 && totals([[t('total'), money(sum(d.purchases))]]), table([t('day'), t('supplier'), t('invoice_no'), ...branchHead(), t('items'), t('reason'), t('by'), { end: t('amount') }], d.purchases.map(r => [dayName(r.day), r.supplier, r.invoice_no, ...branchCell(r.branch_id), itemList(r.items, i => n(i.qty, 1)), r.note, r.user, money(r.amount)]), t('no_returns')))];
}

// ---- orders ----
let orderDay = null;
async function ordersView(tools) {
  const day = orderDay || S.today, rows = await api(`orders?day=${day}${branch ? '&branch=' + branch : ''}`);
  if (S.user.role !== 'cashier') tools.append(h('a', { class: 'button', href: '#reports/search' }, icon('search'), t('r_search')));
  tools.append(h('input', { type: 'date', 'aria-label': t('day'), value: day, max: S.today, onchange: e => { orderDay = e.target.value || null; render(); } }));
  const good = rows.filter(o => o.status === 'paid'), sum = l => l.reduce((a, o) => a + o.total, 0);
  const box = h('section', { class: 'card' }, rows.length > 0 && totals([[t('total'), money(sum(good))], ...['cash', 'card', 'wallet', 'app', 'credit'].map(x => [t('p_' + x), sum(good.filter(o => o.payment === x))]).filter(([, v]) => v).map(([l, v]) => [l, money(v)])]), table(['#', t('time'), ...(S.branches.length > 1 && !branch ? [t('branch')] : []), t('order_type'), t('items'), t('payment'), t('status'), { end: t('total') }, { end: t('action') }],
    rows.map(o => [n(o.number), h('bdi', null, clock(o.at)), ...(S.branches.length > 1 && !branch ? [nm(o, 'branch')] : []), typeOf(o), o.items.map(i => `${i.qty} × ${nm(i)}`).join(lang === 'ar' ? '، ' : ', '), [t('p_' + o.payment), o.customer && h('small', { class: 'sub' }, h('bdi', null, o.customer.name))], h('span', { class: 'tag ' + (o.status === 'refunded' ? 'bad' : o.returned.length ? 'warn' : 'good') }, t(o.status === 'paid' && o.returned.length ? 'part_returned' : o.status)), money(o.total),
      h('div', { class: 'row' }, btn(t('view'), () => receiptDialog(o, null), 'small'), S.user.role !== 'cashier' && o.status === 'paid' && btn(t('refund'), () => refundDialog(o), 'small danger'))]), t('no_orders')));
  if (rows.length) tools.prepend(filterRows(box));
  return box;
}

// ---- stock ----
let hideZero = false;
async function stockView(tools) {
  const b = oneBranch();
  if (!b) return branchTiles(t('which_stock'));
  const { items, moves } = await api('stock?branch=' + b);
  const adjust = kind => () => formDialog(t(kind === 'count' ? 'count_stock' : 'record_waste'), [{ k: 'ingredient_id', type: 'select', num: true, label: t('ingredient'), options: ingredientOptions() }, { k: 'qty', type: 'number', label: t(kind === 'count' ? 'counted_qty' : 'wasted_qty') }, { k: 'note', label: t('note'), optional: true }], async v => { await api('stock/adjust', { ...v, kind, branch_id: b }); await saved(false); }, { after: d => {
    const sel = d.querySelector('select'), info = h('span', { class: 'hint' }), show = () => { const i = find(items, sel.value); info.replaceChildren(t('system_qty'), ': ', i ? measure(i.qty, i.unit) : '0'); };
    sel.after(info); sel.addEventListener('change', show); show();
  } });
  const opts = on(S.branches).map(x => [x.id, nm(x)]);
  const reprice = () => formDialog(t('fix_price'), [{ k: 'ingredient_id', type: 'select', num: true, label: t('ingredient'), options: ingredientOptions() }, { k: 'price', type: 'number', label: t('price_per_unit') }, ...(opts.length > 1 ? [{ k: 'everywhere', type: 'check', label: t('everywhere'), value: 0 }] : [])], async v => { await api('stock/cost', { everywhere: false, ...v, price: v.price * 100, branch_id: b }); await saved(false); }, { after: d => {
    const sel = d.querySelector('select'), info = h('span', { class: 'hint' }), show = () => { const i = find(items, sel.value); info.replaceChildren(t('unit_cost'), ': ', h('bdi', null, `${n((i?.avg_cost || 0) / 100, 3)} / ${t(i?.unit || 'pc')}`)); };
    sel.after(info); sel.addEventListener('change', show); show();
  } });
  tools.append(btn(t('count_stock'), adjust('count')), btn(t('record_waste'), adjust('waste')));
  if (S.user.role === 'owner') tools.append(btn(t('fix_price'), reprice));
  if (opts.length > 1) tools.append(btn(t('transfer'), () => formDialog(t('transfer'), [{ k: 'from', type: 'select', num: true, label: t('from'), options: opts, value: b }, { k: 'to', type: 'select', num: true, label: t('to'), options: opts, value: opts.find(o => o[0] !== b)[0] }, { k: 'ingredient_id', type: 'select', num: true, label: t('ingredient'), options: ingredientOptions() }, { k: 'qty', type: 'number', label: t('qty') }], async v => { await api('stock/transfer', v); await saved(false); })));
  const tag = i => (i.qty < 0 ? ['bad', 'negative'] : i.qty <= i.low_level ? ['warn', 'low'] : ['good', 'ok']);
  const box = h('section', { class: 'card' }, totals([[t('stock_value'), money(items.reduce((a, i) => a + Math.round(Math.max(0, i.qty) * i.avg_cost), 0))], [t('needs_attention'), n(items.filter(i => i.qty <= i.low_level).length)]]), table([t('ingredient'), t('status'), { end: t('on_hand') }, { end: t('unit_cost') }, { end: t('value') }, { end: t('low_level') }], items.filter(i => !hideZero || i.qty).map(i => [nm(i), h('span', { class: 'tag ' + tag(i)[0] }, t(tag(i)[1])), measure(i.qty, i.unit), h('bdi', { class: 'num' }, n(i.avg_cost / 100, 3)), money(Math.round(Math.max(0, i.qty) * i.avg_cost)), measure(i.low_level, i.unit)]), t('no_changes')));
  tools.prepend(filterRows(box));
  if (items.some(i => !i.qty)) tools.append(btn(t('hide_zero'), () => { hideZero = !hideZero; render(); }, '', { 'aria-pressed': String(hideZero) }));
  return [box,
    card(t('recent_changes'), null, table([t('day'), t('type'), t('ingredient'), { end: t('qty') }, t('by'), t('note')], moves.map(m => [dayName(m.day), t('k_' + m.kind), nm(m), h('bdi', { class: 'num' }, `${m.qty > 0 ? '+' : ''}${n(m.qty, 1)} ${t(m.unit)}`), m.user, m.note]), t('no_changes')))];
}

// ---- stock requests between branches ----
const place = id => nm(find(S.places, id));
const mine = id => S.user.role === 'owner' || S.user.branch_id === id;
const myTurn = r => (r.status === 'new' && mine(r.from_id)) || (r.status === 'sent' && mine(r.to_id));
function requestDialog(r) {
  const lines = h('div'), owner = S.user.role === 'owner', to0 = r?.to_id || oneBranch(), places = on(S.places);
  const others = [...places].sort((a, b) => b.warehouse - a.warehouse), first = r?.from_id || others.find(x => x.id !== to0)?.id;
  const add = (x = {}) => { const e = h('div', { class: 'cells' }, field({ k: 'i', type: 'select', label: t('ingredient'), options: ingredientOptions(x.ingredient_id), value: x.ingredient_id }), field({ k: 'q', type: 'number', label: x.on_hand == null ? t('qty') : h('span', null, t('qty'), ' · ', t('here'), ' ', measure(x.on_hand, find(S.ingredients, x.ingredient_id).unit)), value: x.need || x.qty || '' }), btn('×', () => e.remove(), 'danger', { 'aria-label': t('remove') })); lines.append(e); };
  r ? r.items.forEach(add) : add();
  const opts = l => l.map(x => [x.id, nm(x) + (x.warehouse ? ` · ${t('warehouse')}` : '')]);
  const fields = [{ k: 'from_id', type: 'select', num: true, label: t('ask_from'), options: opts(others.filter(x => owner || x.id !== to0)), value: first }, ...(owner && !r ? [{ k: 'to_id', type: 'select', num: true, label: t('for_branch'), options: opts(places), value: to0 || places.find(x => x.id !== first)?.id }] : []), { k: 'need_day', type: 'date', label: t('need_day'), value: r?.need_day, optional: true }, { k: 'note', label: t('note'), value: r?.note, optional: true }];
  const fill = async () => {
    const got = await api(`shortages?made=1&branch=${d.querySelector('[name=to_id]')?.value || to0}`); if (!got.length) return toast(t('no_shortages'));
    for (const e of [...lines.children]) if (!e.querySelector('[name=q]').value) e.remove();
    const have = new Set([...lines.querySelectorAll('select')].map(x => Number(x.value))); got.filter(x => !have.has(x.ingredient_id)).forEach(add);
  };
  const d = dialog(`${r ? `${t('stock_request')} #${r.id}` : t('new_stock_request')}${to0 ? ` · ${place(to0)}` : ''}`, [h('div', { class: 'two' }, fields.map(field)), h('p', { class: 'hint' }, t('shortage_hint')), h('div', null, btn(t('add_shortages'), fill)), lines, h('div', null, btn(t('add_ingredient'), () => add()))],
    { wide: true, action: t('send_request'), submit: async f => { await api('requests', { id: r?.id, to_id: to0, ...values(f, fields), items: [...lines.children].map(e => ({ ingredient_id: Number(e.querySelector('select').value), qty: Number(e.querySelector('[name=q]').value) })) }); await saved(false); } });
}
const countRows = (items, start, max, hint) => h('div', null, items.map(i => h('div', { class: 'row pick' }, h('b', null, h('bdi', null, nm(i))), h('label', { class: 'row' }, h('input', { type: 'number', name: 'r' + i.ingredient_id, min: 0, max: max(i), step: 'any', value: start(i), required: true, inputmode: 'decimal', 'aria-label': nm(i) }), h('span', { class: 'hint' }, hint(i))))));
const readRows = (f, items) => items.map(i => ({ ingredient_id: i.ingredient_id, qty: Number(f.querySelector(`[name=r${i.ingredient_id}]`).value) }));
const sendDialog = r => dialog(`${t('send_goods')} #${r.id} · ${place(r.to_id)}`, [h('p', { class: 'hint' }, t('send_goods_hint')), countRows(r.items, i => Math.max(0, Math.min(i.qty, i.here)), i => Math.max(0, i.here), i => [t('asked'), ' ', measure(i.qty, i.unit), ' · ', h('span', { class: i.here < i.qty ? 'bad' : null }, t('here'), ' ', measure(i.here, i.unit))])],
  { wide: true, action: t('send_goods'), submit: async f => { await api('requests/send', { id: r.id, items: readRows(f, r.items) }); await saved(false); } });
function arriveDialog(r) {
  const items = r.items.filter(i => i.sent > 0), short = h('div', { class: 'two' }, field({ k: 'missing', type: 'select', label: t('missing'), options: [['back', t('missing_back')], ['lost', t('missing_lost')]] }), field({ k: 'note', label: t('reason'), optional: true }));
  dialog(`${t('receive')} #${r.id} · ${place(r.from_id)}`, [h('p', { class: 'hint' }, t('arrive_hint')), countRows(items, i => i.sent, i => i.sent, i => [t('sent'), ' ', measure(i.sent, i.unit)]), short], {
    wide: true, action: t('receive'), after: d => { const show = () => { short.hidden = !readRows(d, items).some((x, k) => x.qty < items[k].sent); short.querySelector('[name=note]').required = !short.hidden; }; d.addEventListener('input', show); show(); },
    submit: async f => { await api('requests/receive', { id: r.id, items: readRows(f, items), missing: f.elements.missing.value, note: short.hidden ? '' : f.elements.note.value }); await saved(false); }
  });
}
const requestPaper = r => dialog(`${t('stock_request')} #${r.id}`, h('div', { class: 'receipt' }, h('h2', null, S.settings.shop_name), h('p', { class: 'c' }, `${t(r.status === 'new' ? 'stock_request' : 'delivery_note')} #${r.id}`), h('p', { class: 'c' }, h('bdi', null, r.day)), h('p', null, `${t('from')}: `, h('bdi', null, place(r.from_id))), h('p', null, `${t('to')}: `, h('bdi', null, place(r.to_id))), h('p', null, `${t('asked_by')}: `, h('bdi', null, r.user)), r.sender && h('p', null, `${t('sent_by')}: `, h('bdi', null, r.sender)), r.receiver && h('p', null, `${t('received_by')}: `, h('bdi', null, r.receiver)), h('hr'),
  r.items.filter(i => r.status === 'new' || r.status === 'closed' || i.sent > 0).map(i => h('div', { class: 'r' }, h('span', null, nm(i)), measure(r.status === 'received' ? i.received : i.sent || i.qty, i.unit))), (r.note || r.received_note) && [h('hr'), r.note && h('p', null, r.note), r.received_note && h('p', null, r.received_note)]), { cancel: t('close'), extra: btn(t('print'), () => print()) });
async function requestsView(tools) {
  periodPicker(tools);
  const rows = await api('requests?' + query()), done = rows.filter(r => r.status !== 'closed'), sum = f => done.reduce((a, r) => a + r.items.reduce((x, i) => x + f(i), 0), 0), pick = new Map();
  for (const r of rows.filter(x => x.status === 'new')) for (const i of r.items) if (i.here !== undefined) { const k = `${r.from_id}|${i.ingredient_id}`, x = pick.get(k) || { ...i, from_id: r.from_id, qty: 0, n: 0 }; x.qty += i.qty; x.n++; pick.set(k, x); }
  const amounts = (r, i) => (r.status === 'received' ? (i.received < i.qty ? `${n(i.received, 1)}/${n(i.qty, 1)}` : n(i.received, 1)) : r.status === 'sent' ? (i.sent < i.qty ? `${n(i.sent, 1)}/${n(i.qty, 1)}` : n(i.sent, 1)) : n(i.qty, 1));
  return [card(t('requests'), btn(t('new_stock_request'), () => requestDialog(), 'primary'), rows.length > 0 && totals([...['new', 'sent', 'received'].map(k => [t('r_' + k), n(rows.filter(r => r.status === k).length)]), [t('sent_value'), money(Math.round(sum(i => i.value)))]]),
      table(['#', t('day'), t('from'), t('to'), t('items'), t('need_day'), t('status'), { end: t('cost') }, { end: t('action') }], rows.map(r => ({ off: r.status === 'closed', cells: [n(r.id), dayName(r.day), place(r.from_id), place(r.to_id), [itemList(r.items.slice(0, 4), i => amounts(r, i)), r.items.length > 4 && ` +${n(r.items.length - 4)}`, (r.received_note || r.note) && h('small', { class: 'sub' }, [r.note, r.received_note].filter(Boolean).join(' · '))], r.need_day ? dayName(r.need_day) : '', h('span', { class: 'tag ' + { new: 'warn', sent: 'warn', received: 'good', closed: 'off' }[r.status] }, t('r_' + r.status)), r.status === 'sent' || r.status === 'received' ? money(Math.round(r.items.reduce((a, i) => a + i.value, 0))) : '',
        h('div', { class: 'row' }, r.status === 'new' && mine(r.from_id) && btn(t('send_goods'), () => sendDialog(r), 'small primary'), r.status === 'sent' && mine(r.to_id) && btn(t('receive'), () => arriveDialog(r), 'small primary'), r.status === 'new' && mine(r.to_id) && btn(t('edit'), () => requestDialog(r), 'small'), btn(t('view'), () => requestPaper(r), 'small'), r.status === 'new' && btn(t('cancel'), () => confirmDialog(t('cancel_request'), t('cancel_request_q'), t('cancel_request'), async () => { await api('requests/close', { id: r.id }); await saved(false); }), 'small danger'))] })), t('no_requests'))),
    pick.size > 0 && card(t('to_prepare'), null, table([...(S.user.role === 'owner' ? [t('from')] : []), t('ingredient'), { end: t('requests_n') }, { end: t('asked') }, { end: t('here') }, t('status')], [...pick.values()].map(x => [...(S.user.role === 'owner' ? [place(x.from_id)] : []), nm(x), n(x.n), measure(x.qty, x.unit), measure(x.here, x.unit), h('span', { class: 'tag ' + (x.here < x.qty ? 'bad' : 'good') }, x.here < x.qty ? [t('short_of'), ' ', measure(x.qty - Math.max(0, x.here), x.unit)] : t('enough'))]), ''))];
}

// ---- period picker shared by purchases, expenses and reports ----
let period = 'today';
const PERIODS = {
  today: () => [S.today, S.today], yesterday: () => [addDays(S.today, -1), addDays(S.today, -1)], last7: () => [addDays(S.today, -6), S.today],
  this_month: () => [S.today.slice(0, 8) + '01', S.today], last_month: () => { const end = addDays(S.today.slice(0, 8) + '01', -1); return [end.slice(0, 8) + '01', end]; }
};
const dates = () => (Array.isArray(period) ? period : PERIODS[period]());
const query = () => { const [a, b] = dates(); return `from=${a}&to=${b}${branch ? '&branch=' + branch : ''}`; };
function periodPicker(tools) {
  const [a, b] = dates(), set = i => e => { const d = dates(); if (!e.target.value) return; d[i] = e.target.value; if (d[0] > d[1]) d[1 - i] = d[i]; period = [...d]; render(); };
  tools.append(h('div', { class: 'cats row' }, Object.keys(PERIODS).map(k => btn(t(k), () => { period = k; render(); }, '', { 'aria-pressed': String(period === k) }))), h('input', { type: 'date', 'aria-label': t('from'), value: a, max: S.today, onchange: set(0) }), h('input', { type: 'date', 'aria-label': t('to'), value: b, max: S.today, onchange: set(1) }));
  tools.firstChild.style.marginBottom = 0;
}

// ---- where a payment comes from ----
const accountName = a => (a?.branch_id ? `${t('safe')} · ${nm(find(S.branches, a.branch_id))}` : a?.name || '');
function sourceField(b) {
  const mine = on(S.accounts).filter(a => (S.user.role === 'owner' ? !a.branch_id || !b || a.branch_id === b : a.branch_id === b));
  return { k: 'source', type: 'select', label: t('paid_from'), hint: t('source_hint'), value: mine[0]?.id, options: [...mine.map(a => [a.id, accountName(a)]), ...(b ? [['drawer', t('drawer')]] : []), ['before', t('paid_before')]] };
}
const withSource = ({ source, ...v }) => ({ ...v, from_drawer: source === 'drawer', account_id: Number(source) || null });

// ---- safes and banks ----
let account = null;
const accountOptions = list => on(list).map(a => [a.id, accountName(a)]);
const post = (path, extra = {}) => async v => { await api(path, { ...extra, ...v }); await saved(false); };
function transferDialog(from) {
  const to = accountOptions(S.accounts).filter(([id]) => id !== from);
  if (!to.some(([id]) => id !== from)) return toast(t('need_account'));
  const owner = S.user.role === 'owner', bank = S.accounts.find(a => a.active && a.kind === 'bank' && a.id !== from);
  formDialog(t('move_money'), [{ k: 'from', type: 'select', num: true, label: t('from'), options: owner ? accountOptions(S.accounts) : accountOptions(S.accounts).filter(([id]) => id === from), value: from }, { k: 'to', type: 'select', num: true, label: t('to'), options: owner ? accountOptions(S.accounts) : to, value: bank?.id ?? to[0][0] }, { k: 'amount', type: 'money', label: t('amount') }, { k: 'note', label: t('note'), optional: true }], post('money/transfer'), { action: t('move_money') });
}
const accountDialog = a => formDialog(a ? accountName(a) : t('add_account'), [{ k: 'name', label: t('name'), hint: t('account_hint'), value: a?.name }, { k: 'kind', type: 'select', label: t('type'), options: ['bank', 'safe'].map(x => [x, t('a_' + x)]), value: a?.kind }, activeField(a)], async v => { await api('accounts', { id: a?.id, ...v }); await saved(); });
function countDialog(a) {
  formDialog(`${t(a.counted ? 'count_account' : 'set_balance')} · ${accountName(a)}`, [{ k: 'actual', type: 'money', label: t('actual_balance'), hint: a.counted ? [t('system_balance'), ' ', money(a.balance)] : t('set_balance_hint') }, { k: 'note', label: t('note'), optional: true }], post('money/count', { account_id: a.id }));
}
function settleDialog(x, accounts) {
  const banks = accounts.filter(a => !a.branch_id && a.active), label = x.name || t('p_' + x.method);
  if (!banks.length) return toast(t('need_account'));
  formDialog(`${t('record_arrival')} · ${label}`, [{ k: 'amount', type: 'money', label: t('arrived'), hint: [t('awaiting'), ' ', money(x.due)] }, { k: 'fee', type: 'money', label: t('fee'), hint: t('fee_hint'), value: 0 }, { k: 'account_id', type: 'select', num: true, label: t('into'), options: accountOptions(banks), value: banks.find(a => a.kind === 'bank')?.id }, { k: 'note', label: t('note'), optional: true }], post('money/settle', { method: x.method, app_id: x.app_id }));
}
async function moneyView(tools) {
  const d = await api('money'), owner = S.user.role === 'owner';
  if (!owner) account = d.accounts[0].id;
  const a = d.accounts.find(x => x.id === account);
  if (a) return accountView(tools, a, owner);
  account = null;
  const sum = f => d.accounts.filter(f).reduce((s, x) => s + x.balance, 0), safes = sum(x => x.kind === 'safe'), banks = sum(x => x.kind === 'bank'), due = d.awaiting.reduce((s, x) => s + x.due, 0);
  const stat = (l, v) => h('div', { class: 'card' }, h('span', null, l), h('b', null, money(v))), unset = on(d.accounts).filter(x => !x.counted).length;
  tools.append(btn(t('move_money'), () => transferDialog(d.accounts[0].id)));
  const value = [[t('safes'), safes], [t('banks'), banks], [t('in_drawers'), d.drawers], [t('awaiting'), due], [t('stock_value'), d.stock], [t('owed_by'), d.customers], [t('suppliers'), -d.payable], [t('shop_value'), safes + banks + d.drawers + due + d.stock + d.customers - d.payable, 1]];
  return [h('div', { class: 'stats' }, stat(t('safes'), safes), stat(t('banks'), banks), stat(t('in_drawers'), d.drawers), stat(t('awaiting'), due)),
    unset > 0 && h('p', { class: 'note gap' }, t('unset_note'), ' ', n(unset)),
    card(t('accounts'), btn(t('add_account'), () => accountDialog()), table([t('name'), { end: t('account_balance') }, t('type'), t('last_count'), { end: t('action') }], d.accounts.filter(x => x.active || x.balance).map(x => [accountName(x), x.balance < 0 ? h('span', { class: 'tag bad' }, money(x.balance)) : money(x.balance), t('a_' + x.kind), x.counted ? dayName(x.counted) : h('span', { class: 'tag warn' }, t('not_set')), h('div', { class: 'row' }, !x.counted && btn(t('set_balance'), () => countDialog(x), 'small'), btn(t('view'), () => { account = x.id; render(); }, 'small'))]), '')),
    h('div', { class: 'halves' },
      card(t('awaiting'), null, h('p', { class: 'hint' }, t('awaiting_hint')), table([t('payment'), { end: t('amount') }, { end: t('action') }], d.awaiting.filter(x => x.due).map(x => [x.name || t('p_' + x.method), money(x.due), x.due > 0 && btn(t('record_arrival'), () => settleDialog(x, d.accounts), 'small')]), t('nothing_awaiting'))),
      card(t('shop_value'), null, unset > 0 && h('p', { class: 'note' }, t('value_partial')), h('table', { class: 'pl' }, h('tbody', null, value.map(([l, v, bold]) => h('tr', { class: bold ? 't' : null }, h('td', null, l), h('td', null, money(v)))))), h('p', { class: 'hint' }, t('value_hint'))))];
}
async function accountView(tools, a, owner) {
  periodPicker(tools);
  const [from, to] = dates(), { before, rows } = await api(`money/ledger?account=${a.id}&from=${from}&to=${to}`);
  const detail = r => (r.kind === 'expense' ? t('x_' + r.detail) : r.kind === 'settle' ? (['card', 'wallet'].includes(r.detail) ? t('p_' + r.detail) : r.detail) : r.kind === 'shift' ? `#${r.detail}` : r.kind === 'transfer' ? accountName(find(S.accounts, Number(r.detail))) : r.detail || '');
  let run = before; const live = rows.filter(r => !r.off), side = f => live.filter(f).reduce((s, r) => s + Math.abs(r.amount), 0);
  const move = kind => () => formDialog(t(kind === 'in' ? 'deposit' : 'withdraw'), [{ k: 'amount', type: 'money', label: t('amount') }, { k: 'note', label: t('reason'), hint: t(kind === 'in' ? 'deposit_hint' : 'withdraw_hint') }], post('money/move', { account_id: a.id, kind }));
  const body = rows.map(r => {
    if (!r.off) run += r.amount;
    return { off: r.off, cells: [dayName(r.day), t('m_' + r.kind), [h('bdi', { style: null }, detail(r)), r.note && h('small', { class: 'sub' }, r.note)], r.branch_id && !a.branch_id ? nm(find(S.branches, r.branch_id)) : '', r.user, r.amount > 0 ? money(r.amount) : '', r.amount < 0 ? money(-r.amount) : '', r.off ? h('span', { class: 'tag off' }, t('cancelled')) : money(run), owner && !r.off && /^[mt]/.test(r.id) && btn(t('cancel'), () => confirmDialog(t('cancel_move'), t('cancel_move_q'), t('cancel_move'), () => post('money/void')({ id: r.id })), 'small danger')] };
  });
  return card([accountName(a), ' ', !a.active && activeTag(a)], [owner && btn(t('all_accounts'), () => { account = null; render(); }), owner && !a.branch_id && btn(t('edit'), () => accountDialog(a)), ...(a.active ? [owner && btn(t('deposit'), move('in')), owner && btn(t('withdraw'), move('out')), btn(t('move_money'), () => transferDialog(a.id)), owner && btn(t(a.counted ? 'count_account' : 'set_balance'), () => countDialog(a), 'primary')] : [])],
    !a.counted && h('p', { class: 'note' }, t(owner ? 'set_balance_hint' : 'ask_balance')),
    totals([[t('balance_now'), money(a.balance)], [t('balance_before'), money(before)], [t('money_in'), money(side(r => r.amount > 0))], [t('money_out'), money(side(r => r.amount < 0))], [t('balance_after'), money(run)]]),
    table([t('day'), t('type'), t('details'), a.branch_id ? '' : t('branch'), t('by'), { end: t('money_in') }, { end: t('money_out') }, { end: t('account_balance') }, { end: '' }], body, t('no_moves')));
}

// ---- purchases and suppliers ----
// Each item keeps its own direction, so English names and Arabic units do not mix.
const itemList = (items, qty) => items.map((i, k) => [k > 0 && (lang === 'ar' ? '، ' : ', '), h('bdi', null, nm(i)), ' ', h('bdi', { class: 'num' }, `${qty(i)} ${t(i.unit)}`)]);
const branchCell = id => (S.branches.length > 1 && !branch ? [nm(find(S.branches, id))] : []);
const live = rows => rows.filter(x => !x.voided);
const branchHead = () => (S.branches.length > 1 && !branch ? [t('branch')] : []);
const supplierDialog = s => formDialog(t('supplier'), [{ k: 'name', label: t('name'), value: s?.name }, { k: 'phone', type: 'tel', label: t('phone'), value: s?.phone, optional: true, dir: 'ltr' }, activeField(s)], async v => { await api('suppliers', { id: s?.id, ...v }); await saved(); });
// ---- purchase orders ----
function orderDialog(b, o) {
  if (!on(S.suppliers).length) return toast(t('need_supplier'));
  const owner = S.user.role === 'owner', lines = h('div');
  const add = (x = {}) => { const r = h('div', { class: 'cells' }, field({ k: 'i', type: 'select', label: t('ingredient'), options: ingredientOptions(x.ingredient_id), value: x.ingredient_id }), field({ k: 'q', type: 'number', label: x.on_hand == null ? t('qty') : h('span', null, t('qty'), ' · ', t('here'), ' ', measure(x.on_hand, find(S.ingredients, x.ingredient_id).unit)), value: x.need || x.qty || '' }), btn('×', () => r.remove(), 'danger', { 'aria-label': t('remove') })); lines.append(r); };
  o ? o.items.forEach(add) : add();
  const fill = async () => {
    const got = await api('shortages?branch=' + b); if (!got.length) return toast(t('no_shortages'));
    for (const r of [...lines.children]) if (!r.querySelector('[name=q]').value) r.remove();
    const have = new Set([...lines.querySelectorAll('select')].map(x => Number(x.value))); got.filter(x => !have.has(x.ingredient_id)).forEach(add);
  };
  const fields = [{ k: 'supplier_id', type: 'select', num: true, optional: !owner, label: t('supplier'), options: [...(o?.supplier_id ? [] : [['', owner ? t('choose_supplier') : t('owner_chooses')]]), ...S.suppliers.filter(s => s.active || s.id === o?.supplier_id).map(s => [s.id, s.name])], value: o?.supplier_id }, { k: 'need_day', type: 'date', label: t('need_day'), value: o?.need_day, optional: true }, { k: 'note', label: t('note'), value: o?.note, optional: true }];
  dialog(`${o ? `${t('po_short')} #${o.id}` : t(owner ? 'new_po' : 'new_request')} · ${nm(find(S.branches, b))}`, [h('div', { class: 'two' }, fields.map(field)), h('p', { class: 'hint' }, t('shortage_hint')), h('div', null, btn(t('add_shortages'), fill)), lines, h('div', null, btn(t('add_ingredient'), () => add()))],
    { wide: true, action: t(owner ? 'approve_order' : 'send_request'), submit: async f => { await api('purchase-orders', { id: o?.id, branch_id: b, ...values(f, fields), approve: owner, items: [...lines.children].map(r => ({ ingredient_id: Number(r.querySelector('select').value), qty: Number(r.querySelector('[name=q]').value) })) }); await saved(false); } });
}
const orderPaper = o => dialog(`${t('po_short')} #${o.id}`, h('div', { class: 'receipt' }, h('h2', null, S.settings.shop_name), h('p', { class: 'c' }, `${t('purchase_order')} #${o.id}`), h('p', { class: 'c' }, h('bdi', null, o.day)), h('p', null, `${t('supplier')}: `, h('bdi', null, o.supplier)), h('p', null, `${t('branch')}: `, h('bdi', null, nm(find(S.branches, o.branch_id)))), o.need_day && h('p', null, `${t('need_day')}: `, h('bdi', null, o.need_day)), h('hr'),
  o.items.map(i => h('div', { class: 'r' }, h('span', null, nm(i)), measure(i.qty, i.unit))), o.note && [h('hr'), h('p', null, o.note)]), { cancel: t('close'), extra: btn(t('print'), () => print()) });
function orderRow(o) {
  const owner = S.user.role === 'owner', open = o.status === 'requested' || o.status === 'ordered', some = o.items.some(i => i.received > 0);
  return { off: o.status === 'closed', cells: [`#${o.id}`, dayName(o.day), ...branchCell(o.branch_id), o.supplier || '—', [itemList(o.items.slice(0, 4), i => (some ? `${n(i.received, 1)}/${n(i.qty, 1)}` : n(i.qty, 1))), o.items.length > 4 && ` +${n(o.items.length - 4)}`, o.note && h('small', { class: 'sub' }, o.note)], o.need_day ? dayName(o.need_day) : '', h('span', { class: 'tag ' + { requested: 'warn', ordered: 'warn', received: 'good', closed: 'off' }[o.status] }, t(o.status === 'ordered' && some ? 's_partly' : 's_' + o.status)), money(o.estimate),
    h('div', { class: 'row' }, o.status === 'ordered' && btn(t('receive'), () => purchaseDialog(o.branch_id, o), 'small primary'), o.status === 'requested' && btn(t(owner ? 'review_order' : 'edit'), () => orderDialog(o.branch_id, o), owner ? 'small primary' : 'small'), o.supplier && o.status !== 'requested' && btn(t('view'), () => orderPaper(o), 'small'), open && (owner || o.status === 'requested') && btn(t('close_order'), () => confirmDialog(t('close_order'), t('close_order_q'), t('close_order'), async () => { await api('purchase-orders/close', { id: o.id }); await saved(false); }), 'small danger'))] };
}

function purchaseDialog(b, order) {
  if (!on(S.suppliers).length) return toast(t('need_supplier'));
  const lines = h('div'), sum = h('b'), paid = field({ k: 'paid', type: 'money', label: t('paid_now'), value: 0 }), from = sourceField(b);
  const read = () => [...lines.children].map(r => ({ ingredient_id: Number(r.querySelector('select').value), qty: Number(r.querySelector('[name=q]').value), cost: minor(r.querySelector('[name=c]').value || 0) }));
  const total = () => sum.replaceChildren(t('total'), ' ', money(read().reduce((a, x) => a + x.cost, 0)));
  const add = x => { const r = h('div', { class: 'cells four', style: null }, field({ k: 'i', type: 'select', label: t('ingredient'), options: ingredientOptions(x?.ingredient_id), value: x?.ingredient_id }), field({ k: 'q', type: 'number', label: t('qty'), value: x?.left }), field({ k: 'c', type: 'money', label: t('cost') }), btn('×', () => { r.remove(); total(); }, 'danger', { 'aria-label': t('remove') })); lines.append(r); };
  order ? order.items.filter(i => i.left).forEach(add) : add(); total(); lines.addEventListener('input', total);
  const fields = [{ k: 'supplier_id', type: 'select', num: true, label: t('supplier'), options: (order ? S.suppliers.filter(s => s.id === order.supplier_id) : on(S.suppliers)).map(s => [s.id, s.name]) }, { k: 'day', type: 'date', label: t('day'), value: S.today, max: S.today }, { k: 'invoice_no', label: t('invoice_no'), optional: true }];
  dialog(`${order ? `${t('receive')} #${order.id}` : t('add_purchase')} · ${nm(find(S.branches, b))}`, [order && h('p', { class: 'hint' }, t('receive_hint')), h('div', { class: 'two' }, fields.map(field)), lines, h('div', { class: 'row' }, btn(t('add_ingredient'), () => add()), sum), h('div', { class: 'two' }, paid, field(from))], { wide: true, action: t('save'), submit: async f => { await api('purchases', { branch_id: b, order_id: order?.id, ...withSource(values(f, [...fields, from])), items: read(), paid: minor(f.elements.paid.value) }); await saved(false); } });
}
async function purchasesView(tools) {
  periodPicker(tools);
  const [rows, orders] = await Promise.all([api('purchases?' + query()), api('purchase-orders' + (branch ? '?branch=' + branch : ''))]), owner = S.user.role === 'owner', due = owner ? new Map((await api('suppliers')).map(x => [x.id, x])) : null;
  return [card(t('purchase_orders'), btn(t(owner ? 'new_po' : 'new_request'), needBranch(orderDialog)), table(['#', t('day'), ...branchHead(), t('supplier'), t('items'), t('need_day'), t('status'), { end: t('estimate') }, { end: t('action') }], orders.map(orderRow), t('no_orders_yet'))),
    card(t('purchases'), btn(t('add_purchase'), needBranch(purchaseDialog), 'primary'), rows.length > 0 && totals([[t('total'), money(live(rows).reduce((a, p) => a + p.total, 0))], [t('owed'), money(live(rows).reduce((a, p) => a + p.total - p.paid, 0))]]), table([t('day'), ...branchHead(), t('supplier'), t('invoice_no'), t('items'), { end: t('total') }, { end: t('owed') }, { end: t('action') }],
    rows.map(p => ({ off: p.voided, cells: [dayName(p.day), ...branchCell(p.branch_id), p.supplier, p.invoice_no, itemList(p.items, i => n(i.qty, 1)), money(p.total), p.voided ? h('span', { class: 'tag off' }, t('cancelled')) : p.total > p.paid ? money(p.total - p.paid) : h('span', { class: 'tag good' }, t('paid')),
      !p.voided && h('div', { class: 'row' }, p.total > p.paid && btn(t('pay_supplier'), () => formDialog(`${t('pay_supplier')} · ${p.supplier}`, [{ k: 'amount', type: 'money', label: t('amount'), value: (p.total - p.paid) / 100 }, sourceField(p.branch_id)], async v => { await api('purchases/pay', { id: p.id, ...withSource(v) }); await saved(false); }, { action: t('pay_supplier') }), 'small'), btn(t('send_back'), () => sendBackDialog(p), 'small'), btn(t('cancel'), () => confirmDialog(t('cancel_purchase'), t('cancel_purchase_q'), t('cancel_purchase'), async () => { await api('purchases/void', { id: p.id }); await saved(false); }), 'small danger'))] })), t('no_purchases'))),
    card(t('suppliers'), btn(t('add'), () => supplierDialog()), owner && S.suppliers.length > 0 && totals([[t('balance'), money([...due.values()].reduce((a, x) => a + x.opening + x.owed, 0))]]), table([t('name'), t('phone'), ...(owner ? [{ end: t('balance') }] : []), t('status'), { end: t('action') }], S.suppliers.map(s => [s.name, h('bdi', null, s.phone), ...(owner ? [money(due.get(s.id).opening + due.get(s.id).owed)] : []), activeTag(s),
      h('div', { class: 'row' }, owner && due.get(s.id).opening > 0 && btn(t('pay_old'), () => formDialog(`${t('pay_old')} · ${s.name}`, [{ k: 'amount', type: 'money', label: t('amount'), hint: [t('old_balance'), ' ', money(due.get(s.id).opening)] }, sourceField(null)], async v => { await api('suppliers/pay', { id: s.id, ...withSource(v) }); await saved(false); }, { action: t('pay_supplier') }), 'small'), btn(t('edit'), () => supplierDialog(s), 'small'))]), t('need_supplier')))];
}

// ---- expenses ----
async function expensesView(tools) {
  periodPicker(tools);
  const rows = await api('expenses?' + query());
  const add = b => formDialog(`${t('add_expense')} · ${nm(find(S.branches, b))}`, [{ k: 'category', type: 'select', label: t('category'), options: ['rent', 'salaries', 'utilities', 'marketing', 'maintenance', 'other'].map(x => [x, t('x_' + x)]) }, { k: 'amount', type: 'money', label: t('amount') }, { k: 'day', type: 'date', label: t('day'), value: S.today, max: S.today }, { k: 'note', label: t('note'), optional: true }, sourceField(b)], async v => { await api('expenses', { branch_id: b, ...withSource(v) }); await saved(false); });
  return card(t('expenses'), btn(t('add_expense'), needBranch(add), 'primary'), rows.length > 0 && totals([[t('total'), money(live(rows).reduce((a, e) => a + e.amount, 0))]]), table([t('day'), ...branchHead(), t('category'), t('note'), t('by'), { end: t('amount') }, { end: t('action') }],
    rows.map(e => ({ off: e.voided, cells: [dayName(e.day), ...branchCell(e.branch_id), t('x_' + e.category), e.note, e.user, money(e.amount), e.voided ? h('span', { class: 'tag off' }, t('cancelled')) : btn(t('cancel'), () => confirmDialog(t('cancel_expense'), t('cancel_expense_q'), t('cancel_expense'), async () => { await api('expenses/void', { id: e.id }); await saved(false); }), 'small danger')] })), t('no_expenses')));
}

// ---- reports ----
function columns(days, from = dates()[0], to = dates()[1]) {
  const by = new Map(days.map(d => [d.day, d])), all = [];
  for (let d = from; d <= to && all.length < 400; d = addDays(d, 1)) all.push(by.get(d) || { day: d, total: 0, orders: 0 });
  const narrow = innerWidth < 760, W = narrow ? 400 : 900, H = narrow ? 210 : 240, L = 58, B = 26, T = 22, max = Math.max(...all.map(d => d.total)) / 100, p = 10 ** Math.floor(Math.log10(max || 1)), top = [1, 2, 2.5, 5, 10].map(x => x * p).find(x => x >= max) || 1;
  const slot = (W - L) / all.length, w = Math.min(24, Math.max(1, slot - 2)), y = v => H - B - v / 100 / top * (H - B - T), rtl = lang === 'ar', every = Math.ceil(all.length / (narrow ? 4 : 10)), peak = all.reduce((a, d) => (d.total > a.total ? d : a));
  const tip = h('div', { class: 'tip', hidden: true });
  const svg = h('svg', { viewBox: `0 0 ${W} ${H}`, role: 'group', 'aria-label': t('daily_sales') }, [0, .5, 1].map(k => [h('line', { x1: L, x2: W, y1: y(k * top * 100), y2: y(k * top * 100), stroke: '#dfdae8' }), h('text', { x: L - 8, y: y(k * top * 100) + 4, 'text-anchor': 'end' }, n(k * top, 1))]),
    all.map((d, i) => {
      const cx = L + slot * (rtl ? all.length - 1 - i : i) + slot / 2, yy = y(d.total), hh = H - B - yy, r = Math.min(4, w / 2, hh);
      const show = () => { tip.hidden = false; tip.style.left = cx / W * 100 + '%'; tip.style.transform = `translateX(${-cx / W * 100}%)`; tip.replaceChildren(dayName(d.day), ' · ', money(d.total), ` · ${n(d.orders)} ${t('invoice_n')}`); };
      return h('g', { class: 'hit', tabindex: 0, role: 'img', 'aria-label': `${dayName(d.day)}: ${amount(d.total)} ${S.settings.currency}`, onmouseenter: show, onfocus: show, onmouseleave: () => { tip.hidden = true; }, onblur: () => { tip.hidden = true; } },
        h('rect', { x: cx - slot / 2, y: 0, width: slot, height: H, fill: 'transparent' }), hh > 0 && h('path', { class: 'bar', d: `M${cx - w / 2},${H - B}v${r - hh}q0,${-r} ${r},${-r}h${w - 2 * r}q${r},0 ${r},${r}v${hh - r}z` }),
        i % every === 0 && h('text', { x: Math.min(W - 26, cx), y: H - 7, 'text-anchor': 'middle' }, dayName(d.day)), d === peak && d.total > 0 && h('text', { x: Math.min(W - 30, cx), y: yy - 6, 'text-anchor': 'middle' }, amount(d.total)));
    }));
  return [h('div', { class: 'chart' }, svg, tip), h('details', null, h('summary', null, t('show_table')), table([t('day'), { end: t('invoices') }, { end: t('sales') }], all.map(d => [d.day, n(d.orders), money(d.total)]), ''))];
}
const barTable = (title, rows, label) => { const max = Math.max(...rows.map(r => r.total)); return card(title, null, table([title, { end: t('invoices') }, { end: t('sales') }], rows.map(r => [[label(r), h('span', { class: 'hb', 'width%': r.total / max * 100 })], n(r.orders), money(r.total)]), t('no_sales'))); };
const summaryRows = r => { const m = v => (v / 100).toFixed(2); return [[t('day'), t('invoices'), `${t('sales')} (${S.settings.currency})`], ...r.days.map(d => [d.day, d.orders, m(d.total)]), [], [t('best_sellers'), t('sold'), t('before_discount')], ...r.products.map(p => [nm(p), p.qty, m(p.total)]), [], [t('profit_loss')], ...statement(r).map(([a, b]) => [a, '', m(b)])]; };
function download(name, rows) {
  const cell = v => { const s = String(v); return /^[=+\-@\t]/.test(s) && isNaN(s) ? `"'${s.replaceAll('"', '""')}"` : `"${s.replaceAll('"', '""')}"`; };
  const url = URL.createObjectURL(new Blob(['\ufeff' + rows.map(x => x.map(cell).join(',')).join('\r\n')], { type: 'text/csv' }));
  h('a', { href: url, download: name + '.csv' }).click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const statement = r => [[t('sales'), r.sales], [t('sales_tax'), -r.tax], [t('net_sales'), r.net, 1], [t('cogs'), -r.cogs], ...(r.prep ? [[t('prep_cost'), -r.prep]] : []), [t('gross_profit'), r.gross_profit, 1], [t('app_fees'), -r.app_fees], [t('losses'), -r.losses], ...(r.cash_diff ? [[t('cash_diff'), r.cash_diff]] : []), ...(r.bank_fees ? [[t('bank_fees'), -r.bank_fees]] : []), ...r.expenses.map(e => [t('x_' + e.category), -e.total]), [t('net_profit'), r.profit, 1]].map(([a, b, c]) => [a, b || 0, c]);
function importedCard(rows) {
  const { day_from: a, day_to: b } = rows[0], sum = k => rows.reduce((x, r) => x + r[k], 0), cells = (name, r) => [name, money(r.sales), money(r.cash), money(r.card), money(r.credit), money(r.discount), n(r.orders), money(r.orders ? Math.round(r.sales / r.orders) : 0)];
  const all = Object.fromEntries(['sales', 'cash', 'card', 'credit', 'discount', 'orders'].map(k => [k, sum(k)]));
  return card(`${t('imported_card')} · ${dayName(a)} – ${dayName(b)}`, dates().join() !== [a, b].join() && btn(t('show_period'), () => { period = [a, b]; render(); scrollTo(0, 0); }),
    table([t('branch'), ...['sales', 'p_cash', 'p_card', 'p_credit_old', 'discount', 'invoices', 'avg_order'].map(k => ({ end: t(k) }))], [...rows.map(r => cells(nm(find(S.branches, r.branch_id)), r)), ...(rows.length > 1 ? [cells(h('b', null, t('total')), all)] : [])], ''));
}
// ---- reports ----
// Every table: totals, sort by any column, search, and the same rows in the downloaded file.
// A column is [label, kind, value, options]; kind is text, n, money, share or diff. `show` draws the cell, `sum: false` leaves the total empty.
function sheet(files, title, cols, rows, { sort = cols.findIndex(c => c[1] !== 'text'), up = false, search, actions, note, empty = t('no_sales') } = {}) {
  let q = '', all = false;
  const box = h('div'), nums = ['n', 'money', 'diff'], draw = { n: v => n(v), money, share: v => n(v * 100, 1) + '%', diff: signed, text: v => v };
  const shown = () => { const f = cols[sort]?.[2], list = q ? rows.filter(r => match(q, ...cols.filter(c => c[1] === 'text').map(c => String(c[2](r))))) : [...rows]; return f ? list.sort((a, b) => { const x = f(a), y = f(b); return (typeof x === 'string' ? x.localeCompare(y, lang) : (x ?? -Infinity) - (y ?? -Infinity)) * (up ? 1 : -1); }) : list; };
  const total = (list, c) => (c[3]?.sum === false || !nums.includes(c[1]) ? null : c[3]?.sum ? c[3].sum(list) : list.reduce((a, r) => a + (c[2](r) || 0), 0));
  const cell = (c, v) => (v == null ? '' : v === 0 && c[1] !== 'diff' ? '–' : draw[c[1]](v));
  const show = () => {
    const list = shown(), heads = cols.map((c, i) => { const b = h('button', { type: 'button', class: 'by', 'aria-pressed': String(i === sort), onclick: () => { up = i === sort ? !up : c[1] === 'text'; sort = i; show(); } }, c[0], i === sort && (up ? ' ▲' : ' ▼')); return c[1] === 'text' ? b : { end: b }; });
    box.replaceChildren(...[table(heads, [...list.map((r, i) => ({ kind: i < 25 || all ? null : 'rest', cells: cols.map(c => (c[3]?.show ? c[3].show(r) : cell(c, c[2](r)))) })), ...(list.length > 1 ? [{ kind: 'tot', cells: cols.map((c, i) => (i ? cell(c, total(list, c)) : t('total'))) }] : [])], q ? t('no_match') : empty), !all && list.length > 25 && btn(`${t('show_all')} (${n(list.length)})`, () => { all = true; show(); }, 'small')].filter(Boolean));
  };
  show();
  files.push(() => { const list = shown(), named = cols.filter(c => c[0]), raw = (c, v) => (v == null ? '' : c[1] === 'money' || c[1] === 'diff' ? (v / 100).toFixed(2) : c[1] === 'share' ? (v * 100).toFixed(1) + '%' : v); return [[title], named.map(c => c[0] + (c[1] === 'money' || c[1] === 'diff' ? ` (${S.settings.currency})` : '')), ...list.map(r => named.map(c => raw(c, c[2](r)))), ...(list.length > 1 ? [named.map((c, i) => (i ? raw(c, total(list, c)) : t('total')))] : []), []]; });
  return card(title, [actions, search && rows.length > 8 && searchBox(x => { q = x; show(); })], note && h('p', { class: 'hint gap' }, note), box);
}
const branchName = id => nm(find(S.branches, id)), many = () => S.branches.length > 1 && !branch;
const stat = (l, v, sub) => h('div', { class: 'card' }, h('span', null, l), h('b', null, v), sub && h('small', { class: 'sub' }, sub));
const add = (rows, k) => rows.reduce((a, r) => a + (r[k] || 0), 0), avg = (total, orders) => (orders ? Math.round(total / orders) : 0);
const group = (rows, key) => { const m = new Map(); for (const r of rows) { const k = key(r); m.set(k, [...(m.get(k) || []), r]); } return [...m.values()]; };
const REPORTS = { summary: summaryReport, search: searchReport, costs: costsReport, branches: branchesReport, items: itemsReport, shifts: shiftsReport, cashiers: cashiersReport, days: daysReport, hours: hoursReport, usage: usageReport };
const REPORT_ICONS = { summary: 'reports', search: 'search', costs: 'expenses', branches: 'home', items: 'pos', shifts: 'cash', cashiers: 'customers', days: 'orders', hours: 'shift', usage: 'stock' };
async function reportsView(tools) {
  const asked = location.hash.split('/')[1], kind = REPORTS[asked] ? asked : 'summary', files = [];
  periodPicker(tools);
  const out = await REPORTS[kind](files), [a, b] = dates(), head = `${t('r_' + kind)} · ${branch ? branchName(branch) : S.branches.length > 1 ? t('all_branches') : nm(S.branches[0])} · ${dayName(a)}${a === b ? '' : ' – ' + dayName(b)}`;
  return [h('nav', { class: 'rtabs', 'aria-label': t('reports') }, Object.keys(REPORTS).map(k => h('a', { href: '#reports/' + k, 'aria-current': k === kind ? 'page' : null }, icon(REPORT_ICONS[k]), t('r_' + k)))),
    h('div', { class: 'row wrap rh' }, h('p', null, head), btn(t('csv'), () => download(`tlab-${kind}-${dates().join('-to-')}`, [[S.settings.shop_name], [head], [], ...files.flatMap(f => f())])), btn(t('print'), () => print())), ...[out].flat(9)];
}
const pull = (kind, extra = '') => api(`reports?kind=${kind}&${query()}${extra}`);
// Easacc gave one total a day for each branch, so anything finer starts with the first sale made here.
const onlyHere = past => past > 0 && h('p', { class: 'note gap' }, t('easacc_note'), ' ', money(past), ' ', t('easacc_note2'));

async function summaryReport(files) {
  const r = await api('report?' + query()), sales = r.sales + r.past.sales, orders = r.orders + r.past.orders;
  files.push(() => summaryRows(r));
  return [h('div', { class: 'stats' }, stat(t('sales'), money(sales)), stat(t('invoices'), n(orders)), stat(t('avg_order'), money(avg(sales, orders))), stat(t('net_profit'), r.orders || !r.past.orders ? money(r.profit) : '—')),
    r.past.orders > 0 && h('p', { class: 'note gap' }, t('includes_imported'), ' ', money(r.past.sales), '. ', t('profit_scope')),
    dates()[0] !== dates()[1] && card(`${t('daily_sales')} (${S.settings.currency})`, null, r.days.length ? columns(r.days) : h('p', { class: 'empty' }, t('no_sales'))),
    h('div', { class: 'halves' }, card(t('best_sellers'), null, table([t('drinks'), { end: t('sold') }, { end: t('before_discount') }], r.products.map(p => [[nm(p), h('small', { class: 'sub' }, catOf(p.product_id))], n(p.qty), money(p.total)]), t('no_sales'))),
      card(t('profit_loss'), null, h('table', { class: 'pl' }, h('tbody', null, statement(r).map(([a, b, bold]) => h('tr', { class: bold ? 't' : null }, h('td', null, a), h('td', null, money(b)))))), r.uncosted > 0 && h('p', { class: 'note' }, t('uncosted_note'), ': ', money(r.uncosted)), h('p', { class: 'hint' }, t('refunds_note'), ': ', money(r.refunds)), h('p', { class: 'hint' }, t('payable_note'), ': ', money(r.payable))),
      S.branches.length > 1 && !branch && barTable(t('branches'), r.branches, x => nm(find(S.branches, x.branch_id))), barTable(t('payment'), r.payments, x => t('p_' + x.payment)), r.types.length > 0 && barTable(t('order_type'), r.types, x => t(x.type)),
      r.categories.length > 0 && card(t('categories'), null, table([t('category'), { end: t('sold') }, { end: t('before_discount') }], r.categories.map(x => [nm(find(S.categories, x.category_id)), n(x.qty), money(x.total)]), '')),
      r.apps.length > 0 && card(t('apps'), null, table([t('app'), { end: t('invoices') }, { end: t('sales') }, { end: t('app_fees') }], r.apps.map(x => [x.name, n(x.orders), money(x.total), money(x.fee)]), ''))),
    r.imported.length > 0 && importedCard(r.imported)];
}

async function branchesReport(files) {
  const { data } = await pull('branches'), rows = data.filter(b => (b.active && !b.warehouse) || b.orders || b.past || b.expenses_total || b.losses).map(b => ({ ...b, all: b.sales + b.past, n: b.orders + b.past_orders })), sum = add(rows, 'all'), here = rows.filter(b => b.orders || b.expenses_total || b.losses || b.cash_diff || b.prep), name = [t('branch'), 'text', r => branchName(r.branch_id)];
  const best = rows.reduce((a, r) => (r.all > (a?.all || 0) ? r : a), null), max = best?.all || 1, past = add(rows, 'past');
  return [h('div', { class: 'stats' }, stat(t('sales'), money(sum)), stat(t('invoices'), n(add(rows, 'n'))), stat(t('avg_order'), money(avg(sum, add(rows, 'n')))), rows.length > 1 && best && stat(t('best_branch'), branchName(best.branch_id), money(best.all))),
    sheet(files, t('branch_sales'), [[name[0], 'text', name[2], { show: r => [name[2](r), h('span', { class: 'hb', 'width%': r.all / max * 100 })] }], [t('invoices'), 'n', r => r.n], [t('sales'), 'money', r => r.all], [t('share'), 'share', r => (sum ? r.all / sum : 0)], [t('avg_order'), 'money', r => avg(r.all, r.n), { sum: l => avg(add(l, 'all'), add(l, 'n')) }], [t('discounts'), 'money', r => r.discounts], [t('returns'), 'money', r => r.refunds], ...(past ? [[t('from_easacc'), 'money', r => r.past]] : [])], rows, { sort: 2 }),
    onlyHere(past),
    here.length > 0 && [sheet(files, t('payment'), [name, ...['cash', 'card', 'wallet', 'credit', 'app'].map(k => [t('p_' + k), 'money', r => r[k] || 0]), [t('total'), 'money', r => r.sales]], here, { sort: 6 }),
      sheet(files, t('order_type'), [name, ...['dine_in', 'takeaway', 'delivery'].map(k => [t(k), 'money', r => r[k] || 0]), [t('total'), 'money', r => r.sales]], here, { sort: 4 }),
      sheet(files, t('branch_profit'), [name, [t('net_sales'), 'money', r => r.net], [t('cogs'), 'money', r => r.cogs + r.prep], [t('app_fees'), 'money', r => r.app_fees], [t('losses'), 'money', r => r.losses], [t('expenses'), 'money', r => r.expenses_total], [t('cash_diff'), 'money', r => r.cash_diff], [t('net_profit'), 'money', r => r.profit]], here, { sort: 7, note: [t('branch_profit_note'), add(here, 'uncosted') > 0 && [' ', t('uncosted_note'), ': ', money(add(here, 'uncosted'))]] })]];
}

let itemBy = 'product';
const BY = { product: r => r.product_id, size: r => `${r.product_id}|${r.size_en}`, category: r => find(S.products, r.product_id).category_id, topping: r => r.id };
// ---- advanced search ----
let want = {};
const WEEK = [6, 0, 1, 2, 3, 4, 5], weekdayName = d => new Date(Date.UTC(2024, 0, 7 + d)).toLocaleDateString(locale(), { weekday: 'long', timeZone: 'UTC' });
async function searchReport(files) {
  const out = h('div'), shops = many(), hits = h('span', { class: 'hint' }), items = S.products.filter(p => p.options !== 'prep');
  const found = () => (want.text?.trim() ? findItems(items, p => match(want.text, p.name_en, p.name_ar), want.text, p => p.name_en) : []);
  let people = [], turn = 0, timer;
  const choose = (k, label, options) => h('label', { class: 'f' }, label, h('select', { name: k, onchange: e => { want[k] = e.target.value; run(); } }, [['', t('all')], ...options].map(([v, l]) => h('option', { value: v, selected: String(v) === String(want[k] ?? '') }, l))));
  const type = (k, label, props) => h('label', { class: 'f' }, label, h('input', { name: k, value: want[k] ?? '', autocomplete: 'off', ...props, oninput: e => { want[k] = e.target.value; clearTimeout(timer); timer = setTimeout(run, 350); } }), k === 'text' && hits);
  const hours = Array.from({ length: 24 }, (_, i) => [i, hourName(i)]), who = h('div', { class: 'who' });
  const filled = () => Object.keys(want).filter(k => String(want[k] ?? '').trim());
  const clear = btn(t('clear_filters'), () => { want = {}; render(); }, 'small');
  const more = ['app', 'cashier', 'status', 'weekday', 'hour_from', 'hour_to', 'min', 'max', 'number', 'discounted'];
  const label = (k, v) => ({ category: () => nm(find(S.categories, v)), topping: () => nm(find(S.toppings, v)), payment: () => t('p_' + v), type: () => t(v), app: () => find(S.apps, v).name, cashier: () => people.find(x => String(x.id) === String(v))?.name ?? v, status: () => t('s_' + v), weekday: () => weekdayName(Number(v)), hour_from: () => hourName(Number(v)), hour_to: () => hourName(Number(v)), discounted: () => t('yes') }[k] || (() => v))();
  const title = { text: 'item', topping: 'toppings', type: 'order_type', hour_from: 'hour_from', hour_to: 'hour_to', min: 'min_total', max: 'max_total', number: 'order_no', discounted: 'only_discounted', status: 'status' };
  async function run() {
    const mine = ++turn, list = found(), q = new URLSearchParams();
    clear.hidden = !filled().length;
    hits.replaceChildren(want.text?.trim() ? `${t('matching_items')}: ${n(list.length)}` : t('item_hint'));
    for (const k of filled()) if (k !== 'text') q.set(k, k === 'min' || k === 'max' ? minor(want[k]) : want[k]);
    if (list.length) q.set('product', list.map(p => p.id).join());
    files.length = 0;
    if (want.text?.trim() && !list.length) return out.replaceChildren(h('p', { class: 'empty' }, t('no_match')));
    try {
      const d = await api(`search?${query()}&${q}`);
      if (mine !== turn) return;
      people = d.people;
      if (!who.firstChild && people.length > 1) who.append(choose('cashier', t('cashier'), people.map(x => [x.id, x.name])));
      out.replaceChildren(...results(d).flat(9).filter(Boolean));
    } catch (e) { if (mine === turn) out.replaceChildren(errorBox(e)); }
  }
  function results(d) {
    const picked = filled().some(k => ['text', 'category', 'topping'].includes(k)), T = d.totals, net = [t('after_discount'), 'money', r => Math.round(r.net)], pieces = [t('sold'), 'n', r => r.qty], bills = [t('invoices'), 'n', r => r.orders, { sum: () => T.orders }];
    if (filled().length) files.push(() => [[t('filters')], ...filled().map(k => [t(title[k] || k), label(k, want[k])]), []]);
    if (!T.orders) return [onlyHere(d.past), h('p', { class: 'empty' }, t('no_match'))];
    const span = dates()[0] !== dates()[1];
    return [h('div', { class: 'stats' }, stat(t('sold'), n(T.qty), span && `${n(T.qty / d.days.length, 1)} ${t('per_day')}`), stat(t(picked ? 'item_sales' : 'invoice_sales'), money(Math.round(picked ? T.net : T.total)), picked && t('after_discount')), stat(t('invoices'), n(T.orders)), stat(t('avg_order'), money(avg(T.total, T.orders)))),
      onlyHere(d.past),
      span && card(`${t('item_days')} (${S.settings.currency})`, null, columns(d.days.map(x => ({ day: x.day, total: Math.round(x.net), orders: x.orders })))),
      itemSheet(files, d, 'size'),
      h('div', { class: 'halves pairs' }, shops && d.branches.length > 0 && sheet(files, t('branches'), [[t('branch'), 'text', r => branchName(r.branch_id)], pieces, net, bills], d.branches, { sort: 1 }),
        sheet(files, t('payment'), [[t('payment'), 'text', r => t('p_' + r.payment)], pieces, net, bills], d.payments, { sort: 2 }),
        sheet(files, t('r_hours'), [[t('hour'), 'text', r => hourName(r.hour)], pieces, net, bills], d.hours, { sort: 1 }),
        span && sheet(files, t('r_days'), [[t('day'), 'text', r => r.day, { show: r => h('bdi', null, dayName(r.day)) }], pieces, net, bills], d.days, { sort: 0 })),
      sheet(files, t('invoices'), [['#', 'n', o => o.number, { sum: false }], ['', 'text', () => '', { show: o => btn(t('view'), () => receiptDialog(o, null), 'small') }], ...(shops ? [[t('branch'), 'text', o => nm(o, 'branch')]] : []), [t('day'), 'text', o => o.at, { show: o => h('bdi', null, `${dayName(o.day)} ${clock(o.at)}`) }], [t('items'), 'text', o => o.items.map(i => `${i.qty} × ${nm(i)}`).join(lang === 'ar' ? '، ' : ', '), { show: o => o.items.map(i => h('div', null, `${n(i.qty)} × `, h('bdi', null, nm(i)))) }], [t('cashier'), 'text', o => o.cashier], [t('payment'), 'text', o => t('p_' + o.payment)], [t('discount'), 'money', o => o.discount], [t('total'), 'money', o => o.total]], d.invoices, { sort: shops ? 3 : 2, note: T.orders > d.invoices.length && `${t('latest_only')} ${n(d.invoices.length)} / ${n(T.orders)}` })];
  }
  const form = card(t('r_search'), clear, h('div', { class: 'filters' }, type('text', t('item'), { type: 'search', placeholder: t('item_example') }),
      choose('category', t('category'), S.categories.map(c => [c.id, nm(c)])), choose('topping', t('toppings'), S.toppings.map(c => [c.id, nm(c)])), choose('payment', t('payment'), ['cash', 'card', 'wallet', 'credit', 'app'].map(k => [k, t('p_' + k)])), choose('type', t('order_type'), ['dine_in', 'takeaway', 'delivery'].map(k => [k, t(k)]))),
    h('details', { open: more.some(k => want[k]) }, h('summary', null, t('more_filters')), h('div', { class: 'filters' }, choose('weekday', t('weekday'), WEEK.map(d => [d, weekdayName(d)])), choose('hour_from', t('hour_from'), hours), choose('hour_to', t('hour_to'), hours), who, choose('status', t('status'), ['refunded', 'part'].map(k => [k, t('s_' + k)])), choose('discounted', t('only_discounted'), [[1, t('yes')]]), S.apps.length > 0 && choose('app', t('app'), S.apps.map(x => [x.id, x.name])),
      type('min', t('min_total'), { type: 'number', min: 0, inputmode: 'decimal' }), type('max', t('max_total'), { type: 'number', min: 0, inputmode: 'decimal' }), type('number', t('order_no'), { type: 'number', min: 1, step: 1, inputmode: 'numeric' }))));
  await run();
  return [form, out];
}

// ---- costs ----
async function costsReport(files) {
  const { data: d, past } = await pull('costs'), T = d.totals, name = x => `${nm(find(S.products, x.product_id))} · ${nm(x, 'size')}`, known = d.items.filter(x => x.cost != null), unknown = d.items.filter(x => x.cost == null);
  const goods = T.cogs + T.prep, spends = [[t('cogs'), T.cogs], [t('prep_cost'), T.prep], [t('app_fees'), T.app_fees], [t('losses'), T.losses], [t('bank_fees'), T.bank_fees], ...T.expenses.map(e => [t('x_' + e.category) === 'x_' + e.category ? e.category : t('x_' + e.category), e.total])].filter(x => x[1]).map(([label, total]) => ({ label, total })), all = add(spends, 'total'), pct = v => n(v * 100, 1) + '%';
  return [h('div', { class: 'stats' }, stat(t('total_costs'), money(all)), stat(t('cogs'), money(goods), T.net > 0 && `${pct(goods / T.net)} ${t('of_net_sales')}`), stat(t('expenses'), money(T.expenses_total)), stat(t('losses'), money(T.losses))),
    past > 0 && h('p', { class: 'note gap' }, t('costs_easacc')),
    sheet(files, t('where_money'), [[t('cost_kind'), 'text', r => r.label], [t('total'), 'money', r => r.total], [t('share'), 'share', r => (all ? r.total / all : 0)]], spends, { sort: 1, empty: t('no_costs') }),
    sheet(files, t('item_costs'), [[t('item'), 'text', name], [t('category'), 'text', x => catOf(x.product_id)], [t('price'), 'money', x => x.price, { sum: false }], [t('cost'), 'money', x => x.cost, { sum: false }], [t('cost_share'), 'share', x => (x.net_price ? x.cost / x.net_price : 0), { sum: false }], [t('unit_profit'), 'money', x => x.net_price - x.cost, { sum: false }], [t('sold'), 'n', x => x.qty], [t('items_profit'), 'money', x => (x.spent == null ? null : x.net - x.spent)]], known, { sort: 4, search: true, note: t('item_costs_note'), empty: t('no_item_costs') }),
    unknown.length > 0 && sheet(files, `${t('no_cost_items')} (${n(unknown.length)})`, [[t('item'), 'text', name], [t('category'), 'text', x => catOf(x.product_id)], [t('price'), 'money', x => x.price, { sum: false }], [t('sold'), 'n', x => x.qty]], unknown, { sort: 3, search: true, note: t('no_cost_note') }),
    h('div', { class: 'halves' }, sheet(files, t('used_cost'), [[t('ingredient'), 'text', x => nm(find(S.ingredients, x.ingredient_id))], [t('used'), 'text', x => measure(Math.round(x.qty), find(S.ingredients, x.ingredient_id).unit)], [t('cost'), 'money', x => Math.round(x.value)]], d.used, { sort: 2, search: true, empty: t('no_costs') }),
      sheet(files, t('by_supplier'), [[t('supplier'), 'text', x => x.name], [t('invoices'), 'n', x => x.n], [t('total'), 'money', x => x.total]], d.suppliers, { sort: 2, empty: t('no_purchases') }))];
}

function itemRows(d, by) {
  const back = new Map(); if (by !== 'topping') for (const r of d.returned || []) back.set(BY[by](r), (back.get(BY[by](r)) || 0) + r.qty);
  const rows = group(by === 'topping' ? d.toppings : d.sold, BY[by]).map(l => { const x = l[0], p = find(S.products, x.product_id); return { p, key: BY[by](x), name: by === 'topping' ? nm(x) : by === 'category' ? nm(find(S.categories, p.category_id)) : by === 'size' ? `${nm(p)} · ${nm(x, 'size')}` : nm(p), qty: add(l, 'qty'), total: add(l, 'total'), net: add(l, 'net'), back: back.get(BY[by](x)) || 0, at: l }; });
  // Something sold on an earlier day can come back when none of it was sold.
  if (by === 'product') for (const [id, k] of back) if (!rows.some(r => r.key === id)) { const p = find(S.products, id); rows.push({ p, key: id, name: nm(p), qty: 0, total: 0, net: 0, back: k, at: [] }); }
  return rows;
}
function itemSheet(files, d, by, extra) {
  const rows = itemRows(d, by), sum = add(rows, 'net');
  return sheet(files, t('by_' + by), [[t(by === 'category' ? 'category' : by === 'topping' ? 'toppings' : 'item'), 'text', r => r.name, { show: r => (by === 'product' || by === 'size' ? h('div', { class: 'item' }, picture(r.p), r.name) : r.name) }], ...(by === 'product' || by === 'size' ? [[t('category'), 'text', r => catOf(r.p.id)]] : []), [t('sold'), 'n', r => r.qty], [t('before_discount'), 'money', r => r.total], [t('after_discount'), 'money', r => Math.round(r.net)], [t('share'), 'share', r => (sum ? r.net / sum : 0)], ...(by === 'topping' || !d.returned ? [] : [[t('came_back'), 'n', r => r.back]])], rows, { sort: by === 'product' || by === 'size' ? 2 : 1, search: true, ...extra });
}
async function itemsReport(files) {
  const { data: d, past } = await pull('items'), sold = new Set(d.sold.map(r => r.product_id)), idle = on(S.products).filter(p => p.options !== 'prep' && p.sizes.length && !sold.has(p.id)), rows = itemRows(d, 'product'), top = rows.reduce((a, r) => (r.qty > (a?.qty || 0) ? r : a), null);
  const shops = on(S.branches).filter(b => !b.warehouse);
  return [h('div', { class: 'stats' }, stat(t('sold'), n(add(rows, 'qty'))), stat(t('items_sold'), n(sold.size)), stat(t('top_item'), top ? top.name : '—', top && `${n(top.qty)}`), stat(t('not_sold'), n(idle.length))),
    onlyHere(past),
    h('div', { class: 'cats row gap' }, Object.keys(BY).map(k => btn(t('by_' + k), () => { itemBy = k; render(); }, '', { 'aria-pressed': String(itemBy === k) }))),
    itemSheet(files, d, itemBy, { note: d.delivery > 0 && [t('items_fee_note'), ' ', money(d.delivery)] }),
    many() && rows.length > 0 && sheet(files, t('item_by_branch'), [[t('item'), 'text', r => r.name], ...shops.map(b => [nm(b), 'n', r => add(r.at.filter(x => x.branch_id === b.id), 'qty')]), [t('total'), 'n', r => r.qty]], rows.filter(r => r.qty), { sort: shops.length + 1, search: true }),
    rows.length > 0 && idle.length > 0 && sheet(files, t('not_sold'), [[t('item'), 'text', p => nm(p)], [t('category'), 'text', p => catOf(p.id)]], idle, { sort: 1, up: true, search: true })];
}

async function shiftsReport(files) {
  const all = await api('shifts?' + query()), open = all.filter(s => !s.closed_at), rows = all.filter(s => s.closed_at), diff = s => s.counted - s.expected, short = rows.filter(s => diff(s) < 0), paid = k => s => s.paid[k] || 0;
  const items = async s => { try { const { data } = await api(`reports?kind=items&${query()}&shift=${s.id}`); dialog(`${t('shift_no')} #${s.id} · ${nm(s, 'branch')}`, itemSheet([], data, 'size', {}), { wide: true, cancel: t('close') }); } catch (e) { toast(errText(e.message)); } };
  const buttons = ['', 'text', () => '', { show: s => h('div', { class: 'row' }, btn(t('items'), () => items(s), 'small'), s.closed_at && btn(t('view'), () => shiftReceipt(s), 'small')) }];
  const cols = [['#', 'n', s => s.id, { sum: false }], buttons, ...(many() ? [[t('branch'), 'text', s => nm(s, 'branch')]] : []), [t('day'), 'text', s => s.day, { show: s => h('bdi', null, dayName(s.day)) }], [t('cashier'), 'text', s => s.closed_name || s.opened_name], [t('from'), 'text', s => clock(s.opened_at), { show: s => h('bdi', null, clock(s.opened_at)) }], [t('to'), 'text', s => (s.closed_at ? clock(s.closed_at) : t('open_now')), { show: s => (s.closed_at ? h('bdi', null, clock(s.closed_at)) : h('span', { class: 'tag good' }, t('open_now'))) }],
    [t('invoices'), 'n', s => s.orders], [t('sales'), 'money', s => s.sales], [t('difference'), 'diff', s => (s.closed_at ? diff(s) : null)], [t('returns'), 'money', s => s.refunds], [t('discounts'), 'money', s => s.discounts], ...['cash', 'card', 'wallet', 'credit', 'app'].filter(k => all.some(paid(k))).map(k => [t('p_' + k), 'money', paid(k)]), [t('expenses'), 'money', s => s.expenses], [t('expected_cash'), 'money', s => s.expected], [t('counted_cash'), 'money', s => (s.closed_at ? s.counted : null)], [t('handed'), 'money', s => (s.closed_at ? s.counted - s.left_in : null)]];
  const by = group(rows, s => s.branch_id).map(l => ({ id: l[0].branch_id, l, n: l.length, sales: add(l, 'sales') - add(l, 'refunds'), over: l.reduce((a, s) => a + Math.max(0, diff(s)), 0), short: l.reduce((a, s) => a + Math.min(0, diff(s)), 0) }));
  return [h('div', { class: 'stats' }, stat(t('closed_shifts'), n(rows.length), open.length > 0 && `${t('open_now')}: ${n(open.length)}`), stat(t('net_of_returns'), money(add(all, 'sales') - add(all, 'refunds'))), stat(t('avg_shift'), money(avg(add(rows, 'sales') - add(rows, 'refunds'), rows.length))), stat(t('short_shifts'), n(short.length), short.length > 0 && money(-short.reduce((a, s) => a + diff(s), 0)))),
    sheet(files, t('shifts'), cols, all, { sort: 0, search: true, empty: t('no_shifts') }),
    many() && by.length > 1 && sheet(files, t('shifts_by_branch'), [[t('branch'), 'text', r => branchName(r.id)], [t('shifts'), 'n', r => r.n], [t('net_of_returns'), 'money', r => r.sales], [t('avg_shift'), 'money', r => avg(r.sales, r.n), { sum: l => avg(add(l, 'sales'), add(l, 'n')) }], [t('short'), 'money', r => -r.short], [t('over'), 'money', r => r.over]], by, { sort: 2 })];
}

async function cashiersReport(files) {
  const { data, past } = await pull('cashiers'), sum = add(data, 'total');
  return [onlyHere(past), sheet(files, t('r_cashiers'), [[t('name'), 'text', r => r.name], ...(many() ? [[t('branch'), 'text', r => branchName(r.branch_id)]] : []), [t('invoices'), 'n', r => r.orders], [t('sales'), 'money', r => r.total], [t('share'), 'share', r => (sum ? r.total / sum : 0)], [t('avg_order'), 'money', r => avg(r.total, r.orders), { sum: l => avg(add(l, 'total'), add(l, 'orders')) }], [t('discounts'), 'money', r => r.discount], [t('refunds_n'), 'n', r => r.refunds], [t('returns'), 'money', r => r.refunded], [t('closed_shifts'), 'n', r => r.shifts], [t('difference'), 'diff', r => (r.shifts ? r.diff : null)]], data, { sort: many() ? 3 : 2, note: t('cashiers_note') })];
}

const hourName = x => new Date(Date.UTC(2024, 0, 1, x)).toLocaleTimeString(locale(), { timeZone: 'UTC', hour: 'numeric' });
const weekday = d => new Date(d + 'T00:00Z').toLocaleDateString(locale(), { timeZone: 'UTC', weekday: 'long' });
async function daysReport(files) {
  const { data, past } = await pull('days'), rows = group(data, r => r.day).map(l => ({ day: l[0].day, at: l, ...Object.fromEntries(['orders', 'total', 'discount', 'cash', 'card', 'wallet', 'credit', 'app', 'past'].map(k => [k, add(l, k)])) })), best = rows.reduce((a, r) => (r.total > (a?.total || 0) ? r : a), null), day = [t('day'), 'text', r => r.day, { show: r => h('bdi', null, dayName(r.day)) }], shops = on(S.branches).filter(b => !b.warehouse || data.some(r => r.branch_id === b.id));
  return [h('div', { class: 'stats' }, stat(t('sales'), money(add(rows, 'total'))), stat(t('days_sold'), n(rows.length)), stat(t('day_avg'), money(avg(add(rows, 'total'), rows.length))), stat(t('best_day'), best ? dayName(best.day) : '—', best && [weekday(best.day), ' · ', money(best.total)])),
    rows.length > 1 && card(`${t('daily_sales')} (${S.settings.currency})`, null, columns(rows)[0]),
    many() && rows.length > 0 && sheet(files, t('day_by_branch'), [day, ...shops.map(b => [nm(b), 'money', r => add(r.at.filter(x => x.branch_id === b.id), 'total')]), [t('total'), 'money', r => r.total]], rows, { sort: 0 }),
    sheet(files, t('r_days'), [day, [t('weekday'), 'text', r => weekday(r.day)], [t('invoices'), 'n', r => r.orders], [t('sales'), 'money', r => r.total], [t('avg_order'), 'money', r => avg(r.total, r.orders), { sum: l => avg(add(l, 'total'), add(l, 'orders')) }], [t('discounts'), 'money', r => r.discount], ...['cash', 'card', 'wallet', 'credit', 'app'].filter(k => add(rows, k)).map(k => [t('p_' + k), 'money', r => r[k]]), ...(past ? [[t('from_easacc'), 'money', r => r.past]] : [])], rows, { sort: 0 })];
}

async function hoursReport(files) {
  const { data: { start, rows }, past } = await pull('hours');
  if (!rows.length) return [onlyHere(past), card(t('r_hours'), null, h('p', { class: 'empty' }, t('no_sales')))];
  const order = [...Array(24).keys()].map(k => (k + start) % 24), used = order.filter(x => rows.some(r => r.hour === x)), hours = order.slice(order.indexOf(used[0]), order.indexOf(used.at(-1)) + 1);
  const name = hourName, week = [6, 0, 1, 2, 3, 4, 5], dayOf = d => weekday(`2024-01-0${d === 0 ? 7 : d}`), at = (d, x) => rows.find(r => r.weekday === d && r.hour === x)?.orders || 0, max = Math.max(...rows.map(r => r.orders));
  const byHour = hours.map(x => { const l = rows.filter(r => r.hour === x); return { x, i: order.indexOf(x), orders: add(l, 'orders'), total: add(l, 'total') }; }), top = byHour.reduce((a, r) => (r.orders > a.orders ? r : a)), byDay = week.map(d => ({ d, orders: add(rows.filter(r => r.weekday === d), 'orders') })), busy = byDay.reduce((a, r) => (r.orders > a.orders ? r : a)), sum = add(byHour, 'total');
  return [h('div', { class: 'stats' }, stat(t('top_hour'), h('bdi', null, name(top.x)), `${n(top.orders)} ${t('invoice_n')}`), stat(t('top_weekday'), dayOf(busy.d), `${n(busy.orders)} ${t('invoice_n')}`)), onlyHere(past),
    card(t('week_map'), null, h('p', { class: 'hint gap' }, t('week_map_note')), h('div', { class: 'scroll' }, h('table', { class: 'heat' }, h('thead', null, h('tr', null, h('th', { scope: 'col' }, t('weekday')), hours.map(x => h('th', { scope: 'col' }, h('bdi', null, name(x)))))), h('tbody', null, week.map(d => h('tr', null, h('th', { scope: 'row' }, dayOf(d)), hours.map(x => { const v = at(d, x); return h('td', { class: 'h' + (v ? Math.ceil(v / max * 4) : 0) }, v ? n(v) : ''); }))))))),
    sheet(files, t('r_hours'), [[t('hour'), 'n', r => r.i, { sum: false, show: r => h('bdi', null, name(r.x)) }], [t('invoices'), 'n', r => r.orders], [t('sales'), 'money', r => r.total], [t('share'), 'share', r => (sum ? r.total / sum : 0)], [t('avg_order'), 'money', r => avg(r.total, r.orders), { sum: l => avg(add(l, 'total'), add(l, 'orders')) }]], byHour, { sort: 0, up: true })];
}

async function usageReport(files) {
  const { data } = await pull('stock'), of = (list, id) => list.find(r => r.ingredient_id === id)?.qty || 0;
  const rows = group(data.moves, r => r.ingredient_id).map(l => {
    const i = find(S.ingredients, l[0].ingredient_id), q = (...k) => add(l.filter(r => k.includes(r.kind)), 'qty'), end = of(data.now, i.id) - of(data.later, i.id);
    return { i, end, start: end - add(l.filter(r => r.kind !== 'opening'), 'qty'), bought: q('purchase', 'void', 'sent_back'), moved: q('transfer'), prep: q('prep'), used: -q('sale', 'return'), waste: -q('waste'), count: q('count'), value: -Math.round(add(l.filter(r => ['sale', 'return'].includes(r.kind)), 'value')), lost: -Math.round(add(l.filter(r => ['waste', 'count'].includes(r.kind)), 'value')) };
  }), m = (label, k) => [label, 'n', r => Math.round(r[k] * 10) / 10, { sum: false, show: r => (Math.abs(r[k]) < 0.05 ? '–' : measure(r[k], r.i.unit)) }];
  return [h('div', { class: 'stats' }, stat(t('used_value'), money(add(rows, 'value'))), stat(t('losses'), money(add(rows, 'lost')))),
    sheet(files, t('r_usage'), [[t('ingredient'), 'text', r => nm(r.i)], [t('unit'), 'text', r => t(r.i.unit)], m(t('at_start'), 'start'), m(t('purchases'), 'bought'), m(t('moved'), 'moved'), m(t('prep'), 'prep'), m(t('used_sales'), 'used'), m(t('waste'), 'waste'), m(t('count_diff'), 'count'), m(t('at_end'), 'end'), [t('used_value'), 'money', r => r.value], [t('losses'), 'money', r => r.lost]], rows, { sort: 10, search: true, note: t('usage_note'), empty: t('no_moves') })];
}

// ---- menu ----
function productDialog(p) {
  const sizes = h('div');
  const recipeRow = r => { const e = h('div', { class: 'cells' }, field({ k: 'ri', type: 'select', label: t('ingredient'), options: ingredientOptions(r?.ingredient_id), value: r?.ingredient_id }), field({ k: 'rq', type: 'number', label: t('amount_used'), value: r?.qty }), btn('×', () => e.remove(), 'danger', { 'aria-label': t('remove') })); return e; };
  const sizeBox = s => {
    const recipe = h('div', null, (s?.recipe || []).map(recipeRow));
    const e = h('div', { class: 'box' }, h('div', { class: 'two' }, field({ k: 'sen', label: t('name_en'), value: s?.name_en, dir: 'ltr' }), field({ k: 'sar', label: t('name_ar'), value: s?.name_ar, dir: 'rtl' }), field({ k: 'sp', type: 'money', label: t('price'), value: s ? s.price / 100 : '' }), field({ k: 'sc', type: 'money', label: t('std_cost'), hint: t('std_cost_hint'), value: s?.std_cost == null ? '' : s.std_cost / 100, optional: true })), h('div', { class: 'two makes' }, field({ k: 'mi', type: 'select', label: t('makes'), options: [['', t('makes_nothing')], ...ingredientOptions(s?.makes_id)], value: s?.makes_id, optional: true }), field({ k: 'mq', type: 'number', label: t('makes_qty'), hint: t('makes_hint'), value: s?.makes_qty, optional: true })), h('details', { open: !s }, h('summary', null, t('recipe')), recipe, btn(t('add_ingredient'), () => recipe.append(recipeRow()), 'small')), h('div', null, btn(t('remove'), () => e.remove(), 'small danger')));
    e.read = () => { const v = k => e.querySelector(`[name=${k}]`).value; return { id: s?.id, name_en: v('sen'), name_ar: v('sar'), price: minor(v('sp')), std_cost: v('sc') === '' ? null : minor(v('sc')), makes_id: Number(v('mi')) || null, makes_qty: Number(v('mq')) || null, recipe: [...recipe.children].map(x => ({ ingredient_id: Number(x.querySelector('select').value), qty: Number(x.querySelector('input').value) })) }; };
    return e;
  };
  sizes.append(...(p?.sizes.length ? p.sizes : [null]).map(sizeBox));
  // A picture chosen here is sent after the item is saved.
  let photo; const frame = h('div', { class: 'frame' }, p ? picture(p) : h('span', { class: 'pic' }, icon('photo')));
  const pick = photoInput(false, async ([f]) => { try { photo = await shrink(f); frame.replaceChildren(h('span', { class: 'pic' }, photo.canvas)); drop.hidden = false; } catch (e) { toast(errText(e.message)); } });
  const drop = btn(t('photo_remove'), () => { photo = { data: null }; frame.replaceChildren(p ? picture({ ...p, image: null }) : h('span', { class: 'pic' }, icon('photo'))); drop.hidden = true; }, 'danger', { hidden: !p?.image });
  const fields = [...nameFields(p), { k: 'category_id', type: 'select', num: true, label: t('category'), options: S.categories.map(c => [c.id, nm(c)]), value: p?.category_id }, { k: 'options', type: 'select', label: t('options'), options: ['full', 'sugar', 'none', 'prep'].map(x => [x, t('o_' + x)]), value: p?.options }, activeField(p)];
  dialog(p ? nm(p) : t('drinks'), [h('div', { class: 'photo' }, frame, h('div', null, h('div', { class: 'row wrap' }, h('label', { class: 'button' }, icon('photo'), t(p?.image ? 'photo_change' : 'photo_add'), pick), drop), h('p', { class: 'hint' }, t('photo_hint')))), h('div', { class: 'two' }, fields.map(field)), h('h2', null, t('sizes_prices')), sizes, h('div', null, btn(t('add_size'), () => sizes.append(sizeBox(null))))], { wide: true, action: t('save'), submit: async f => { const { id } = await api('products', { id: p?.id, ...values(f, fields), sizes: [...sizes.children].map(e => e.read()) }); if (photo) await api('products/image', { id, image: photo.data }); await saved(); }, after: d => {
    const kind = d.querySelector('[name=options]'), show = () => d.classList.toggle('prep', kind.value === 'prep'); kind.addEventListener('change', show); show();
  } });
}
const photoInput = (multiple, use) => h('input', { type: 'file', accept: 'image/*', multiple, class: 'file', onchange: e => { const list = [...e.target.files]; e.target.value = ''; if (list.length) use(list); } });
// Phone photos are several megabytes: cut to a square and shrink here, so the cashier screen stays fast.
async function shrink(file) {
  let bmp; try { bmp = await createImageBitmap(file); } catch { throw new Error('image_unreadable'); }
  const canvas = h('canvas', { width: 480, height: 480 }), x = canvas.getContext('2d'), side = Math.min(bmp.width, bmp.height);
  x.fillStyle = '#fff'; x.fillRect(0, 0, 480, 480); x.imageSmoothingQuality = 'high'; x.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 480, 480); bmp.close();
  for (const quality of [.84, .7, .5, .3]) { const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', quality)); if (blob && blob.size < 140_000) return { canvas, data: await base64(blob) }; }
  throw new Error('image_unreadable');
}
// Many photos at once: each file is matched to the item it is named after, and the owner checks before saving.
async function photosDialog(files) {
  const key = x => plain(x).replace(/[-_.]+/g, ' ').replace(/\s*\(\d+\)\s*$/, '').replace(/\s+/g, ' ').trim(), rows = [];
  toast(t('photos_reading'));
  for (const f of files) {
    const name = key(f.name.replace(/\.[^.]+$/, '')), pic = await shrink(f).catch(() => null);
    const hits = S.products.filter(p => [p.name_en, p.name_ar].some(x => key(x) === name) || ['en', 'ar'].some(l => key(`${find(S.categories, p.category_id)?.['name_' + l]} ${p['name_' + l]}`) === name));
    rows.push({ f, pic, select: h('select', { 'aria-label': f.name, disabled: !pic }, h('option', { value: '' }, t('photo_skip')), hits.length > 1 && h('option', { value: hits.map(p => p.id), selected: true }, `${nm(hits[0])} · ${hits.map(p => catOf(p.id)).join('، ')}`), S.products.map(p => h('option', { value: p.id, selected: hits.length === 1 && p === hits[0] }, `${nm(p)} · ${catOf(p.id)}`))) });
  }
  dialog(t('photos_check'), [h('p', { class: 'hint' }, t('photos_check_hint')), rows.map(r => h('div', { class: 'photo row' }, h('span', { class: 'pic' }, r.pic ? r.pic.canvas : icon('alert')), h('div', null, h('bdi', { class: 'hint' }, r.f.name), r.pic ? r.select : errorBox(new Error('image_unreadable')))))], { action: t('save'), submit: async () => {
    for (const r of rows.filter(x => x.pic)) for (const id of r.select.value.split(',').filter(Boolean)) await api('products/image', { id: Number(id), image: r.pic.data });
    await saved();
  } });
}
const catalogDialog = (path, title, fields) => x => formDialog(title, fields(x), async v => { await api(path, { id: x?.id, ...v }); await saved(); });
const couponValue = c => (c.kind === 'percent' ? h('bdi', null, `${n(c.value)}%`) : c.kind === 'amount' ? money(c.value) : '—');
function couponDialog(c) {
  const fields = [{ k: 'code', label: t('coupon_code'), value: c?.code, dir: 'ltr' }, { k: 'kind', type: 'select', label: t('type'), options: ['percent', 'amount', 'bogo'].map(x => [x, t('c_' + x)]), value: c?.kind }, { k: 'value', type: 'number', label: t('coupon_value'), hint: t('coupon_value_hint'), value: c ? (c.kind === 'amount' ? c.value / 100 : c.value) : '', optional: true }, { k: 'category_id', type: 'select', num: true, optional: true, label: t('coupon_category'), options: [['', t('all')], ...S.categories.map(x => [x.id, nm(x)])], value: c?.category_id }, { k: 'min_total', type: 'money', label: t('coupon_min_total'), value: (c?.min_total ?? 0) / 100 }, { k: 'from_day', type: 'date', label: t('from'), value: c?.from_day, optional: true }, { k: 'to_day', type: 'date', label: t('to'), value: c?.to_day, optional: true }, { k: 'max_uses', type: 'number', step: 1, label: t('max_uses'), hint: t('max_uses_hint'), value: c?.max_uses, optional: true }, activeField(c)];
  formDialog(t('coupon'), fields, async v => { await api('coupons', { id: c?.id, ...v, value: v.kind === 'amount' ? minor(v.value) : v.value }); await saved(false); }, { after: d => { const k = d.querySelector('[name=kind]'), x = d.querySelector('[name=value]'), show = () => { x.closest('label').hidden = k.value === 'bogo'; x.required = k.value !== 'bogo'; }; k.addEventListener('change', show); show(); } });
}
async function menuView() {
  const coupons = await api('coupons');
  const cat = catalogDialog('categories', t('category'), x => [...nameFields(x), activeField(x)]);
  const ing = catalogDialog('ingredients', t('ingredient'), x => [...nameFields(x), { k: 'unit', type: 'select', label: t('unit'), options: ['g', 'ml', 'pc'].map(u => [u, t(u)]), value: x?.unit }, { k: 'low_level', type: 'number', label: t('low_level'), value: x?.low_level ?? 0 }, activeField(x)]);
  const top = catalogDialog('toppings', t('toppings'), x => [...nameFields(x), { k: 'price', type: 'money', label: t('price'), value: x ? x.price / 100 : '' }, { k: 'ingredient_id', type: 'select', num: true, optional: true, label: t('ingredient'), options: [['', t('none')], ...ingredientOptions(x?.ingredient_id)], value: x?.ingredient_id }, { k: 'qty', type: 'number', label: t('amount_used'), value: x?.qty ?? 0 }, { k: 'std_cost', type: 'money', optional: true, label: t('std_cost'), value: x?.std_cost == null ? '' : x.std_cost / 100 }, activeField(x)]);
  const edit = f => x => btn(t('edit'), () => f(x), 'small');
  const drinks = h('div');
  drinks.append(table([t('drinks'), t('category'), t('price'), t('status'), { end: t('action') }], S.products.map(p => ({ off: !p.active, cells: [h('div', { class: 'item' }, picture(p), h('b', null, nm(p))), nm(find(S.categories, p.category_id)), h('div', { class: 'prices' }, p.sizes.map(s => h('span', null, nm(s), ' ', h('b', { class: 'num' }, amount(s.price)), s.recipe.length ? h('small', { class: 'sub' }, t('recipe')) : h('small', { class: 'sub' + (s.std_cost == null || s.std_cost > s.price ? ' bad' : '') }, s.std_cost == null ? t('no_cost') : `${t('cost_short')} ${amount(s.std_cost)}`)))), activeTag(p), edit(productDialog)(p)] })), t('no_menu')));
  return [card(t('drinks'), [S.products.length > 0 && filterRows(drinks), S.products.length > 0 && h('label', { class: 'button' }, icon('photo'), t('photos_many'), photoInput(true, photosDialog)), S.categories.length > 0 && btn(t('add'), () => productDialog(), 'primary')], S.products.length > 0 && h('p', { class: 'hint gap' }, `${t('photos_have')}: ${n(S.products.filter(p => p.image).length)} / ${n(S.products.filter(p => p.active && p.options !== 'prep').length)}. ${t('photos_names')}`), drinks),
    h('div', { class: 'halves' }, card(t('categories'), btn(t('add'), () => cat()), table([t('name'), t('status'), { end: t('action') }], S.categories.map(c => [nm(c), activeTag(c), edit(cat)(c)]), '—')),
      card(t('toppings'), btn(t('add'), () => top()), table([t('name'), t('price'), t('status'), { end: t('action') }], S.toppings.map(x => [nm(x), money(x.price), activeTag(x), edit(top)(x)]), '—'))),
    card(t('coupons'), btn(t('add'), () => couponDialog()), h('p', { class: 'hint' }, t('coupons_hint')), table([t('coupon_code'), t('type'), { end: t('coupon_value') }, t('coupon_category'), t('valid'), { end: t('uses') }, { end: t('given') }, t('status'), { end: t('action') }], coupons.map(c => [h('bdi', null, c.code), t('c_' + c.kind), couponValue(c), c.category_id ? nm(find(S.categories, c.category_id)) : t('all'), c.from_day || c.to_day ? `${c.from_day ? dayName(c.from_day) : '…'} – ${c.to_day ? dayName(c.to_day) : '…'}` : t('always'), h('bdi', null, `${n(c.uses)}${c.max_uses ? ' / ' + n(c.max_uses) : ''}`), money(c.given), activeTag(c), btn(t('edit'), () => couponDialog(c), 'small')]), t('no_coupons'))),
    card(t('ingredients'), btn(t('add'), () => ing()), table([t('name'), t('unit'), { end: t('low_level') }, t('status'), { end: t('action') }], S.ingredients.map(i => [nm(i), t(i.unit), measure(i.low_level, i.unit), activeTag(i), edit(ing)(i)]), '—'))];
}

// ---- settings ----
async function settingsView() {
  const users = await api('users'), s = S.settings;
  const shop = [{ k: 'shop_name', label: t('shop_name'), value: s.shop_name }, { k: 'currency', label: t('currency'), value: s.currency, dir: 'ltr' }, { k: 'timezone', label: t('timezone'), value: s.timezone, dir: 'ltr' }, { k: 'tax_rate', type: 'number', label: t('tax_rate'), value: s.tax_rate, max: 100 }, { k: 'day_start_hour', type: 'number', step: 1, max: 12, label: t('day_start_hour'), hint: t('day_start_hint'), value: s.day_start_hour }, { k: 'receipt_note', label: t('receipt_note'), value: s.receipt_note, optional: true }, { k: 'delivery_fees', label: t('delivery_fees'), hint: t('delivery_fees_hint'), value: s.delivery_fees, optional: true, dir: 'ltr' }];
  const app = x => formDialog(t('app'), [{ k: 'name', label: t('name'), value: x?.name }, { k: 'percent', type: 'number', max: 100, label: t('app_percent'), value: x?.percent ?? 0 }, { k: 'fixed', type: 'money', label: t('app_fixed'), value: (x?.fixed ?? 0) / 100 }, activeField(x)], async v => { await api('apps', { id: x?.id, ...v }); await saved(); });
  const br = catalogDialog('branches', t('branch'), x => [...nameFields(x), { k: 'warehouse', type: 'check', label: t('is_warehouse'), value: x?.warehouse ?? 0 }, activeField(x)]);
  const staff = u => formDialog(t('staff'), [{ k: 'name', label: t('name'), value: u?.name }, { k: 'username', label: t('username'), value: u?.username, dir: 'ltr' }, { k: 'role', type: 'select', label: t('role'), options: ['cashier', 'manager', 'owner'].map(r => [r, t(r)]), value: u?.role }, { k: 'branch_id', type: 'select', num: true, label: t('branch'), options: S.branches.map(b => [b.id, nm(b)]), value: u?.branch_id }, { k: 'password', type: 'password', label: t(u ? 'new_password_optional' : 'password'), hint: t('password_hint'), optional: !!u, auto: 'new-password' }, activeField(u)], async v => { await api('users', { id: u?.id, ...v }); await saved(); }, { after: d => { const role = d.querySelector('[name=role]'), show = () => { d.querySelector('[name=branch_id]').closest('label').hidden = role.value === 'owner'; }; role.addEventListener('change', show); show(); } });
  return [card(t('shop'), btn(t('edit'), () => formDialog(t('shop'), shop, async v => { await api('settings', v); await saved(); })), h('table', null, h('tbody', null, shop.map(f => h('tr', null, h('td', null, f.label), h('td', null, h('bdi', null, f.value || '—'))))))),
    card(t('branches'), btn(t('add'), () => br()), table([t('name'), t('status'), { end: t('action') }], S.branches.map(b => [[nm(b), b.warehouse ? h('small', { class: 'sub' }, t('warehouse')) : null], activeTag(b), btn(t('edit'), () => br(b), 'small')]), '')),
    card(t('backup'), h('a', { class: 'button', href: '/api/backup', download: '' }, t('backup_get')), h('p', { class: 'hint' }, t('backup_hint'))),
    card(t('sheet_title'), btn(t('choose_file'), () => { const f = sheetField(true); dialog(t('sheet_title'), [f, h('p', { class: 'hint' }, t('sheet_again'))], { action: t('load_file'), submit: async () => { const r = await api('import-sheet', { sheet: await base64(f.input.files[0]) }); await saved(); dialog(t('saved'), sheetSummary(r), { cancel: t('close') }); } }); }), h('p', { class: 'hint' }, t('sheet_hint'))),
    card(t('apps'), btn(t('add'), () => app()), table([t('name'), { end: t('app_percent') }, { end: t('app_fixed') }, t('status'), { end: t('action') }], S.apps.map(x => [x.name, n(x.percent, 2) + '%', money(x.fixed), activeTag(x), btn(t('edit'), () => app(x), 'small')]), t('no_apps'))),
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
