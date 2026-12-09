// Dashboard: the page each role lands on after signing in. Markup, CSS and copy follow design/dashboard.html;
// every tile, chart and list comes from live queries in server/dashboard.ts.
//   · business owner and administrator: stock value, attention, purchase orders, deliveries, usage, activity, AI insights
//     (the owner is pointed at orders awaiting their approval, an administrator at drafts to submit)
//   · general staff: orders to complete, what is running out or expiring, dishes that can't be made
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { go, pageZoom, User } from './api';
import { call, rm, firstName, Count, Icon, P, AiBody, niceMax } from './ui';
import { fmtQty } from '../../shared/ingredients';
import { label, AUDIT_LABEL, type AuditAction } from '../../shared/codes';
import { MONS } from '../../shared/reports';

type Series = { labels: string[]; act: number[]; fc: number[] };
type Data = {
  role: 'BO' | 'AD' | 'GS'; attention: number; unavailable: number;
  orders: { today: number; processing: number; list: { id: string; no: string; at: string; total: number; items: number }[] };
  // the business owner and administrators only
  stockValue?: number;
  health: { healthy: number; low: number; critical: number; out: number; total: number };
  runningOut: { name: string; unit: string; qty: number; min: number; level: 'out' | 'low'; daily: number }[];
  expiring: { name: string; unit: string; qty: number; expires: string; days: number }[];
  pos?: { draft: number; awaiting: number; confirmed: number; rejected: number };
  deliveries?: { no: string; supplier: string; items: string; expected: string; late: boolean }[];
  chart?: { weekly: Series; monthly: Series };
  activity?: { id: string; table: string; action: AuditAction; detail: string; who: string; at: string }[];
  insight?: { ordersToday: number; completedToday: number; salesToday: number; wastageWeek: number; topReason: string | null };
};

// ---------- small helpers ----------

// "1 draft", "2 drafts"
const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;

// "Good morning" / "Good afternoon" / "Good evening" by the clock
const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; };

// "24 Nov" for a YYYY-MM-DD date
const short = (iso: string) => `${Number(iso.slice(8, 10))} ${MONS[Number(iso.slice(5, 7)) - 1]}`;

// today as YYYY-MM-DD in local time
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

// how long ago a saved time was: "Just now", "12 min ago", "3 h ago", "Yesterday", "24 Nov"
function ago(at: string) {
  const mins = Math.floor((Date.now() - new Date(at.replace(' ', 'T')).getTime()) / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins} min ago`;
  if (mins < 24 * 60 && at.slice(0, 10) === todayIso()) return `${Math.floor(mins / 60)} h ago`;
  if (mins < 48 * 60) return 'Yesterday';
  return short(at);
}

// "expires today", "expires in 3 days", "expired 2 days ago"
function expiresText(days: number) {
  if (days < 0) return `expired ${plural(-days, 'day')} ago`;
  if (days === 0) return 'expires today';
  if (days === 1) return 'expires tomorrow';
  return `expires in ${days} days`;
}

// "less than 1 day" / "about 3 days" left at the last 14 days' pace
function paceText(qty: number, min: number, unit: string, daily: number) {
  if (daily <= 0) return `minimum ${fmtQty(min)} ${unit}`;
  const days = qty / daily;
  return days < 1 ? 'less than 1 day' : `about ${plural(Math.round(days), 'day')}`;
}

// which module each audited table belongs to, for the activity feed
const MODULES: Record<string, string> = {
  Ingredient: 'Ingredients', Batch: 'Ingredients', Stock_Movement: 'Ingredients', Menu_Item: 'Menu', Recipe_Line: 'Menu',
  Orders: 'Orders', Order_Item: 'Orders', Supplier: 'Suppliers', Purchase_Order: 'Suppliers', Purchase_Order_Line: 'Suppliers',
  Report: 'Reports', Business_Owner: 'Account', Administrator: 'Staff', General_Staff: 'Staff', Category: 'Lists',
};
// Audit_Log.Action Create / Update / Delete, shown with its label from codes.ts
const ACT_ICON: Record<string, string> = { Create: P.plus, Update: P.pencil, Delete: P.trash };

// 2 to 3 advisory sentences from the live numbers
function insight(d: Data) {
  const i = d.insight!, s: string[] = [];
  s.push(i.ordersToday
    ? `${plural(i.ordersToday, 'order')} came in today for ${rm(i.salesToday)} in sales${d.orders.processing ? `, ${d.orders.processing} still to complete` : ''}.`
    : 'No orders have come in yet today.');
  const first = d.runningOut[0];
  if (first) s.push(`${first.name} needs restocking first (${fmtQty(first.qty)} ${first.unit} left)${d.runningOut.length > 1 ? `, with ${plural(d.runningOut.length - 1, 'more ingredient')} below minimum` : ''}.`);
  else if (d.expiring[0]) s.push(`Use ${d.expiring[0].name} first · a batch ${expiresText(d.expiring[0].days)}.`);
  else s.push('Every ingredient is above its minimum level.');
  if (i.wastageWeek) s.push(`Wastage this week is ${rm(i.wastageWeek)}${i.topReason ? `, mostly ${i.topReason}` : ''}.`);
  else if (d.pos?.awaiting) s.push(`${plural(d.pos.awaiting, 'purchase order is', 'purchase orders are')} waiting for approval.`);
  return s.join(' ');
}

export default function Dashboard({ me }: { me: User }) {
  const [d, setD] = useState<Data | null>(null);
  const [tab, setTab] = useState<'run' | 'exp'>('run');

  // load the signed-in user and the dashboard numbers
  useEffect(() => {
    call('/api/dashboard', 'GET', '').then(r => { if (r.ok) setD(r.data); });
  }, []);

  // entrance animation once the page has its data
  const ready = !!(me && d);
  useEffect(() => {
    if (!ready) return;
    document.documentElement.classList.add('anim');
    const t = setTimeout(() => document.documentElement.classList.remove('anim'), 2200);
    return () => clearTimeout(t);
  }, [ready]);

  if (!d) return null;
  const healthyPct = d.health.total ? Math.round(d.health.healthy / d.health.total * 100) : 0;
  if (d.role === 'GS') return <StaffDashboard d={d} me={me} healthyPct={healthyPct} tab={tab} setTab={setTab} />;
  const pos = d.pos!, deliveries = d.deliveries!;
  const openPos = pos.draft + pos.awaiting + pos.confirmed + pos.rejected;
  // the business owner is pointed at what waits for their approval, an administrator at drafts and rejections to fix
  const poSub = d.role === 'BO'
    ? [pos.awaiting ? `${pos.awaiting} awaiting your approval` : 'none awaiting approval', `${pos.confirmed} arriving soon`].join(', ')
    : [plural(pos.draft, 'draft'), pos.rejected ? `${pos.rejected} rejected to fix` : '', `${pos.confirmed} arriving soon`].filter(Boolean).join(', ');
  const poButton: [string, string] = d.role === 'BO' && pos.awaiting
    ? [`Review ${plural(pos.awaiting, 'purchase order')} awaiting approval`, '/suppliers?tab=po']
    : pos.draft || pos.rejected ? ['View purchase order drafts', '/suppliers?tab=po'] : ['View restock suggestions', '/suppliers'];
  const today = todayIso();
  const due = deliveries.filter(x => x.expected <= today);

  return (
    <>

      {/* page header */}
      <div className="phead">
        <div>
          <div className="crumb">{me.companyName} · Dashboard</div>
          <h1>{greeting()}, {firstName(me.name)}</h1>
        </div>
      </div>

      {/* KPI banner (stays on screen) */}
      <div className="grid kpis">
        <section className="card glassP kpi" style={{ '--d': '.05s' } as CSSProperties}>
          <div className="kic" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M1.8 4.5h12.4v7H1.8zM8 9.6a1.6 1.6 0 100-3.2 1.6 1.6 0 000 3.2zM4 8h.01M12 8h.01" style={stroke13} /></svg></div>
          <div className="kv num"><span className="rm">RM</span><Count to={d.stockValue ?? 0} ms={1500} format={v => v.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} /></div>
          <div className="kl">Stock value</div>
          <div className="ks">what your ingredients are worth now</div>
        </section>
        <section className="card glassP kpi" style={{ '--d': '.1s' } as CSSProperties}>
          <div className="kic red" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.4 1.8 13h12.4zM8 6.6v3.2M8 11.6v.2" style={stroke13} /></svg></div>
          <div className="kv num red"><Count to={d.attention} ms={1100} /></div>
          <div className="kl">Needs attention</div>
          <div className="ks">running out or expiring soon</div>
        </section>
        <section className="card glassP kpi" style={{ '--d': '.15s' } as CSSProperties}>
          <div className="kic" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d={TRUCK} style={stroke13} /></svg></div>
          <div className="kv num"><Count to={openPos} ms={1100} /></div>
          <div className="kl">Purchase orders</div>
          <div className="ks">{poSub}</div>
        </section>
        <section className="card glassP kpi" style={{ '--d': '.2s' } as CSSProperties}>
          <div className="kic" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 14A6 6 0 108 2a6 6 0 000 12zM5.4 8.2 7.2 10l3.4-4" style={stroke13} /></svg></div>
          <div className="kv num"><Count to={healthyPct} ms={1300} />%</div>
          <div className="kl">Healthy stock</div>
          <div className="ks">of {plural(d.health.total, 'ingredient')}</div>
          <HealthyBar pct={healthyPct} />
        </section>
      </div>

      {/* the cards below the KPIs: this part scrolls inside the window */}
      <div className="grid">
        {/* needs attention: running out / expiring */}
        <section className="card glassP attn" style={{ '--d': '.26s' } as CSSProperties}>
          <div className="head">
            <div className="tt"><div className="ct">Needs attention</div><div className="cs">{tab === 'run' ? 'Most urgent first' : 'Soonest expiry first'}</div></div>
            <div className="tabs" role="tablist" aria-label="Attention type">
              <button role="tab" aria-selected={tab === 'run'} onClick={() => setTab('run')}>Running out</button>
              <button role="tab" aria-selected={tab === 'exp'} onClick={() => setTab('exp')}>Expiring</button>
            </div>
          </div>
          <div className="rows" key={tab}>
            {tab === 'run' && d.runningOut.slice(0, 6).map(g => (
              <div className="arow2" key={g.name}>
                <span className={'spill ' + g.level}><Pill out={g.level === 'out'} />{g.level === 'out' ? 'Out' : 'Low'}</span>
                <div className="mid"><div className="nm">{g.name}</div><div className="stt">{fmtQty(g.qty)} {g.unit} left · {paceText(g.qty, g.min, g.unit, g.daily)}</div></div>
              </div>
            ))}
            {tab === 'exp' && d.expiring.map((b, i) => (
              <div className="arow2" key={i}>
                <span className={'spill ' + (b.days < 0 ? 'out' : 'low')}><Pill out={b.days < 0} />{b.days < 0 ? 'Expired' : 'Soon'}</span>
                <div className="mid"><div className="nm">{b.name}</div><div className="stt">{fmtQty(b.qty)} {b.unit} left · {expiresText(b.days)}</div></div>
              </div>
            ))}
            {tab === 'run' && !d.runningOut.length && <div className="arow2"><div className="mid"><div className="stt">Nothing is running out · every ingredient is above its minimum level.</div></div></div>}
            {tab === 'exp' && !d.expiring.length && <div className="arow2"><div className="mid"><div className="stt">No batches expire in the next 7 days.</div></div></div>}
          </div>
          <div className="foot2">
            <button className="btn btn-dark" style={{ marginLeft: 'auto' }} onClick={() => go(poButton[1])}>{poButton[0]}</button>
          </div>
        </section>

        <div className="sidecol">
          {/* inventory health donut */}
          <section className="card glassP donutCard" style={{ '--d': '.32s' } as CSSProperties}>
            <div className="ct">Inventory health</div>
            <div className="cs">All {plural(d.health.total, 'ingredient')}</div>
            <Donut h={d.health} />
          </section>

          {/* arriving today: confirmed purchase orders due today or overdue */}
          <section className="card glassP" style={{ '--d': '.36s' } as CSSProperties}>
            <div className="ct">Arriving today</div>
            <div className="cs">{deliveries.length ? `${plural(deliveries.length, 'delivery', 'deliveries')} on the way` : 'No deliveries on the way'}</div>
            <div style={{ marginTop: 8 }}>
              {due.map((x, i) => (
                <div className="drow" key={i}>
                  <span className="ic"><svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true"><path d={TRUCK} style={stroke13} /></svg></span>
                  <div><div className="dn">{x.supplier} · {x.no}</div><div className="di">{x.items}</div></div>
                  <span className="dt" style={x.expected < today ? { color: 'var(--red)', background: 'var(--redbg)' } : undefined}>
                    {x.expected < today ? `overdue · due ${short(x.expected)}` : 'due today'}
                  </span>
                </div>
              ))}
              {!due.length && (
                <div className="drow"><div className="di">{deliveries.length ? `Nothing due today · next delivery expected ${short(deliveries[0].expected)}.` : 'Approved purchase orders show up here until they are received.'}</div></div>
              )}
            </div>
          </section>
        </div>

        {/* consumption & demand */}
        <section className="card glassP chartCard" style={{ '--d': '.38s' } as CSSProperties}>
          <Chart chart={d.chart!} />
        </section>

        {/* recent activity across every module */}
        <section className="card glassP actCard" style={{ '--d': '.44s' } as CSSProperties}>
          <div className="ct">Recent activity</div>
          <div className="cs">Latest changes across your shop · newest first</div>
          <div className="rows">
            {d.activity!.map(a => (
              <div className="actrow" key={a.id}>
                <span className="ic"><Icon d={ACT_ICON[a.action]} size={12} w={a.action === 'Update' ? 1.3 : 1.5} /></span>
                <div className="tx"><b>{a.detail}</b><div className="tm">{label(AUDIT_LABEL, a.action)} · {MODULES[a.table] ?? a.table} · {ago(a.at)} · {firstName(a.who)}</div></div>
              </div>
            ))}
            {!d.activity!.length && <div className="actrow"><div className="tx"><div className="tm">Nothing has happened yet · add an ingredient to get started.</div></div></div>}
          </div>
        </section>

        {/* AI insights, from the numbers above */}
        <section className="card ai" style={{ '--d': '.5s', padding: 1 } as CSSProperties}>
          <div className="inner">
            <div className="ahd"><h2 style={{ fontFamily: 'var(--serif)', fontSize: 16, fontWeight: 700 }}>AI insights</h2><span className="gbadge">Generated from your data</span></div>
            <AiBody text={insight(d)} chips={[
              ['See restock suggestions', () => { go('/suppliers'); }],
              ['Open reports', () => { go('/reports'); }],
              ['Open orders', () => { go('/orders'); }],
            ]} />
            <div className="foot">Advisory only · all stock decisions remain with staff.</div>
          </div>
        </section>
      </div>
    </>
  );
}

// ---------- the general staff's dashboard ----------

// "14:05" for an order time
const hm = (at: string) => at.slice(11, 16);

function StaffDashboard({ d, me, healthyPct, tab, setTab }: { d: Data; me: User; healthyPct: number; tab: 'run' | 'exp'; setTab: (t: 'run' | 'exp') => void }) {
  return (
    <>
      <div className="phead">
        <div>
          <div className="crumb">{me.companyName} · Dashboard</div>
          <h1>{greeting()}, {firstName(me.name)}</h1>
        </div>
      </div>

      <div className="grid kpis">
        <section className="card glassP kpi" style={{ '--d': '.05s' } as CSSProperties}>
          <div className="kic" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.5h8v11l-1.3-.9-1.35.9L8 12.6l-1.35.9-1.35-.9-1.3.9V2.5zM6 5.6h4M6 8h4" style={stroke13} /></svg></div>
          <div className="kv num"><Count to={d.orders.processing} ms={1100} /></div>
          <div className="kl">Orders to complete</div>
          <div className="ks">{plural(d.orders.today, 'order')} came in today</div>
        </section>
        <section className="card glassP kpi" style={{ '--d': '.1s' } as CSSProperties}>
          <div className="kic red" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.4 1.8 13h12.4zM8 6.6v3.2M8 11.6v.2" style={stroke13} /></svg></div>
          <div className="kv num red"><Count to={d.attention} ms={1100} /></div>
          <div className="kl">Needs attention</div>
          <div className="ks">running out or expiring soon</div>
        </section>
        <section className="card glassP kpi" style={{ '--d': '.15s' } as CSSProperties}>
          <div className="kic" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 2.5v3.4M3.3 2.5v2.7c0 .9.8 1.7 1.7 1.7s1.7-.8 1.7-1.7V2.5M5 6.9v6.6M11.6 13.5V2.5c-1.7 1.2-2.4 3.6-1.5 5.7.3.6.9 1 1.5 1.2z" style={stroke13} /></svg></div>
          <div className="kv num"><Count to={d.unavailable} ms={1100} /></div>
          <div className="kl">Dishes unavailable</div>
          <div className="ks">not enough stock to make</div>
        </section>
        <section className="card glassP kpi" style={{ '--d': '.2s' } as CSSProperties}>
          <div className="kic" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 14A6 6 0 108 2a6 6 0 000 12zM5.4 8.2 7.2 10l3.4-4" style={stroke13} /></svg></div>
          <div className="kv num"><Count to={healthyPct} ms={1300} />%</div>
          <div className="kl">Healthy stock</div>
          <div className="ks">of {plural(d.health.total, 'ingredient')}</div>
          <HealthyBar pct={healthyPct} />
        </section>
      </div>

      <div className="grid">
        <section className="card glassP attn" style={{ '--d': '.26s' } as CSSProperties}>
          <div className="head">
            <div className="tt"><div className="ct">Needs attention</div><div className="cs">{tab === 'run' ? 'Most urgent first' : 'Soonest expiry first'}</div></div>
            <div className="tabs" role="tablist" aria-label="Attention type">
              <button role="tab" aria-selected={tab === 'run'} onClick={() => setTab('run')}>Running out</button>
              <button role="tab" aria-selected={tab === 'exp'} onClick={() => setTab('exp')}>Expiring</button>
            </div>
          </div>
          <div className="rows" key={tab}>
            {tab === 'run' && d.runningOut.slice(0, 6).map(g => (
              <div className="arow2" key={g.name}>
                <span className={'spill ' + g.level}><Pill out={g.level === 'out'} />{g.level === 'out' ? 'Out' : 'Low'}</span>
                <div className="mid"><div className="nm">{g.name}</div><div className="stt">{fmtQty(g.qty)} {g.unit} left · {paceText(g.qty, g.min, g.unit, g.daily)}</div></div>
              </div>
            ))}
            {tab === 'exp' && d.expiring.map((b, i) => (
              <div className="arow2" key={i}>
                <span className={'spill ' + (b.days < 0 ? 'out' : 'low')}><Pill out={b.days < 0} />{b.days < 0 ? 'Expired' : 'Soon'}</span>
                <div className="mid"><div className="nm">{b.name}</div><div className="stt">{fmtQty(b.qty)} {b.unit} left · {expiresText(b.days)}</div></div>
              </div>
            ))}
            {tab === 'run' && !d.runningOut.length && <div className="arow2"><div className="mid"><div className="stt">Nothing is running out · every ingredient is above its minimum level.</div></div></div>}
            {tab === 'exp' && !d.expiring.length && <div className="arow2"><div className="mid"><div className="stt">No batches expire in the next 7 days.</div></div></div>}
          </div>
          <div className="foot2">
            <button className="btn btn-dark" style={{ marginLeft: 'auto' }} onClick={() => go('/ingredients')}>Open ingredients</button>
          </div>
        </section>

        <div className="sidecol">
          <section className="card glassP donutCard" style={{ '--d': '.32s' } as CSSProperties}>
            <div className="ct">Inventory health</div>
            <div className="cs">All {plural(d.health.total, 'ingredient')}</div>
            <Donut h={d.health} />
          </section>
          <section className="card glassP" style={{ '--d': '.36s' } as CSSProperties}>
            <div className="ct">Orders to complete</div>
            <div className="cs">{d.orders.processing ? 'Oldest first · complete them on the Orders page' : 'Every order is completed'}</div>
            <div style={{ marginTop: 8 }}>
              {d.orders.list.map(o => (
                <div className="drow" key={o.id} style={{ cursor: 'pointer' }} onClick={() => go('/orders')}>
                  <div><div className="dn">{o.no}</div><div className="di">{plural(o.items, 'item')} · {rm(o.total)}</div></div>
                  <span className="dt">{hm(o.at)}</span>
                </div>
              ))}
              {!d.orders.list.length && <div className="drow"><div className="di">New orders from the till show up here.</div></div>}
            </div>
          </section>
        </div>
      </div>
    </>
  );
}

// ---------- pieces ----------

const stroke13: CSSProperties = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round' };
const TRUCK = 'M1.5 4.5h7v6h-7zM8.5 6.5h3.2l1.8 2v2h-5M5.5 12.1a1.3 1.3 0 11-2.6 0 1.3 1.3 0 012.6 0zM12.9 12.1a1.3 1.3 0 11-2.6 0 1.3 1.3 0 012.6 0z';

// the Out (cross) / Low (warning) icon in a pill
const Pill = ({ out }: { out: boolean }) => out
  ? <svg width="11" height="11" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 14A6 6 0 108 2a6 6 0 000 12zM5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4" style={{ fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }} /></svg>
  : <svg width="11" height="11" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2L1.5 13h13zM8 6.5V10M8 11.6v.2" style={{ fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' }} /></svg>;

// the healthy-stock bar that fills in
function HealthyBar({ pct }: { pct: number }) {
  const [w, setW] = useState(0);
  useEffect(() => { const t = setTimeout(() => setW(pct), 400); return () => clearTimeout(t); }, [pct]);
  return <div className="kbar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Healthy stock share"><i style={{ width: w + '%' }}></i></div>;
}

// the inventory health donut: each segment draws in after the one before (as in the mock)
function Donut({ h }: { h: Data['health'] }) {
  const [drawn, setDrawn] = useState(false);
  useEffect(() => { const t = setTimeout(() => setDrawn(true), 420); return () => clearTimeout(t); }, []);
  const C = 2 * Math.PI * 48, total = h.total || 1;
  const segs: [number, string, number][] = [[h.healthy, 'var(--vgreen)', 0], [h.low, 'var(--vamber)', 340], [h.critical, 'var(--vred)', 520], [h.out, 'var(--ink)', 660]];
  let start = 0;
  return (
    <div className="donutWrap">
      <svg width="142" height="142" viewBox="0 0 128 128" role="img"
        aria-label={`Inventory health: ${h.healthy} healthy, ${h.low} low stock, ${h.critical} critical, ${h.out} out of stock`}>
        <circle cx="64" cy="64" r="48" fill="none" style={{ stroke: 'var(--chip)' }} strokeWidth="12"></circle>
        {segs.map(([n, colour, delay], i) => {
          const rotate = -90 + start / total * 360;
          start += n;
          const len = n ? Math.max(1.5, n / total * C - 2.5) : 0;
          return <circle key={i} className="seg" cx="64" cy="64" r="48" fill="none" style={{ stroke: colour, transition: `stroke-dasharray 1s cubic-bezier(.32,.72,0,1) ${delay}ms` }}
            strokeWidth="12" transform={`rotate(${rotate} 64 64)`} strokeDasharray={drawn ? `${len} ${C - len}` : `0 ${C}`}></circle>;
        })}
        <text x="64" y="61" textAnchor="middle" className="dcenter" style={{ fill: 'var(--ink)' }}>{h.total}</text>
        <text x="64" y="76" textAnchor="middle" className="dcenter2">items</text>
      </svg>
      <div className="legend">
        <div className="lr"><span className="dot g"></span><span className="n">Healthy</span><span className="c num">{h.healthy}</span></div>
        <div className="lr"><span className="dot a"></span><span className="n">Low stock</span><span className="c num">{h.low}</span></div>
        <div className="lr"><span className="dot r"></span><span className="n">Critical</span><span className="c num">{h.critical}</span></div>
        <div className="lr"><span className="dot n"></span><span className="n">Out of stock</span><span className="c num">{h.out}</span></div>
      </div>
    </div>
  );
}

// ---------- consumption & demand chart (ported from the mock's buildChart / drawIn / hover) ----------

const W = 640, H = 232, PADT = 10, PADB = 18, PADL = 48;
const fmtVU = (v: number) => 'RM ' + (v % 1 ? v.toFixed(1) : v);

function Chart({ chart }: { chart: NonNullable<Data['chart']> }) {
  const [per, setPer] = useState<'weekly' | 'monthly'>('weekly');
  const [swap, setSwap] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null), lineAct = useRef<SVGPolylineElement>(null), lineFc = useRef<SVGPolylineElement>(null), area = useRef<SVGPathElement>(null);
  const d = chart[per], n = d.labels.length, tIdx = d.act.length - 1;
  const max = niceMax(Math.max(...d.act, ...d.fc));
  const px = (i: number) => PADL + i * ((W - PADL - 4) / (n - 1));
  const py = (v: number) => H - PADB - (v / max) * (H - PADT - PADB);

  // the actual line draws itself in, then the forecast and the area fade in
  useEffect(() => {
    const la = lineAct.current, lf = lineFc.current, ar = area.current;
    if (!la || !lf || !ar || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    la.style.transition = 'none';
    la.style.strokeDasharray = '1400'; la.style.strokeDashoffset = '1400';
    lf.style.opacity = '0'; ar.style.opacity = '0';
    void la.getBoundingClientRect();
    la.style.transition = 'stroke-dashoffset 1.3s cubic-bezier(.32,.72,0,1)';
    la.style.strokeDashoffset = '0';
    lf.style.transition = 'opacity .8s ease .5s'; lf.style.opacity = '1';
    ar.style.transition = 'opacity .9s ease .4s'; ar.style.opacity = '1';
    const t = setTimeout(() => { la.style.strokeDasharray = 'none'; }, 1500);
    return () => clearTimeout(t);
  }, [per]);

  // Weekly / Monthly: fade out, swap the data, fade back in
  function switchTo(p: 'weekly' | 'monthly') {
    if (p === per) return;
    setSwap(true);
    setTimeout(() => { setPer(p); setSwap(false); }, 180);
  }

  // which point the mouse is over
  function onMove(e: React.MouseEvent) {
    const r = svgRef.current!.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width * W;
    setHover(Math.max(0, Math.min(n - 1, Math.round((x - PADL) / ((W - PADL - 4) / (n - 1))))));
  }
  const actV = hover !== null && hover <= tIdx ? d.act[hover] : null;
  const fcV = hover !== null && hover >= tIdx ? d.fc[hover - tIdx] : null;
  const dotY = actV !== null ? py(actV) : fcV !== null ? py(fcV) : 0;
  // the chart's size inside the page (the screen size shrinks with the page on a small window)
  const box = svgRef.current?.getBoundingClientRect(), z = pageZoom();
  const r = box && { width: box.width / z, height: box.height / z };

  // the highest (red) and lowest (green) actual values, labelled like a sales report
  const mn = Math.min(...d.act), mx = Math.max(...d.act), mni = d.act.indexOf(mn), mxi = d.act.indexOf(mx);
  const lx = (i: number) => Math.max(PADL + 24, Math.min(W - 28, px(i)));

  return <>
    <div className="chartHead">
      <div className="tt"><div className="ct">Consumption &amp; demand</div><div className="cs">All ingredients · actual use vs forecast</div></div>
      <div className="tabs" role="tablist" aria-label="Period">
        <button role="tab" aria-selected={per === 'weekly'} onClick={() => switchTo('weekly')}>Weekly</button>
        <button role="tab" aria-selected={per === 'monthly'} onClick={() => switchTo('monthly')}>Monthly</button>
      </div>
    </div>
    <div className={'chartBox' + (swap ? ' swap' : '')} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
      <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Consumption versus forecast chart">
        <defs>
          <linearGradient id="lgLine" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stopColor="#34c759"></stop><stop offset=".55" stopColor="#ffb020"></stop><stop offset="1" stopColor="#ff453a"></stop></linearGradient>
          <linearGradient id="lgArea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ff9f0a" stopOpacity=".2"></stop><stop offset=".55" stopColor="#34c759" stopOpacity=".08"></stop><stop offset="1" stopColor="#34c759" stopOpacity="0"></stop></linearGradient>
          <filter id="fglow" x="-20%" y="-60%" width="140%" height="220%"><feDropShadow dx="0" dy="2" stdDeviation="3.5" floodColor="#ff9f0a" floodOpacity=".3"></feDropShadow></filter>
        </defs>
        <g>{[0, max / 2, max].map(v => <line key={v} x1={PADL} y1={py(v)} x2={W} y2={py(v)} style={{ stroke: 'var(--hair)' }} />)}</g>
        <g>{[0, max / 2, max].map(v => <text key={v} className="yl" x={PADL - 6} y={py(v) + 3} textAnchor="end">{fmtVU(v)}</text>)}</g>
        <path ref={area} d={`M${px(0)},${H - PADB} L${d.act.map((v, i) => px(i) + ',' + py(v)).join(' L')} L${px(tIdx)},${H - PADB} Z`} style={{ fill: 'url(#lgArea)' }} />
        <polyline ref={lineFc} points={d.fc.map((v, k) => px(tIdx + k) + ',' + py(v)).join(' ')} style={{ fill: 'none', stroke: 'var(--vblue)', strokeWidth: 1.8, strokeDasharray: '5 5', vectorEffect: 'non-scaling-stroke' }} />
        <polyline ref={lineAct} filter="url(#fglow)" points={d.act.map((v, i) => px(i) + ',' + py(v)).join(' ')} style={{ fill: 'none', stroke: 'url(#lgLine)', strokeWidth: 2.5, strokeLinejoin: 'round', strokeLinecap: 'round', vectorEffect: 'non-scaling-stroke' }} />
        <line x1={hover === null ? 0 : px(hover)} y1="0" x2={hover === null ? 0 : px(hover)} y2="232" style={{ stroke: 'var(--ink3)', strokeWidth: 1, opacity: hover === null ? 0 : 0.35 }} />
        <circle r="4.5" cx={px(tIdx)} cy={py(d.act[tIdx])} style={{ fill: 'var(--vamber)', stroke: 'var(--bg0)', strokeWidth: 2 }} />
        <circle r="3.5" cx={hover === null ? 0 : px(hover)} cy={dotY} style={{ fill: 'var(--ink)', opacity: hover === null ? 0 : 1 }} />
        {mx > mn && <g>
          <circle cx={px(mxi)} cy={py(mx)} r="3.5" style={{ fill: '#ff453a', stroke: 'var(--bg0)', strokeWidth: 1.5 }} />
          <text className="pvl" x={lx(mxi)} y={py(mx) - 9} textAnchor="middle" style={{ fill: '#ff453a' }}>{fmtVU(mx)}</text>
          {/* the low label sits under its point, so it is skipped when the low is on the RM 0 axis */}
          {mn > 0 && <>
            <circle cx={px(mni)} cy={py(mn)} r="3.5" style={{ fill: '#34c759', stroke: 'var(--bg0)', strokeWidth: 1.5 }} />
            <text className="pvl" x={lx(mni)} y={py(mn) + 18} textAnchor="middle" style={{ fill: '#34c759' }}>{fmtVU(mn)}</text>
          </>}
        </g>}
        <g>{[0, tIdx, n - 1].map(i => (
          <text key={i} className="xl" x={px(i)} y={H - 4} textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'} style={{ fontWeight: i === tIdx ? 700 : 400 }}>{d.labels[i]}</text>
        ))}</g>
      </svg>
      <div className={'tip' + (hover !== null ? ' on' : '')} style={{ left: hover === null || !r ? 0 : Math.max(70, Math.min(r.width - 70, px(hover) / W * r.width)), top: hover === null || !r ? 0 : Math.max(0, dotY / H * r.height - 72) }}>
        <div className="d">{hover !== null && d.labels[hover]}</div>
        <div className="l" style={{ display: actV !== null ? 'flex' : 'none' }}><i></i><span>Actual · {actV !== null && fmtVU(actV)}</span></div>
        <div className="l fc" style={{ display: fcV !== null ? 'flex' : 'none' }}><i></i><span>Forecast · {fcV !== null && fmtVU(fcV)}</span></div>
      </div>
    </div>
    <div className="ckey"><span><i></i>Actual use</span><span className="fc"><i></i>Forecast</span><span className="td"><i></i>Today</span></div>
  </>;
}
