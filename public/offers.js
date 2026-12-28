// The discount a coupon gives. The cashier screen shows it and the server checks it with the same rule.
// lines: { category_id, price (size without toppings), unit (with toppings), qty }
export function couponCut(coupon, lines) {
  if (lines.reduce((a, l) => a + l.unit * l.qty, 0) < coupon.min_total) return 0;
  const fits = lines.filter(l => !coupon.category_id || l.category_id === coupon.category_id), sum = fits.reduce((a, l) => a + l.unit * l.qty, 0);
  if (coupon.kind === 'percent') return Math.round(sum * coupon.value / 100);
  if (coupon.kind === 'amount') return Math.min(sum, coupon.value);
  // Buy one, get one: drinks are paired from the dearest down, and the cheaper of each pair is free. Toppings are always paid.
  return fits.flatMap(l => Array(l.qty).fill(l.price)).sort((a, b) => b - a).reduce((a, p, i) => a + (i % 2 ? p : 0), 0);
}
