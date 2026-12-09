// The searchable country-code box of design/staff.html and design/profile.html: shows "🇲🇾 +60"; focusing it
// lists every country (Malaysia first), typing searches by name or code, a click picks one.
import { useState } from 'react';
import { countries, countryOf, searchCountries, type Country } from '../../shared/countries';

// a country's flag from its ISO code (MY → 🇲🇾)
export const flag = (iso: string) => String.fromCodePoint(0x1f1e6 + iso.charCodeAt(0) - 65, 0x1f1e6 + iso.charCodeAt(1) - 65);
const label = (c?: Country) => (c ? `${flag(c[1])} +${c[2]}` : '');

export default function CountryCombo({ id, iso, onPick, next }: { id: string; iso: string; onPick: (iso: string) => void; next?: string }) {
  const [query, setQuery] = useState<string | null>(null); // the search text while the list is open
  const list = query === null ? [] : query.trim() ? searchCountries(query) : [countryOf('MY')!, ...countries.filter(c => c[1] !== 'MY')];
  return (
    <div className="combo cc">
      <input className="fld" id={id} type="text" autoComplete="off" aria-label="Country code · type to search"
        value={query ?? label(countryOf(iso))}
        onFocus={e => { e.currentTarget.select(); setQuery(''); }}
        onChange={e => setQuery(e.target.value)}
        onBlur={() => setTimeout(() => setQuery(null), 120)}
        onKeyDown={e => { if (e.key === 'Escape') { setQuery(null); e.currentTarget.blur(); } }} />
      <div className="clist" hidden={query === null}>
        {list.length ? list.map(c => (
          <button key={c[1]} type="button" onMouseDown={e => { e.preventDefault(); onPick(c[1]); setQuery(null); if (next) document.getElementById(next)?.focus(); }}>
            {flag(c[1])} {c[0]}<span className="cp">+{c[2]}</span>
          </button>
        )) : <div className="none">No country matches</div>}
      </div>
    </div>
  );
}
