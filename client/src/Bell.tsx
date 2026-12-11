// The bell in the nav: the unread count (refreshed every 30 seconds) and the popover with the latest 6 alerts
// of the shop. A click marks an alert read and opens its page. Markup and copy follow design/profile.html.
import { useEffect, useRef, useState } from 'react';
import { request, go } from './api';
import './bell.css';

type Note = { id: number; type: string; severity: string; title: string; body: string; link: string; unread: boolean; at: string };

// the icon of each kind of alert, from the mock
const ICON: Record<string, string> = {
  po: 'M3 3.5h10v9H3zM3 6.5h10M6 3.5v9',
  stock: 'M13.5 5.3 8 2.5 2.5 5.3v5.4L8 13.5l5.5-2.8V5.3zM2.5 5.3 8 8.1l5.5-2.8M8 8.1v5.4',
  exp: 'M8 14A6 6 0 108 2a6 6 0 000 12zM8 5v3.2l2.2 1.5',
  ord: 'M4 2.5h8v11l-2-1.2-2 1.2-2-1.2-2 1.2zM6 6h4M6 8.5h4',
  rep: 'M2 13.5h12M3.8 13V8.4M8 13V3.6M12.2 13V6.4',
  staff: 'M6 7a2 2 0 100-4 2 2 0 000 4zM1.5 13c.5-2.2 2.3-3 4.5-3s4 .8 4.5 3M11 6.5a1.8 1.8 0 100-3.6M12 10.2c1.4.3 2.3 1.2 2.5 2.8',
};
const line = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

// when an alert came: "09:12" today, "Yesterday", otherwise "3 Dec"
const MONS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function when(at: string) {
  const d = new Date(at.replace(' ', 'T')), today = new Date();
  const days = Math.round((new Date(today.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86400000);
  if (days === 0) return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (days === 1) return 'Yesterday';
  return `${d.getDate()} ${MONS[d.getMonth()]}`;
}

export default function Bell() {
  const [data, setData] = useState<{ unread: number; items: Note[] }>({ unread: 0, items: [] });
  const [open, setOpen] = useState(false);     // the popover is on the page
  const [shown, setShown] = useState(false);   // …and faded in
  const box = useRef<HTMLDivElement>(null);

  // the unread count and the latest 6, now and every 30 seconds
  async function load() {
    const r = await request('GET', '/api/notifications');
    if (r.ok) setData(r.data);
  }
  useEffect(() => {
    load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, []);

  // open (with a fresh list) and close, fading like the mock
  function show() { load(); setOpen(true); requestAnimationFrame(() => requestAnimationFrame(() => setShown(true))); }
  function hide() { setShown(false); setTimeout(() => setOpen(false), 280); }

  // a click outside or Escape closes it
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) hide(); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') hide(); };
    document.addEventListener('click', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('click', away); document.removeEventListener('keydown', esc); };
  }, [open]);

  // a click on an alert: read, then its page
  async function pick(x: Note) {
    if (x.unread) await request('POST', `/api/notifications/${x.id}/read`);
    hide();
    await load();
    go(x.link);
  }
  async function readAll() {
    await request('POST', '/api/notifications/read-all');
    await load();
  }

  const n = data.unread;
  return (
    <div className="bell-anchor" ref={box}>
      <button className="iconbtn" aria-label={`Notifications, ${n} unread`} aria-expanded={open} aria-controls="npop" onClick={() => (open ? hide() : show())}>
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2a4 4 0 00-4 4v3L2.7 11h10.6L12 9V6a4 4 0 00-4-4zM6.5 13a1.5 1.5 0 003 0" style={{ ...line, strokeWidth: 1.4 }} /></svg>
        <span className="bellbadge" style={{ display: n ? 'flex' : 'none' }}>{n}</span>
      </button>
      <div className={'npop' + (shown ? ' open' : '')} id="npop" role="dialog" aria-label="Notifications" hidden={!open}>
        <div className="nph">
          <b>Notifications</b><span className="npc">{n ? `${n} unread` : 'All caught up'}</span>
          {n > 0 && <button type="button" className="lnk" onClick={readAll}>Mark all read</button>}
        </div>
        <div className="npl">
          {data.items.map(x => (
            // a long title or detail is cut on screen: the full text is on hover and read out
            <button type="button" key={x.id} className={'npr' + (x.unread ? ' unread' : '')} onClick={() => pick(x)}
              title={`${x.title}\n${x.body}`} aria-label={`${x.unread ? 'Unread · ' : ''}${x.title} · ${x.body} · ${when(x.at)}`}>
              <span className={'ico ' + x.severity}><svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true"><path d={ICON[x.type]} style={line} /></svg></span>
              <span className="npt"><span className="t">{x.unread && <span className="dot"></span>}<span>{x.title}</span></span><span className="b">{x.body}</span></span>
              <span className="tm">{when(x.at)}</span>
            </button>
          ))}
          {!data.items.length && <div className="npempty">No alerts yet · they show up here as things happen</div>}
        </div>
        <div className="npf"><span className="micro" style={{ margin: 0 }}>Latest 6 alerts · older ones clear after 30 days</span></div>
      </div>
    </div>
  );
}
