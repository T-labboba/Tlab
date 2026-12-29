// Finds English item names typed in Arabic letters, such as "هوت شوكليت" for Hot Chocolate, by comparing consonants.
const AR = { ب: 'b', پ: 'b', ت: 't', ط: 't', ة: '', ث: 's', س: 's', ص: 's', ز: 's', ذ: 's', ظ: 's', ش: 's', ج: 'g', غ: 'g', چ: 'g', خ: 'k', ك: 'k', ق: 'k', ح: 'h', ه: 'h', د: 'd', ض: 'd', ر: 'r', ف: 'f', ڤ: 'f', ل: 'l', م: 'm', ن: 'n' };
const tidy = s => (s[0] || '') + s.slice(1).replace(/h/g, '');
const once = s => s.replace(/(.)\1+/g, '$1');
const arabic = w => tidy(once([...w.replace(/تش/g, 'ش')].map(c => AR[c] ?? '').join('')));
const latin = w => tidy(once(w.replace(/tch|ch|sh/g, 's').replace(/ph/g, 'f').replace(/th/g, 's').replace(/c(?=[eiy])/g, 's').replace(/[cq]/g, 'k').replace(/x/g, 'ks').replace(/z/g, 's').replace(/j/g, 'g').replace(/v/g, 'f').replace(/p/g, 'b').replace(/[^bdfghklmnrst]/g, '')));
const words = s => String(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f\u064b-\u065f\u0654]/g, '').split(/[^\p{L}]+/u).filter(Boolean);
export function soundsLike(typed, name) {
  if (!/\p{Script=Arabic}/u.test(typed)) return false;
  const want = words(typed).map(arabic).filter(Boolean), have = words(name).map(latin).filter(Boolean);
  // Short words must match whole, or one letter would match half the menu.
  return want.length > 0 && want.every(w => have.some(x => (w.length > 2 ? x.startsWith(w) : x === w)));
}
// Exact matches first; by sound only when there are none.
export const findItems = (items, exact, typed, name) => { const list = items.filter(exact); return list.length ? list : items.filter(x => soundsLike(typed, name(x))); };
