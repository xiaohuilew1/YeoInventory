// The on-screen A4 report: letterhead, stat boxes, tables and the SVG charts.
// barChart / lineChart / pieChart and the small builders are ported from design/reports.html;
// the three report functions are fed the real numbers from the API.
import { fmtD, MARGIN_TARGET, WASTE_TARGET } from '../../shared/reports';
import { fmtQty, fmtChange } from '../../shared/ingredients';
import { showPhone } from '../../shared/countries';
import type { Slice, BizData, InvData, ExcData, Move, Repeat, Dish } from '../../shared/insights';
export type { BizData, InvData, ExcData };

export type Company = { name: string; address: string; phone: string; email: string };
export type Remark = { text: string; who: string; role: string; at: string } | null;
// what every report shows around its numbers; insight is the Trend_Insight saved on the Report row
export type Ctx = { per: string; company: Company; generatedOn: string; remark: Remark; insight: string };

// ---------- ported from the mock ----------

export const esc = (s: unknown) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const fmtRM = (v: number) => v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rm = (v: number) => 'RM ' + fmtRM(v);
const PAL = ['#1f3864', '#2e75b6', '#c9a227', '#1e7a46', '#b3382f', '#8a5a2b', '#6b4e8e', '#3a8f8a'];
const CGRN = '#1e7a46', CRED = '#b3382f', CGLD = '#c9a227';

// the company letterhead with "Page 1 of 1 · Generated on …"
function LH(c: Ctx) {
  return '<div class="lh"><div><div class="shop">' + esc(c.company.name) + '</div><div class="addr">' + esc(c.company.address) + ' · ' + esc(showPhone(c.company.phone))
    + '<br>' + esc(c.company.email ?? '') + '</div></div>'
    + '<div class="gen"><b>Page 1 of 1</b>Generated on ' + c.generatedOn + '<br>by Yeo Inventory</div></div>';
}
function statbx(l: string, v: string, cls: string, s: string) {
  return '<div class="statbx"><div class="sl">' + l + '</div><div class="sv' + (cls ? ' ' + cls : '') + '">' + v + '</div>' + (s ? '<div class="ss">' + s + '</div>' : '') + '</div>';
}
function aibox(txt: string) {
  return '<div class="sechd">AI insight</div><div class="aibox"><b>AI insight</b><span class="atag">Advisory only</span><br>' + txt + '</div>';
}
function remarkSec(c: Ctx) {
  if (!c.remark) return '';
  return '<div class="sechd">Owner’s remark</div><div class="remarkbx">“' + esc(c.remark.text) + '”<span class="who">'
    + esc(c.remark.who.split(' ')[0]) + ' · ' + esc(c.remark.role.toLowerCase()) + ' · ' + fmtD(c.remark.at, true) + '</span></div>';
}
function chartBox(t: string, s: string, body: string) {
  return '<div class="chbox"><div class="cht">' + t + '</div><div class="chs">' + s + '</div>' + body + '</div>';
}
function barChart(items: Slice[], gmax?: number) {
  if (!items.length) return empty('Nothing to show for this period.');
  let max = gmax || 0;
  if (!gmax) items.forEach(d => { if (d.v > max) max = d.v; });
  max = max || 1; // all zeros: draw minimum bars
  const rowH = 24, labW = 150, valW = 128, W = 560, barW = W - labW - valW, H = items.length * rowH + 6;
  let s = '<svg class="chsvg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Ranked bar chart">';
  items.forEach((d, i) => {
    const y = i * rowH + 4, bw = Math.max(3, Math.round(d.v / max * barW));
    s += '<text x="' + (labW - 8) + '" y="' + (y + 13) + '" text-anchor="end" font-size="9.5" font-weight="' + (i === 0 ? '700' : '400') + '" fill="#111216">' + esc(d.n) + '</text>';
    s += '<rect x="' + labW + '" y="' + (y + 3) + '" width="' + bw + '" height="12" rx="2.5" fill="' + (d.c || PAL[i % PAL.length]) + '"></rect>';
    s += '<text x="' + (labW + bw + 7) + '" y="' + (y + 13) + '" font-size="9" font-weight="600" fill="#55585f">' + (d.l || 'RM ' + fmtRM(d.v)) + '</text>';
  });
  return s + '</svg>';
}
function lineChart(labels: string[], vals: number[], unit: string) {
  if (vals.length < 2) return empty('A trend needs at least two days.');
  const W = 560, H = 170, padL = 46, padR = 16, padT = 12, padB = 26;
  let max = Math.max(...vals), min = Math.min(...vals);
  max = Math.ceil(max / 500) * 500; min = Math.floor(min / 500) * 500;
  if (max === min) max = min + 500;
  const iw = (W - padL - padR) / (vals.length - 1);
  const fy = (v: number) => padT + (H - padT - padB) * (1 - (v - min) / (max - min));
  const every = Math.ceil(vals.length / 16); // keep the x labels readable on long periods
  let s = '<svg class="chsvg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Trend line chart">';
  [min, (min + max) / 2, max].forEach(gv => {
    const gy = fy(gv);
    s += '<line x1="' + padL + '" y1="' + gy.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + gy.toFixed(1) + '" stroke="#eef0f3" stroke-width="1"></line>';
    s += '<text x="' + (padL - 6) + '" y="' + (gy + 3).toFixed(1) + '" text-anchor="end" font-size="8" fill="#8b8e99">' + (unit || '') + (gv >= 1000 ? (gv / 1000) + 'k' : gv) + '</text>';
  });
  for (let i = 1; i < vals.length; i++) {
    const up = vals[i] >= vals[i - 1];
    s += '<line x1="' + (padL + (i - 1) * iw).toFixed(1) + '" y1="' + fy(vals[i - 1]).toFixed(1) + '" x2="' + (padL + i * iw).toFixed(1) + '" y2="' + fy(vals[i]).toFixed(1) + '" stroke="' + (up ? CGRN : CRED) + '" stroke-width="2"></line>';
  }
  vals.forEach((v, i) => {
    const up = i === 0 ? true : vals[i] >= vals[i - 1];
    s += '<circle cx="' + (padL + i * iw).toFixed(1) + '" cy="' + fy(v).toFixed(1) + '" r="3.2" fill="' + (i === 0 ? CGLD : (up ? CGRN : CRED)) + '"></circle>';
    if (i % every === 0) s += '<text x="' + (padL + i * iw).toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle" font-size="8" fill="#55585f">' + labels[i] + '</text>';
  });
  s += '</svg>';
  s += '<div class="lgline"><span class="sw" style="background:' + CGLD + '"></span>Starting point<span class="sw" style="background:' + CGRN + '"></span>Day-on-day increase<span class="sw" style="background:' + CRED + '"></span>Day-on-day decline</div>';
  return s;
}
function pieChart(slices: Slice[]) {
  let tot = 0;
  slices.forEach(x => { tot += x.v; });
  if (!tot) return empty('Nothing to show for this period.');
  const cx = 70, cy = 70, R = 62;
  let a = -Math.PI / 2, s = '', leg = '';
  slices.forEach((x, i) => {
    // a single slice is a full circle (an arc can't start and end on the same point)
    const a2 = a + (x.v / tot) * 2 * Math.PI - (slices.length === 1 ? 0.0001 : 0);
    const x1 = cx + R * Math.cos(a), y1 = cy + R * Math.sin(a), x2 = cx + R * Math.cos(a2), y2 = cy + R * Math.sin(a2);
    const large = (a2 - a) > Math.PI ? 1 : 0;
    s += '<path d="M ' + cx + ' ' + cy + ' L ' + x1.toFixed(2) + ' ' + y1.toFixed(2) + ' A ' + R + ' ' + R + ' 0 ' + large + ' 1 ' + x2.toFixed(2) + ' ' + y2.toFixed(2) + ' Z" fill="' + (x.c || PAL[i % PAL.length]) + '" stroke="#fff" stroke-width="1.5"></path>';
    leg += '<div class="lgrow"><span class="sw" style="background:' + (x.c || PAL[i % PAL.length]) + '"></span><span class="ln">' + esc(x.n) + '</span><span class="lv">RM ' + fmtRM(x.v) + '</span><span class="lp">' + (x.v / tot * 100).toFixed(1) + '%</span></div>';
    a = a2;
  });
  return '<div class="pierow"><svg width="140" height="140" viewBox="0 0 140 140" role="img" aria-label="Share chart">' + s + '</svg><div class="chleg">' + leg + '</div></div>';
}

// ---------- small helpers ----------

// a grey line inside a chart box when there is no data
const empty = (msg: string) => '<div style="font-size:9px;color:#8b8e99;padding:6px 0">' + msg + '</div>';

// "+4.2%" / "−3.0%" with the table's green / red class
function change(cur: number, prev: number) {
  if (!prev) return cur ? '<td class="r pos">new</td>' : '<td class="r">0.0%</td>';
  const ch = (cur - prev) / prev * 100;
  return '<td class="r ' + (ch >= 0 ? 'pos' : 'neg') + '">' + (ch >= 0 ? '+' : '−') + Math.abs(ch).toFixed(1) + '%</td>';
}
const pct = (part: number, whole: number) => (whole ? (part / whole * 100) : 0);
const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const qty = (v: number, unit: string) => fmtQty(v) + ' ' + esc(unit);
const end = () => '<div class="endline">End of report</div>';

// split a ranked list into the top and bottom parts without overlap (Top 5, or Top 10 past 20 dishes)
function topBottom<T>(ranked: T[]) {
  const half = ranked.length > 20 ? 10 : Math.min(5, Math.ceil(ranked.length / 2));
  return { half, top: ranked.slice(0, half), bottom: ranked.slice(half).slice(-half).reverse() };
}

// ---------- Business performance ----------


export function repBiz(d: BizData, c: Ctx) {
  const cur = d.current, prev = d.previous;
  const margin = pct(cur.sales - cur.cost, cur.sales), prevMargin = pct(prev.sales - prev.cost, prev.sales);
  const aov = cur.orders ? cur.sales / cur.orders : 0, prevAov = prev.orders ? prev.sales / prev.orders : 0;
  const ranked = d.dishes.slice().sort((a, b) => b.sold - a.sold || b.revenue - a.revenue);
  const tb = topBottom(ranked), gmax = Math.max(1, ranked[0]?.sold ?? 0);
  const seller = (x: Dish, top: boolean): Slice => ({ n: x.n, v: x.sold, l: x.sold + ' sold · RM ' + fmtRM(x.revenue), c: top ? CGRN : CRED });

  const rows = d.dishes.map(x => '<tr><td>' + esc(x.n) + '</td><td class="r">' + x.sold + '</td><td class="r">' + x.prev + '</td>' + change(x.sold, x.prev)
    + '<td class="r">' + fmtRM(x.revenue) + '</td><td class="r">' + fmtRM(x.cost) + '</td><td class="r">' + (x.revenue ? pct(x.revenue - x.cost, x.revenue).toFixed(1) + '%' : '0.0%') + '</td></tr>').join('');
  const prevSold = d.dishes.reduce((s, x) => s + x.prev, 0);

  return LH(c)
    + '<div class="rptitle">Business Performance Report</div>'
    + '<div class="rpsub">Reporting period: ' + c.per + ' · sales from the order register, costs from each dish’s recipe · every dish compared with the previous period of the same length</div>'
    + '<div class="sechd">Summary · ' + c.per + '</div>'
    + '<div class="statro">'
    + statbx('Sales', rm(cur.sales), '', plural(cur.items, 'item') + ' · ' + plural(cur.orders, 'completed order'))
    + statbx('Ingredient cost', rm(cur.cost), '', pct(cur.cost, cur.sales).toFixed(1) + '% of sales')
    + statbx('Gross margin', cur.sales ? margin.toFixed(1) + '%' : '0.0%', cur.sales && margin >= MARGIN_TARGET ? 'g' : cur.sales ? 'a' : '',
      'target ' + MARGIN_TARGET + '% · ' + (prev.sales ? (margin >= prevMargin ? '+' : '−') + Math.abs(margin - prevMargin).toFixed(1) + ' pts vs previous period' : 'no sales in the previous period'))
    + statbx('Avg order value', rm(aov), '', prev.orders ? (aov >= prevAov ? '+' : '−') + 'RM ' + fmtRM(Math.abs(aov - prevAov)) + ' vs previous period' : 'no orders in the previous period')
    + '</div>'
    + '<div class="sechd">Sales trend</div>'
    + chartBox('Sales (RM) · ' + c.per, 'Completed order value per ' + d.trend.unit + ' · green segments rose on the one before, red fell', lineChart(d.trend.labels, d.trend.vals, ''))
    + '<div class="sechd">Dish performance · all ' + plural(d.dishes.length, 'dish', 'dishes') + '</div>'
    + '<table class="ptab2"><thead><tr><th>Dish</th><th class="r">Sold</th><th class="r">Previous</th><th class="r">Change</th><th class="r">Revenue (RM)</th><th class="r">Cost (RM)</th><th class="r">Margin</th></tr></thead><tbody>'
    + rows
    + '<tr class="tot"><td>Total</td><td class="r">' + cur.items + '</td><td class="r">' + prevSold + '</td>' + change(cur.items, prevSold).replace(/ (pos|neg)/, '')
    + '<td class="r">' + fmtRM(cur.sales) + '</td><td class="r">' + fmtRM(cur.cost) + '</td><td class="r">' + margin.toFixed(1) + '%</td></tr>'
    + '</tbody></table>'
    + '<div class="sechd">Best-selling dishes</div>'
    + chartBox('Top ' + tb.half + ' by units sold', 'Your strongest sellers this period · becomes Top 10 once the menu passes 20 dishes', barChart(tb.top.map(x => seller(x, true)), gmax))
    + '<div class="sechd">Slow-selling dishes</div>'
    + chartBox('Bottom ' + tb.bottom.length + ' by units sold · least sold first', 'Candidates to bundle, re-price or retire · becomes Bottom 10 once the menu passes 20 dishes · never overlaps the list above', barChart(tb.bottom.map(x => seller(x, false)), gmax))
    + '<div class="sechd">Revenue contribution by category</div>'
    + chartBox('Share of dish revenue by menu category', 'Proportional share of RM ' + fmtRM(cur.sales) + ' total dish revenue · ' + plural(d.categories.length, 'category', 'categories'), pieChart(d.categories))
    + aibox(c.insight)
    + remarkSec(c)
    + end();
}

// ---------- Inventory health ----------

const REASON_COLOURS: Record<string, string> = {
  Expired: '#b3382f', Spoiled: '#2e75b6', Spilled: '#6b4e8e', Damaged: '#8a5a2b', 'Preparation error': '#c9a227', 'Staff meal': '#3a7d44', Others: '#1f3864',
};

// one row of the movement table
export const moveRow = (g: Move, r = 'r') => '<tr><td>' + esc(g.name) + '</td><td class="' + r + '">' + qty(g.opening, g.unit) + '</td><td class="' + r + '">' + qty(g.received, g.unit)
  + '</td><td class="' + r + '">' + qty(g.used, g.unit) + '</td><td class="' + r + '">' + qty(g.wasted, g.unit) + '</td><td class="' + r + '">' + fmtChange(g.adjusted) + ' ' + esc(g.unit)
  + '</td><td class="' + r + '">' + qty(g.closing, g.unit) + '</td></tr>';

export function repInv(d: InvData, c: Ctx) {
  const rate = pct(d.wastedValue, d.usedValue);
  const tb = topBottom(d.usage);
  const verdict = (ok: boolean) => '<td class="r ' + (ok ? 'pos' : 'neg') + '">' + (ok ? 'Good' : 'Needs work') + '</td>';
  return LH(c)
    + '<div class="rptitle">Inventory Health Report</div>'
    + '<div class="rpsub">Reporting period: ' + c.per + ' · figures from the stock movement log and register valuation</div>'
    + '<div class="sechd">Summary · ' + c.per + '</div>'
    + '<div class="statro">'
    + statbx('Stock value', rm(d.closingValue), '', 'closing · stock × unit cost')
    + statbx('Wastage rate', d.usedValue ? rate.toFixed(1) + '%' : '0.0%', rate <= WASTE_TARGET ? 'g' : 'a', d.usedValue ? 'of usage value · target ' + WASTE_TARGET.toFixed(1) + '%' : 'no usage recorded · ' + rm(d.wastedValue) + ' wasted')
    + statbx('Stock-outs', plural(d.stockOuts.length, 'item'), d.stockOuts.length ? 'r' : 'g', d.stockOuts.length ? esc(d.stockOuts.slice(0, 3).join(', ').toLowerCase()) : 'nothing ran out')
    + statbx('Expiring soon', plural(d.expiringSoon, 'batch', 'batches'), d.expiringSoon ? 'a' : '', 'within 7 days of today · ' + rm(d.expiringValue) + ' at risk')
    + '</div>'
    + '<div class="sechd">Movement by ingredient</div>'
    + '<table class="ptab2"><thead><tr><th>Ingredient</th><th class="r">Opening</th><th class="r">Received</th><th class="r">Used</th><th class="r">Wasted</th><th class="r">Count correction</th><th class="r">Closing</th></tr></thead><tbody>'
    + (d.movement.map(g => moveRow(g)).join('') || '<tr><td colspan="7">No ingredients yet.</td></tr>')
    + '</tbody></table>'
    + '<div class="pnote">Opening + received − used − wasted ± count correction = closing · a count correction is what a stock count found (+) or found missing (−)</div>'
    + '<div class="sechd">Ingredient consumption · most used</div>'
    + chartBox('Top ' + tb.half + ' ingredients by usage value (RM)', 'What the kitchen consumed most, from dish sales · keep these stocked and watch their prices', barChart(tb.top))
    + '<div class="sechd">Ingredient consumption · least used</div>'
    + chartBox('Bottom ' + tb.bottom.length + ' ingredients by usage value (RM) · least used first', 'Slow movers tie up cash and expire · candidates for smaller packs or smaller orders', barChart(tb.bottom.map(x => ({ ...x, c: CGLD }))))
    + '<div class="sechd">Stock value by category</div>'
    + chartBox('Share of ' + rm(d.closingValue) + ' closing stock value', 'Stock × unit cost, grouped by ingredient category · ' + plural(d.categories.length, 'category', 'categories'), pieChart(d.categories))
    + '<div class="sechd">Wastage cost by reason</div>'
    + chartBox('Why ' + rm(d.wastedValue) + ' was wasted this period', 'Every wastage removal grouped by the reason recorded · ' + plural(d.reasons.length, 'reason'), pieChart(d.reasons.map(x => ({ ...x, c: REASON_COLOURS[x.n] }))))
    + '<div class="sechd">How well is stock managed?</div>'
    + '<table class="ptab2"><thead><tr><th>Check</th><th class="r">This period</th><th class="r">Target</th><th class="r">Verdict</th></tr></thead><tbody>'
    + '<tr><td>Wastage rate</td><td class="r">' + rate.toFixed(1) + '%</td><td class="r">≤ ' + WASTE_TARGET.toFixed(1) + '%</td>' + verdict(rate <= WASTE_TARGET) + '</tr>'
    + '<tr><td>Items out of stock at period end</td><td class="r">' + d.stockOuts.length + '</td><td class="r">0</td>' + verdict(!d.stockOuts.length) + '</tr>'
    + '<tr><td>Batches past expiry (today)</td><td class="r">' + d.pastExpiry + '</td><td class="r">0</td>' + verdict(!d.pastExpiry) + '</tr>'
    + '</tbody></table>'
    + aibox(c.insight)
    + remarkSec(c)
    + end();
}

// ---------- Wastage exceptions ----------


// how many wastage events of an ingredient had a reason
const eventsFor = (r: Repeat, reason: string) => r.counts.find(x => x.n === reason)?.v ?? 0;

// the recommended action for an ingredient that keeps being wasted (criteria from the mock's definition table)
function action(r: Repeat) {
  const expired = eventsFor(r, 'Expired'), spoiled = eventsFor(r, 'Spoiled'), damaged = eventsFor(r, 'Damaged');
  if (r.events >= 4 && expired * 2 >= r.events) return '<span class="apill r"><i></i>Reduce order size</span>';
  if (spoiled >= 3) return '<span class="apill b"><i></i>Review storage temp</span>';
  if (damaged >= 2) return '<span class="apill a"><i></i>Raise with supplier</span>';
  if (expired >= 2) return '<span class="apill a"><i></i>Switch to smaller packs</span>';
  return '<span class="apill n"><i></i>Watch · no action yet</span>';
}

export function repExc(d: ExcData, c: Ctx) {
  const rate = pct(d.total, d.usedValue);
  const top = d.reasons[0];
  return LH(c)
    + '<div class="rptitle">Wastage Exception Report</div>'
    + '<div class="rpsub">Reporting period: ' + c.per + ' · every wastage event recorded, with repeat items and the action recommended for each</div>'
    + '<div class="sechd">Exception summary · ' + c.per + '</div>'
    + '<div class="statro">'
    + statbx('Total events', String(d.events.length), d.events.length ? 'r' : 'g', 'stock removed with a wastage reason')
    + statbx('Value lost', rm(d.total), d.total ? 'r' : '', 'estimated at unit cost')
    + statbx('Top reason', top ? esc(top.n) : 'None', '', top ? pct(top.v, d.total).toFixed(0) + '% of wastage value' : 'nothing wasted')
    + statbx('Wastage rate', d.usedValue ? rate.toFixed(1) + '%' : '0.0%', rate <= WASTE_TARGET ? 'g' : 'a', 'vs ' + WASTE_TARGET.toFixed(1) + '% policy threshold')
    + '</div>'
    + '<div class="sechd">Total wastage cost by ' + d.byTimeUnit + '</div>'
    + chartBox('Wastage value per ' + d.byTimeUnit + ' (RM) · ' + c.per, 'All ' + plural(d.events.length, 'event') + ' summed by the ' + d.byTimeUnit + ' they were recorded · ' + rm(d.total) + ' in total', barChart(d.byTime.map(x => ({ ...x, c: '#1f3864' }))))
    + '<div class="sechd">Wastage records · ' + c.per + '</div>'
    + '<table class="ptab2"><thead><tr><th>Date</th><th>Ingredient</th><th class="r">Qty</th><th>Reason</th><th>Recorded by</th><th class="r">Value (RM)</th></tr></thead><tbody>'
    + d.events.map(e => '<tr><td>' + fmtD(e.at).split(' ').slice(0, 2).join(' ') + '</td><td>' + esc(e.name) + '</td><td class="r">' + qty(e.qty, e.unit) + '</td><td>' + esc(e.reason) + '</td><td>' + esc(e.who.split(' ')[0]) + '</td><td class="r">' + fmtRM(e.value) + '</td></tr>').join('')
    + '<tr class="tot"><td colspan="5">Total · ' + c.per + ', ' + plural(d.events.length, 'event') + '</td><td class="r">' + fmtRM(d.total) + '</td></tr>'
    + '</tbody></table>'
    + '<div class="sechd">Wasted quantity by ingredient and reason</div>'
    + '<table class="ptab2"><thead><tr><th>Ingredient</th><th class="r">Wasted</th><th>By reason</th><th class="r">Events</th><th class="r">Value (RM)</th></tr></thead><tbody>'
    + (d.quantities.map(q => '<tr><td>' + esc(q.n) + '</td><td class="r">' + qty(q.qty, q.unit) + '</td><td>'
      + q.reasons.map(x => esc(x.n) + ' ' + qty(x.v, q.unit)).join(' · ') + '</td><td class="r">' + q.events + '</td><td class="r">' + fmtRM(q.value) + '</td></tr>').join('')
      || '<tr><td colspan="5">Nothing was wasted in this period.</td></tr>')
    + '</tbody></table>'
    + '<div class="sechd">Value lost by reason</div>'
    + chartBox('Share of ' + rm(d.total) + ' lost · ' + c.per, 'Every wastage event grouped by the reason recorded · ' + plural(d.reasons.length, 'reason'), pieChart(d.reasons.map(x => ({ ...x, c: REASON_COLOURS[x.n] }))))
    + '<div class="sechd">Value lost by ingredient</div>'
    + chartBox('Wastage value per ingredient (RM)', 'All ' + plural(d.ingredients.length, 'ingredient') + ' with recorded losses, ranked highest to lowest', barChart(d.ingredients))
    + '<div class="sechd">Repeat wastage · action required</div>'
    + '<table class="ptab2"><thead><tr><th>#</th><th>Ingredient</th><th class="r">Events</th><th class="r">Value lost</th><th>Primary reason</th><th>Recommended action</th></tr></thead><tbody>'
    + (d.repeat.map((r, i) => '<tr><td>' + (i + 1) + '</td><td>' + esc(r.n) + '</td><td class="r">' + r.events + '</td><td class="r">' + rm(r.value) + '</td><td>' + esc(r.counts.slice(0, 2).map(x => x.n).join(' · ')) + '</td><td>' + action(r) + '</td></tr>').join('')
      || '<tr><td colspan="6">No ingredient was wasted more than once in this period.</td></tr>')
    + '</tbody></table>'
    + '<div class="sechd">Recommended actions · definition</div>'
    + '<table class="ptab2"><thead><tr><th>Action</th><th>Criteria</th><th>Operational impact</th></tr></thead><tbody>'
    + '<tr><td><span class="apill r"><i></i>Reduce order size</span></td><td>4+ events, mostly expiry</td><td>Next purchase order quantity cut; forecast re-checked weekly.</td></tr>'
    + '<tr><td><span class="apill b"><i></i>Review storage</span></td><td>3+ spoilage events</td><td>Chiller temperature and batch rotation checked within 3 days.</td></tr>'
    + '<tr><td><span class="apill a"><i></i>Monitor / raise</span></td><td>2–3 events, cause known</td><td>Flag to supplier or kitchen; reviewed again next month.</td></tr>'
    + '<tr><td><span class="apill n"><i></i>Watch</span></td><td>2 events, reasonable causes</td><td>No change yet; escalate if the pattern continues.</td></tr>'
    + '</tbody></table>'
    + aibox(c.insight)
    + remarkSec(c)
    + end();
}

