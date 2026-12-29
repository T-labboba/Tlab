// "Ask Claude": a chat panel that stays open while the pages behind it change.
export function createChat({ h, btn, icon, t, api, errText, info }) {
  let id = '', items = [], busy = false, panel = null, count = 0;

  // Turns the few marks an answer may hold (bold, lists, tables) into elements. Text only ever becomes text nodes.
  const inline = s => s.split(/(\*\*[^*]+\*\*)/).map(x => (/^\*\*.+\*\*$/.test(x) ? h('b', null, x.slice(2, -2)) : x));
  function rich(text) {
    const out = [], lines = text.split('\n');
    for (let i = 0; i < lines.length;) {
      const take = re => { const got = []; while (i < lines.length && re.test(lines[i])) got.push(lines[i++]); return got; };
      if (/^\s*\|/.test(lines[i])) {
        const rows = take(/^\s*\|/).map(x => x.trim().replace(/^\||\|$/g, '').split('|').map(y => y.trim())), body = rows.slice(1).filter(r => !r.every(x => /^:?-+:?$/.test(x)));
        out.push(h('div', { class: 'scroll' }, h('table', null, h('thead', null, h('tr', null, rows[0].map(x => h('th', { scope: 'col' }, inline(x))))), h('tbody', null, body.map(r => h('tr', null, r.map(x => h('td', null, inline(x)))))))));
      } else if (/^\s*([-*•]|\d+[.)])\s/.test(lines[i])) {
        const list = take(/^\s*([-*•]|\d+[.)])\s/);
        out.push(h(/^\s*\d/.test(list[0]) ? 'ol' : 'ul', null, list.map(x => h('li', { dir: 'auto' }, inline(x.replace(/^\s*([-*•]|\d+[.)])\s+/, ''))))));
      } else { const x = lines[i++].replace(/^#+\s*/, ''); if (x.trim()) out.push(h('p', { dir: 'auto' }, inline(x))); }
    }
    return out;
  }

  const bubble = x => h('div', { class: 'msg ' + x.who, role: x.who === 'bad' ? 'alert' : null }, x.who === 'claude' ? rich(x.text) : h('p', { dir: 'auto' }, x.text), x.who === 'bad' && btn(t('retry'), () => { items = items.filter(y => y !== x && y !== x.q); send(x.q.text); }, 'small'));
  const examples = () => h('div', { class: 'ideas' }, h('p', null, t('ask_hello')), ['ask_1', 'ask_2', 'ask_3', 'ask_4'].map(k => btn(t(k), () => send(t(k)))), h('p', { class: 'hint' }, t('ask_scope')));
  const setup = () => h('div', { class: 'ideas' }, h('p', null, h('b', null, t('ask_off'))), h('ol', null, ['ask_off1', 'ask_off2', 'ask_off3', 'ask_off4'].map(k => h('li', null, t(k)))), h('p', { class: 'hint' }, t('ask_off_note')));

  async function send(text) {
    text = text.trim();
    if (!text || busy) return;
    const q = { who: 'me', text }, turn = ++count;
    items.push(q); busy = true; draw();
    try {
      const r = await api('assistant', { id, question: text, branch_id: info().branch });
      if (turn !== count) return;
      id = r.id; items.push({ who: 'claude', text: r.answer });
    } catch (e) { if (turn !== count) return; items.push({ who: 'bad', text: errText(e.message), q }); }
    busy = false; draw();
  }

  function draw() {
    if (!panel) return;
    const log = panel.querySelector('.log'), form = panel.querySelector('form'), on = info().on;
    log.replaceChildren(...(on ? [items.length ? items.map(bubble) : examples(), busy && h('div', { class: 'msg claude wait', role: 'status' }, h('i'), h('i'), h('i'), h('span', null, t('ask_wait')))] : [setup()]).flat().filter(Boolean));
    form.hidden = !on; form.querySelector('.send').disabled = busy;
    panel.querySelector('.fresh').hidden = !items.length;
    // A new answer is read from its start.
    const last = log.lastElementChild; if (items.length) log.scrollTop = busy ? log.scrollHeight : last.offsetTop - log.offsetTop - 12;
    if (document.activeElement === document.body) panel.focus(); // the pressed button is gone; keep Escape working
  }
  function open() {
    if (panel) return close();
    const box = h('textarea', { rows: 1, maxlength: 1000, placeholder: t('ask_box'), 'aria-label': t('ask_box'), enterkeyhint: 'send', onkeydown: e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); e.target.form.requestSubmit(); } }, oninput: e => { e.target.style.height = 'auto'; e.target.style.height = Math.min(120, e.target.scrollHeight + 2) + 'px'; } });
    panel = h('section', { class: 'chat', role: 'dialog', tabindex: '-1', 'aria-label': t('ask'), onkeydown: e => { if (e.key === 'Escape') close(); } },
      h('header', null, icon('spark'), h('h2', null, t('ask')), btn(t('ask_new'), reset, 'small fresh'), btn('×', close, 'small x', { 'aria-label': t('close') })),
      h('div', { class: 'log', 'aria-live': 'polite' }),
      h('form', { onsubmit: e => { e.preventDefault(); if (busy) return; const v = box.value; box.value = ''; box.style.height = 'auto'; send(v); } }, box, h('button', { class: 'primary send', 'aria-label': t('ask_send') }, icon('send'))));
    document.body.append(panel); draw(); if (info().on) box.focus();
  }
  function close() { panel?.remove(); panel = null; document.querySelector('.ask')?.focus(); }
  function reset() { count++; id = ''; items = []; busy = false; draw(); }
  return { button: () => btn([icon('spark'), h('span', null, t('ask'))], open, 'ask'), end: () => { reset(); panel?.remove(); panel = null; }, relabel: () => { if (panel) { panel.remove(); panel = null; open(); } } };
}
