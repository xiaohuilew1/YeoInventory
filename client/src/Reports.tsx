// Reports & analytics (business owner and administrators): the period analytics page, the saved reports and the
// A4 report paper. Weekly, monthly and yearly reports are filed by the system after each period ends; the business
// owner generates date range reports and adds remarks. Reports are never deleted.
// Markup, CSS and copy follow design/reports.html; every number comes from the API (real SQL over your data).
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { go, pageZoom, User } from './api';
import { call, rm, useModal, useToast, Count, Icon, P, AiBody, niceMax, typed } from './ui';
import { fmtQty, fmtChange } from '../../shared/ingredients';
import { REPORT_TYPE, PERIOD_TYPE, type ReportType, type PeriodType } from '../../shared/codes';
import { MONTH_NAMES, todayIso, addDays, daysIn, fmtD, rangeLabel, weekOf, weekLabel, rangeError } from '../../shared/reports';
import { repBiz, repInv, repExc, Ctx } from './reportPaper';
import { isRealDate, cleanText } from '../../shared/schemas';
import { DatePicker } from './DatePicker';

type Move = { name: string; unit: string; opening: number; received: number; used: number; wasted: number; adjusted: number; closing: number };
type Analytics = {
  from: string; to: string; firstYear: number;
  tiles: { valuation: number; atRisk: number; wastage: number; openPo: number };
  bars: { n: string; v: number }[];
  trend: { labels: string[]; usage: number[]; waste: number[] };
  movement: Move[];
  insight: { usage: number; wastage: number; orders: number; topReason: string | null; atRisk: number };
};
type Period = 'daily' | 'weekly' | 'monthly' | 'yearly';
// a saved report (Report row): R000001, its type, its period, its dates and when it was generated
type Row = { id: string; type: ReportType; period: PeriodType; start: string; end: string; generatedAt: string; hasRemark: boolean };
type Opened = { id: string; type: ReportType; label: string; paper: string; remark: string };

// call the reports API
const send = (method: string, path: string, body?: object) => call('/api/reports', method, path, body);

// money without cents for the big tiles: "RM 48,216"
const rm0 = (v: number) => 'RM ' + Math.round(v).toLocaleString('en-MY');

// the words for each period pill
const PER_TEXT: Record<Period, { sub: string; move: string; when: string }> = {
  daily: { sub: 'Today · RM per hour', move: 'Today, aggregated per ingredient', when: 'today' },
  weekly: { sub: 'This week · RM per day', move: 'This week, aggregated per ingredient', when: 'this week' },
  monthly: { sub: 'Last 6 weeks · RM per week', move: 'Last 6 weeks, aggregated per ingredient', when: 'over the last 6 weeks' },
  yearly: { sub: 'This year · RM per month', move: 'This year, aggregated per ingredient', when: 'this year' },
};

// the period label next to the pills: "Mon 30 Nov 2026", "30 Nov – 6 Dec 2026", "Oct – Dec 2026", "2026 to date"
function periodLabel(p: Period, a: Analytics) {
  if (p === 'daily') return new Date(a.from + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short' }) + ' ' + fmtD(a.from);
  if (p === 'weekly') return rangeLabel(a.from, a.to);
  if (p === 'monthly') {
    const [fm, tm] = [Number(a.from.slice(5, 7)), Number(a.to.slice(5, 7))];
    return (fm === tm ? '' : MONTH_NAMES[fm - 1].slice(0, 3) + ' – ') + MONTH_NAMES[tm - 1].slice(0, 3) + ' ' + a.to.slice(0, 4);
  }
  return a.from.slice(0, 4) + ' to date';
}

// what a report's period is called: "Week 48 · 23 – 29 Nov 2026", "November 2026", "2025, full year", "1 Nov 2026 to 30 Nov 2026 (30 days)"
function reportLabel(r: { period: PeriodType; start: string; end: string }) {
  const y = Number(r.start.slice(0, 4));
  if (r.period === 'Weekly') { const w = weekOf(r.start); return `${weekLabel(w.year, w.week)} ${w.year}`; }
  if (r.period === 'Monthly') return `${MONTH_NAMES[Number(r.start.slice(5, 7)) - 1]} ${y}`;
  if (r.period === 'Yearly') return `${y}, full year`;
  return `${fmtD(r.start)} to ${fmtD(r.end)} (${daysIn(r.start, r.end)} days)`;
}

// 2 to 3 advisory sentences for the analytics card, from the period's real numbers
function pageInsight(i: Analytics['insight'], p: Period) {
  const when = PER_TEXT[p].when, s: string[] = [];
  s.push(i.orders
    ? `Ingredient usage ${when} came to ${rm(i.usage)} across ${i.orders} order${i.orders === 1 ? '' : 's'}.`
    : `No orders ${when} yet, so no stock was used by sales.`);
  s.push(i.wastage
    ? `Wastage was ${rm(i.wastage)}${i.usage ? ` (${(i.wastage / i.usage * 100).toFixed(1)}% of usage)` : ''}${i.topReason ? `, mostly ${i.topReason.toLowerCase()}` : ''}.`
    : 'No wastage was recorded.');
  s.push(i.atRisk
    ? `${i.atRisk} ingredient${i.atRisk === 1 ? ' is' : 's are'} low or out of stock · check the purchase orders.`
    : 'Every ingredient is above its minimum level.');
  return s.join(' ');
}

export default function Reports({ me }: { me: User }) {
  const [period, setPeriod] = useState<Period>('weekly');
  const [a, setA] = useState<Analytics | null>(null);
  const [list, setList] = useState<Row[] | null>(null);
  const modal = useModal<'report'>();
  const { toast, el: toastEl } = useToast(2800);
  const [open, setOpen] = useState<Opened | null>(null);
  const [remark, setRemark] = useState('');
  const [remarkErr, setRemarkErr] = useState('');   // shown under the remark box
  const isOwner = me.kind === 'BO';

  // the analytics for the chosen period, and the saved reports
  useEffect(() => { send('GET', '/analytics?period=' + period).then(r => { if (r.ok) setA(r.data); }); }, [period]);
  async function loadList() {
    const r = await send('GET', '/list');
    if (r.ok) setList(r.data.reports);
  }
  useEffect(() => { loadList(); }, []);

  // entrance animation once the page has its data
  const ready = !!(a && list);
  useEffect(() => {
    if (!ready) return;
    document.documentElement.classList.add('anim');
    const t = setTimeout(() => document.documentElement.classList.remove('anim'), 2200);
    return () => clearTimeout(t);
  }, [ready]);

  // Escape closes the report
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && modal.name) modal.close(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  if (!a || !list) return null;

  // open a saved report: its figures, letterhead, insight and remark, drawn as the A4 paper
  async function openReport(id: string, keepOpen = false) {
    const r = await send('GET', '/' + id);
    if (!r.ok) return toast(r.data.error || 'Something went wrong. Try again.', 'err');
    const rep = r.data.report as { id: string; type: ReportType; period: PeriodType; from: string; to: string; generated: string };
    const label = reportLabel({ period: rep.period, start: rep.from, end: rep.to });
    const ctx: Ctx = { per: label, company: r.data.company, remark: r.data.remark, insight: r.data.insight ?? '', generatedOn: fmtD(rep.generated.slice(0, 10), true) };
    const body = rep.type === 'Business Performance' ? repBiz(r.data.data, ctx) : rep.type === 'Inventory Health' ? repInv(r.data.data, ctx) : repExc(r.data.data, ctx);
    setOpen({ id: rep.id, type: rep.type, label, paper: '<div class="paper">' + body + '</div>', remark: r.data.remark?.text ?? '' });
    if (!keepOpen) { setRemark(r.data.remark?.text ?? ''); setRemarkErr(''); modal.open('report'); }
  }

  // the business owner saves a remark (up to 500 characters), then it shows on the report. Spaces are trimmed and
  // at most one is kept between words; an error shows under the remark box
  async function saveRemark() {
    if (!open) return;
    const text = cleanText(remark);
    setRemark(text);
    if (!text) return setRemarkErr('Write a remark first · it will be printed on the report');
    if (text.length > 500) return setRemarkErr('Keep the remark to 500 characters or fewer');
    const r = await send('PUT', `/${open.id}/remark`, { remark: text });
    if (!r.ok) return setRemarkErr(r.data.error || 'Something went wrong. Try again.');
    await openReport(open.id, true);
    await loadList();
    toast(r.data.message);
  }

  // "Open the wastage report" chip: the latest saved wastage report
  function openLatest(type: ReportType) {
    const latest = list!.find(x => x.type === type);
    if (latest) openReport(latest.id);
    else toast(`No ${type.toLowerCase()} report yet · the system files one after each week with data ends`, 'nt');
  }

  const bmax = Math.max(1, ...a.bars.map(b => b.v)) * 1.08;
  const bars = a.bars.length > 4 ? [...a.bars.slice(0, 3), { n: 'Others', v: a.bars.slice(3).reduce((s, b) => s + b.v, 0) }] : a.bars;

  return (
    <>

      {/* page header with the period pills */}
      <div className="phead">
        <div>
          <div className="crumb">{me.companyName} · <b>Reports</b></div>
          <h1>Reports &amp; analytics</h1>
          <p className="sub">Summarize stock value, usage, wastage, and purchasing, with plain-language insights from your own data.</p>
        </div>
        <div className="cta">
          <div className="perpills" role="group" aria-label="Period">
            {(['daily', 'weekly', 'monthly', 'yearly'] as Period[]).map(p => (
              <button key={p} aria-pressed={period === p} onClick={() => setPeriod(p)}>{p.charAt(0).toUpperCase() + p.slice(1)}</button>
            ))}
          </div>
          <span className="range num">{periodLabel(period, a)}</span>
        </div>
      </div>

      {/* tiles */}
      <div className="tiles">
        <div className="tile glassP" style={{ '--d': '.04s' } as CSSProperties}><div className="l">Inventory valuation</div><div className="v num"><Count to={a.tiles.valuation} ms={1400} format={rm0} /></div><div className="s">current stock × unit cost</div></div>
        <div className="tile glassP" style={{ '--d': '.1s' } as CSSProperties}><div className="l">At-risk items</div><div className="v red num">{a.tiles.atRisk}</div><div className="s">at or below their minimum level</div></div>
        <div className="tile glassP" style={{ '--d': '.16s' } as CSSProperties}><div className="l">Wastage this period</div><div className="v amber num"><Count key={period} to={a.tiles.wastage} ms={700} format={rm} /></div><div className="s">stock removed as wastage</div></div>
        <div className="tile glassP" style={{ '--d': '.22s' } as CSSProperties}><div className="l">Open PO value</div><div className="v num">{rm(a.tiles.openPo)}</div><div className="s">approved, awaiting delivery</div></div>
      </div>

      <div className="grid">
        {/* AI insights (from the numbers above) */}
        <section className="card ai" style={{ '--d': '.28s', padding: 1 } as CSSProperties}>
          <div className="inner">
            <div className="ahd"><h2>AI insights</h2><span className="gbadge">Generated from your data</span></div>
            <AiBody text={pageInsight(a.insight, period)} chips={[
              ['See purchase orders', () => { go('/suppliers'); }],
              ['Open the wastage report', () => openLatest('Wastage Exceptions')],
              ['Check ingredient stock', () => { go('/ingredients'); }],
            ]} />
            <div className="foot">Advisory only · all stock decisions remain with staff.</div>
          </div>
        </section>

        {/* inventory value by category */}
        <section className="card glassP barsCard" style={{ '--d': '.34s' } as CSSProperties}>
          <h2>Inventory value by category</h2>
          <div className="cs">Current stock at unit cost</div>
          <Bars key={period} bars={bars} max={bmax} />
        </section>

        {/* usage vs wastage */}
        <section className="card glassP trendCard" style={{ '--d': '.4s' } as CSSProperties}>
          <h2>Usage vs wastage</h2>
          <div className="cs">{PER_TEXT[period].sub}</div>
          <Trend trend={a.trend} />
          <div className="ckey"><span><i></i>Usage</span><span className="w"><i></i>Wastage</span></div>
        </section>

        {/* stock movement summary */}
        <section className="card glassP moveCard" style={{ '--d': '.46s' } as CSSProperties}>
          <h2>Stock movement summary</h2>
          <div className="cs">{PER_TEXT[period].move}</div>
          <div className="tblwrap">
            <table aria-label="Stock movement summary">
              <thead><tr><th>Ingredient</th><th>Opening stock</th><th>Received</th><th>Used</th><th>Wasted</th><th>Count correction</th><th>Closing stock</th></tr></thead>
              <tbody>
                {a.movement.map(g => (
                  <tr key={g.name}><td>{g.name}</td>
                    {[g.opening, g.received, g.used, g.wasted].map((v, i) => <td key={i} className="num">{fmtQty(v)} {g.unit}</td>)}
                    <td className="num">{fmtChange(g.adjusted)} {g.unit}</td>
                    <td className="num">{fmtQty(g.closing)} {g.unit}</td>
                  </tr>
                ))}
                {!a.movement.length && <tr><td colSpan={7} style={{ fontWeight: 400, color: 'var(--ink3)' }}>No stock movements in this period.</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="notel">Figures from the stock movement log, aggregated for the selected period · opening + received − used − wasted ± count correction = closing. A count correction is what a stock count found (+) or found missing (−).</div>
        </section>

        {/* saved reports, and a date range report for the business owner */}
        <ReportList list={list} isOwner={isOwner} open={id => openReport(id)} created={async id => { await loadList(); await openReport(id); }} />
      </div>

      {/* the report paper */}
      <div className={'overlay' + (modal.shown ? ' open' : '')} hidden={!modal.name} onClick={e => { if (e.target === e.currentTarget) modal.close(); }}>
        {modal.name === 'report' && open && (
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="repT" style={{ width: 'min(680px,100%)', maxHeight: 'calc(100svh - 56px)', overflow: 'auto', textAlign: 'left' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
              <div><h3 id="repT" style={{ margin: 0, fontFamily: 'var(--serif)', fontSize: 18, fontWeight: 700 }}>{open.type} report</h3>
                <div style={{ fontSize: 11, color: 'var(--ink3)', marginTop: 3 }}>{open.id} · {open.label}</div></div>
              <button className="x2" aria-label="Close" onClick={modal.close} style={{ marginLeft: 'auto', width: 30, height: 30, flexShrink: 0, border: 'none', background: 'var(--chip)', borderRadius: 99, cursor: 'pointer', color: 'var(--ink2)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Icon d={P.x} size={13} w={1.6} />
              </button>
            </div>
            <div className="pdfbar" style={{ marginTop: 12 }}>
              <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 1.5h5.5L13 5v9.5H4zM9.5 1.5V5H13" style={{ fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinejoin: 'round' }} /></svg>
              <span className="num">{open.type} {open.id}.pdf</span><span style={{ marginLeft: 'auto' }}>A4</span>
            </div>
            <div id="repPaper" dangerouslySetInnerHTML={{ __html: open.paper }} />
            {isOwner && <>
              <label className="flbl" htmlFor="repRemark" style={{ marginTop: 14 }}>Owner’s remark <span style={{ fontWeight: 400, color: 'var(--ink3)' }}>· {remark.length} / 500</span></label>
              <textarea className="fta" id="repRemark" rows={2} maxLength={500} placeholder="e.g. Reviewed · cut the milk order from next week and recheck in December."
                style={remarkErr ? { borderColor: 'var(--red)' } : undefined} aria-invalid={!!remarkErr}
                value={remark} onChange={e => { setRemark(typed(e.target)); setRemarkErr(''); }} onBlur={() => setRemark(cleanText(remark))} />
              <div style={{ display: remarkErr ? 'block' : 'none', fontSize: 11, color: 'var(--red)', fontWeight: 600, margin: '6px 4px 0' }}>{remarkErr}</div>
            </>}
            <div className="dbtns" style={{ marginTop: 14 }}>
              {isOwner && <button className="btn btn-ghost" disabled={remark.trim() === open.remark} onClick={saveRemark}>Save remark</button>}
              <button className="btn btn-ghost" onClick={() => window.print()}>Download PDF</button>
              <button className="btn btn-dark" onClick={modal.close}>Close</button>
            </div>
          </div>
        )}
      </div>

      {toastEl}
    </>
  );
}

// ---------- bars that grow in (inventory value by category) ----------

function Bars({ bars, max }: { bars: { n: string; v: number }[]; max: number }) {
  const [grown, setGrown] = useState(false);
  useEffect(() => { const t = setTimeout(() => setGrown(true), 80); return () => clearTimeout(t); }, []);
  if (!bars.length) return <div className="bars" style={{ alignItems: 'center', justifyContent: 'center', fontSize: 13, color: 'var(--ink3)' }}>No stock yet</div>;
  return (
    <div className="bars" role="img" aria-label={'Bar chart: ' + bars.map(b => `${b.n} ${rm0(b.v)}`).join('; ')}>
      {bars.map((b, i) => (
        <div className="barcol" key={b.n}>
          <span className="barv num">{rm0(b.v)}</span>
          <div className={'bar b' + (i + 1)} style={{ height: grown ? Math.round(b.v / max * 100) + '%' : 0 }}></div>
          <span className="barl">{b.n}</span>
        </div>
      ))}
    </div>
  );
}

// ---------- usage vs wastage line chart with hover tooltip (ported from the mock's buildChart) ----------

const W = 640, H = 190, PADT = 10, PADB = 18, PADL = 42;

function Trend({ trend }: { trend: Analytics['trend'] }) {
  const [hover, setHover] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const lineU = useRef<SVGPolylineElement>(null), lineW = useRef<SVGPolylineElement>(null);
  const n = trend.labels.length, max = niceMax(Math.max(...trend.usage, ...trend.waste));
  const px = (i: number) => PADL + i * ((W - PADL - 6) / Math.max(1, n - 1));
  const py = (v: number) => H - PADB - (v / max) * (H - PADT - PADB);

  // the lines draw themselves in whenever the data changes
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    [lineU.current, lineW.current].forEach((l, k) => {
      if (!l) return;
      l.style.transition = 'none';
      l.style.strokeDasharray = '1400'; l.style.strokeDashoffset = '1400';
      void l.getBoundingClientRect();
      l.style.transition = 'stroke-dashoffset 1.2s cubic-bezier(.32,.72,0,1) ' + (k * 0.25) + 's';
      l.style.strokeDashoffset = '0';
      setTimeout(() => { l.style.strokeDasharray = 'none'; }, 1600 + k * 250);
    });
  }, [trend]);

  // which bucket the mouse is over
  function onMove(e: React.MouseEvent) {
    const r = svgRef.current!.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width * W;
    setHover(Math.max(0, Math.min(n - 1, Math.round((x - PADL) / ((W - PADL - 6) / Math.max(1, n - 1))))));
  }
  // the chart's size inside the page (the screen size shrinks with the page on a small window)
  const box = svgRef.current?.getBoundingClientRect(), z = pageZoom();
  const r = box && { width: box.width / z, height: box.height / z };
  const tipLeft = hover === null || !r ? 0 : Math.max(70, Math.min(r.width - 70, px(hover) / W * r.width));
  const tipTop = hover === null || !r ? 0 : Math.max(0, py(trend.usage[hover]) / H * r.height - 72);

  return (
    <div className="chartBox" onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
      <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Usage versus wastage trend chart">
        <g>{[0, max / 2, max].map(v => <line key={v} x1={PADL} y1={py(v)} x2={W} y2={py(v)} style={{ stroke: 'var(--hair)' }} />)}</g>
        <g>{[0, max / 2, max].map(v => <text key={v} className="yl" x={PADL - 6} y={py(v) + 3} textAnchor="end">RM {v.toLocaleString()}</text>)}</g>
        <polyline ref={lineW} points={trend.waste.map((v, i) => px(i) + ',' + py(v)).join(' ')} style={{ fill: 'none', stroke: 'var(--amber)', strokeWidth: 1.8, vectorEffect: 'non-scaling-stroke', strokeLinejoin: 'round' }} />
        <polyline ref={lineU} points={trend.usage.map((v, i) => px(i) + ',' + py(v)).join(' ')} style={{ fill: 'none', stroke: 'var(--ink)', strokeWidth: 2, vectorEffect: 'non-scaling-stroke', strokeLinejoin: 'round' }} />
        <line x1={hover === null ? 0 : px(hover)} y1="0" x2={hover === null ? 0 : px(hover)} y2="190" style={{ stroke: 'var(--ink3)', strokeWidth: 1, opacity: hover === null ? 0 : 0.35 }} />
        <circle r="3.5" cx={hover === null ? 0 : px(hover)} cy={hover === null ? 0 : py(trend.usage[hover])} style={{ fill: 'var(--ink)', opacity: hover === null ? 0 : 1 }} />
        <g>{trend.labels.map((lb, i) => (n > 8 && i % 2 ? null :
          <text key={i} className="xl" x={px(i)} y={H - 4} textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}>{lb}</text>))}</g>
      </svg>
      <div className={'tip' + (hover !== null ? ' on' : '')} style={{ left: tipLeft, top: tipTop }}>
        <div className="d">{hover !== null && trend.labels[hover]}</div>
        <div className="l"><i></i><span>Usage · {hover !== null && rm(trend.usage[hover])}</span></div>
        <div className="l w"><i></i><span>Wastage · {hover !== null && rm(trend.waste[hover])}</span></div>
      </div>
    </div>
  );
}

// ---------- saved reports: the list with its filters, and a date range report (business owner) ----------

const TYPES: [ReportType, string, string, string][] = [
  ['Business Performance', 'Business performance', 'Orders, quantity sold per dish, category share and total sales', 'M2 13.5h12M3.8 13V8.4M8 13V3.6M12.2 13V6.4'],
  ['Inventory Health', 'Inventory health', 'Opening, in, out and closing stock per ingredient, and what orders used', 'M13.5 5.3 8 2.5 2.5 5.3v5.4L8 13.5l5.5-2.8V5.3zM2.5 5.3 8 8.1l5.5-2.8M8 8.1v5.4'],
  ['Wastage Exceptions', 'Wastage exceptions', 'Wasted quantity per ingredient, by reason', 'M8 2.2 14.5 13H1.5zM8 6.6v3M8 11.8v.2'],
];

function ReportList({ list, isOwner, open, created }: { list: Row[]; isOwner: boolean; open: (id: string) => void; created: (id: string) => Promise<void> }) {
  const today = todayIso();
  const [filter, setFilter] = useState({ type: 'all', period: 'all', from: '', to: '' });
  const [type, setType] = useState<ReportType>('Business Performance');
  const [from, setFrom] = useState(addDays(today, -6));
  const [to, setTo] = useState(today);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  // the reports that pass the type, period and generated-date filters
  const rows = list.filter(r => (filter.type === 'all' || r.type === filter.type) && (filter.period === 'all' || r.period === filter.period)
    && (!filter.from || r.generatedAt.slice(0, 10) >= filter.from) && (!filter.to || r.generatedAt.slice(0, 10) <= filter.to));

  // generate a date range report: both dates, in order, not after today, at most 366 days
  async function generate() {
    const e = rangeError(from, to, today);
    if (e) return setErrors({ gTo: e });
    setErrors({});
    setBusy(true);
    const r = await send('POST', '', { type, from, to });
    setBusy(false);
    if (!r.ok) return setErrors(r.data.errors ?? { gAll: r.data.error || 'Something went wrong. Try again.' });
    await created(r.data.id);
  }
  const err = errors.gType || errors.gFrom || errors.gTo || errors.gAll;

  return (
    <section className="card glassP repCard" style={{ '--d': '.52s' } as CSSProperties}>
      <h2>Reports</h2>
      <div className="cs">Weekly, monthly and yearly reports are filed by the system at 12:00 AM after each period ends, for every period with data. Reports are kept for good · they are never deleted.</div>

      {isOwner && <>
        <div className="sechd2" style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink2)', margin: '16px 0 8px' }}>Generate a date range report</div>
        <div className="rtypes">
          {TYPES.map(([key, name, sub, d]) => (
            <button key={key} type="button" className="rtype" aria-pressed={type === key} onClick={() => { setType(key); setErrors({}); }}>
              <span className="ric"><svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d={d} style={{ fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' }} /></svg></span>
              <b>{name}</b>
              <span>{sub}</span>
            </button>
          ))}
        </div>
        <div className="genrows">
          <div className="gr"><label className="flbl" htmlFor="genFrom">Start date</label><DatePicker id="genFrom" className="fdate" value={from} max={isRealDate(to) && to < today ? to : today} onChange={v => { setFrom(v); setErrors({}); }} /></div>
          <div className="gr"><label className="flbl" htmlFor="genTo">End date</label><DatePicker id="genTo" className="fdate" value={to} min={isRealDate(from) ? from : undefined} max={today} onChange={v => { setTo(v); setErrors({}); }} /></div>
          <div className="gr gobtn">
            <button className="btn btn-dark" style={{ width: '100%', padding: '12px 24px' }} disabled={busy} onClick={generate}>
              {busy ? <><span className="spinner" aria-hidden="true" />Generating…</> : 'Generate report →'}
            </button>
          </div>
        </div>
        <div style={{ display: err ? 'block' : 'none', fontSize: 11, color: 'var(--red)', fontWeight: 600, margin: '8px 4px 0' }}>{err}</div>
      </>}

      <div className="sechd2" style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink2)', margin: '20px 0 8px' }}>Saved reports</div>
      <div className="genrows" style={{ gridTemplateColumns: 'repeat(4,minmax(0,1fr))', marginTop: 0 }}>
        <div className="gr"><label className="flbl" htmlFor="fType">Report type</label>
          <select className="fldx" id="fType" value={filter.type} onChange={e => setFilter({ ...filter, type: e.target.value })}>
            <option value="all">All types</option>{REPORT_TYPE.map(t => <option key={t}>{t}</option>)}
          </select></div>
        <div className="gr"><label className="flbl" htmlFor="fPeriod">Period</label>
          <select className="fldx" id="fPeriod" value={filter.period} onChange={e => setFilter({ ...filter, period: e.target.value })}>
            <option value="all">All periods</option>{PERIOD_TYPE.map(t => <option key={t}>{t}</option>)}
          </select></div>
        <div className="gr"><label className="flbl" htmlFor="fFrom">Generated from</label><DatePicker id="fFrom" className="fdate" ownError clearable block value={filter.from} max={filter.to && filter.to < today ? filter.to : today} onChange={v => setFilter({ ...filter, from: v })} /></div>
        <div className="gr"><label className="flbl" htmlFor="fTo">Generated to</label><DatePicker id="fTo" className="fdate" ownError clearable block value={filter.to} min={filter.from || undefined} max={today} onChange={v => setFilter({ ...filter, to: v })} /></div>
      </div>
      <div className="tblwrap" style={{ marginTop: 12 }}>
        <table aria-label="Saved reports">
          <thead><tr><th>Report</th><th>Type</th><th>Period</th><th>Covers</th><th>Generated</th><th style={{ textAlign: 'right' }}>Open</th></tr></thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.id}>
                <td className="num" style={{ fontWeight: 600 }}>{r.id}{r.hasRemark && <span style={{ marginLeft: 8, fontSize: 11, color: 'var(--ink3)', fontWeight: 400 }}>· remark</span>}</td>
                <td>{r.type}</td>
                <td>{r.period}</td>
                <td>{reportLabel(r)}</td>
                <td className="num">{fmtD(r.generatedAt.slice(0, 10))} · {r.generatedAt.slice(11, 16)}</td>
                <td style={{ textAlign: 'right' }}><button className="btn btn-ghost" style={{ padding: '7px 14px', fontSize: 13 }} onClick={() => open(r.id)}>View report</button></td>
              </tr>
            ))}
            {!rows.length && (
              <tr><td colSpan={6} style={{ fontWeight: 400, color: 'var(--ink3)', whiteSpace: 'normal' }}>
                {list.length ? 'No reports found · try other filters.' : 'No reports yet · the first weekly reports are filed after a week with orders or stock movements ends.'}
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
