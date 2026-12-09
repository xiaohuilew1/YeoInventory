import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { api, canOpen, User } from './api';
import AppNav from './AppNav';
import Dashboard from './Dashboard';
import Ingredients from './Ingredients';
import Menu from './Menu';
import Orders from './Orders';
import Suppliers from './Suppliers';
import Reports from './Reports';
import Staff from './Staff';
import Profile from './Profile';
// each page's stylesheet comes from its own mock and they clash with each other,
// so they are loaded as text and only the open page's one is on the screen
import dashboardCss from './dashboard.css?inline';
import ingredientsCss from './ingredients.css?inline';
import menuCss from './menu.css?inline';
import ordersCss from './orders.css?inline';
import suppliersCss from './suppliers.css?inline';
import reportsCss from './reports.css?inline';
import staffCss from './staff.css?inline';
import profileCss from './profile.css?inline';
// the fixed screen layout for every page after sign in (no page scroll bar)
import fitCss from './fit.css?inline';

// the sign in page is separate: it has no nav and is only loaded on /login
const Login = lazy(() => import('./Login'));

// the pages after sign in: address → name in the nav, the page, its stylesheet
const PAGES: Record<string, [string, ComponentType<{ me: User }>, string]> = {
  '/dashboard': ['Dashboard', Dashboard, dashboardCss],
  '/ingredients': ['Ingredients', Ingredients, ingredientsCss],
  '/menu': ['Menu', Menu, menuCss],
  '/orders': ['Orders', Orders, ordersCss],
  '/suppliers': ['Suppliers', Suppliers, suppliersCss],
  '/reports': ['Reports', Reports, reportsCss],
  '/staff': ['Staff', Staff, staffCss],
  '/profile': ['Profile', Profile, profileCss],
};

// narrower than this, a page keeps this width's layout and shrinks to the window instead of rearranging
const MIN_WIDTH = 960;

// keeps the page inside the window at any size: the lists absorb most of it (they scroll inside their card);
// when the window is too narrow, or too short for the heading + tiles + a list, the whole page shrinks to fit
function useFitWindow(wrapRef: { current: HTMLDivElement | null }, ready: boolean) {
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    function fit() {
      wrap!.style.zoom = '1';
      const room = document.body.clientWidth - 32; // the page has 16px padding each side
      wrap!.style.width = room < MIN_WIDTH ? MIN_WIDTH + 'px' : '';
      let zoom = Math.min(1, room / wrap!.offsetWidth);
      wrap!.style.height = innerHeight / zoom + 'px';
      // still taller than the window (the lists are already at their smallest): shrink until it fits
      if (wrap!.scrollHeight > wrap!.clientHeight + 1) {
        zoom = (zoom * wrap!.clientHeight) / wrap!.scrollHeight;
        wrap!.style.height = innerHeight / zoom + 'px';
      }
      wrap!.style.zoom = String(zoom);
    }
    // again whenever the heading, tiles or tabs change size, or a page / view swaps them
    const sizes = new ResizeObserver(fit);
    const watchChildren = () => { sizes.disconnect(); [...wrap.children].forEach(c => sizes.observe(c)); };
    const swaps = new MutationObserver(watchChildren);
    watchChildren(); swaps.observe(wrap, { childList: true });
    fit(); document.fonts?.ready.then(fit);
    addEventListener('resize', fit);
    return () => { sizes.disconnect(); swaps.disconnect(); removeEventListener('resize', fit); };
  }, [ready]);
}

// the app after sign in: the nav stays on screen, only the page below it changes (no reloads)
function App() {
  const [me, setMe] = useState<User | null>(null);
  const [address, setAddress] = useState(location.pathname + location.search);
  const wrapRef = useRef<HTMLDivElement>(null);
  useFitWindow(wrapRef, !!me);

  // who is signed in (once); not signed in goes to the sign in page
  useEffect(() => { api('/me').then(r => (r.ok ? setMe(r.data.user) : location.replace('/login'))); }, []);

  // a nav click (go() in api.ts) or the browser's back / forward button: show that page, from the top
  useEffect(() => {
    const show = () => { setAddress(location.pathname + location.search); scrollTo(0, 0); };
    addEventListener('popstate', show);
    return () => removeEventListener('popstate', show);
  }, []);

  if (!me) return null;
  // anything else (/), or a page this role can't open, is the dashboard
  const path = PAGES[location.pathname] && canOpen(me.kind, location.pathname) ? location.pathname : '/dashboard';
  if (path !== location.pathname) history.replaceState(null, '', path);
  const [name, Page, css] = PAGES[path];
  return (
    <>
      <style>{css + fitCss}</style>
      <div className="wrap" ref={wrapRef}>
        <AppNav current={name} user={me} />
        <Page key={address} me={me} />
      </div>
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  location.pathname === '/login' ? <Suspense fallback={null}><Login /></Suspense> : <App />
);
