// Your profile. Every role sees their identity card, their details and where they're signed in. The business owner
// also edits their name and email and the company, chooses how they sign in and can close the company account; an
// administrator who signs in with a password changes it here. Markup, CSS and copy follow design/profile.html;
// every check and save goes to the API, which writes each change to the audit trail.
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { User, Kind, go } from './api';
import { call, when, useModal, useCardToast, Icon, P } from './ui';
import { Form, hasErrors } from '../../shared/validate';
import { checkMe, checkCompanyProfile, checkPassword, avoidWords, strength, e164 } from '../../shared/profile';
import { BUSINESS_TYPES, GENDER, label, type SignInMethod } from '../../shared/codes';
import { countryByAlpha3 } from '../../shared/countries';
import { splitPhone } from './PhoneInput';
import CountryCombo from './CountryCombo';
import { googleCode } from './google';

type Session = { sid: string; name: string; mobile: boolean; ip: string; signedInAt: number | null; seenAt: number | null; current: boolean };
type Data = {
  id: string; kind: Kind; role: string; name: string; email: string | null; method: SignInMethod | 'PIN'; hasPassword: boolean;
  company: { name: string; type: string; phone: string; addr: string; code: string };
  memberSince: string; lastSignIn: number | null; sessions: Session[];
  // an administrator or general staff (as the business owner entered them)
  phone?: string; idNo?: string; nat?: string; gender?: string; dob?: string; position?: string | null;
};

// call the profile API
const send = (method: string, path: string, body?: object) => call('/api/profile', method, path, body);

// ---------- small helpers ----------

const MONS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dateOnly = (at: string) => `${Number(at.slice(8, 10))} ${MONS[Number(at.slice(5, 7)) - 1]} ${at.slice(0, 4)}`;
// a time from the sessions table (ms) as "Today · 09:02"
const stamp = (ms: number) => { const d = new Date(ms), p = (n: number) => String(n).padStart(2, '0'); return when(`${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:00`, false); };
// "active now" within 5 minutes, else when it was last used
const seen = (s: Session) => (s.current || (s.seenAt && Date.now() - s.seenAt < 300000) ? 'active now' : s.seenAt ? stamp(s.seenAt) : '');
const initials = (n: string) => n.split(' ').map(w => w.charAt(0)).join('').slice(0, 2).toUpperCase();

// the forms as they start from the saved record (Business_Owner keeps the owner's name and email only)
const meForm = (d: Data): Form => ({ sName: d.name, sEmail: d.email ?? '' });
const coForm = (d: Data): Form => {
  const ph = splitPhone(d.company.phone), listed = BUSINESS_TYPES.includes(d.company.type);
  return { coName: d.company.name, coType: listed ? d.company.type : 'oth', coTypeTxt: listed ? '' : d.company.type, coCountry: ph.iso, coPhoneNum: ph.national, coAddr: d.company.addr };
};
// what a field ends up as when saved (to tell whether anything changed)
const meSaved = (f: Form) => [f.sName.trim(), f.sEmail.trim().toLowerCase()].join('|');
const coSaved = (f: Form) => [f.coName.trim(), f.coType === 'oth' ? f.coTypeTxt.trim() : f.coType, e164(f.coCountry, f.coPhoneNum), f.coAddr.trim()].join('|');

export default function Profile({ me }: { me: User }) {
  const [data, setData] = useState<Data | null>(null);
  const modal = useModal<'close'>();
  const { toast, el: toastEl } = useCardToast();

  // load the profile
  async function load() {
    const r = await send('GET', '');
    if (r.status === 403) return go('/dashboard');
    if (r.ok) setData(r.data);
  }
  useEffect(() => { load(); }, []);

  // entrance animation once the page has its data
  const ready = !!data;
  useEffect(() => {
    if (!ready) return;
    document.documentElement.classList.add('anim');
    const t = setTimeout(() => document.documentElement.classList.remove('anim'), 2200);
    return () => clearTimeout(t);
  }, [ready]);

  if (!data) return null;

  // sign out one of your other devices
  async function signOutDevice(s: Session) {
    const r = await send('DELETE', '/sessions/' + encodeURIComponent(s.sid));
    if (!r.ok) return toast('Not signed out', r.data.error || 'Something went wrong. Try again.', 'err');
    await load();
    toast('Device signed out', `${s.name} will need your password next time.`);
  }

  return (
    <>
      {/* page header */}
      <div className="phead">
        <div>
          <div className="crumb">{me.companyName} · <b>Your profile</b></div>
          <h1>Your profile</h1>
          <p className="sub">{data.kind === 'BO' ? 'Your details, your company, and how you sign in.' : 'Your details and where you’re signed in. Ask your business owner to change them.'}</p>
        </div>
      </div>

      <div className="pgrid">
        {/* left: identity */}
        <div className="pcol">
          <section className="register glassP pcard idcard" style={{ '--d': '.08s' } as CSSProperties}>
            <div className="avbig">{initials(data.name)}</div>
            <div className="nm">{data.name}</div>
            <div className="em">{data.email ?? 'Signs in with a PIN on a shop device'}</div>
            <span className="badge" style={{ color: 'var(--inkbtn-fg)', background: 'var(--inkbtn)' }}>{data.role}</span>
            <div className="kv">
              <div><span>{data.kind === 'BO' ? 'Owner ID' : data.kind === 'AD' ? 'Administrator ID' : 'Staff ID'}</span><span className="sid">{data.id}</span></div>
              <div><span>Company</span><span>{data.company.name}</span></div>
              <div><span>Company code</span><span className="sid">{data.company.code}</span></div>
              <div><span>Member since</span><span>{dateOnly(data.memberSince)}</span></div>
              <div><span>Last sign in</span><span>{data.lastSignIn ? stamp(data.lastSignIn) : 'Never'}</span></div>
              <div><span>Sign-in method</span><span>{data.method === 'PIN' ? '6 digit PIN' : data.method}</span></div>
            </div>
          </section>
          <section className="register glassP pcard" style={{ '--d': '.14s' } as CSSProperties}>
            <div className="chd"><div><h2>Where you’re signed in</h2><div className="cs">Sign out of a device you don’t recognise.</div></div></div>
            {data.sessions.map(s => (
              <div className="sess" key={s.sid}>
                <span className="sico"><Icon d={s.mobile ? 'M5 1.5h6v13H5zM7 12.5h2' : 'M2.5 3.5h11v8h-11zM5.5 13.5h5'} size={15} /></span>
                <div><div className="sn">{s.current ? 'This device · ' : ''}{s.name}</div><div className="sd">{[s.ip, seen(s)].filter(Boolean).join(' · ')}</div></div>
                {!s.current && <button className="btn btn-ghost" onClick={() => signOutDevice(s)}>Sign out</button>}
              </div>
            ))}
          </section>
        </div>

        {/* right: forms (the business owner) or their details (an administrator or general staff) */}
        <div className="pcol">
          {data.kind === 'BO' ? <>
            <MeCard data={data} reload={load} toast={toast} />
            <CompanyCard data={data} reload={load} toast={toast} />
            <SecurityCard data={data} reload={load} toast={toast} />
            <section className="register glassP pcard" style={{ '--d': '.38s' } as CSSProperties}>
              <div className="chd"><div><h2>Close company account</h2><div className="cs">Every account of {data.company.name} stops working · your records are kept.</div></div></div>
              <div className="cfoot" style={{ marginTop: 0 }}><button type="button" className="btn btn-red-solid" onClick={() => modal.open('close')}>Close company account</button></div>
            </section>
          </> : <>
            <DetailsCard data={data} />
            {data.kind === 'AD' && data.method === 'Password' && <SecurityCard data={data} reload={load} toast={toast} />}
          </>}
        </div>
      </div>

      {/* close the company account: the password (or the company name for a Google account) and a confirmation */}
      <div className={'overlay' + (modal.shown ? ' open' : '')} hidden={!modal.name} onClick={e => { if (e.target === e.currentTarget) modal.close(); }}>
        {modal.name === 'close' && <CloseModal data={data} close={modal.close} />}
      </div>
      {toastEl}
    </>
  );
}

type CardProps = { data: Data; reload: () => Promise<void>; toast: (title: string, body: string, kind?: 'ok' | 'err') => void };

// a form card's checks: which fields show their message (after Save, then live), and server messages
function useChecks(check: (f: Form) => Form) {
  const [shown, setShown] = useState(false);
  const [server, setServer] = useState<Form>({});
  const card = useRef<HTMLElement>(null);
  return {
    card, shown, setShown, server, setServer,
    errors: (f: Form) => ({ ...check(f), ...server }),
    // shake the card and focus its first wrong field, like the mock
    shake() {
      const c = card.current;
      c?.classList.remove('shake'); void c?.offsetWidth; c?.classList.add('shake');
      setTimeout(() => c?.querySelector<HTMLElement>('.f.invalid .fld')?.focus(), 0);
    },
  };
}

// a field's box: red with its message once checks show
const fcls = (err: string | undefined, shown: boolean, extra = '') => 'f' + (shown && err ? ' invalid' : '') + extra;

// a Save button: a spinner while saving
const SaveButton = ({ busy, disabled, onClick, text = 'Save changes' }: { busy: boolean; disabled: boolean; onClick: () => void; text?: string }) => (
  <button type="button" className="btn btn-dark" disabled={disabled || busy} onClick={onClick}>{busy ? <><span className="spinner" aria-hidden="true"></span>Saving…</> : text}</button>
);

// ---------- personal details ----------

function MeCard({ data, reload, toast }: CardProps) {
  const [f, setF] = useState<Form>(meForm(data));
  const [busy, setBusy] = useState(false);
  const c = useChecks(form => checkMe(form, []));
  const errors = c.errors(f);
  const dirty = meSaved(f) !== meSaved(meForm(data));
  const set = (k: string, v: string, field: string) => { setF(p => ({ ...p, [k]: v })); c.setServer(({ [field]: _, ...rest }) => rest); };
  const err = (k: string) => (c.shown ? errors[k] ?? '' : '');

  async function save() {
    c.setShown(true);
    if (hasErrors(checkMe(f, []))) return c.shake();
    setBusy(true);
    const r = await send('PUT', '/me', f);
    setBusy(false);
    if (!r.ok) { c.setServer(r.data.errors ?? { fName: r.data.error || 'Something went wrong. Try again.' }); return c.shake(); }
    // what changed, in the mock's words
    const o = meForm(data), ch: string[] = [];
    if (f.sName.trim() !== o.sName) ch.push(`name ${o.sName} → ${f.sName.trim()}`);
    if (f.sEmail.trim().toLowerCase() !== o.sEmail.toLowerCase()) ch.push(`email ${o.sEmail} → ${f.sEmail.trim()} · confirmation sent`);
    c.setShown(false);
    await reload();
    toast('Profile updated', ch.join(' · ') + '.');
  }
  // the saved record is back on the form after a save or a discard
  useEffect(() => { setF(meForm(data)); }, [data]);

  return (
    <section className="register glassP pcard" ref={c.card} style={{ '--d': '.2s' } as CSSProperties}>
      <div className="chd"><div><h2>Personal details</h2><div className="cs">What staff and suppliers see on purchase orders and reports.</div></div></div>
      <div className="frow" style={{ marginTop: -14 }}>
        <div className={fcls(err('fName'), c.shown)}><label htmlFor="sName">Full name</label>
          <input className="fld" id="sName" type="text" maxLength={100} autoComplete="off" value={f.sName} onChange={e => set('sName', e.target.value, 'fName')} /><p className="ferr">{err('fName')}</p></div>
        <div className={fcls(err('fEmail'), c.shown)}><label htmlFor="sEmail">Email</label>
          <input className="fld" id="sEmail" type="text" maxLength={254} autoComplete="off" value={f.sEmail} onChange={e => set('sEmail', e.target.value, 'fEmail')} />
          <p className="fhint">Used to sign in · changing it will ask you to confirm the new address.</p><p className="ferr">{err('fEmail')}</p></div>
      </div>
      <div className="cfoot">
        <button type="button" className="btn btn-ghost" disabled={!dirty || busy} onClick={() => { setF(meForm(data)); c.setShown(false); c.setServer({}); toast('Changes discarded', 'Your saved details are back.'); }}>Discard changes</button>
        <SaveButton busy={busy} disabled={!dirty} onClick={save} />
      </div>
    </section>
  );
}

// ---------- company ----------

function CompanyCard({ data, reload, toast }: CardProps) {
  const [f, setF] = useState<Form>(coForm(data));
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const c = useChecks(checkCompanyProfile);
  const errors = c.errors(f);
  const dirty = coSaved(f) !== coSaved(coForm(data));
  const set = (k: string, v: string, field: string) => { setF(p => ({ ...p, [k]: v })); c.setServer(({ [field]: _, ...rest }) => rest); };
  const err = (k: string) => (c.shown ? errors[k] ?? '' : '');
  useEffect(() => { setF(coForm(data)); }, [data]);

  async function save() {
    c.setShown(true);
    if (hasErrors(checkCompanyProfile(f))) return c.shake();
    setBusy(true);
    const r = await send('PUT', '/company', f);
    setBusy(false);
    if (!r.ok) { c.setServer(r.data.errors ?? { fCoName: r.data.error || 'Something went wrong. Try again.' }); return c.shake(); }
    const o = coForm(data), ch: string[] = [];
    if (f.coName.trim() !== o.coName) ch.push(`name ${o.coName} → ${f.coName.trim()}`);
    if ((f.coType === 'oth' ? f.coTypeTxt.trim() : f.coType) !== (o.coType === 'oth' ? o.coTypeTxt : o.coType)) ch.push(`business type → ${f.coType === 'oth' ? f.coTypeTxt.trim() : f.coType}`);
    if (e164(f.coCountry, f.coPhoneNum) !== e164(o.coCountry, o.coPhoneNum)) ch.push('phone updated');
    if (f.coAddr.trim() !== o.coAddr) ch.push('address updated');
    c.setShown(false);
    await reload();
    toast('Company updated', `${ch.join(' · ')} · the letterhead on new purchase orders and reports uses this.`);
  }
  function copy() {
    navigator.clipboard?.writeText(data.company.code).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
    toast('Company code copied', `${data.company.code} · enter it on a shop device to enrol it.`);
  }

  return (
    <section className="register glassP pcard" ref={c.card} style={{ '--d': '.26s' } as CSSProperties}>
      <div className="chd"><div><h2>Company</h2><div className="cs">Appears on the letterhead of every purchase order and report.</div></div></div>
      <div className="frow" style={{ marginTop: -14 }}>
        <div className={fcls(err('fCoName'), c.shown)}><label htmlFor="coName">Company name</label>
          <input className="fld" id="coName" type="text" maxLength={100} autoComplete="off" value={f.coName} onChange={e => set('coName', e.target.value, 'fCoName')} /><p className="ferr">{err('fCoName')}</p></div>
        <div className={fcls(err('fCoType'), c.shown)}><label htmlFor="coType">Business type</label>
          <select className="fld" id="coType" value={f.coType} onChange={e => { set('coType', e.target.value, 'fCoType'); if (e.target.value === 'oth') setTimeout(() => document.getElementById('coTypeTxt')?.focus(), 0); }}>
            {BUSINESS_TYPES.map(t => <option key={t}>{t}</option>)}<option value="oth">Others</option>
          </select>
          <div className="oline" hidden={f.coType !== 'oth'}>Others: <input id="coTypeTxt" type="text" maxLength={30} placeholder="e.g. Catering" autoComplete="off" aria-label="Business type" value={f.coTypeTxt} onChange={e => set('coTypeTxt', e.target.value, 'fCoType')} /></div>
          <p className="ferr">{err('fCoType')}</p></div>
      </div>
      <div className="frow">
        <div className={fcls(err('fCoPhone'), c.shown)}><label htmlFor="coPhoneNum">Company phone</label>
          <div className="phonerow">
            <CountryCombo id="coCc" iso={f.coCountry} onPick={v => set('coCountry', v, 'fCoPhone')} next="coPhoneNum" />
            <input className="fld" id="coPhoneNum" type="text" inputMode="numeric" maxLength={15} autoComplete="off" value={f.coPhoneNum} onChange={e => set('coPhoneNum', e.target.value, 'fCoPhone')} />
          </div><p className="ferr">{err('fCoPhone')}</p></div>
        <div className={fcls(err('fCoAddr'), c.shown)}><label htmlFor="coAddr">Address</label>
          <input className="fld" id="coAddr" type="text" maxLength={255} autoComplete="off" value={f.coAddr} onChange={e => set('coAddr', e.target.value, 'fCoAddr')} /><p className="ferr">{err('fCoAddr')}</p></div>
      </div>
      <div className="codebox">
        <div><div className="micro" style={{ margin: '0 0 2px' }}>Company code</div><div className="cd">{data.company.code}</div></div>
        <div className="cx">Enter this on a shop device to enrol it · staff then sign in there with their name and PIN.</div>
        <button type="button" className="btn btn-ghost" style={{ padding: '9px 14px', fontSize: 13 }} onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>
      </div>
      <div className="cfoot">
        <button type="button" className="btn btn-ghost" disabled={!dirty || busy} onClick={() => { setF(coForm(data)); c.setShown(false); c.setServer({}); toast('Changes discarded', 'Your saved company details are back.'); }}>Discard changes</button>
        <SaveButton busy={busy} disabled={!dirty} onClick={save} />
      </div>
    </section>
  );
}

// ---------- sign-in & security ----------

function SecurityCard({ data, reload, toast }: CardProps) {
  const blank = { sMethod: data.method, sCur: '', sNew: '', sCon: '' };
  const [f, setF] = useState<Form>(blank);
  const [busy, setBusy] = useState(false);
  const [gLinked, setGLinked] = useState(false);
  const [gText, setGText] = useState('');
  const [gBusy, setGBusy] = useState(false);
  const words = avoidWords(data.name, data.company.name);
  const typing = f.sMethod === 'Password' && !!(f.sCur || f.sNew || f.sCon);
  // no password yet (a Google account switching to Password): there is no current password to type
  const pwCheck = (form: Form) => { const e = checkPassword(form, words); if (!data.hasPassword) delete e.fCur; return e; };
  const c = useChecks(form => (form.sMethod === 'Password' && (form.sCur || form.sNew || form.sCon) ? pwCheck(form) : {}));
  const errors = c.errors(f);
  const methodChanged = f.sMethod !== data.method;
  const gate = f.sMethod === 'Google' && methodChanged && !gLinked;
  const dirty = methodChanged || typing;
  const err = (k: string) => (c.shown ? errors[k] ?? '' : '');
  const set = (k: string, v: string) => { setF(p => ({ ...p, [k]: v })); c.setServer({}); };
  const meter = strength(f.sNew);
  const newOk = f.sNew && !pwCheck(f).fNew;

  // reset the card to the saved method with empty password boxes
  function reset() { setF({ sMethod: data.method, sCur: '', sNew: '', sCon: '' }); setGLinked(false); c.setShown(false); c.setServer({}); }

  // "Continue with Google": your own Google account, in Google's popup; the API checks it is your email's
  async function linkGoogle() {
    setGBusy(true);
    try {
      const r = await send('POST', '/google/link', { code: await googleCode() });
      if (!r.ok) throw new Error(r.data.error || 'Something went wrong. Try again.');
      setGLinked(true);
      setGText(`Google account linked · ${r.data.email} · ID ending ${r.data.ending}`);
      toast('Google account linked', `${r.data.email} signed in with Google · save to switch.`);
    } catch (e: any) {
      toast('Google not linked', e.message, 'err');
    }
    setGBusy(false);
  }

  async function save() {
    c.setShown(true);
    if (typing && hasErrors(pwCheck(f))) return c.shake();
    setBusy(true);
    const r = await send('PUT', '/security', f);
    setBusy(false);
    if (!r.ok) { c.setServer(r.data.errors ?? { fCur: r.data.error || 'Something went wrong. Try again.' }); return c.shake(); }
    const ch: string[] = [];
    if (methodChanged) ch.push(`sign-in method ${data.method} → ${f.sMethod === 'Google' ? 'Google · account linked' : 'Password'}`);
    if (typing) ch.push('password changed');
    reset();
    await reload();
    toast('Security updated', ch.join(' · ') + (typing ? ' · other devices will need to sign in again.' : '.'));
  }

  return (
    <section className="register glassP pcard" ref={c.card} style={{ '--d': '.32s' } as CSSProperties}>
      <div className="chd"><div><h2>{data.kind === 'BO' ? 'Sign-in & security' : 'Change your password'}</h2><div className="cs">{data.kind === 'BO' ? 'How you get into Yeo Inventory.' : 'Type your current password, then the new one twice.'}</div></div></div>
      <div className={fcls(err('fMethod'), c.shown)} style={{ marginTop: 0 }} hidden={data.kind !== 'BO'}><label htmlFor="sMethod">Sign-in method</label>
        <select className="fld" id="sMethod" value={f.sMethod} onChange={e => { set('sMethod', e.target.value); setGLinked(false); }}>
          <option value="Password">Email and password</option><option value="Google">Continue with Google</option>
        </select><p className="ferr">{err('fMethod')}</p></div>
      <div className="notebox" hidden={f.sMethod !== 'Google'}>
        <div hidden={gLinked || !methodChanged}>You will sign in with <b>Continue with Google</b> using {data.email} · your password will no longer work. Link your Google account to switch.<br />
          <button type="button" className="btn btn-ghost" id="gBtn" disabled={gBusy} onClick={linkGoogle}>
            {gBusy ? <><span className="spinner" aria-hidden="true"></span>Opening Google…</> : <><svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.5a6.5 6.5 0 110 13 6.5 6.5 0 010-13z" style={{ fill: 'none', stroke: 'currentColor', strokeWidth: 1.3 }}></path><path d="M11.5 8H8M8 5.5v5" style={{ fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round' }}></path></svg>Continue with Google</>}
          </button>
        </div>
        <div className="gok" hidden={!(gLinked || (f.sMethod === 'Google' && !methodChanged))}><Icon d={P.tick} size={13} w={2} /><span>{gLinked ? gText : `Google account linked · ${data.email}`}</span></div>
      </div>
      <div hidden={f.sMethod !== 'Password'}>
        <div className={fcls(err('fCur'), c.shown)} style={{ marginTop: 14 }} hidden={!data.hasPassword}><label htmlFor="sCur">Current password</label>
          <input className="fld" id="sCur" type="password" maxLength={72} autoComplete="current-password" value={f.sCur} onChange={e => set('sCur', e.target.value)} /><p className="ferr">{err('fCur')}</p></div>
        <div className="frow">
          <div className={fcls(err('fNew'), c.shown, ' pw' + (newOk ? ' ok' : ''))}><label htmlFor="sNew">New password</label>
            <input className="fld" id="sNew" type="password" maxLength={72} autoComplete="new-password" value={f.sNew} onChange={e => set('sNew', e.target.value)} />
            <div className="meter"><i style={{ width: meter * 20 + '%', background: meter < 3 ? 'var(--red)' : meter < 4 ? 'var(--amber)' : 'var(--green)' }}></i></div>
            <p className="fhint">8 to 72 characters with an upper and lower case letter, a number and a symbol</p><p className="ferr">{err('fNew')}</p><p className="fsuccess">Strong password</p></div>
          <div className={fcls(err('fCon'), c.shown)}><label htmlFor="sCon">Confirm new password</label>
            <input className="fld" id="sCon" type="password" maxLength={72} autoComplete="new-password" value={f.sCon} onChange={e => set('sCon', e.target.value)} /><p className="ferr">{err('fCon')}</p></div>
        </div>
      </div>
      <div className="cfoot">
        <button type="button" className="btn btn-ghost" disabled={!dirty || busy} onClick={reset}>Discard changes</button>
        <SaveButton busy={busy} disabled={!dirty || gate} onClick={save} text={gate ? 'Link Google to continue' : 'Save changes'} />
      </div>
    </section>
  );
}

// ---------- an administrator's or general staff's own details (read only) ----------

function DetailsCard({ data }: { data: Data }) {
  const rows: [string, string][] = [
    ['Full name', data.name],
    ...(data.email ? [['Email', data.email] as [string, string]] : []),
    ...(data.position ? [['Position', data.position] as [string, string]] : []),
    ['Mobile phone', data.phone ?? ''],
    ['Nationality', countryByAlpha3(data.nat ?? '')?.[0] ?? data.nat ?? ''],
    [data.nat === 'MYS' ? 'IC number' : 'Passport number', data.idNo ?? ''],
    ['Date of birth', data.dob ? dateOnly(data.dob) : ''],
    ['Gender', data.gender ? label(GENDER, data.gender) : ''],
  ];
  return (
    <section className="register glassP pcard" style={{ '--d': '.2s' } as CSSProperties}>
      <div className="chd"><div><h2>Your details</h2><div className="cs">Kept by your business owner · ask them to change anything here{data.kind === 'GS' ? ' or to reset your PIN' : ''}.</div></div></div>
      <div className="kv" style={{ marginTop: -6 }}>
        {rows.map(([k, v]) => <div key={k}><span>{k}</span><span>{v}</span></div>)}
      </div>
    </section>
  );
}

// ---------- close the company account ----------

function CloseModal({ data, close }: { data: Data; close: () => void }) {
  const google = data.method === 'Google';
  const [secret, setSecret] = useState('');
  const [sure, setSure] = useState(false);
  const [errors, setErrors] = useState<Form>({});
  const [busy, setBusy] = useState(false);

  async function confirm() {
    const local: Form = {};
    if (!secret.trim()) local.clPass = google ? 'Type your company name to confirm' : 'Enter your password';
    if (!sure) local.clConfirm = 'Tick the box to confirm';
    if (hasErrors(local)) return setErrors(local);
    setBusy(true);
    const r = await send('POST', '/close', google ? { companyName: secret, confirm: sure } : { password: secret, confirm: sure });
    setBusy(false);
    if (!r.ok) return setErrors(r.data.errors ?? { clPass: r.data.error || 'Something went wrong. Try again.' });
    location.href = '/login';
  }

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mCloseT">
      <div className="mb" style={{ paddingTop: 24 }}>
        <div className="dlg-icon"><Icon d={P.trash} size={18} /></div>
        <h2 id="mCloseT" style={{ margin: 0, fontFamily: 'var(--serif)', fontSize: 18, fontWeight: 700 }}>Close {data.company.name}’s account?</h2>
        <p className="dlgp">You, your administrators and your general staff are <b>signed out and can no longer sign in</b>. The records stay in the database. This cannot be undone from the app.</p>
        <div className={'f' + (errors.clPass ? ' invalid' : '')}>
          <label htmlFor="clPass">{google ? 'Type your company name' : 'Your password'}</label>
          <input className="fld" id="clPass" type={google ? 'text' : 'password'} maxLength={google ? 100 : 72} autoComplete={google ? 'off' : 'current-password'}
            value={secret} onChange={e => { setSecret(e.target.value); setErrors(({ clPass: _, ...rest }) => rest); }} />
          <p className="ferr">{errors.clPass}</p>
        </div>
        <div className={'f' + (errors.clConfirm ? ' invalid' : '')}>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontWeight: 400 }}>
            <input type="checkbox" checked={sure} onChange={e => { setSure(e.target.checked); setErrors(({ clConfirm: _, ...rest }) => rest); }} />
            I understand every account of {data.company.name} will stop working
          </label>
          <p className="ferr">{errors.clConfirm}</p>
        </div>
        <div className="mfoot">
          <button className="btn btn-ghost" style={{ padding: '11px 20px', fontSize: 13 }} onClick={close}>Cancel</button>
          <button className="btn btn-red-solid" disabled={busy} onClick={confirm}>{busy ? <><span className="spinner" aria-hidden="true"></span>Closing…</> : 'Close company account'}</button>
        </div>
      </div>
    </div>
  );
}
