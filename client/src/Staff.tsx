// Staff: the business owner's register of Administrator and general staff accounts, with add / edit,
// unlock, deactivate / reactivate, delete (accounts without records only) and the audit trail.
// Markup, CSS and copy follow design/staff.html; every check and save goes to the API.
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { User, go } from './api';
import { call, when, useModal, useCardToast, AuditTimeline, Icon, P } from './ui';
import { Form, hasErrors } from '../../shared/validate';
import { checkStaff, asks, easyPin, roleName, positions } from '../../shared/staff';
import { isMalaysian } from '../../shared/schemas';
import { countries, countryOf, searchCountries, nationalities, type Country } from '../../shared/countries';
import { label, ACCOUNT_STATUS, SIGN_IN_METHOD, GENDER, type AccountStatus, type SignInMethod } from '../../shared/codes';
import { splitPhone } from './PhoneInput';
import { googleCode } from './google';
import { DatePicker } from './DatePicker';

// one row of the register (the business owner is kind "own")
type Person = {
  id: string; kind: 'own' | 'adm' | 'gs'; method?: SignInMethod; pos?: string; posName?: string; position?: string;
  name: string; email: string | null; phone: string; idNo?: string; gender?: string; dob?: string; nat?: string; // nat = alpha-3 code (MYS)
  st: AccountStatus; fails: number; logs: number; last: string | null; added: string; you: boolean;
};

// the status badge's CSS class (the stylesheet names them A, D, L)
const ST_CLASS: Record<AccountStatus, string> = { Active: 'A', Deactivated: 'D', Locked: 'L' };

// call the staff API
const send = (method: string, path: string, body?: object) => call('/api/staff', method, path, body);

// ---------- small helpers ----------

const MONS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// "2026-03-03 10:00:00" becomes "3 Mar 2026"
const added = (at: string) => `${Number(at.slice(8, 10))} ${MONS[Number(at.slice(5, 7)) - 1]} ${at.slice(0, 4)}`;
// last active: "Now" for you, "Never", "Today · 09:12", "Yesterday · 17:30", "Sat 24 Oct · 14:05"
const lastActive = (x: Person) => (x.you ? 'Now' : x.last ? when(x.last, false) : 'Never');
const today = () => new Date().toLocaleDateString('en-CA');
const activeToday = (x: Person) => !!x.last && x.last.slice(0, 10) === today();
// the role badge: [label, css class]; cashiers use the cashier colour, every other position the kitchen colour
const roleOf = (x: Person): [string, string] =>
  x.kind === 'own' ? ['Business owner', 'own'] : x.kind === 'adm' ? ['Administrator', 'adm'] : [roleName('gs', x.position ?? ''), x.position === 'Cashier' ? 'cash' : 'kit'];
// the role filter: All roles, Administrator, or one general staff position
const roleMatches = (x: Person, role: string) => role === 'all' || (role === 'adm' ? x.kind === 'adm' : x.kind === 'gs' && x.position === role);
// "Xiao Mei Ling" → "XM"
const initials = (n: string) => n.split(' ').map(w => w.charAt(0)).join('').slice(0, 2).toUpperCase();
// a country's flag from its ISO code (MY → 🇲🇾)
const flag = (iso: string) => String.fromCodePoint(0x1f1e6 + iso.charCodeAt(0) - 65, 0x1f1e6 + iso.charCodeAt(1) - 65);
const ccLabel = (c: Country) => `${flag(c[1])} +${c[2]}`;
// the latest date of birth allowed: 18 years ago today
const dobMax = () => { const d = new Date(); d.setFullYear(d.getFullYear() - 18); return d.toLocaleDateString('en-CA'); };
const firstWord = (n: string) => n.split(' ')[0];

// the icons on the row buttons, from the mock
const POWER = 'M8 2v6M4.2 4.6a5.2 5.2 0 107.6 0';
const UNLOCK = 'M4.5 7V5.5a3.5 3.5 0 016.6-1.6M3.5 7h9v6.5h-9z';
const SEARCH = 'M7 11.5a4.5 4.5 0 100-9 4.5 4.5 0 000 9zM10.4 10.4l3.1 3.1';
const CLOCK = 'M8 14A6 6 0 108 2a6 6 0 000 12zM8 5v3.2l2.2 1.5';

export default function Staff({ me }: { me: User }) {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [code, setCode] = useState('');
  const [filter, setFilter] = useState({ q: '', role: 'all', status: 'all' });
  const [view, setView] = useState<'register' | 'audit'>('register');
  const [freshId, setFreshId] = useState<string | null>(null);
  const [target, setTarget] = useState<Person | null>(null); // the account the open modal is about (null = adding)
  const modal = useModal<'staff' | 'del' | 'deact'>();
  const { toast, el: toastEl } = useCardToast();

  // load the team (only the business owner can; anyone else goes back to the dashboard)
  async function load() {
    const r = await send('GET', '');
    if (r.status === 403) return go('/dashboard');
    if (r.ok) { setPeople(r.data.people); setCode(r.data.companyCode); }
  }
  useEffect(() => { load(); }, []);

  // entrance animation once the page has its data
  const ready = !!people;
  useEffect(() => {
    if (!ready) return;
    document.documentElement.classList.add('anim');
    const t = setTimeout(() => document.documentElement.classList.remove('anim'), 2200);
    return () => clearTimeout(t);
  }, [ready]);

  // Escape closes the open modal
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && modal.name) modal.close(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  if (!people) return null;

  // ---------- tiles and the rows that pass the filters ----------
  const team = people.filter(x => !x.you);
  const tiles = {
    total: team.length, admin: team.filter(x => x.kind === 'adm').length,
    active: team.filter(x => x.st === 'Active' && activeToday(x)).length, off: team.filter(x => x.st !== 'Active').length,
  };
  const list = people.filter(x => {
    if (!roleMatches(x, filter.role)) return false;
    if (filter.status !== 'all' && x.st !== filter.status) return false;
    const q = filter.q.toLowerCase();
    return !q || x.name.toLowerCase().includes(q) || x.id.toLowerCase().includes(q);
  });

  // ---------- actions ----------
  function openModal(name: 'staff' | 'del' | 'deact', x: Person | null) {
    setTarget(x);
    modal.open(name);
  }
  // the bin: an account with records can only be deactivated
  const openDel = (x: Person) => openModal(x.logs ? 'deact' : 'del', x);

  async function remove(x: Person) {
    const r = await send('DELETE', '/' + x.id);
    modal.close();
    if (!r.ok) return toast('Not deleted', r.data.error || 'Something went wrong. Try again.', 'err');
    await load();
    toast(r.data.message, r.data.line, 'err');
  }
  async function deactivate(x: Person) {
    const r = await send('POST', `/${x.id}/deactivate`);
    modal.close();
    if (!r.ok) return toast('Not saved', r.data.error || 'Something went wrong. Try again.', 'err');
    await load();
    toast(`${firstWord(x.name)}’s account deactivated`, 'They can no longer sign in · set it back to Active any time.');
  }
  async function reactivate(x: Person) {
    const r = await send('POST', `/${x.id}/reactivate`);
    if (!r.ok) return toast('Not saved', r.data.error || 'Something went wrong. Try again.', 'err');
    await load();
    toast(`${firstWord(x.name)}’s account is active again`, 'They can sign in from now.');
  }
  // a Locked account (3 wrong passwords or PINs) becomes Active again
  async function unlock(x: Person) {
    const r = await send('POST', `/${x.id}/unlock`);
    if (!r.ok) return toast('Not saved', r.data.error || 'Something went wrong. Try again.', 'err');
    await load();
    toast(r.data.message, 'They can sign in again · the count of wrong tries is back to 0.');
  }

  return (
    <>
      {/* page header */}
      <div className="phead">
        <div>
          <div className="crumb">{me.companyName} · <b>Staff</b></div>
          <h1>Staff</h1>
          <p className="sub">Create Administrator and general staff accounts, set what each person can do, and keep access tidy.</p>
        </div>
        <div className="cta"><button className="btn btn-dark" onClick={() => openModal('staff', null)}>+ Add staff</button></div>
      </div>

      {/* stat tiles */}
      <div className="tiles">
        <div className="tile glassP" style={{ '--d': '.08s' } as CSSProperties}><div className="l">Staff accounts</div><div className="v num">{tiles.total}</div><div className="s">besides you</div></div>
        <div className="tile glassP" style={{ '--d': '.14s' } as CSSProperties}><div className="l">Administrators</div><div className="v num">{tiles.admin}</div><div className="s">sign in with email</div></div>
        <div className="tile glassP" style={{ '--d': '.2s' } as CSSProperties}><div className="l">Active today</div><div className="v num">{tiles.active}</div><div className="s">signed in since midnight</div></div>
        <div className="tile glassP" style={{ '--d': '.26s' } as CSSProperties}><div className="l">Locked or deactivated</div><div className="v num">{tiles.off}</div><div className="s">cannot sign in</div></div>
      </div>

      {/* the register */}
      <section className="register glassP" style={{ '--d': '.32s' } as CSSProperties} hidden={view !== 'register'}>
        <div className="rhead">
          <div className="search-tbl">
            <Icon d={SEARCH} size={12} w={1.5} />
            <input type="text" placeholder="Search staff…" aria-label="Search staff" value={filter.q} onChange={e => setFilter({ ...filter, q: e.target.value.trim() })} />
          </div>
          <select className="selp" aria-label="Filter by role" value={filter.role} onChange={e => setFilter({ ...filter, role: e.target.value })}>
            <option value="all">All roles</option><option value="adm">Administrator</option>
            {[...new Set([...positions, ...people.filter(x => x.kind === 'gs').map(x => x.position ?? '')])].filter(Boolean).map(p => <option key={p} value={p}>{p}</option>)}
          </select>
          <select className="selp" aria-label="Filter by status" value={filter.status} onChange={e => setFilter({ ...filter, status: e.target.value })}>
            <option value="all">All statuses</option>
            {ACCOUNT_STATUS.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
          <button type="button" className="btn btn-ghost" style={{ marginLeft: 'auto', padding: '10px 16px', fontSize: 13 }} onClick={() => setView('audit')}>
            <Icon d={CLOCK} size={13} />View audit trail
          </button>
        </div>
        <div className="tblwrap">
          <table aria-label="Staff register">
            <thead><tr>
              <th>Staff</th><th>ID</th><th>Role</th><th>Phone</th><th>Status</th><th>Activity</th><th>Last active</th><th>Added</th><th style={{ textAlign: 'right' }}>Actions</th>
            </tr></thead>
            <tbody>
              {list.map((x, idx) => {
                const [role, cls] = roleOf(x), fresh = x.id === freshId;
                return (
                  <tr key={x.id} className={'ordrow' + (x.st === 'Deactivated' ? ' D' : '') + (fresh ? ' fresh' : '')} style={{ cursor: 'default', '--rd': (fresh ? 0 : idx * 0.05).toFixed(2) + 's' } as CSSProperties}>
                    <td><div className="who"><span className={'avi' + (x.you ? '' : ' lite')}>{initials(x.name)}</span>
                      <div><div className="nm">{x.name}{x.you && <> <span className="youtag">You</span></>}</div><div className="em">{x.email ?? 'Signs in with a PIN'}</div></div></div></td>
                    <td><span className="sid">{x.id}</span></td>
                    <td><span className={'badge ' + cls}>{role}</span></td>
                    <td className="num">{x.phone}</td>
                    <td><span className={'badge ' + ST_CLASS[x.st]}><i></i>{x.st}{x.st === 'Locked' ? ` · ${x.fails} tries` : ''}</span></td>
                    <td><span className="actv">{x.logs ? <><b>{x.logs.toLocaleString()}</b> records</> : 'No records yet'}</span></td>
                    <td style={{ color: 'var(--ink2)' }}>{lastActive(x)}</td>
                    <td style={{ color: 'var(--ink2)' }}>{added(x.added)}</td>
                    <td><div className="acts">
                      {x.you ? <span className="micro" style={{ margin: 0, alignSelf: 'center' }}>Edit in your account</span> : <>
                        <button className="ibtn" aria-label={'Edit ' + x.name} onClick={() => openModal('staff', x)}><Icon d={P.pencil} size={13} /></button>
                        {x.st === 'Locked' && <button className="ibtn on" aria-label={'Unlock ' + x.name} title="Unlock" onClick={() => unlock(x)}><Icon d={UNLOCK} size={13} w={1.4} /></button>}
                        {x.logs === 0
                          ? <button className="ibtn del" aria-label={'Delete ' + x.name} title="No records · can be deleted" onClick={() => openDel(x)}><Icon d={P.trash} size={13} /></button>
                          : x.st === 'Deactivated'
                            ? <button className="ibtn on" aria-label={'Reactivate ' + x.name} title="Reactivate" onClick={() => reactivate(x)}><Icon d={POWER} size={13} w={1.4} /></button>
                            : <button className="ibtn off" aria-label={'Deactivate ' + x.name} title="Has records · deactivate instead of delete" onClick={() => openModal('deact', x)}><Icon d={POWER} size={13} w={1.4} /></button>}
                      </>}
                    </div></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="empty" hidden={list.length > 0}>
            <div className="t">No staff found</div>
            <div className="s">Try a different search, role or status.</div>
          </div>
        </div>
      </section>

      {/* the audit trail (full view instead of the register) */}
      {view === 'audit' && (
        <AuditTimeline base="/api/staff" backLabel="Back to staff" subtitle="Every account added, edited, deactivated or deleted, newest first." back={() => setView('register')} />
      )}

      {/* modals */}
      <div className={'overlay' + (modal.shown ? ' open' : '')} hidden={!modal.name} onClick={e => { if (e.target === e.currentTarget) modal.close(); }}>
        {modal.name === 'staff' && (
          <StaffModal editing={target} team={people} close={modal.close} toast={toast}
            saved={async (id, title, body) => { modal.close(); await load(); if (id) setFreshId(id); toast(title, body); }} code={code} />
        )}
        {modal.name === 'del' && target && (
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mDelT">
            <div className="mb" style={{ paddingTop: 24 }}>
              <div className="dlg-icon"><Icon d={P.trash} size={18} /></div>
              <h2 id="mDelT" style={{ margin: 0, fontFamily: 'var(--serif)', fontSize: 18, fontWeight: 700 }}>Delete {firstWord(target.name)}’s account ({target.id})?</h2>
              <p className="dlgp">This account has <b>no records in the audit trail</b>, so it can be removed permanently. This cannot be undone.</p>
              <div className="mfoot">
                <button className="btn btn-ghost" style={{ padding: '11px 20px', fontSize: 13 }} onClick={modal.close}>Cancel</button>
                <button className="btn btn-red-solid" onClick={() => remove(target)}>Delete account</button>
              </div>
            </div>
          </div>
        )}
        {modal.name === 'deact' && target && (
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mDeactT">
            <div className="mb" style={{ paddingTop: 24 }}>
              <div className="dlg-icon" style={{ background: 'var(--amberbg)', color: 'var(--amber)' }}><Icon d={POWER} size={18} w={1.4} /></div>
              <h2 id="mDeactT" style={{ margin: 0, fontFamily: 'var(--serif)', fontSize: 18, fontWeight: 700 }}>Deactivate {firstWord(target.name)}’s account ({target.id})?</h2>
              <p className="dlgp">This account has <b>{target.logs.toLocaleString()} records</b> in the audit trail, so it is kept for history and <b>cannot be deleted</b>. They lose access immediately · you can set it back to Active any time.</p>
              <div className="mfoot">
                <button className="btn btn-ghost" style={{ padding: '11px 20px', fontSize: 13 }} onClick={modal.close}>Cancel</button>
                <button className="btn btn-dark" onClick={() => deactivate(target)}>Deactivate account</button>
              </div>
            </div>
          </div>
        )}
      </div>
      {toastEl}
    </>
  );
}

// ---------- add / edit staff ----------

// every field container on the form, in order (where an error shows, and which gets the focus first)
const FIELDS = ['fRole', 'fPos', 'fMethod', 'fStatus', 'fName', 'fEmail', 'fPhone', 'fNat', 'fIc', 'fDob', 'fGender', 'fPin', 'fPw'];

function StaffModal({ editing, team, code, close, toast, saved }: {
  editing: Person | null; team: Person[]; code: string; close: () => void;
  toast: (title: string, body: string, kind?: 'ok' | 'err') => void;
  saved: (id: string | null, title: string, body: string) => void;
}) {
  const x = editing;
  const phone = x ? splitPhone(x.phone) : { iso: 'MY', national: '' };
  const [f, setF] = useState<Form>({
    sRole: x?.kind === 'own' ? '' : x?.kind ?? '', sPos: x?.pos ?? '', sPosOth: x?.posName ?? '', sMethod: x?.method ?? 'Password', sStatus: x?.st ?? 'Active',
    sName: x?.name ?? '', sEmail: x?.email ?? '', sCountry: phone.iso, sPhoneNum: phone.national,
    sIc: x?.idNo ?? '', sDob: x?.dob ?? '', sGender: x?.gender ?? '', sNat: x?.nat ?? 'MYS', sPin: '', sPw: '',
  });
  const [shown, setShown] = useState<Record<string, boolean>>({});   // fields whose check is showing
  const [serverErrors, setServerErrors] = useState<Form>({});
  const [resetting, setResetting] = useState(false);
  const [gLinked, setGLinked] = useState(x?.method === 'Google');
  const [gText, setGText] = useState('Google account linked');
  const [gErr, setGErr] = useState('');
  const [gBusy, setGBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ccQuery, setCcQuery] = useState<string | null>(null);      // the country search text while the list is open
  const box = useRef<HTMLDivElement>(null);

  // the same check the API runs, on everyone else in the team
  const mode = { editing: !!x, resetting, wasGoogle: x?.method === 'Google' && f.sMethod === 'Password' };
  // what this page knows of everyone else (the API also checks the emails of other companies)
  const rest = team.filter(p => p.id !== x?.id);
  const others = {
    emails: rest.filter(p => p.email).map(p => ({ email: p.email!, mine: true })),
    team: rest.filter(p => p.kind !== 'own').map(p => ({ phone: p.phone, idNo: p.idNo ?? '', nat: p.nat ?? '' })),
  };
  const errors: Form = { ...checkStaff(f, mode, others), ...serverErrors };
  const want = asks(f, mode);
  const err = (id: string) => (shown[id] ? errors[id] ?? '' : '');
  const cls = (id: string) => 'f' + (err(id) ? ' invalid' : '') + (shown[id] && !errors[id] && (id === 'fPin' || id === 'fPw') ? ' ok' : '');
  const show = (...ids: string[]) => setShown(s => ({ ...s, ...Object.fromEntries(ids.map(i => [i, true])) }));

  // change a field (and forget a server message about it)
  function set(id: string, v: string, field?: string) {
    setF(p => ({ ...p, [id]: v }));
    if (field) setServerErrors(({ [field]: _, ...rest }) => rest);
  }

  const kind = f.sRole, google = kind === 'adm' && f.sMethod === 'Google';
  const gate = google && !gLinked;
  const my = isMalaysian(f.sNat);
  const cc = countryOf(f.sCountry);

  // the country list: Malaysia first, then every other country; typing searches by name or code
  const ccList = ccQuery === null ? [] : ccQuery.trim()
    ? searchCountries(ccQuery) : [countryOf('MY')!, ...countries.filter(c => c[1] !== 'MY')];

  // "Continue with Google": the owner signs in with the Administrator's Google account in Google's own popup;
  // the API checks it matches the email and keeps the Google account id until the account is saved
  async function linkGoogle() {
    show('fEmail');
    if (errors.fEmail) return setGErr('Enter their email first · the Google account must match it');
    setGErr('');
    setGBusy(true);
    try {
      const codeFromGoogle = await googleCode();
      const r = await send('POST', '/google/link', { code: codeFromGoogle, email: f.sEmail });
      if (!r.ok) throw new Error(r.data.error || 'Something went wrong. Try again.');
      setGLinked(true);
      setGText(`Google account linked · ${r.data.email} · ID ending ${r.data.ending}`);
      setServerErrors(({ fMethod: _, ...rest }) => rest);
      toast('Google account linked', `${r.data.email} signed in with Google · you can save now.`);
    } catch (e: any) {
      toast('Google not linked', e.message, 'err');
    }
    setGBusy(false);
  }

  // save: every check here first (the API checks them all again), then add or update
  async function save() {
    show(...FIELDS);
    const local = checkStaff(f, mode, others);
    if (hasErrors(local)) {
      box.current?.classList.remove('shake'); void box.current?.offsetWidth; box.current?.classList.add('shake');
      setTimeout(() => box.current?.querySelector<HTMLElement>('.f.invalid .fld')?.focus(), 0);
      return;
    }
    if (gate) return setGErr('Enter their email first · the Google account must match it');
    setBusy(true);
    const body = { ...f, sReset: resetting ? '1' : '' };
    const r = x ? await send('PUT', '/' + x.id, body) : await send('POST', '', body);
    setBusy(false);
    if (!r.ok) { setServerErrors(r.data.errors ?? { fName: r.data.error || 'Something went wrong. Try again.' }); return; }

    const first = firstWord(f.sName.trim());
    if (x) return saved(null, r.data.message || 'Changes saved', `${first} · saved.`);
    const how = kind === 'adm'
      ? (google ? `They sign in with Continue with Google using ${f.sEmail.trim()}.` : `They sign in with ${f.sEmail.trim()} and the temporary password · they can change it on their profile.`)
      : `They sign in on a shop device enrolled with the company code ${code}: tap their name, then enter the PIN you set.`;
    saved(r.data.id, r.data.message, how);
  }

  // a 6 digit PIN that isn't too easy, and a 10 character password with every kind of character
  function genPin() {
    let p = '';
    do { p = String(Math.floor(100000 + Math.random() * 900000)); } while (easyPin(p));
    set('sPin', p); show('fPin');
  }
  function genPw() {
    const U = 'ABCDEFGHJKLMNPQRSTUVWXYZ', L = 'abcdefghjkmnpqrstuvwxyz', D = '23456789', S = '!@#$%';
    const pick = (s: string) => s.charAt(Math.floor(Math.random() * s.length));
    let p = pick(U) + pick(L) + pick(D) + pick(S);
    while (p.length < 10) p += pick(U + L + D + S);
    set('sPw', p.split('').sort(() => Math.random() - 0.5).join('')); show('fPw');
  }

  const stHint = f.sStatus === 'Locked' ? 'Locked after 3 wrong attempts · set Active to unlock' : f.sStatus === 'Deactivated' ? 'Cannot sign in until you set Active again' : '';
  const subtitle = x
    ? `${x.id} · added ${added(x.added)} · last active ${lastActive(x)}${x.fails ? ` · ${x.fails} failed attempt${x.fails > 1 ? 's' : ''}` : ''}`
    : 'Administrators sign in with email · general staff sign in with a 6 digit PIN on the shop device.';

  return (
    <div className="modal" id="mStaff" ref={box} role="dialog" aria-modal="true" aria-labelledby="mStaffT">
      <div className="mh">
        <div><h2 id="mStaffT">{x ? 'Edit ' + firstWord(x.name) : 'Add staff'}</h2><div className="ms">{subtitle}</div></div>
        <button className="x" aria-label="Close" onClick={close}><Icon d="M4 4l8 8M12 4l-8 8" size={13} w={1.6} /></button>
      </div>
      <div className="mb">
        <div className="frow" style={{ marginTop: -14 }}>
          <div className={cls('fRole')}><label htmlFor="sRole">Account type</label>
            <select className="fld" id="sRole" value={f.sRole} disabled={!!x} onChange={e => { set('sRole', e.target.value); show('fRole'); }}>
              <option value="">Choose…</option><option value="adm">Administrator</option><option value="gs">General staff</option>
            </select>
            <p className="ferr">{err('fRole')}</p></div>
          <div className={cls('fPos')} hidden={kind !== 'gs'}><label htmlFor="sPos">Position</label>
            <select className="fld" id="sPos" value={f.sPos} onChange={e => { set('sPos', e.target.value, 'fPos'); show('fPos'); if (e.target.value === 'oth') setTimeout(() => document.getElementById('sPosOth')?.focus(), 0); }}>
              <option value="">Choose…</option>
              {positions.map(p => <option key={p} value={p}>{p}</option>)}
              <option value="oth">Others</option>
            </select>
            <div className="oline" hidden={f.sPos !== 'oth'}>Others: <input id="sPosOth" type="text" maxLength={20} placeholder="e.g. Dishwasher" autoComplete="off" aria-label="Position name"
              value={f.sPosOth} onChange={e => set('sPosOth', e.target.value, 'fPos')} /></div>
            <p className="ferr">{err('fPos')}</p></div>
          <div className={cls('fMethod')} hidden={kind !== 'adm'}><label htmlFor="sMethod">Sign-in method</label>
            <select className="fld" id="sMethod" value={f.sMethod} onChange={e => {
              set('sMethod', e.target.value, 'fMethod');
              // switching to Google needs a fresh link, unless the account was already Google
              setGLinked(x?.method === 'Google' && e.target.value === 'Google');
            }}>
              {SIGN_IN_METHOD.map(m => <option key={m} value={m}>{m}</option>)}
            </select>
            <p className="ferr"></p></div>
          <div className={cls('fStatus')} hidden={!x}><label htmlFor="sStatus">Status</label>
            <select className="fld" id="sStatus" value={f.sStatus} onChange={e => set('sStatus', e.target.value, 'fStatus')}>
              {ACCOUNT_STATUS.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
            <p className="fhint">{stHint}</p>
            <p className="ferr">{err('fStatus')}</p></div>
        </div>
        <div className={cls('fName')}><label htmlFor="sName">Full name</label>
          <input className="fld" id="sName" type="text" placeholder="e.g. Xiao Mei Ling" maxLength={100} autoComplete="off" value={f.sName} onChange={e => set('sName', e.target.value, 'fName')} />
          <p className="ferr">{err('fName')}</p></div>
        <div className="frow">
          <div className={cls('fEmail')} hidden={kind === 'gs'}><label htmlFor="sEmail">Email</label>
            <input className="fld" id="sEmail" type="text" placeholder="name@pangmamak.com" maxLength={254} autoComplete="off" value={f.sEmail} onChange={e => set('sEmail', e.target.value, 'fEmail')} />
            <p className="ferr">{err('fEmail')}</p></div>
          <div className={cls('fPhone')}><label htmlFor="sPhoneNum">Mobile phone</label>
            <div className="phonerow">
              <div className="combo cc">
                <input className="fld" id="sCc" type="text" autoComplete="off" aria-label="Country code · type to search"
                  value={ccQuery ?? (cc ? ccLabel(cc) : '')}
                  onFocus={e => { e.currentTarget.select(); setCcQuery(''); }}
                  onChange={e => setCcQuery(e.target.value)}
                  onBlur={() => setTimeout(() => setCcQuery(null), 120)}
                  onKeyDown={e => { if (e.key === 'Escape') { setCcQuery(null); e.currentTarget.blur(); } }} />
                <div className="clist" hidden={ccQuery === null}>
                  {ccList.length ? ccList.map(c => (
                    <button key={c[1]} type="button" onMouseDown={e => { e.preventDefault(); set('sCountry', c[1], 'fPhone'); setCcQuery(null); document.getElementById('sPhoneNum')?.focus(); }}>
                      {flag(c[1])} {c[0]}<span className="cp">+{c[2]}</span>
                    </button>
                  )) : <div className="none">No country matches</div>}
                </div>
              </div>
              <input className="fld" id="sPhoneNum" type="text" inputMode="numeric" placeholder="123456789" maxLength={15} autoComplete="off" value={f.sPhoneNum} onChange={e => set('sPhoneNum', e.target.value, 'fPhone')} />
            </div>
            <p className="ferr">{err('fPhone')}</p></div>
        </div>
        {/* nationality comes first: it decides whether the next field is an IC number (Malaysia) or a passport number */}
        <div className="frow">
          <div className={cls('fNat')}><label htmlFor="sNat">Nationality</label>
            <select className="fld" id="sNat" value={f.sNat} onChange={e => { set('sNat', e.target.value, 'fNat'); show('fNat'); if (f.sIc) show('fIc'); }}>
              <option value="">Choose…</option>
              {nationalities.map(n => <option key={n.code} value={n.code}>{n.name}</option>)}
            </select>
            <p className="ferr">{err('fNat')}</p></div>
          <div className={cls('fIc')}><label htmlFor="sIc">{my ? 'IC number' : 'Passport number'}</label>
            <input className="fld" id="sIc" type="text" placeholder={my ? '12 digits, no dashes' : 'e.g. A12345678'} maxLength={my ? 12 : 9} autoComplete="off"
              value={f.sIc} onChange={e => set('sIc', my ? e.target.value : e.target.value.toUpperCase(), 'fIc')} />
            <p className="ferr">{err('fIc')}</p></div>
        </div>
        <div className="frow">
          <div className={cls('fDob')}><label htmlFor="sDob">Date of birth</label>
            <DatePicker id="sDob" className="fld" years min="1900-01-01" max={dobMax()} value={f.sDob} onChange={v => { set('sDob', v, 'fDob'); show('fDob'); if (f.sIc) show('fIc'); }} />
            <p className="ferr">{err('fDob')}</p></div>
          <div className={cls('fGender')}><label htmlFor="sGender">Gender</label>
            <select className="fld" id="sGender" value={f.sGender} onChange={e => { set('sGender', e.target.value, 'fGender'); show('fGender'); }}>
              <option value="">Choose…</option>
              {(['M', 'F'] as const).map(g => <option key={g} value={g}>{label(GENDER, g)}</option>)}
            </select>
            <p className="ferr">{err('fGender')}</p></div>
        </div>
        <div className={cls('fPin')} hidden={!want.pin}><label htmlFor="sPin">{x ? 'New temporary' : 'Temporary'} 6 digit PIN</label>
          <div className="pinwrap">
            <input className="fld" id="sPin" type="text" inputMode="numeric" placeholder="••••••" maxLength={6} autoComplete="off" value={f.sPin} onChange={e => { set('sPin', e.target.value, 'fPin'); show('fPin'); }} />
            <button type="button" className="linkbtn" onClick={genPin}>Generate</button>
          </div>
          <p className="ferr">{err('fPin')}</p>
          <p className="fsuccess">PIN looks good</p></div>
        <div className={cls('fPw')} hidden={!want.password}><label htmlFor="sPw">{x ? 'New temporary' : 'Temporary'} password</label>
          <div className="pinwrap">
            <input className="fld" id="sPw" type="text" placeholder="At least 8 characters" maxLength={72} autoComplete="off" value={f.sPw} onChange={e => { set('sPw', e.target.value, 'fPw'); show('fPw'); }} />
            <button type="button" className="linkbtn" onClick={genPw}>Generate</button>
          </div>
          <p className="ferr">{err('fPw')}</p>
          <p className="fsuccess">Password meets all the rules</p></div>
        <div className="notebox" hidden={!google}>
          <div hidden={gLinked}>They will sign in with <b>Continue with Google</b> using this email · no password is stored. Their Google account must be linked before this can be saved.<br />
            <button type="button" className="btn btn-ghost" id="gBtn" disabled={gBusy} onClick={linkGoogle}>
              {gBusy ? <><span className="spinner" aria-hidden="true"></span>Opening Google…</> : <><svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.5a6.5 6.5 0 110 13 6.5 6.5 0 010-13z" style={{ fill: 'none', stroke: 'currentColor', strokeWidth: 1.3 }}></path><path d="M11.5 8H8M8 5.5v5" style={{ fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round' }}></path></svg>Continue with Google</>}
            </button>
            <p className="ferr" style={{ display: gErr || serverErrors.fMethod ? 'block' : 'none' }}>{gErr || serverErrors.fMethod}</p>
          </div>
          <div className="gok" hidden={!gLinked}><Icon d={P.tick} size={13} w={2} /><span>{gText}</span></div>
        </div>
        <div className="f" hidden={!(x && !resetting && (kind === 'gs' || (kind === 'adm' && f.sMethod === 'Password' && x.method === 'Password')))} style={{ marginTop: 14 }}>
          <button type="button" className="linkbtn" onClick={() => { setResetting(true); set(kind === 'gs' ? 'sPin' : 'sPw', ''); setTimeout(() => document.getElementById(kind === 'gs' ? 'sPin' : 'sPw')?.focus(), 0); }}>
            {kind === 'gs' ? 'Reset their PIN' : 'Reset their password'}
          </button>
          <span className="micro" style={{ display: 'inline', marginLeft: 8 }}>Tell them the new one · it works from their next sign in.</span>
        </div>
        <div className="notebox"><b>What each account can do</b> · An administrator manages ingredients, the menu, orders and purchase orders, and reads reports · general staff complete orders and record stock received, removed and counted. Only you approve purchase orders, make date range reports and manage staff.</div>
        <div className="mfoot">
          <button type="button" className="btn btn-ghost" onClick={close}>Cancel</button>
          <button type="button" className="btn btn-dark" disabled={gate || busy} onClick={save}>
            {busy ? <><span className="spinner" aria-hidden="true"></span>Saving…</> : gate ? 'Link Google to continue' : x ? 'Save changes' : 'Create account'}
          </button>
        </div>
      </div>
    </div>
  );
}

