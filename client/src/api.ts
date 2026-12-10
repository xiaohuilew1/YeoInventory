// call the API with JSON; returns whether it worked, the status code and the reply
export async function request(method: string, url: string, body?: object): Promise<{ ok: boolean; status: number; data: any }> {
  try {
    const res = await fetch(url, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    return { ok: res.ok, status: res.status, data: await res.json() };
  } catch (err) {
    // the server is down or the reply was not JSON
    console.error(err);
    return { ok: false, status: 0, data: {} };
  }
}

// call the auth API: GET when there is no body, POST with JSON when there is one
export const api = (path: string, body?: object) => request(body ? 'POST' : 'GET', '/api/auth' + path, body);

// the signed-in user, as the API returns it
export type User = { id: string; kind: Kind; name: string; role: string; email: string | null; companyName: string; companyCode: string };

// which of the three roles someone is: business owner, administrator or general staff
export type Kind = 'BO' | 'AD' | 'GS';

// the pages each role can open (the API checks the same thing on every request). General staff open Suppliers only to
// look a supplier up in the directory.
export const PAGE_ROLES: Record<string, Kind[]> = {
  '/dashboard': ['BO', 'AD', 'GS'], '/ingredients': ['BO', 'AD', 'GS'], '/menu': ['BO', 'AD', 'GS'], '/orders': ['BO', 'AD', 'GS'],
  '/suppliers': ['BO', 'AD', 'GS'], '/reports': ['BO', 'AD'], '/staff': ['BO'], '/profile': ['BO', 'AD', 'GS'],
};
export const canOpen = (kind: Kind, path: string) => (PAGE_ROLES[path] ?? []).includes(kind);

// the business owner or an administrator (they edit, void, archive and run purchase orders)
export const manages = (u: User) => u.kind === 'BO' || u.kind === 'AD';

// open another page without reloading: the address changes, the nav stays, only the content below it is swapped
export function go(href: string) {
  history.pushState(null, '', href);
  dispatchEvent(new PopStateEvent('popstate'));
}

// on a small window the whole page is shrunk to fit (CSS zoom on .wrap, see main.tsx);
// a size or position measured on screen divided by this is the size or position inside the page
export function pageZoom() { return Number(document.querySelector<HTMLElement>('.wrap')?.style.zoom) || 1; }
