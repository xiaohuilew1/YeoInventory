// The top navigation bar shared by every page after sign in (markup from the design mocks),
// with the account menu under the avatar: who is signed in, help, and sign out.
import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { api, go, User } from './api';
import logo from './logo.png';
import './accountMenu.css';
import Bell from './Bell';

// the pages in the order they appear: label, address (none = no page yet), tooltip, icon path
const PAGES: [string, string | null, string, string][] = [
  ['Dashboard', '/dashboard', 'Today’s stock picture', 'M2.5 2.5h4.6v4.6H2.5zM8.9 2.5h4.6v4.6H8.9zM2.5 8.9h4.6v4.6H2.5zM8.9 8.9h4.6v4.6H8.9z'],
  ['Ingredients', '/ingredients', 'All ingredients & levels', 'M13.5 5.3 8 2.5 2.5 5.3v5.4L8 13.5l5.5-2.8V5.3zM2.5 5.3 8 8.1l5.5-2.8M8 8.1v5.4'],
  ['Menu', '/menu', 'Dishes & recipes', 'M5 2.5v3.4M3.3 2.5v2.7c0 .9.8 1.7 1.7 1.7s1.7-.8 1.7-1.7V2.5M5 6.9v6.6M11.6 13.5V2.5c-1.7 1.2-2.4 3.6-1.5 5.7.3.6.9 1 1.5 1.2z'],
  ['Orders', '/orders', 'Sales & order history', 'M4 2.5h8v11l-1.3-.9-1.35.9L8 12.6l-1.35.9-1.35-.9-1.3.9V2.5zM6 5.6h4M6 8h4'],
  ['Suppliers', '/suppliers', 'Suppliers & purchase orders', 'M1.5 4.5h7v6h-7zM8.5 6.5h3.2l1.8 2v2h-5M5.5 12.1a1.3 1.3 0 11-2.6 0 1.3 1.3 0 012.6 0zM12.9 12.1a1.3 1.3 0 11-2.6 0 1.3 1.3 0 012.6 0z'],
  ['Reports', '/reports', 'Usage & insights', 'M2 13.5h12M3.8 13V9.3M8 13V4.8M12.2 13V7.6'],
  ['Staff', '/staff', 'Staff accounts', 'M6 7a2 2 0 100-4 2 2 0 000 4zM1.5 13c.5-2.2 2.3-3 4.5-3s4 .8 4.5 3M11 6.5a1.8 1.8 0 100-3.6M12 10.2c1.4.3 2.3 1 2.6 2.8'],
];
const line: CSSProperties = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round' };

// "Pang Chun Sean" becomes "PS" (first and last initial)
function initials(name: string) {
  const words = name.trim().split(/\s+/);
  return (words[0][0] + (words.length > 1 ? words[words.length - 1][0] : '')).toUpperCase();
}

export default function AppNav({ current, user }: { current: string; user: User }) {
  const [open, setOpen] = useState(false);

  // the account menu closes on an outside click or Escape
  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => { if (!(e.target as HTMLElement).closest('.menu-anchor')) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('click', onClick);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('click', onClick); document.removeEventListener('keydown', onKey); };
  }, [open]);

  // sign out, then back to the sign in page
  async function signOut() {
    await api('/signout', {});
    location.href = '/login';
  }

  return (
    <header className="nav glassP">
      <span className="brand"><img className="blogo" src={logo} alt="Yeo Inventory" /></span>
      <nav className="navpills" aria-label="Main">
        {/* the Staff page is for the business owner only */}
        {PAGES.filter(([label]) => label !== 'Staff' || user.role === 'Business owner').map(([label, href, tip, d]) => (
          <button key={label} data-tip={tip} aria-current={label === current ? 'page' : undefined}
            onClick={() => { if (href && label !== current) go(href); }}>
            <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><path d={d} style={line} /></svg>{label}
          </button>
        ))}
      </nav>
      <div className="right">
        <Bell />
        <div className="menu-anchor">
          <button className="avatar" aria-label="Account menu" aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen(!open)}>{initials(user.name)}</button>
          <div className={'dropdown' + (open ? ' open' : '')} role="menu" aria-label="Account">
            <div className="vwrap"><div className="view" id="vMain">
              <div className="idhead" style={{ borderBottom: '1px solid var(--hair)', paddingBottom: 12 }}>
                <span className="shopav" aria-hidden="true">{initials(user.companyName)}</span>
                <div>
                  <div className="o">{user.companyName}</div>
                  <div className="uline">{user.name} <span className="rbadge">{user.role === 'Business owner' ? 'Owner' : user.role}</span></div>
                  <div className="e">{user.email ?? `Company code ${user.companyCode}`}</div>
                </div>
              </div>
              {/* the business owner's profile page */}
              {user.role === 'Business owner' && (
                <button className="mi" role="menuitem" onClick={() => { setOpen(false); go('/profile'); }}>
                  <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 7.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5zM3 13.5c.6-2.6 2.6-3.8 5-3.8s4.4 1.2 5 3.8" style={line} /></svg>Your profile
                </button>
              )}
              <button className="mi" role="menuitem" onClick={() => { location.href = 'mailto:support@yeoinventory.my'; }}>
                <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.6" style={{ fill: 'none', stroke: 'currentColor', strokeWidth: 1.3 }}></circle><path d="M6.5 6.4c.2-.8 1-1.3 1.7-1.3.9 0 1.6.6 1.6 1.4 0 1.2-1.6 1.3-1.6 2.5M8.1 11.2h.01" style={line} /></svg>Help &amp; support
              </button>
              <button className="mi signout" role="menuitem" onClick={signOut}>
                <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 2.5H3.5v11H6M10.5 5l3 3-3 3M13 8H6.5" style={{ ...line, strokeWidth: 1.4 }} /></svg>Sign out
              </button>
            </div></div>
          </div>
        </div>
      </div>
    </header>
  );
}
