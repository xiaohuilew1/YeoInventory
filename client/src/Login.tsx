// Sign in, register, company setup, staff join and forgot password.
// Markup, CSS and copy follow design/login.html; every check and save goes to the API.
import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, CSSProperties, FormEvent, ReactNode } from 'react';
import { api, User } from './api';
import Carousel from './Carousel';
import PhoneInput from './PhoneInput';
import { googleCode } from './google';
import { label, GENDER } from '../../shared/codes';
import { nationalities } from '../../shared/countries';
import { isMalaysian } from '../../shared/schemas';
import {
  Form, hasErrors, businessTypes, staffRoles, passwordRules,
  checkSignin, checkRegister, checkCompany, checkCode, checkJoin, checkForgot, checkNewPassword,
} from '../../shared/validate';
import './login.css';

type Step = 'auth' | 'reg' | 'otp' | 'votp' | 'company' | 'enroll' | 'forgot' | 'ccode' | 'join' | 'success';
type Staff = { id: string; name: string; role: string }; // General_Staff: GS0001 …, role = Position
type Device = { company: { name: string; code: string }; staff: Staff[] };

const EMPTY_FORM: Form = {
  siEmail: '', siPass: '', rgName: '', rgEmail: '', rgPass: '',
  cpName: '', cpType: '', cpTypeNew: '', cpCountry: 'MY', cpPhone: '', cpAddr: '',
  fgEmail: '', fgNew: '', ccode: '', jnName: '', jnRole: '', jnPin: '', jnPin2: '',
  jnEmail: '', jnIc: '', jnGender: '', jnDob: '', jnNationality: 'MYS', jnCountry: 'MY', jnPhone: '',
};
const WRONG_CODE = 'That code didn’t match. Check the newest email and try again.';
const CODE_EXPIRED = 'Code expired. Send a new code.';

// every check together, so typing in a field can clear its error as soon as it is valid
const allChecks = (f: Form) => ({
  ...checkSignin(f), ...checkRegister(f), ...checkCompany(f), ...checkCode(f),
  ...checkJoin(f), ...checkForgot(f), ...checkNewPassword(f),
});

// focus an element by CSS selector
const focus = (sel: string) => document.querySelector<HTMLElement>(sel)?.focus();

// shake a panel, like the mock does when something is wrong
function shake(id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.remove('shake');
  void el.offsetWidth;
  el.classList.add('shake');
}

// "pang@pangmamak.com" becomes "p•••@pangmamak.com"
function mask(email: string) {
  const [name, domain] = email.trim().split('@');
  return name.charAt(0) + '•••@' + (domain || 'mail.com');
}

// first word of a name, for "Welcome back, Pang."
const firstName = (name: string) => name.trim().split(' ')[0];

// a spinner in front of a button label while waiting for the API
const spin = (label: string) => <><span className="spinner" aria-hidden="true" />{label}</>;

export default function Login() {
  const [step, setStep] = useState<Step>(location.hash === '#register' ? 'reg' : 'auth');
  const [role, setRole] = useState<'owner' | 'staff'>(localStorage.getItem('yeo-last-role') === 'staff' ? 'staff' : 'owner');
  const [remembered, setRemembered] = useState(localStorage.getItem('yeo-last-email'));
  const [f, setF] = useState<Form>({ ...EMPTY_FORM, siEmail: remembered ?? '' });
  const [errors, setErrors] = useState<Form>({});
  const [busy, setBusy] = useState('');                 // which button shows a spinner
  const [stay, setStay] = useState(false);
  const [pwUpdated, setPwUpdated] = useState(false);
  const [fgStage, setFgStage] = useState(1);            // forgot password: 1 email · 2 check email · 3 new password
  const [fgStaff, setFgStaff] = useState(false);        // "Forgot PIN?" instead of "Forgot password?"
  const [fgsWho, setFgsWho] = useState<Staff | null>(null);
  const [fgsFromPin, setFgsFromPin] = useState(false);
  const [device, setDevice] = useState<Device | null>(null); // the company this shop device belongs to
  const [picked, setPicked] = useState<Staff | null>(null);  // the staff member typing their PIN
  const [pin, setPin] = useState('');
  const [pinMsg, setPinMsg] = useState('');
  const [locked, setLocked] = useState(false);
  const [signLock, setSignLock] = useState(''); // the lockout message after 3 wrong passwords
  const [user, setUser] = useState<User | null>(null);
  const [regFlow, setRegFlow] = useState(false);
  const [enrollOn, setEnrollOn] = useState(true);
  const [enrolled, setEnrolled] = useState(false);
  const [done, setDone] = useState({ title: '', sub: '' });

  // first load: entrance animation, leave if already signed in, load this device's staff, focus email
  useEffect(() => {
    document.documentElement.classList.add('anim');
    const t = setTimeout(() => document.documentElement.classList.remove('anim'), 2200);
    api('/me').then(r => { if (r.ok) location.replace('/dashboard'); });
    loadDevice(localStorage.getItem('yeo-device-code'));
    setTimeout(() => focus(remembered ? '#siPass' : '#siEmail'), 900);
    return () => clearTimeout(t);
  }, []);

  // fit the whole screen into the window: when the window is shorter than the design (about 950px),
  // shrink both cards evenly so nothing needs scrolling; full size when there is room
  useEffect(() => {
    const shell = document.querySelector<HTMLElement>('.shell');
    if (!shell) return;
    function fit() {
      shell!.style.zoom = '1';
      // a narrow window would stack the two cards (very tall), so keep them side by side at 880px and shrink instead
      const room = document.body.clientWidth - 32; // the page has 16px padding each side
      shell!.style.width = room < 880 ? '880px' : '';
      const needed = shell!.offsetHeight; // the tallest step sets this, so it doesn't change between steps
      const zoom = Math.min(1, innerHeight / needed, room / shell!.offsetWidth);
      shell!.style.zoom = String(zoom);
      // text at a small size can come out a few pixels taller: shrink by that little bit more
      const shown = shell!.getBoundingClientRect().height;
      if (shown > innerHeight) shell!.style.zoom = String((zoom * innerHeight) / shown);
    }
    fit();
    document.fonts?.ready.then(fit);
    addEventListener('resize', fit);
    return () => removeEventListener('resize', fit);
  }, []);

  // "#register" in the address bar opens the register screen
  useEffect(() => {
    const onHash = () => (location.hash === '#register' ? go('reg') : setStep(s => (s === 'reg' ? 'auth' : s)));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // show a step, then focus a field in it once the slide-in finishes
  function go(next: Step, focusSel?: string) {
    setStep(next);
    setErrors({});
    if (focusSel) setTimeout(() => focus(focusSel), 360);
  }

  // update a field, and clear its error once the new value passes the check
  function change(id: string, value: string) {
    const next = { ...f, [id]: value };
    setF(next);
    if (errors[id] && !allChecks(next)[id]) setErrors(({ [id]: _, ...rest }) => rest);
  }
  const bind = (id: string) => ({
    id, value: f[id], onChange: (e: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => change(id, e.target.value),
  });

  // show errors, shake the panel and focus the first bad field
  function fail(panel: string, errs: Form) {
    setErrors(errs);
    shake(panel);
    const first = Object.keys(errs)[0];
    if (first) document.getElementById(first)?.focus();
    return null;
  }

  // check the fields here first, then send them to the API; returns the reply when it worked
  async function submit(button: string, panel: string, local: Form, path: string, body: object) {
    if (hasErrors(local)) return fail(panel, local);
    setBusy(button);
    const r = await api(path, body);
    setBusy('');
    if (!r.ok) return fail(panel, r.data.errors ?? {});
    return r.data;
  }

  // switch between the Owner / Admin and Staff tabs
  function chooseRole(r: 'owner' | 'staff') {
    localStorage.setItem('yeo-last-role', r);
    setRole(r);
    setPicked(null);
    setErrors({});
  }

  // ---------- owner sign in ----------

  // step 1: email and password
  async function signIn(e: FormEvent) {
    e.preventDefault();
    setPwUpdated(false);
    setSignLock('');
    const local = checkSignin(f);
    if (hasErrors(local)) return fail('pane-signin', local);
    setBusy('si');
    const r = await api('/signin', { siEmail: f.siEmail, siPass: f.siPass, stay });
    setBusy('');
    // 3 wrong passwords in a row lock the account (a business owner for 15 minutes)
    if (r.data.lock) { setSignLock(r.data.lock); setErrors({}); return shake('pane-signin'); }
    if (!r.ok) return fail('pane-signin', r.data.errors ?? {});
    go('otp', '#otpBoxes input');
  }

  // step 2: the 6 digit code; when right, remember the email and offer device setup
  async function verifySignin(code: string) {
    const r = await api('/signin/code', { code });
    if (!r.ok) return r.data.error || WRONG_CODE;
    const u: User = r.data.user;
    localStorage.setItem('yeo-last-email', u.email ?? '');
    setRemembered(u.email);
    setUser(u);
    setRegFlow(false);
    setTimeout(openEnroll, 450);
    return '';
  }

  // "Continue with Google": Google's own popup, then the API finds the owner or Administrator linked to that account
  async function googleSignIn() {
    setSignLock('');
    setBusy('g');
    try {
      const r = await api('/google', { code: await googleCode(), stay });
      if (r.data.lock || !r.ok) { setSignLock(r.data.lock || r.data.error); shake('pane-signin'); }
      else {
        const u: User = r.data.user;
        setUser(u);
        setRegFlow(false);
        setTimeout(openEnroll, 450);
      }
    } catch (e: any) {
      setSignLock(e.message);
    }
    setBusy('');
  }

  // "Not you?" forgets the remembered email
  function notYou() {
    localStorage.removeItem('yeo-last-email');
    setRemembered(null);
    change('siEmail', '');
    setTimeout(() => focus('#siEmail'), 0);
  }

  // ---------- register ----------

  // step 1: name, email, password
  async function register(e: FormEvent) {
    e.preventDefault();
    const ok = await submit('rg', 'pane-register', checkRegister(f), '/register', { rgName: f.rgName, rgEmail: f.rgEmail, rgPass: f.rgPass });
    if (ok) {
      setRegFlow(true);
      go('votp', '#votpBoxes input');
    }
  }

  // step 2: the 6 digit code confirms the email
  async function verifyRegister(code: string) {
    const r = await api('/register/code', { code });
    if (!r.ok) return r.data.error || WRONG_CODE;
    setTimeout(() => go('company', '#cpName'), 450);
    return '';
  }

  // step 3: create the company (and the owner account), which also signs in
  async function setupCompany(e: FormEvent) {
    e.preventDefault();
    const body = { cpName: f.cpName, cpType: f.cpType, cpTypeNew: f.cpTypeNew, cpCountry: f.cpCountry, cpPhone: f.cpPhone, cpAddr: f.cpAddr };
    const ok = await submit('cp', 'st-company', checkCompany(f), '/company', body);
    if (ok) {
      setUser(ok.user);
      openEnroll();
    }
  }

  // ---------- device setup + success ----------

  // ask whether this device should let staff sign in with their PIN
  function openEnroll() {
    setEnrollOn(true);
    setEnrolled(false);
    go('enroll');
  }

  // save the choice: a shop device remembers the company code
  function enrollContinue() {
    if (!user) return;
    if (!enrollOn) return finish(user);
    localStorage.setItem('yeo-device-code', user.companyCode);
    loadDevice(user.companyCode);
    setEnrolled(true);
    setTimeout(() => finish(user), 1500);
  }

  // last screen: "Your company is ready" after registering, "You're in" after signing in
  function finish(u: User, isNew = regFlow) {
    setDone(isNew
      ? { title: 'Your company is ready', sub: `${u.companyName} is set up, ${firstName(u.name)}. Your company code is ${u.companyCode} · staff devices use it to join.` }
      : { title: 'You’re in', sub: `Welcome back, ${firstName(u.name)}.` });
    go('success');
  }

  // ---------- staff: shop device, join, PIN ----------

  // load the company and staff list for this shop device
  async function loadDevice(code: string | null) {
    if (!code) return setDevice(null);
    const r = await api('/staff?ccode=' + encodeURIComponent(code));
    if (r.ok) setDevice(r.data);
    else if (r.status === 404) {
      localStorage.removeItem('yeo-device-code');
      setDevice(null);
    }
  }

  // staff type the company code: this device becomes a shop device for that company
  async function enterCode() {
    const local = checkCode(f);
    if (hasErrors(local)) return setErrors(local);
    const r = await api('/staff?ccode=' + encodeURIComponent(f.ccode.trim()));
    if (!r.ok) return setErrors(r.data.errors ?? {});
    localStorage.setItem('yeo-device-code', r.data.company.code);
    setDevice(r.data);
    chooseRole('staff');
    go('auth');
  }

  // open the join form for a new staff member
  function openJoin() {
    setF(p => ({ ...p, jnName: '', jnRole: '', jnPin: '', jnPin2: '', jnEmail: '', jnIc: '', jnGender: '', jnDob: '', jnNationality: 'MYS', jnCountry: 'MY', jnPhone: '' }));
    go('join', '#jnName');
  }

  // create the staff account and sign in
  async function join(e: FormEvent) {
    e.preventDefault();
    if (!device) return;
    const body = {
      ccode: device.company.code, jnName: f.jnName, jnRole: f.jnRole, jnPin: f.jnPin, jnPin2: f.jnPin2, jnEmail: f.jnEmail,
      jnIc: f.jnIc, jnGender: f.jnGender, jnDob: f.jnDob, jnNationality: f.jnNationality, jnCountry: f.jnCountry, jnPhone: f.jnPhone,
    };
    const ok = await submit('jn', 'st-join', checkJoin(f), '/join', body);
    if (ok) {
      setUser(ok.user);
      loadDevice(device.company.code);
      setDone({ title: 'You’re in', sub: `Welcome, ${firstName(ok.user.name)}.` });
      go('success');
    }
  }

  // tap a staff profile to type their PIN
  function pickStaff(s: Staff) {
    setPicked(s);
    setPin('');
    setPinMsg('');
    setLocked(false);
  }

  // a key on the PIN pad; the 6th digit sends the PIN to the API
  async function pressKey(key: string) {
    if (locked || busy || !device || !picked) return;
    if (key === 'back') return setPin(pin.slice(0, -1));
    if (pin.length >= 6) return;
    const next = pin + key;
    setPin(next);
    if (next.length < 6) return;

    setBusy('pin');
    const r = await api('/pin', { ccode: device.company.code, staffId: picked.id, pin: next });
    setBusy('');
    if (r.ok) {
      setUser(r.data.user);
      return finish(r.data.user, false);
    }
    setPin('');
    shake('pinArea');
    setLocked(!!r.data.locked);
    setPinMsg(r.data.locked ? '' : r.data.error || '');
  }

  // ---------- forgot password / PIN ----------

  // open "Reset your password", or "Forgot your PIN?" for staff
  function openForgot(staff: boolean) {
    setFgStaff(staff);
    setFgStage(1);
    setF(p => ({ ...p, fgEmail: remembered ?? '', fgNew: '' }));
    setFgsFromPin(staff && !!picked);
    setFgsWho(staff ? picked : null);
    go('forgot', staff ? undefined : '#fgEmail');
  }

  // step 1: the email to reset
  async function sendReset(e: FormEvent) {
    e.preventDefault();
    const ok = await submit('fg', '', checkForgot(f), '/forgot', { fgEmail: f.fgEmail });
    if (ok) setFgStage(2);
  }

  // step 2: "Set a new password" (stands in for the link in the email)
  function toNewPassword() {
    setFgStage(3);
    setF(p => ({ ...p, fgNew: '' }));
    setTimeout(() => focus('#fgNew'), 200);
  }

  // step 3: save the new password, then back to sign in
  async function saveNewPassword() {
    const ok = await submit('fgs', '', checkNewPassword(f), '/reset', { fgNew: f.fgNew });
    if (ok) {
      setPwUpdated(true);
      chooseRole('owner');
      setF(p => ({ ...p, siEmail: remembered ?? p.fgEmail.trim(), siPass: '' }));
      go('auth', '#siPass');
    }
  }

  // back button on the "Forgot your PIN?" screens
  function forgotStaffBack() {
    if (fgsWho && !fgsFromPin) return setFgsWho(null);
    go('auth');
  }

  // ---------- sign in <-> register links ----------

  function toRegister() {
    if (location.hash !== '#register') location.hash = 'register';
    else go('reg');
  }
  function toSignin() {
    if (location.hash === '#register') location.hash = 'signin';
    else go('auth');
  }

  // props for one step: only the current step shows, the others slide away (CSS from the mock)
  const stepProps = (id: Step, offx?: string) => ({
    className: 'stepv',
    id: 'st-' + id,
    'data-off': step === id ? '0' : '1',
    style: offx ? ({ '--offx': offx, '--offy': '0px' } as CSSProperties) : undefined,
  });

  return (
    <div className="shell">
      <Carousel />

      <main className="panel">
        <div className="panel-mid"><div className="panel-inner">
          <div className="flow">

            {/* ===== sign in ===== */}
            <div {...stepProps('auth', '-26px')}>
              <section className="pane" id="pane-signin">
                <div className="roleseg" data-role={role}>
                  <span className="rpill" aria-hidden="true"></span>
                  <button type="button" aria-selected={role === 'owner'} onClick={() => chooseRole('owner')}>Owner / Admin</button>
                  <button type="button" aria-selected={role === 'staff'} onClick={() => chooseRole('staff')}>Staff</button>
                </div>

                {/* owner path */}
                <div hidden={role !== 'owner'}>
                  <h2>Welcome back</h2>
                  <p className="sub">Sign in to your company's stockroom.</p>
                  <div className="notein ok" hidden={!pwUpdated}><OkCircleIcon /><span>Password updated. Sign in with your new password.</span></div>
                  <button type="button" className="gbtn" disabled={busy === 'g'} onClick={googleSignIn}><span className="gmark">G</span><span>Continue with Google</span></button>
                  <div className="ordiv"><span>or</span></div>
                  <form noValidate onSubmit={signIn}>
                    <Field id="siEmail" label="Email" error={errors.siEmail}>
                      <div className="memchip" hidden={!remembered}>
                        <span className="av">{(remembered ?? 'A').charAt(0).toUpperCase()}</span>
                        <span className="em num">{remembered}</span>
                        <button type="button" className="notyou" onClick={notYou}>Not you?</button>
                      </div>
                      <div className="fwrap" hidden={!!remembered}>
                        <input className="fld" type="email" placeholder="name@company.com" autoComplete="email" {...bind('siEmail')} />
                      </div>
                    </Field>
                    <Field id="siPass" label="Password" error={errors.siPass}>
                      <Password id="siPass" value={f.siPass} onChange={v => change('siPass', v)} autoComplete="current-password" caps />
                    </Field>
                    <div className="rowline">
                      <div>
                        <label className="stay" htmlFor="stay">
                          <input type="checkbox" id="stay" checked={stay} onChange={e => setStay(e.target.checked)} /><span>Stay signed in</span>
                        </label>
                        <div className="staynote">Don't use on shared devices.</div>
                      </div>
                      <button type="button" className="linky" onClick={() => openForgot(false)}>Forgot password?</button>
                    </div>
                    <button type="submit" className="submit" disabled={busy === 'si'}>{busy === 'si' ? spin('Sign in…') : 'Sign in'}</button>
                    <div className="lockout" hidden={!signLock}><LockIcon /><span>{signLock}</span></div>
                  </form>
                </div>

                {/* staff path */}
                <div hidden={role !== 'staff'}>
                  {!device ? (
                    // this device has no company yet: ask for the company code
                    <div className="uncard">
                      <div className="uic"><DeviceIcon /></div>
                      <div className="ut">This device isn’t set up for staff sign-in.</div>
                      <div className="us">Enter your company code to continue.</div>
                      <div className={'f' + (errors.ccode ? ' invalid' : '')}>
                        <div className="coderow">
                          <input className="fld" id="ucode" type="text" placeholder="e.g. YEO-4821" autoComplete="off" spellCheck={false}
                            aria-label="Company code" value={f.ccode} onChange={e => change('ccode', e.target.value)}
                            onKeyDown={e => { if (e.key === 'Enter') enterCode(); }} />
                          <button type="button" className="submit" onClick={enterCode}>Continue</button>
                        </div>
                        <p className="ferr"><ErrIcon /><span>{errors.ccode}</span></p>
                      </div>
                    </div>
                  ) : (
                    <div>
                      <div className="devhd">
                        <span className="dn">{device.company.name} · <span>shop device</span></span>
                        <span className="vbadge"><ShieldIcon /><span>Verified device</span></span>
                      </div>
                      <h2>Who's working?</h2>
                      <p className="sub">Tap your name, then enter your PIN.</p>
                      <div className="profiles" hidden={!!picked}>
                        {device.staff.map(s => (
                          <button type="button" className="prof" key={s.id} onClick={() => pickStaff(s)}>
                            <span className="pav">{s.name.charAt(0).toUpperCase()}</span><span className="pn">{s.name}</span><span className="pr">{s.role}</span>
                          </button>
                        ))}
                        <button type="button" className="prof" onClick={openJoin}>
                          <span className="pav">+</span><span className="pn">New staff</span><span className="pr">Join this team</span>
                        </button>
                      </div>
                      {picked && (
                        <div id="pinArea">
                          <button type="button" className="backtop" onClick={() => setPicked(null)}><BackIcon /><span>Back</span></button>
                          <div className="pinwho">
                            <span className="pav">{picked.name.charAt(0).toUpperCase()}</span>
                            <div><div className="pn">{picked.name}</div><div className="pr">Enter your 6 digit PIN</div></div>
                          </div>
                          <div className="pindots" aria-label="PIN entry">
                            {[0, 1, 2, 3, 4, 5].map(i => <i key={i} className={i < pin.length ? 'on' : ''}></i>)}
                          </div>
                          <div className="pinpad">
                            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(d => (
                              <button type="button" key={d} disabled={locked} onClick={() => pressKey(d)}>{d}</button>
                            ))}
                            <button type="button" disabled style={{ opacity: 0, pointerEvents: 'none' }} aria-hidden="true"></button>
                            <button type="button" disabled={locked} onClick={() => pressKey('0')}>0</button>
                            <button type="button" disabled={locked} onClick={() => pressKey('back')} aria-label="Delete digit"><DeleteIcon /></button>
                          </div>
                          <div className="pinmsg">{pinMsg}</div>
                          <div className="lockout" hidden={!locked}>
                            <LockIcon /><span>Too many tries. Ask your business owner to reset your PIN.</span>
                          </div>
                        </div>
                      )}
                      <p className="helper" style={{ marginTop: 18 }}>Signs out automatically after inactivity.</p>
                      <div className="stafflinks">
                        <button type="button" className="linky" onClick={() => openForgot(true)}>Forgot PIN?</button>
                        <span aria-hidden="true">·</span>
                        <button type="button" className="linky" onClick={() => { setF(p => ({ ...p, ccode: '' })); go('ccode', '#ccode'); }}>Use a company code</button>
                      </div>
                    </div>
                  )}
                </div>
                <p className="swap" hidden={role === 'staff'}><span>New here?</span> <button type="button" onClick={toRegister}>Register your company</button></p>
              </section>
            </div>

            {/* ===== register ===== */}
            <div {...stepProps('reg', '26px')}>
              <section className="pane" id="pane-register">
                <h2>Create your account</h2>
                <p className="sub">Start counting your stockroom in minutes.</p>
                <form noValidate onSubmit={register}>
                  <button type="button" className="gbtn"><span className="gmark">G</span><span>Continue with Google</span></button>
                  <div className="ordiv"><span>or</span></div>
                  <Field id="rgName" label="Your name" error={errors.rgName}>
                    <div className="fwrap"><input className="fld" type="text" placeholder="Full name" autoComplete="name" {...bind('rgName')} /></div>
                  </Field>
                  <Field id="rgEmail" label="Email" error={errors.rgEmail}>
                    <div className="fwrap"><input className="fld" type="email" placeholder="name@company.com" autoComplete="email" {...bind('rgEmail')} /></div>
                  </Field>
                  <Field id="rgPass" label="Password" error={errors.rgPass}>
                    <Password id="rgPass" value={f.rgPass} onChange={v => change('rgPass', v)} autoComplete="new-password" caps />
                    <Rules value={f.rgPass} />
                  </Field>
                  <button type="submit" className="submit" disabled={busy === 'rg'}>{busy === 'rg' ? spin('…') : 'Create account'}</button>
                  <p className="legal">
                    <span>By continuing you agree to the <a href="#" onClick={e => e.preventDefault()}>Terms</a> and <a href="#" onClick={e => e.preventDefault()}>Privacy Policy</a>, in line with the Personal Data Protection Act 2010.</span>
                  </p>
                </form>
                <p className="swap"><span>Already registered?</span> <button type="button" onClick={toSignin}>Sign in</button></p>
              </section>
            </div>

            {/* ===== device setup ===== */}
            <div {...stepProps('enroll')}>
              <div className="ecard">
                <div hidden={enrolled}>
                  <div className="eic"><DeviceIcon /></div>
                  <h2 style={{ fontSize: 22 }}>Set up this device for staff sign-in?</h2>
                  <p className="sub">Staff on this device will sign in with their PIN. Only do this on devices that stay in your shop.</p>
                  <div className="simrow" style={{ margin: '0 0 18px' }}>
                    <span className="sl">Enable staff sign-in on this device</span>
                    <button type="button" className="switch" role="switch" aria-checked={enrollOn} onClick={() => setEnrollOn(!enrollOn)}><i></i></button>
                  </div>
                  <button type="button" className="submit" style={{ marginTop: 0 }} onClick={enrollContinue}>Continue</button>
                </div>
                <div hidden={!enrolled} className="okwrap" style={{ padding: '10px 0 4px' }}>
                  <div className="okring"><TickIcon size={26} /></div>
                  <h2 style={{ fontSize: 18 }}>Device registered to {user?.companyName}</h2>
                </div>
              </div>
            </div>

            {/* ===== sign in code ===== */}
            <div {...stepProps('otp')}>
              <button type="button" className="backtop" onClick={() => go('auth')}><BackIcon /><span>Back to sign in</span></button>
              <h2>Check your email</h2>
              <p className="sub"><span>We sent a 6 digit code to</span> <b className="num">{mask(f.siEmail)}</b><span>. It expires in 5 minutes.</span></p>
              <CodeBoxes id="otpBoxes" active={step === 'otp'} verify={verifySignin} />
            </div>

            {/* ===== register code ===== */}
            <div {...stepProps('votp')}>
              <button type="button" className="backtop" onClick={() => go('reg')}><BackIcon /><span>Back</span></button>
              <h2>Confirm your email</h2>
              <p className="sub"><span>We sent a 6 digit code to</span> <b className="num">{mask(f.rgEmail)}</b><span>. It expires in 5 minutes.</span></p>
              <CodeBoxes id="votpBoxes" active={step === 'votp'} verify={verifyRegister} />
            </div>

            {/* ===== company setup ===== */}
            <div {...stepProps('company')}>
              <h2>Set up your company</h2>
              <p className="sub">Tell us about your shop. You can change any of this later.</p>
              <form noValidate onSubmit={setupCompany}>
                <Field id="cpName" label="Shop name" error={errors.cpName}>
                  <div className="fwrap"><input className="fld" type="text" placeholder="e.g. Pang Mamak" autoComplete="organization" {...bind('cpName')} /></div>
                </Field>
                <Field id="cpType" label="Business type" error={errors.cpType}>
                  <select className="fld" {...bind('cpType')}
                    onChange={e => { change('cpType', e.target.value); if (e.target.value === '__new') setTimeout(() => focus('#cpTypeNew'), 0); }}>
                    <option value="" disabled hidden>Select a business type</option>
                    {businessTypes.map(t => <option key={t}>{t}</option>)}
                    <option value="__new">Others…</option>
                  </select>
                  <div className="oline" hidden={f.cpType !== '__new'}>
                    <span>Others:</span><input id="cpTypeNew" type="text" aria-label="Business type" value={f.cpTypeNew} onChange={e => change('cpTypeNew', e.target.value)} />
                  </div>
                </Field>
                <Field id="cpPhone" label="Shop phone" error={errors.cpPhone}>
                  <PhoneInput id="cpPhone" iso={f.cpCountry} phone={f.cpPhone} onIso={v => change('cpCountry', v)} onPhone={v => change('cpPhone', v)} />
                </Field>
                <Field id="cpAddr" label="Shop address" error={errors.cpAddr}>
                  <div className="fwrap"><input className="fld" type="text" placeholder="Street, city, state" autoComplete="street-address" {...bind('cpAddr')} /></div>
                </Field>
                <button type="submit" className="submit" disabled={busy === 'cp'}>{busy === 'cp' ? spin('Setting up…') : 'Finish setup'}</button>
              </form>
            </div>

            {/* ===== forgot password / PIN ===== */}
            <div {...stepProps('forgot')}>
              <div hidden={fgStaff}>
                <button type="button" className="backtop" onClick={() => go('auth')}><BackIcon /><span>Back to sign in</span></button>
                <div hidden={fgStage !== 1}>
                  <h2>Reset your password</h2>
                  <p className="sub">Tell us your email and we’ll send you a link to set a new one.</p>
                  <form noValidate onSubmit={sendReset}>
                    <Field id="fgEmail" label="Email" error={errors.fgEmail}>
                      <div className="fwrap"><input className="fld" type="email" placeholder="name@company.com" autoComplete="email" {...bind('fgEmail')} /></div>
                    </Field>
                    <button type="submit" className="submit" disabled={busy === 'fg'}>{busy === 'fg' ? spin('…') : 'Email me a reset link'}</button>
                  </form>
                </div>
                <div hidden={fgStage !== 2}>
                  <div className="bigmail"><MailIcon /></div>
                  <h2 style={{ textAlign: 'center' }}>Check your email</h2>
                  <p className="sub" style={{ textAlign: 'center' }}>
                    <span>We sent a link to</span> <b className="num">{f.fgEmail.trim()}</b><span> to set a new password. The link expires in 15 minutes.</span>
                  </p>
                  <button type="button" className="submit" onClick={toNewPassword}>Set a new password</button>
                </div>
                <div hidden={fgStage !== 3}>
                  <h2>Set a new password</h2>
                  <p className="sub">Choose a password you haven’t used before.</p>
                  <Field id="fgNew" label="New password" error={errors.fgNew}>
                    <Password id="fgNew" value={f.fgNew} onChange={v => change('fgNew', v)} autoComplete="new-password" />
                    <Rules value={f.fgNew} />
                  </Field>
                  <button type="button" className="submit" disabled={busy === 'fgs'} onClick={saveNewPassword}>{busy === 'fgs' ? spin('…') : 'Save new password'}</button>
                </div>
              </div>
              <div hidden={!fgStaff}>
                <button type="button" className="backtop" onClick={forgotStaffBack}><BackIcon /><span>Back</span></button>
                <div hidden={!!fgsWho}>
                  <h2>Forgot your PIN?</h2>
                  <p className="sub">Tap your name and we’ll sort it out.</p>
                  <div className="profiles">
                    {device?.staff.map(s => (
                      <button type="button" className="prof" key={s.id} onClick={() => setFgsWho(s)}>
                        <span className="pav">{s.name.charAt(0).toUpperCase()}</span><span className="pn">{s.name}</span><span className="pr">{s.role}</span>
                      </button>
                    ))}
                  </div>
                </div>
                <div hidden={!fgsWho}>
                  <h2>Ask your business owner</h2>
                  <p className="sub">Only the business owner or an administrator can reset {fgsWho ? fgsWho.name + '’s' : 'a'} PIN. It takes under a minute.</p>
                  <button type="button" className="outbtn" onClick={() => { chooseRole('owner'); go('auth', '#siEmail'); }}>Business owner here? Reset it now</button>
                </div>
              </div>
            </div>

            {/* ===== company code ===== */}
            <div {...stepProps('ccode')}>
              <button type="button" className="backtop" onClick={() => go('auth')}><BackIcon /><span>Back</span></button>
              <h2>Set up this device</h2>
              <p className="sub">Enter your company code to let staff sign in here.</p>
              <Field id="ccode" label="Company code" error={errors.ccode}>
                <div className="fwrap">
                  <input className="fld" type="text" placeholder="e.g. YEO-4821" autoComplete="off" spellCheck={false} {...bind('ccode')}
                    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); enterCode(); } }} />
                </div>
              </Field>
              <button type="button" className="submit" onClick={enterCode}>Continue</button>
              <p className="fhint" style={{ marginTop: 16 }}>No code? Ask your business owner.</p>
            </div>

            {/* ===== staff join ===== */}
            <div {...stepProps('join')}>
              <button type="button" className="backtop" onClick={() => go('auth')}><BackIcon /><span>Back</span></button>
              <h2>Join {device?.company.name}</h2>
              <p className="sub">Create your staff profile. You’ll sign in on this device with a 6 digit PIN.</p>
              <form noValidate onSubmit={join}>
                {/* the details General_Staff keeps (temporary layout until the Staff screen design arrives) */}
                <Field id="jnName" label="Your name" error={errors.jnName}>
                  <div className="fwrap"><input className="fld" type="text" placeholder="Full name" maxLength={100} autoComplete="name" {...bind('jnName')} /></div>
                </Field>
                <div className="jgrid">
                  <Field id="jnEmail" label="Email" error={errors.jnEmail}>
                    <div className="fwrap"><input className="fld" type="email" placeholder="name@email.com" maxLength={254} autoComplete="email" {...bind('jnEmail')} /></div>
                  </Field>
                  <Field id="jnRole" label="Position" error={errors.jnRole}>
                    <select className="fld" {...bind('jnRole')}>
                      <option value="" disabled hidden>Select your position</option>
                      {staffRoles.map(r => <option key={r}>{r}</option>)}
                    </select>
                  </Field>
                  {/* nationality first: Malaysia asks for an IC number, any other country for a passport number */}
                  <Field id="jnNationality" label="Nationality" error={errors.jnNationality}>
                    <select className="fld" {...bind('jnNationality')}>
                      {nationalities.map(n => <option key={n.code} value={n.code}>{n.name}</option>)}
                    </select>
                  </Field>
                  {isMalaysian(f.jnNationality) ? (
                    <Field id="jnIc" label="IC number" error={errors.jnIc}>
                      <div className="fwrap"><input className="fld" type="text" inputMode="numeric" maxLength={12} placeholder="12 digits, no dashes" autoComplete="off" {...bind('jnIc')}
                        onChange={e => change('jnIc', e.target.value.replace(/[\s-]/g, ''))} /></div>
                    </Field>
                  ) : (
                    <Field id="jnIc" label="Passport number" error={errors.jnIc}>
                      <div className="fwrap"><input className="fld" type="text" maxLength={20} placeholder="e.g. A12345678" autoComplete="off" {...bind('jnIc')}
                        onChange={e => change('jnIc', e.target.value.replace(/[\s-]/g, '').toUpperCase())} /></div>
                    </Field>
                  )}
                  <Field id="jnDob" label="Date of birth" error={errors.jnDob}>
                    <div className="fwrap"><input className="fld" type="date" {...bind('jnDob')} /></div>
                  </Field>
                  <Field id="jnGender" label="Gender" error={errors.jnGender}>
                    <select className="fld" {...bind('jnGender')}>
                      <option value="" disabled hidden>Select</option>
                      {Object.keys(GENDER).map(g => <option key={g} value={g}>{label(GENDER, g)}</option>)}
                    </select>
                  </Field>
                </div>
                <Field id="jnPhone" label="Phone" error={errors.jnPhone}>
                  <PhoneInput id="jnPhone" iso={f.jnCountry} phone={f.jnPhone} onIso={v => change('jnCountry', v)} onPhone={v => change('jnPhone', v)} />
                </Field>
                <div className="jgrid">
                  <Field id="jnPin" label="6 digit PIN" error={errors.jnPin}>
                    <div className="fwrap"><input className="fld" type="password" inputMode="numeric" maxLength={6} autoComplete="off" {...bind('jnPin')}
                      onChange={e => change('jnPin', e.target.value.replace(/\D/g, ''))} /></div>
                  </Field>
                  <Field id="jnPin2" label="Confirm PIN" error={errors.jnPin2}>
                    <div className="fwrap"><input className="fld" type="password" inputMode="numeric" maxLength={6} autoComplete="off" {...bind('jnPin2')}
                      onChange={e => change('jnPin2', e.target.value.replace(/\D/g, ''))} /></div>
                  </Field>
                </div>
                <button type="submit" className="submit" disabled={busy === 'jn'}>{busy === 'jn' ? spin('…') : 'Join team'}</button>
              </form>
            </div>

            {/* ===== success ===== */}
            <div {...stepProps('success')}>
              <div className="okwrap">
                <div className="okring"><TickIcon size={30} /></div>
                <h2>{done.title}</h2>
                <p className="sub" style={{ marginBottom: 6 }}>{done.sub}</p>
                <button type="button" className="submit" style={{ maxWidth: 280, margin: '14px auto 0' }} disabled={busy === 'ok'}
                  onClick={() => { setBusy('ok'); location.href = '/dashboard'; }}>
                  {busy === 'ok' ? <span className="spinner" aria-hidden="true" /> : 'Open dashboard →'}
                </button>
              </div>
            </div>

          </div>
        </div></div>

        <div className="pfoot">
          <span className="sup num">support@yeoinventory.my</span>
        </div>
      </main>
    </div>
  );
}

// a labelled field with its red error line underneath
function Field({ id, label, error, children }: { id: string; label: string; error?: string; children: ReactNode }) {
  return (
    <div className={'f' + (error ? ' invalid' : '')}>
      <label htmlFor={id}>{label}</label>
      {children}
      <p className="ferr"><ErrIcon /><span>{error}</span></p>
    </div>
  );
}

// password box with the show/hide eye and (optionally) the Caps Lock warning
function Password({ id, value, onChange, autoComplete, caps = false }:
  { id: string; value: string; onChange: (v: string) => void; autoComplete: string; caps?: boolean }) {
  const [show, setShow] = useState(false);
  const [capsOn, setCapsOn] = useState(false);
  const watchCaps = (e: React.KeyboardEvent) => setCapsOn(e.getModifierState('CapsLock'));
  return (
    <>
      <div className="fwrap haseye">
        <input className="fld" id={id} type={show ? 'text' : 'password'} autoComplete={autoComplete} value={value}
          onChange={e => onChange(e.target.value)} onKeyDown={watchCaps} onKeyUp={watchCaps} onBlur={() => setCapsOn(false)} />
        <button type="button" className="eye" aria-label="Show password" aria-pressed={show}
          onClick={() => { setShow(!show); focus('#' + id); }}>
          {show ? <EyeOffIcon /> : <EyeIcon />}
        </button>
      </div>
      {caps && <p className={'caps' + (capsOn ? ' on' : '')}><CapsIcon /><span>Caps Lock is on</span></p>}
    </>
  );
}

// the live password checklist: each rule turns green once met
function Rules({ value }: { value: string }) {
  const met = passwordRules(value);
  const rows: [keyof typeof met, string][] = [
    ['len', 'At least 8 characters'], ['up', 'One uppercase letter'], ['low', 'One lowercase letter'],
    ['num', 'One number'], ['sym', 'One special character (like ! or #)'],
  ];
  return (
    <div className="reqs">
      {rows.map(([key, text]) => (
        <div key={key} className={'req' + (met[key] ? ' met' : '')}><span className="box"><SmallTick /></span>{text}</div>
      ))}
    </div>
  );
}

// six boxes for the 6 digit code, with the 30 second resend wait and 5 minute expiry
function CodeBoxes({ id, active, verify }: { id: string; active: boolean; verify: (code: string) => Promise<string> }) {
  const boxes = useRef<(HTMLInputElement | null)[]>([]);
  const [digits, setDigits] = useState(['', '', '', '', '', '']);
  const [msg, setMsg] = useState({ text: '', ok: false });
  const [bad, setBad] = useState(false);
  const [expired, setExpired] = useState(false);
  const [left, setLeft] = useState(30);
  const [round, setRound] = useState(0); // goes up each time a new code is sent

  // clear the message each time the screen opens
  useEffect(() => { if (active) setMsg({ text: '', ok: false }); }, [active]);

  // when the screen opens or a new code is sent: empty boxes, count down to resend, expire after 5 minutes
  useEffect(() => {
    if (!active) return;
    setDigits(['', '', '', '', '', '']);
    setBad(false);
    setExpired(false);
    setLeft(30);
    const tick = setInterval(() => setLeft(s => Math.max(0, s - 1)), 1000);
    const expire = setTimeout(() => { setExpired(true); setMsg({ text: CODE_EXPIRED, ok: false }); }, 5 * 60 * 1000);
    return () => { clearInterval(tick); clearTimeout(expire); };
  }, [active, round]);

  // type or paste digits from box i onwards; a full code is checked straight away
  function fill(i: number, raw: string) {
    const typed = raw.replace(/\D/g, '').slice(0, 6 - i).split('');
    const next = [...digits];
    if (!typed.length) next[i] = '';
    typed.forEach((c, k) => { next[i + k] = c; });
    setDigits(next);
    boxes.current[Math.min(i + typed.length, 5)]?.focus();
    if (next.join('').length === 6) check(next.join(''));
  }

  // backspace in an empty box jumps back one box
  function backspace(e: React.KeyboardEvent, i: number) {
    if (e.key !== 'Backspace' || digits[i] || i === 0) return;
    e.preventDefault();
    const next = [...digits];
    next[i - 1] = '';
    setDigits(next);
    boxes.current[i - 1]?.focus();
  }

  // ask the API if the code is right
  async function check(code: string) {
    const error = await verify(code);
    if (!error) {
      setBad(false);
      setMsg({ text: '✓', ok: true });
      return;
    }
    setBad(true);
    setMsg({ text: error, ok: false });
    if (error === CODE_EXPIRED) return setExpired(true);
    shake(id);
    setTimeout(() => { setDigits(['', '', '', '', '', '']); boxes.current[0]?.focus(); }, 350);
  }

  // "Send a new code": restart the timers on the server and here
  async function resend() {
    if (left > 0) return;
    await api('/code/resend', {});
    setRound(r => r + 1);
    setMsg({ text: 'New code sent', ok: true });
    setTimeout(() => setMsg(m => (m.text === 'New code sent' ? { text: '', ok: false } : m)), 1800);
    setTimeout(() => boxes.current[0]?.focus(), 0);
  }

  return (
    <>
      <div className={'otpboxes' + (bad ? ' err' : '') + (expired ? ' expired' : '')} id={id}>
        {digits.map((d, i) => (
          <input key={i} ref={el => { boxes.current[i] = el; }} className="otp" type="tel" inputMode="numeric" maxLength={1}
            autoComplete={i === 0 ? 'one-time-code' : 'off'} aria-label={'Digit ' + (i + 1)} value={d} disabled={expired}
            onChange={e => fill(i, e.target.value)} onKeyDown={e => backspace(e, i)}
            onPaste={e => { e.preventDefault(); fill(i, e.clipboardData.getData('text')); }} />
        ))}
      </div>
      <div className="otperr" style={msg.ok ? { color: 'var(--ok)' } : undefined}>{msg.text}</div>
      <button type="button" className="resend" disabled={left > 0} onClick={resend}>
        {left > 0 ? `Send a new code (${left}s)` : 'Send a new code'}
      </button>
    </>
  );
}

// ---------- icons (SVG paths copied from the mock) ----------

const stroke = (width: number): CSSProperties => ({ fill: 'none', stroke: 'currentColor', strokeWidth: width, strokeLinecap: 'round', strokeLinejoin: 'round' });

const ErrIcon = () => <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 14A6 6 0 108 2a6 6 0 000 12zM8 5v3.5M8 11v.2" style={stroke(1.5)} /></svg>;
const BackIcon = () => <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M9.5 3.5 5 8l4.5 4.5" style={stroke(1.6)} /></svg>;
const SmallTick = () => <svg width="8" height="8" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 8.5L6 12l7.5-8" style={stroke(2.4)} /></svg>;
const TickIcon = ({ size }: { size: number }) => <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 8.5L6 12l7.5-8" style={{ ...stroke(2), stroke: 'var(--ok)' }} /></svg>;
const OkCircleIcon = () => <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 14A6 6 0 108 2a6 6 0 000 12zM5.4 8.2 7.2 10l3.4-4" style={stroke(1.5)} /></svg>;
const CapsIcon = () => <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2L2.5 8h3v5h5V8h3z" style={{ ...stroke(1.3), strokeLinecap: undefined }} /></svg>;
const EyeIcon = () => <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z" style={{ ...stroke(1.3), strokeLinecap: undefined }} /><circle cx="8" cy="8" r="2" style={{ fill: 'none', stroke: 'currentColor', strokeWidth: 1.3 }} /></svg>;
const EyeOffIcon = () => <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z" style={{ ...stroke(1.3), strokeLinecap: undefined }} /><path d="M3 13L13 3" style={stroke(1.3)} /></svg>;
const DeviceIcon = () => <svg width="19" height="19" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 1.5h7a1 1 0 011 1v11a1 1 0 01-1 1h-7a1 1 0 01-1-1v-11a1 1 0 011-1zM7 12.5h2" style={stroke(1.2)} /></svg>;
const ShieldIcon = () => <svg width="10" height="10" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.5l5 2v4c0 3.2-2.1 5.6-5 7-2.9-1.4-5-3.8-5-7v-4zM5.8 8l1.6 1.6L10.5 6.5" style={stroke(1.5)} /></svg>;
const MailIcon = () => <svg width="28" height="28" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18v12H3zM3 7l9 6 9-6" style={stroke(1.5)} /></svg>;
const LockIcon = () => <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 7V5.5a3.5 3.5 0 017 0V7M3.5 7h9v6.5h-9z" style={{ ...stroke(1.4), strokeLinecap: undefined }} /></svg>;
const DeleteIcon = () => <svg width="19" height="19" viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 3.5h8v9h-8L2 8zM7.5 6l4 4M11.5 6l-4 4" style={stroke(1.3)} /></svg>;
