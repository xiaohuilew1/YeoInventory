// Reports & analytics: the period analytics page and the "Get a report" builder with the A4 report paper.
// Markup, CSS and copy follow design/reports.html; every number comes from the API (real SQL over your data).
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { api, go, pageZoom, User } from './api';
import { call, rm, useModal, useToast, Count, Icon, P, AiBody, niceMax } from './ui';
import { fmtQty } from '../../shared/ingredients';
import type { ReportType, PeriodType } from '../../shared/codes';
import {
  MONTH_NAMES, todayIso, addDays, daysIn, fmtD, rangeLabel, weekOf, weekMonday, weeksInYear, weekLabel, rangeError,
} from '../../shared/reports';
import { repBiz, repInv, repExc, Ctx } from './reportPaper';

type Move = { name: string; unit: string; opening: number; received: number; used: number; wasted: number; closing: number };
type Analytics = {
  from: string; to: string; firstYear: number;
  tiles: { valuation: number; atRisk: number; wastage: number; openPo: number };
  bars: { n: string; v: number }[];
  trend: { labels: string[]; usage: number[]; waste: number[] };
  movement: Move[];
  insight: { usage: number; wastage: number; orders: number; topReason: string | null; atRisk: number };
};
type Period = 'daily' | 'weekly' | 'monthly' | 'yearly';
// a report to open: its type and period (the words the database stores) with its dates and what the paper calls it
type Report = { type: ReportType; period: PeriodType; from: string; to: string; label: string; suffix: string };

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

// 2 to 3 advisory sentences for the analytics card, from the period's real numbers
function pageInsight(i: Analytics['insight'], p: Period) {
  const when = PER_TEXT[p].when, s: string[] = [];
  s.push(i.orders
    ? `Ingredient usage ${when} came to ${rm(i.usage)} across ${i.orders} completed order${i.orders === 1 ? '' : 's'}.`
    : `No completed orders ${when} yet, so no stock was used by sales.`);
  s.push(i.wastage
    ? `Wastage was ${rm(i.wastage)}${i.usage ? ` (${(i.wastage / i.usage * 100).toFixed(1)}% of usage)` : ''}${i.topReason ? `, mostly ${i.topReason.toLowerCase()}` : ''}.`
    : 'No wastage was recorded.');
  s.push(i.atRisk
    ? `${i.atRisk} ingredient${i.atRisk === 1 ? ' is' : 's are'} low or out of stock · check the restock suggestions.`
    : 'Every ingredient is above its minimum level.');
  return s.join(' ');
}

export default function Reports({ me }: { me: User }) {
  const [period, setPeriod] = useState<Period>('weekly');
  const [a, setA] = useState<Analytics | null>(null);
  const modal = useModal<'report'>();
  const { toast, el: toastEl } = useToast(2800);
  const [report, setReport] = useState<Report | null>(null);
  const [paper, setPaper] = useState('');
  const [isOwner, setIsOwner] = useState(false);
  const [remark, setRemark] = useState('');
  const [reportId, setReportId] = useState(''); // the Report row the open report is saved as (R0001 …)

  // load the signed-in user, then the analytics for the chosen period
  useEffect(() => { send('GET', '/analytics?period=' + period).then(r => { if (r.ok) setA(r.data); }); }, [period]);

  // entrance animation once the page has its data
  const ready = !!(me && a);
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

  if (!a) return null;

  // open a report: the API generates it (saved as a Report row with its AI insight) and sends the numbers
  async function openReport(rep: Report, keepOpen = false) {
    const r = await send('GET', `/report?type=${encodeURIComponent(rep.type)}&period=${encodeURIComponent(rep.period)}&from=${rep.from}&to=${rep.to}`);
    if (!r.ok) return toast(r.data.error || 'Something went wrong. Try again.', 'err');
    const today = todayIso(), to = r.data.to as string; // a period still running ends today
    const ctx: Ctx = { per: rep.label, company: r.data.company, remark: r.data.remark, insight: r.data.insight ?? '', generatedOn: fmtD(to < today ? addDays(to, 1) : today, true) };
    setPaper('<div class="paper">' + (rep.type === 'Business Performance' ? repBiz(r.data.data, ctx) : rep.type === 'Inventory Health' ? repInv(r.data.data, ctx) : repExc(r.data.data, ctx)) + '</div>');
    setReport(rep);
    setReportId(r.data.reportId);
    setIsOwner(r.data.isOwner);
    if (!keepOpen) { setRemark(r.data.remark?.text ?? ''); modal.open('report'); }
  }

  // save the owner's remark, then show it on the report
  async function saveRemark() {
    if (!report) return;
    const text = remark.trim();
    if (!text) return toast('Write a remark first · it will be printed on the report', 'err');
    if (text.length > 500) return toast('Keep the remark to 500 characters or fewer', 'err');
    const r = await send('PUT', '/remark', { reportId, remark: text });
    if (!r.ok) return toast(r.data.error || 'Something went wrong. Try again.', 'err');
    await openReport(report, true);
    toast('Remark saved · it now appears on the report');
  }

  // "Open the wastage report" chip: this week's wastage exceptions
  function openThisWeek(type: ReportType) {
    const w = weekOf(todayIso()), from = weekMonday(w.year, w.week);
    openReport({ type, period: 'Weekly', from, to: addDays(from, 6), label: `${weekLabel(w.year, w.week)} ${w.year}`, suffix: `Week ${w.week} · ${w.year}` });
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
        <div className="tile glassP" style={{ '--d': '.1s' } as CSSProperties}><div className="l">At-risk items</div><div className="v red num">{a.tiles.atRisk}</div><div className="s">low, critical, or out of stock</div></div>
        <div className="tile glassP" style={{ '--d': '.16s' } as CSSProperties}><div className="l">Wastage this period</div><div className="v amber num"><Count key={period} to={a.tiles.wastage} ms={700} format={rm} /></div><div className="s">expired or spoiled stock</div></div>
        <div className="tile glassP" style={{ '--d': '.22s' } as CSSProperties}><div className="l">Open PO value</div><div className="v num">{rm(a.tiles.openPo)}</div><div className="s">confirmed, awaiting delivery</div></div>
      </div>

      <div className="grid">
        {/* AI insights (rule-based, from the numbers above) */}
        <section className="card ai" style={{ '--d': '.28s', padding: 1 } as CSSProperties}>
          <div className="inner">
            <div className="ahd"><h2>AI insights</h2><span className="gbadge">Generated from your data</span></div>
            <AiBody text={pageInsight(a.insight, period)} chips={[
              ['See restock suggestions', () => { go('/suppliers'); }],
              ['Open the wastage report', () => openThisWeek('Wastage Exceptions')],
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
              <thead><tr><th>Ingredient</th><th>Opening stock</th><th>Received</th><th>Used</th><th>Wasted</th><th>Closing stock</th></tr></thead>
              <tbody>
                {a.movement.map(g => (
                  <tr key={g.name}><td>{g.name}</td>
                    {[g.opening, g.received, g.used, g.wasted, g.closing].map((v, i) => <td key={i} className="num">{fmtQty(v)} {g.unit}</td>)}
                  </tr>
                ))}
                {!a.movement.length && <tr><td colSpan={6} style={{ fontWeight: 400, color: 'var(--ink3)' }}>No stock movements in this period.</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="notel">Figures from the stock movement log, aggregated for the selected period.</div>
        </section>

        {/* get a report */}
        <Builder firstYear={a.firstYear} open={openReport} />
      </div>

      {/* the report paper */}
      <div className={'overlay' + (modal.shown ? ' open' : '')} hidden={!modal.name} onClick={e => { if (e.target === e.currentTarget) modal.close(); }}>
        {modal.name === 'report' && report && (
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="repT" style={{ width: 'min(680px,100%)', maxHeight: 'calc(100svh - 56px)', overflow: 'auto', textAlign: 'left' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
              <div><h3 id="repT" style={{ margin: 0, fontFamily: 'var(--serif)', fontSize: 18, fontWeight: 700 }}>{report.type} report</h3>
                <div style={{ fontSize: 11, color: 'var(--ink3)', marginTop: 3 }}>As it will be downloaded or emailed</div></div>
              <button className="x2" aria-label="Close" onClick={modal.close} style={{ marginLeft: 'auto', width: 30, height: 30, flexShrink: 0, border: 'none', background: 'var(--chip)', borderRadius: 99, cursor: 'pointer', color: 'var(--ink2)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Icon d={P.x} size={13} w={1.6} />
              </button>
            </div>
            <div className="pdfbar" style={{ marginTop: 12 }}>
              <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 1.5h5.5L13 5v9.5H4zM9.5 1.5V5H13" style={{ fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinejoin: 'round' }} /></svg>
              <span className="num">{report.type} - {report.suffix.replace(/·/g, '-')}.pdf</span><span style={{ marginLeft: 'auto' }}>1 page · A4</span>
            </div>
            <div id="repPaper" dangerouslySetInnerHTML={{ __html: paper }} />
            {isOwner && <>
              <label className="flbl" htmlFor="repRemark" style={{ marginTop: 14 }}>Owner’s remark</label>
              <textarea className="fta" id="repRemark" rows={2} maxLength={500} placeholder="e.g. Reviewed · cut the milk order from next week and recheck in December."
                value={remark} onChange={e => setRemark(e.target.value)} />
            </>}
            <div className="dbtns" style={{ marginTop: 14 }}>
              {isOwner && <button className="btn btn-ghost" onClick={saveRemark}>Save remark</button>}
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

// ---------- "Get a report": type, period and the View report button ----------

function Builder({ firstYear, open }: { firstYear: number; open: (r: Report) => Promise<void> }) {
  const today = todayIso(), thisWeek = weekOf(today), thisYear = Number(today.slice(0, 4));
  const [type, setType] = useState<ReportType>('Business Performance');
  const [mode, setMode] = useState<'weekly' | 'monthly' | 'yearly' | 'custom'>('weekly');
  const [year, setYear] = useState(thisYear);
  const [week, setWeek] = useState(thisWeek.week);
  const [month, setMonth] = useState(Number(today.slice(5, 7)));
  const [from, setFrom] = useState(addDays(today, -7));
  const [to, setTo] = useState(today);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  // every year since the company joined; every week of the chosen year (this year: up to this week)
  const years = Array.from({ length: thisYear - Math.min(firstYear, thisYear) + 1 }, (_, i) => thisYear - i);
  const lastWeek = year < thisWeek.year ? weeksInYear(year) : thisWeek.week;
  const weeks = Array.from({ length: lastWeek }, (_, i) => lastWeek - i);
  const lastMonth = year < thisYear ? 12 : Number(today.slice(5, 7));
  const months = Array.from({ length: lastMonth }, (_, i) => lastMonth - i);

  // a new year: jump to its latest week and month
  function pickYear(y: number) {
    setYear(y);
    setWeek(y < thisWeek.year ? weeksInYear(y) : thisWeek.week);
    setMonth(y < thisYear ? 12 : Number(today.slice(5, 7)));
  }

  // the chosen period as dates, a label for the paper and a key for the remark
  function period(): Report | null {
    if (mode === 'weekly') {
      const f = weekMonday(year, week);
      return { type, period: 'Weekly', from: f, to: addDays(f, 6), label: `${weekLabel(year, week)} ${year}`, suffix: `Week ${week} · ${year}` };
    }
    if (mode === 'monthly') {
      const f = `${year}-${String(month).padStart(2, '0')}-01`, t = addDays(month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`, -1);
      return { type, period: 'Monthly', from: f, to: t, label: `${MONTH_NAMES[month - 1]} ${year}`, suffix: `${MONTH_NAMES[month - 1]} ${year}` };
    }
    if (mode === 'yearly') return { type, period: 'Yearly', from: `${year}-01-01`, to: `${year}-12-31`, label: `${year}, full year`, suffix: String(year) };
    const e = rangeError(from, to, todayIso());
    setErr(e);
    if (e) return null;
    return { type, period: 'Date Range', from, to, label: `${fmtD(from)} – ${fmtD(to)} (${daysIn(from, to)} days)`, suffix: `${fmtD(from)} – ${fmtD(to)}` };
  }

  async function viewReport() {
    const p = period();
    if (!p) return;
    setBusy(true);
    await open(p);
    setBusy(false);
  }

  const TYPES: [ReportType, string, string, string][] = [
    ['Business Performance', 'Business performance', 'Sales, gross margin and your best and weakest dishes', 'M2 13.5h12M3.8 13V8.4M8 13V3.6M12.2 13V6.4'],
    ['Inventory Health', 'Inventory health', 'Stock value, movement and whether the stockroom is under control', 'M13.5 5.3 8 2.5 2.5 5.3v5.4L8 13.5l5.5-2.8V5.3zM2.5 5.3 8 8.1l5.5-2.8M8 8.1v5.4'],
    ['Wastage Exceptions', 'Wastage exceptions', 'Every loss event, its reason, and the action recommended', 'M8 2.2 14.5 13H1.5zM8 6.6v3M8 11.8v.2'],
  ];

  return (
    <section className="card glassP repCard" style={{ '--d': '.52s' } as CSSProperties}>
      <h2>Get a report</h2>
      <div className="cs">Pick a report and a period. Reports are computed automatically at 12:00 AM (daily, weekly, monthly and yearly) and past periods are filed on each rollover.</div>
      <div className="rtypes">
        {TYPES.map(([key, name, sub, d]) => (
          <button key={key} type="button" className="rtype" aria-pressed={type === key} onClick={() => setType(key)}>
            <span className="ric"><svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d={d} style={{ fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' }} /></svg></span>
            <b>{name}</b>
            <span>{sub}</span>
          </button>
        ))}
      </div>
      <div className="pside">
        <div className="pseg" role="group" aria-label="Report period">
          {([['weekly', 'Weekly'], ['monthly', 'Monthly'], ['yearly', 'Yearly'], ['custom', 'Date range']] as const).map(([key, label]) => (
            <button key={key} type="button" aria-pressed={mode === key} onClick={() => { setMode(key); setErr(''); }}>{label}</button>
          ))}
        </div>
        <div className="genrows">
          {mode !== 'custom' && (
            <div className="gr"><label className="flbl" htmlFor="genYear">Year</label>
              <select className="fldx" id="genYear" value={year} onChange={e => pickYear(Number(e.target.value))}>{years.map(y => <option key={y} value={y}>{y}</option>)}</select></div>
          )}
          {mode === 'monthly' && (
            <div className="gr"><label className="flbl" htmlFor="genMonth">Month</label>
              <select className="fldx" id="genMonth" value={month} onChange={e => setMonth(Number(e.target.value))}>{months.map(m => <option key={m} value={m}>{MONTH_NAMES[m - 1]}</option>)}</select></div>
          )}
          {mode === 'weekly' && (
            <div className="gr"><label className="flbl" htmlFor="genWeek">Week</label>
              <select className="fldx" id="genWeek" value={week} onChange={e => setWeek(Number(e.target.value))}>{weeks.map(w => <option key={w} value={w}>{weekLabel(year, w)}</option>)}</select></div>
          )}
          {mode === 'custom' && <>
            <div className="gr"><label className="flbl" htmlFor="genFrom">From</label><input type="date" className="fdate" id="genFrom" value={from} max={today} onChange={e => setFrom(e.target.value)} /></div>
            <div className="gr"><label className="flbl" htmlFor="genTo">To</label><input type="date" className="fdate" id="genTo" value={to} max={today} onChange={e => setTo(e.target.value)} /></div>
          </>}
          <div className="gr gobtn">
            <button className="btn btn-dark" style={{ width: '100%', padding: '12px 24px' }} disabled={busy} onClick={viewReport}>
              {busy ? <><span className="spinner" aria-hidden="true" />Opening…</> : 'View report →'}
            </button>
          </div>
        </div>
        <div style={{ display: err ? 'block' : 'none', fontSize: 11, color: 'var(--red)', fontWeight: 600, margin: '8px 4px 0' }}>{err}</div>
      </div>
    </section>
  );
}
