// Icon shapes: Lucide (see LICENSES.txt). Everything here is fixed text, never something typed by staff.
const ICONS = {
  home: '<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  pos: '<path d="m6 8 1.75 12.28a2 2 0 0 0 2 1.72h4.54a2 2 0 0 0 2-1.72L18 8"/><path d="M5 8h14"/><path d="M7 15a6.47 6.47 0 0 1 5 0 6.47 6.47 0 0 0 5 0"/><path d="m12 8 1-6h2"/>',
  kitchen: '<path d="M10 11v5"/><path d="M14 11v5"/><path d="M6 12.65c0-.457-.316-.844-.727-1.041A4 4 0 0 1 7.52 4.034a1.53 1.53 0 0 0 1.367-.547 4 4 0 0 1 6.225 0 1.53 1.53 0 0 0 1.367.547 4 4 0 0 1 2.248 7.575c-.411.197-.727.584-.727 1.04V19a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2z"/><path d="M6 16h12"/>',
  prep: '<path d="M14 2v6a2 2 0 0 0 .245.96l5.51 10.08A2 2 0 0 1 18 22H6a2 2 0 0 1-1.755-2.96l5.51-10.08A2 2 0 0 0 10 8V2"/><path d="M6.453 15h11.094"/><path d="M8.5 2h7"/>',
  orders: '<path d="M13 16H8"/><path d="M14 8H8"/><path d="M16 12H8"/><path d="M4 3a1 1 0 0 1 1-1 1.3 1.3 0 0 1 .7.2l.933.6a1.3 1.3 0 0 0 1.4 0l.934-.6a1.3 1.3 0 0 1 1.4 0l.933.6a1.3 1.3 0 0 0 1.4 0l.933-.6a1.3 1.3 0 0 1 1.4 0l.934.6a1.3 1.3 0 0 0 1.4 0l.933-.6A1.3 1.3 0 0 1 19 2a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1 1.3 1.3 0 0 1-.7-.2l-.933-.6a1.3 1.3 0 0 0-1.4 0l-.934.6a1.3 1.3 0 0 1-1.4 0l-.933-.6a1.3 1.3 0 0 0-1.4 0l-.933.6a1.3 1.3 0 0 1-1.4 0l-.934-.6a1.3 1.3 0 0 0-1.4 0l-.933.6a1.3 1.3 0 0 1-.7.2 1 1 0 0 1-1-1z"/>',
  shift: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6h4"/>',
  stock: '<path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z"/><path d="M12 22V12"/><polyline points="3.29 7 12 12 20.71 7"/><path d="m7.5 4.27 9 5.15"/>',
  requests: '<path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/>',
  purchases: '<path d="m2.05 2.05 1.099-.028a1 1 0 0 1 1.008.815l2.69 14.347A1 1 0 0 0 7.83 18H18"/><path d="M4.563 5h16.435a1 1 0 0 1 .981 1.204l-1.026 6.226A2 2 0 0 1 18.962 14H6.25"/><circle cx="18" cy="20" r="2"/><circle cx="8" cy="20" r="2"/>',
  expenses: '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
  money: '<path d="M10 18v-7"/><path d="M11.119 2.205a2 2 0 0 1 1.762 0l7.84 3.846A.5.5 0 0 1 20.5 7h-17a.5.5 0 0 1-.22-.949z"/><path d="M14 18v-7"/><path d="M18 18v-7"/><path d="M3 22h18"/><path d="M6 18v-7"/>',
  customers: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><path d="M16 3.128a4 4 0 0 1 0 7.744"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><circle cx="9" cy="7" r="4"/>',
  returns: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5 5.5 5.5 0 0 1-5.5 5.5H11"/>',
  reports: '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>',
  menu: '<path d="M12 5v16"/><path d="M20.001 19A2 2 0 0 0 22 17V5a2 2 0 0 0-1.999-2L16 3.002A5 5 0 0 0 12 5a5 5 0 0 0-4-2H4a2 2 0 0 0-2 2v12a2 2 0 0 0 1.999 2H8a5 5 0 0 1 4 2 5 5 0 0 1 4-2z"/>',
  settings: '<path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915"/><circle cx="12" cy="12" r="3"/>',
  more: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
  search: '<path d="m21 21-4.34-4.34"/><circle cx="11" cy="11" r="8"/>',
  trash: '<path d="M10 11v6"/><path d="M14 11v6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  cash: '<rect width="20" height="12" x="2" y="6" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01M18 12h.01"/>',
  card: '<rect width="20" height="14" x="2" y="5" rx="2"/><line x1="2" x2="22" y1="10" y2="10"/><path d="M6 14h2"/>',
  wallet: '<rect x="6" y="2" width="12" height="20" rx="2" ry="2"/><path d="M12 18h.01"/>',
  app: '<path d="M12 17.5v-2.672a2 2 0 0 0-.586-1.414l-2.006-2.006a.5.5 0 0 1 .053-.754l3.116-2.337a.5.5 0 0 1 .716.123l1.113 1.67a2 2 0 0 0 1.664.89H17"/><circle cx="16" cy="5" r="1" fill="currentColor"/><circle cx="18.5" cy="17.5" r="3.5"/><circle cx="5.5" cy="17.5" r="3.5"/>',
  credit: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><path d="M16 3.128a4 4 0 0 1 0 7.744"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><circle cx="9" cy="7" r="4"/>',
  dine_in: '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2zm0 0v7"/>',
  takeaway: '<path d="M16 10a4 4 0 0 1-8 0"/><path d="M3.103 6.034h17.794"/><path d="M3.4 5.467a2 2 0 0 0-.4 1.2V20a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6.667a2 2 0 0 0-.4-1.2l-2-2.667A2 2 0 0 0 17 2H7a2 2 0 0 0-1.6.8z"/>',
  delivery: '<path d="M12 17.5v-2.672a2 2 0 0 0-.586-1.414l-2.006-2.006a.5.5 0 0 1 .053-.754l3.116-2.337a.5.5 0 0 1 .716.123l1.113 1.67a2 2 0 0 0 1.664.89H17"/><circle cx="16" cy="5" r="1" fill="currentColor"/><circle cx="18.5" cy="17.5" r="3.5"/><circle cx="5.5" cy="17.5" r="3.5"/>',
  star: '<path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.12 2.12 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.12 2.12 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.12 2.12 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.12 2.12 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.12 2.12 0 0 0 1.597-1.16z"/>',
  grid: '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  photo: '<path d="M16 5h6"/><path d="M19 2v6"/><path d="M21 11.5V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7.5"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/><circle cx="9" cy="9" r="2"/>',
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  out: '<path d="m16 17 5-5-5-5"/><path d="M21 12H9"/><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>',
  lang: '<path d="m5 8 6 6"/><path d="m4 14 6-6 2-3"/><path d="M2 5h12"/><path d="M7 2h1"/><path d="m22 22-5-10-5 10"/><path d="M14 18h6"/>',
  key: '<path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"/><circle cx="16.5" cy="7.5" r=".5" fill="currentColor"/>',
  coupon: '<path d="M2 9a3 3 0 1 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 1 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"/><path d="M9 9h.01"/><path d="m15 9-6 6"/><path d="M15 15h.01"/>',
  user: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" x2="19" y1="8" y2="14"/><line x1="22" x2="16" y1="11" y2="11"/>',
  hold: '<rect x="14" y="3" width="5" height="18" rx="1"/><rect x="5" y="3" width="5" height="18" rx="1"/>',
  edit: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
  branch: '<path d="M15 21v-5a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v5"/><path d="M17.774 10.31a1.12 1.12 0 0 0-1.549 0 2.5 2.5 0 0 1-3.451 0 1.12 1.12 0 0 0-1.548 0 2.5 2.5 0 0 1-3.452 0 1.12 1.12 0 0 0-1.549 0 2.5 2.5 0 0 1-3.77-3.248l2.889-4.184A2 2 0 0 1 7 2h10a2 2 0 0 1 1.653.873l2.895 4.192a2.5 2.5 0 0 1-3.774 3.244"/><path d="M4 10.95V19a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8.05"/>',
  spark: '<path d="M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z"/><path d="M20 2v4"/><path d="M22 4h-4"/><circle cx="4" cy="20" r="2"/>',
  send: '<path d="M22 12H6"/><path d="M3.1 5.43a1 1 0 0 1 1.28-1.35l17 7a1 1 0 0 1 0 1.84l-17 7a1 1 0 0 1-1.28-1.35l2.5-5.28a3 3 0 0 0 0-2.58z"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>'
};
const draw = (cls, box, inner) => { const x = document.createElement('template'); x.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" class="${cls}" viewBox="${box}" aria-hidden="true">${inner}</svg>`; return x.content.firstChild; };
export const icon = k => draw('i', '0 0 24 24', ICONS[k]);

// ---- drawn pictures ----
// Until an item has a photo it gets a drawing: the category and name choose the shape, the flavour chooses the colours.
// Each flavour: words to look for, drink colour, second colour, background, what lies beside the cup.
const FLAVOURS = [
  [/red ?bull|energy|ريد ?بول/, '#e9b949', '#d98f1f', '#e6edf9', 'can'], [/taro|تارو/, '#b79ad6', '#e9dff5', '#f1eafa', 'taro'], [/matcha|ماتشا/, '#9dbb63', '#eef3dc', '#eef4e0', 'leaf'],
  [/pinacolada|pina|بينا/, '#fbe9a9', '#fff6d8', '#fdf6dc', 'pineapple'], [/pineapple|أناناس|اناناس/, '#f6cf4d', '#fbe48c', '#fdf5d5', 'pineapple'],
  [/strawberry.*mango|mango.*strawberry/, '#f59a3c', '#ee6f7d', '#ffeede', 'strawberry'], [/mango|مانجو/, '#f8ae35', '#fcd27a', '#fff1d8', 'mango'],
  [/mix(ed)? berr|berries|توت مشكل/, '#a83a6b', '#d9789b', '#fae6ee', 'berries'], [/strawberry|فراولة|فراوله/, '#ee7d8c', '#f8c3c8', '#fdebec', 'strawberry'],
  [/blackberr|توت أسود|توت اسود/, '#6b3a78', '#a679b3', '#f1e7f4', 'blackberry'], [/blue ?berr|توت أزرق|توت ازرق|بلوبيري/, '#6b78c9', '#b3bbea', '#e9ecfa', 'blueberry'], [/^blue|blue passion|أزرق|ازرق/, '#4fa6d8', '#a5d8ee', '#e3f3fb', 'passion'],
  [/passion|باشن/, '#f0a52d', '#e2723c', '#fdefdc', 'passion'], [/tropical|\bmix\b|sun|تروبيكال|استوائي/, '#f49b3f', '#ec6d6a', '#ffeedd', 'citrus'], [/amar|apricot|قمر|مشمش/, '#ee9440', '#f8c488', '#fdeedd', 'mango'], [/peach|خوخ/, '#f7a978', '#fbd0b2', '#feefe6', 'peach'],
  [/lemon|mint|ليمون|نعناع/, '#c6dd77', '#e8f0b8', '#f0f7da', 'mint'], [/green apple|apple|تفاح/, '#a5cd5a', '#d6eaa9', '#eff7df', 'apple'],
  [/coconut|جوز/, '#f4ede2', '#fffdf8', '#efe9df', 'coconut'], [/\bcola|كولا/, '#5b2f22', '#7a4433', '#f3e6e0', 'ice'],
  [/chocolate|mocha|brookie|brownie|شوكولات|موكا/, '#6f4430', '#a8765c', '#f3e8e1', 'chocolate'], [/brow|سكر بني|السكر البني/, '#a9683a', '#f1dcc3', '#f8ecdf', 'sugar'], [/caramel|toffee|كراميل|كاراميل/, '#c98541', '#f3d9b4', '#fbefdf', 'sugar'],
  [/espresso|coffee|latte|cappuccino|flat white|cond-|قهوة|لاتيه|كابتشينو|اسبريسو|إسبريسو/, '#93613d', '#dcbf9f', '#f4eae0', 'beans'], [/karak|thai|كرك/, '#d08a4e', '#eac19a', '#faeee3', 'leaf'], [/mejdool|date|تمر|بلح/, '#82513a', '#b98a6c', '#f5eae3', 'chocolate'],
  [/vanilla|cheese|cookie|فانيليا|جبن/, '#f5e2b8', '#fff6df', '#fbf3e0', 'cookie'], [/pink|cocktail|كوكتيل/, '#ef7fa8', '#f8bcd1', '#fdeaf1', 'berries'], [/milk|حليب|لبن/, '#d9b28c', '#f3e2cd', '#f8efe6', 'leaf'], [/tea|jasmine|شاي|ياسمين/, '#d99a4e', '#f0cd97', '#faf0e1', 'leaf']
];
const PLAIN = [null, '#c9a47e', '#ecdcc8', '#f3edf9', ''];
const dot = (x, y, r, c, more = '') => `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"${more}/>`;
const leaf = (x, y, a, c = '#5f9a4c') => `<path d="M0 0c7-9 17-9 22-7-1 9-11 15-22 7z" fill="${c}" transform="translate(${x} ${y}) rotate(${a})"/>`;
const berry = (x, y, r, c) => dot(x, y, r, c) + dot(x - r / 3, y - r / 3, r / 4, '#fff', ' opacity=".45"');
const BESIDE = {
  '': '', ice: '<rect x="80" y="88" width="15" height="15" rx="4" fill="#fff" opacity=".9" transform="rotate(12 87 95)"/>', leaf: leaf(80, 103, -8) + leaf(84, 97, -48, '#7db565'), mint: leaf(79, 104, -10, '#4c9a55') + leaf(82, 97, -55, '#6cb76a') + dot(98, 99, 9, '#f4dc4a') + dot(98, 99, 6.5, '#fbf0a0'),
  can: '', taro: '<ellipse cx="92" cy="97" rx="13" ry="9" fill="#8a6a9e"/><ellipse cx="96" cy="97" rx="7" ry="7.5" fill="#efe6f7"/>', pineapple: leaf(88, 84, -100, '#5f9a4c') + leaf(90, 84, -70, '#7db565') + '<ellipse cx="90" cy="95" rx="10" ry="12" fill="#eab02f"/><path d="M82 90l16 10M82 99l14-11" stroke="#c98a17" stroke-width="1.6"/>',
  mango: berry(91, 96, 11, '#f39c2c') + leaf(91, 86, -30), peach: berry(91, 96, 11, '#f79a72') + leaf(91, 86, -30), apple: berry(91, 96, 11, '#8dc04a') + leaf(91, 86, -30), strawberry: '<path d="M81 92c0-8 20-8 20 0 0 7-6 15-10 15s-10-8-10-15z" fill="#e4475a"/><path d="M84 88l7 4 7-4-7-3z" fill="#5f9a4c"/><path d="M87 95v1M94 95v1M91 100v1" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/>',
  berries: berry(85, 100, 7, '#c5325c') + berry(98, 100, 7, '#5566bb') + berry(92, 91, 7, '#7a3a86'), blueberry: berry(85, 100, 7, '#5566bb') + berry(98, 100, 7, '#4a59a8') + berry(92, 91, 7, '#6b7bd0'), blackberry: berry(85, 100, 7, '#4d2a5c') + berry(98, 100, 7, '#5d3570') + berry(92, 91, 7, '#6f4384'),
  passion: dot(91, 96, 12, '#6b3560') + dot(91, 96, 9, '#f7c948') + dot(88, 94, 1.6, '#3a2a20') + dot(94, 94, 1.6, '#3a2a20') + dot(91, 99, 1.6, '#3a2a20'), citrus: dot(91, 96, 12, '#f08a24') + dot(91, 96, 9.5, '#fbc778') + '<path d="M91 87v18M83 92l16 8M83 100l16-8" stroke="#f08a24" stroke-width="1.6"/>',
  coconut: dot(91, 96, 12, '#6b4a35') + dot(91, 95, 9, '#fff'), chocolate: '<rect x="81" y="87" width="20" height="17" rx="3" fill="#5a3423" transform="rotate(-8 91 96)"/><path d="M90 87l3 17M81 96l20-3" stroke="#7d5140" stroke-width="1.6"/>', sugar: '<rect x="80" y="92" width="12" height="12" rx="3" fill="#a5652f"/><rect x="92" y="94" width="10" height="10" rx="3" fill="#c4854c"/>',
  beans: '<ellipse cx="86" cy="99" rx="8" ry="6" fill="#5b3a27"/><path d="M80 101q6-5 12-4" stroke="#8d6246" stroke-width="1.6" fill="none"/><ellipse cx="98" cy="96" rx="7" ry="5.5" fill="#6d4731" transform="rotate(-30 98 96)"/>', cookie: dot(91, 96, 12, '#d9a55c') + dot(87, 93, 2, '#6b4028') + dot(95, 94, 2, '#6b4028') + dot(91, 101, 2, '#6b4028')
};
const PEARLS = [[43, 97], [51, 99], [60, 98], [68, 97], [47, 91], [56, 92], [65, 91]];
const cup = (a, b, { pearls = '#33211c', dome, fizz, straw = '#6b4aa0' }) => `<path d="M62 48L71 8l7 1.6-8 40z" fill="${straw}"/><path d="M33 36h46l-6 66a6 6 0 0 1-6 5H45a6 6 0 0 1-6-5z" fill="#fff" opacity=".75"/><path d="M34 46h44l-5 55a4 4 0 0 1-4 4H43a4 4 0 0 1-4-4z" fill="${a}"/><path d="M34 46h44l-1.7 19c-9 8-15-5-23 1-7 5-12 2-17.5-1z" fill="${b}"/>`
  + (fizz ? [[45, 72], [66, 68], [57, 80], [48, 84], [68, 82]].map(([x, y]) => dot(x, y, 2, '#fff', ' opacity=".7"')).join('') + '<rect x="42" y="50" width="11" height="11" rx="3" fill="#fff" opacity=".55" transform="rotate(-10 47 55)"/><rect x="58" y="52" width="11" height="11" rx="3" fill="#fff" opacity=".45" transform="rotate(14 63 57)"/>' : '')
  + (pearls ? PEARLS.map(([x, y]) => dot(x, y, 4.2, pearls) + dot(x - 1.3, y - 1.4, 1.1, '#fff', ' opacity=".5"')).join('') : '') + `<path d="M38 50l4 48" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".5"/>`
  + (dome ? '<path d="M34 37c0-22 44-22 44 0z" fill="#fff" opacity=".9"/><path d="M42 36c-2-7 6-8 8-12 6 3 14 3 14 8 5 0 6 3 4 4z" fill="' + b + '"/>' : '') + '<rect x="29" y="35" width="54" height="7" rx="3.5" fill="#fff"/><rect x="29" y="39" width="54" height="3" rx="1.5" fill="#d8cfe6"/>';
const SHAPES = {
  mug: (a, b) => `<path d="M46 34c-4-5 4-8 0-14M60 34c-4-5 4-8 0-14" stroke="#fff" stroke-width="4" fill="none" stroke-linecap="round"/><path d="M78 54h8a11 11 0 0 1 0 24h-9" fill="none" stroke="#fff" stroke-width="6"/><path d="M27 44h54v32a20 20 0 0 1-20 20H47a20 20 0 0 1-20-20z" fill="#fff"/><ellipse cx="54" cy="45" rx="27" ry="8" fill="#e8e0ef"/><ellipse cx="54" cy="46" rx="23" ry="6" fill="${a}"/><path d="M54 50c-7-3-7-6-3-6 2 0 3 1 3 2 0-1 1-2 3-2 4 0 4 3-3 6z" fill="${b}"/><rect x="24" y="98" width="60" height="6" rx="3" fill="#fff"/>`,
  cone: (a, b) => `<path d="M42 62h36L62 108a2 2 0 0 1-4 0z" fill="#e0a75e"/><path d="M47 64l19 30M59 63l11 18M73 64L54 94M62 63L50 82" stroke="#bd8040" stroke-width="1.8"/><path d="M36 60c0-6 5-8 5-8-2-10 8-14 12-14 0-10 8-14 14-20 0 8 6 10 5 18 8 2 9 10 7 16 5 1 6 6 5 9-2 5-46 5-48-1z" fill="${a}"/><path d="M44 53c10 5 24 4 34 0M54 39c6 3 12 2 17 0" stroke="${b}" stroke-width="4" fill="none" stroke-linecap="round"/>`,
  balls: a => PEARLS.map(([x, y]) => dot(x * 1.5 - 24, y * 1.5 - 74, 11, a) + dot(x * 1.5 - 28, y * 1.5 - 78, 3, '#fff', ' opacity=".6"')).join('') + '<path d="M22 66h76l-7 32a8 8 0 0 1-8 6H37a8 8 0 0 1-8-6z" fill="#fff" opacity=".55"/><rect x="18" y="62" width="84" height="7" rx="3.5" fill="#fff"/>',
  can: (a, b) => `<rect x="39" y="22" width="42" height="82" rx="8" fill="${a}"/><path d="M39 58l42-18v34L39 90z" fill="${b}"/><rect x="42" y="16" width="36" height="8" rx="3" fill="#c9c6d2"/><rect x="42" y="101" width="36" height="6" rx="3" fill="#c9c6d2"/><rect x="45" y="28" width="5" height="68" rx="2.5" fill="#fff" opacity=".45"/>`,
  bottle: () => '<path d="M52 24h16v12c10 5 12 10 12 20v42a8 8 0 0 1-8 8H48a8 8 0 0 1-8-8V56c0-10 2-15 12-20z" fill="#bfe3f4"/><rect x="50" y="14" width="20" height="11" rx="3" fill="#3f8fc0"/><rect x="40" y="60" width="40" height="22" fill="#fff"/><path d="M50 71q5-6 10 0t10 0" stroke="#3f8fc0" stroke-width="3" fill="none"/>',
  bag: () => '<path d="M46 42c0-24 28-24 28 0" fill="none" stroke="#a9713f" stroke-width="5"/><path d="M30 42h60l5 58a6 6 0 0 1-6 6H31a6 6 0 0 1-6-6z" fill="#dcab74"/><path d="M52 66h16l-2 22H54z" fill="#fff" opacity=".85"/><path d="M61 66l3-10" stroke="#fff" stroke-width="3"/>',
  sandwich: () => '<path d="M20 58c0-24 80-24 80 0z" fill="#d99a4e"/><path d="M40 46h2M55 42h2M70 44h2M82 50h2" stroke="#fbe6c4" stroke-width="4" stroke-linecap="round"/><path d="M18 62q7 9 14 0t14 0 14 0 14 0 14 0 14 0v8H18z" fill="#7db565"/><rect x="20" y="70" width="80" height="8" rx="4" fill="#f4c542"/><rect x="20" y="77" width="80" height="9" rx="4" fill="#c4603f"/><path d="M20 87h80v5a10 10 0 0 1-10 10H30a10 10 0 0 1-10-10z" fill="#d99a4e"/>',
  cookie: (a, b, big = '#d9a55c') => dot(60, 60, 38, big) + [[46, 46], [70, 42], [80, 62], [58, 62], [42, 70], [66, 82]].map(([x, y]) => dot(x, y, 5, '#5b3625')).join('') + '<path d="M34 48q8-16 24-18" stroke="#fff" stroke-width="4" stroke-linecap="round" fill="none" opacity=".35"/>',
  muffin: (a, b) => `<path d="M34 62h52l-7 38a6 6 0 0 1-6 5H47a6 6 0 0 1-6-5z" fill="${b}"/><path d="M46 64l4 40M60 64v41M74 64l-4 40" stroke="#fff" stroke-width="3" opacity=".6"/><path d="M26 58c-3-12 9-14 11-20 5-16 41-16 46 0 2 6 14 8 11 20-2 10-66 10-68 0z" fill="#e0ad6a"/>${dot(48, 42, 5, a)}${dot(66, 36, 5, a)}${dot(76, 52, 5, a)}${dot(56, 54, 5, a)}`,
  brownie: a => `<path d="M20 62l40-20 40 20-40 20z" fill="#8a5a40"/><path d="M20 62l40 20v22L20 84z" fill="#5a3423"/><path d="M100 62L60 82v22l40-20z" fill="#6f4430"/>${dot(48, 60, 4, a)}${dot(64, 52, 4, '#f0dcc0')}${dot(74, 64, 4, '#f0dcc0')}${dot(58, 70, 4, '#f0dcc0')}`
};
/** A drawing for an item or, with only a category, for that category. */
export function art(name, cat = '') {
  const all = `${name} ${cat}`.toLowerCase(), own = name.toLowerCase();
  const [, a, b, bg, side] = FLAVOURS.find(f => f[0].test(own)) || FLAVOURS.find(f => f[0].test(cat.toLowerCase())) || PLAIN;
  const is = r => r.test(all), mine = r => r.test(own);
  let pic;
  if (mine(/sandwich|zaatar|halloumi|turkey|chicken|tuna|ساندوتش|سندوتش|زعتر|حلوم|تونة/)) pic = SHAPES.sandwich();
  else if (mine(/muffin|cup ?cake|مافن/)) pic = SHAPES.muffin(a, b);
  else if (mine(/brookie|brownie|blondie|براوني|بلوندي/)) pic = SHAPES.brownie(a);
  else if (is(/ice cream|gelato|آيس كريم|ايس كريم/)) pic = SHAPES.cone(a, b);
  else if (mine(/cookie|stroopwafel|waffle|كوكيز|وافل/) || is(/bakery|bread|مخبوزات|فطار/)) pic = SHAPES.cookie();
  else if (mine(/^water|مياه|مية/)) pic = SHAPES.bottle();
  else if (mine(/\bbag\b|شنطة|كيس/)) pic = SHAPES.bag();
  else if (mine(/^popping|popping boba$|^بوبينج|topping/)) pic = SHAPES.balls(a);
  else if (mine(/^red ?bull$|kazoza|كازوزة/) || is(/spathis|سباتس/)) pic = SHAPES.can(a, b);
  else if (is(/\bhot\b|ساخن/) || mine(/espresso/)) pic = SHAPES.mug(a, b);
  else {
    const fizz = is(/sparkling|jasmine|fruit|red ?bull|فوار|صودا|فواكه|ياسمين/), dome = is(/smoothie|shake|creation|special|سموذي|شيك|ميلك شيك|مميزة/);
    pic = cup(a, b, { fizz, dome, pearls: is(/sparkling|jasmine|فوار/) ? '#ffffffb0' : '#33211c' }) + (BESIDE[side] || '');
  }
  return draw('art', '0 0 120 120', `<rect x="-120" width="360" height="120" fill="${bg}"/><g transform="translate(3 1)">${pic}</g>`);
}
