// Logika domenowa: terminy, płatności cykliczne, harmonogram, kalendarz .ics
import { store } from './store.js';
import { CYKLE, addMonths, today, daysUntil, round2, fmtMonth, uid } from './util.js';

export const months = (p) => CYKLE[p.cykl]?.m || 0;

/** Moduły, które można wyłączyć. Wyłączony moduł znika z menu i listy spraw, a jego dane zostają jako archiwum. */
export const MODULY = {
  terminy: { nazwa: 'Terminy', opis: 'ważność dokumentów, przeglądy i OC auta, gwarancje, badania' },
  wspoldzielone: { nazwa: 'Współdzielone subskrypcje', opis: 'rozliczenia za konta rodzinne (YouTube, Spotify…)' },
  najem: { nazwa: 'Najem', opis: 'ewidencja najmu mieszkania, podatek, umowy i kaucje' },
};

/**
 * Czy moduł jest włączony. Decyzja użytkownika (zapisana w arkuszu) ma pierwszeństwo.
 * Bez decyzji: Najem włączony tylko wtedy, gdy w ostatnich 3 miesiącach był jakiś miesiąc najmu.
 */
export function modulWlaczony(m) {
  const v = store.opcja('modul.' + m);
  if (v !== undefined) return v === '1';
  if (m === 'najem') {
    const ostatni = store.all('najem').map((r) => r.okres).sort().pop();
    return !!ostatni && ostatni >= addMonths(today(), -3).slice(0, 7);
  }
  return true;
}

// ---------------------------------------------------------------- grupy w archiwum
/** Grupa przeniesiona do archiwum (np. po sprzedaży mieszkania) – znika z list, kafelków i prognoz, historia zostaje. */
export const grupaArch = (g) => store.opcja('grupa.arch.' + g) === '1';
/** Pozycja liczy się do terminów i prognoz: aktywna i nie w zarchiwizowanej grupie. */
export const czynna = (p) => !!p.aktywna && !grupaArch(p.grupa);

// ---------------------------------------------------------------- zmienne kwoty
/** Ostatnia i średnia kwota z historii (do 6 ostatnich zapłat). */
export function szacunek(p) {
  const h = store.all('historia')
    .filter((x) => x.platnoscId === p.id && x.kwota !== null && x.kwota !== undefined)
    .sort((a, b) => (a.dataZaplaty < b.dataZaplaty ? 1 : -1)).slice(0, 6);
  if (!h.length) return null;
  return { ostatnia: h[0].kwota, srednia: round2(h.reduce((s, x) => s + x.kwota, 0) / h.length), n: h.length };
}

/** Kwota do prognoz: stała kwota albo średnia z historii (szac = true). */
export function kwotaPrognoza(p) {
  if (p.typ === 'zadanie') return null;
  if (p.kwota !== null && p.kwota !== undefined) return { k: p.kwota, szac: false };
  const s = szacunek(p);
  return s ? { k: s.srednia, szac: true } : null;
}

/** Kolejny termin po zapłacie; '' gdy jednorazowa. */
export function nextTermin(p) {
  const m = months(p);
  return m ? addMonths(p.termin, m) : '';
}

/** Oznacza pozycję jako zapłaconą: wpis do historii + przesunięcie terminu. Zwraca funkcję cofającą. */
export function markPaid(p, { data = today(), kwota = p.kwota, uwagi = '', auto = 0 } = {}) {
  const before = { ...p };
  const histId = `${p.id}-${p.termin || data}`;
  store.upsert('historia', {
    id: histId, platnoscId: p.id, nazwa: p.nazwa, grupa: p.grupa, termin: p.termin,
    dataZaplaty: data, kwota, auto, uwagi,
  }, { silent: true });
  const nt = nextTermin(p);
  const patch = { ...p };
  if (!nt) patch.aktywna = 0;
  else {
    patch.termin = nt;
    if (p.koniec && nt > p.koniec) patch.aktywna = 0;
  }
  store.upsert('platnosci', patch);
  return () => {
    store.remove('historia', histId);
    store.upsert('platnosci', before);
  };
}

/** Płatności automatyczne (polecenie zapłaty, subskrypcje) – przesuń termin po jego upływie. */
export function rollAutomatic() {
  if (!store.settings.autoPrzesuwaj) return 0;
  const t = today();
  let n = 0;
  for (const p0 of store.all('platnosci')) {
    let p = { ...p0 };
    if (p.sposob !== 'auto' || !czynna(p) || !p.termin || !months(p)) continue;
    let guard = 0;
    while (p.aktywna && p.termin < t && guard++ < 60) {
      store.upsert('historia', {
        id: `${p.id}-${p.termin}`, platnoscId: p.id, nazwa: p.nazwa, grupa: p.grupa, termin: p.termin,
        dataZaplaty: p.termin, kwota: p.kwota, auto: 1, uwagi: 'płatność automatyczna',
      }, { silent: true });
      const nt = nextTermin(p);
      p = { ...p, termin: nt, aktywna: p.koniec && nt > p.koniec ? 0 : 1 };
      n++;
    }
    if (p.termin !== p0.termin) store.upsert('platnosci', p, { silent: true });
  }
  if (n) store.changed();
  return n;
}

/** Miesięczny koszt stały (średnio) – suma kwota/cykl dla aktywnych opłat cyklicznych. */
export function monthlyCost(grupa) {
  let s = 0;
  for (const p of store.all('platnosci')) {
    const kp = kwotaPrognoza(p);
    if (!czynna(p) || !kp || !months(p) || p.zwrot) continue; // zwracane przez firmę – nie są Twoim kosztem
    if (grupa && p.grupa !== grupa) continue;
    s += kp.k / months(p);
  }
  return round2(s);
}

/** Grupy płatności; domyślnie bez zarchiwizowanych. */
export const groups = (zArchiwum = false) =>
  [...new Set(store.all('platnosci').map((p) => p.grupa).filter(Boolean))].filter((g) => zArchiwum || !grupaArch(g));
export const groupsArch = () => groups(true).filter(grupaArch);

/**
 * Wszystkie zbliżające się/zaległe zobowiązania z różnych modułów – do kafelków, listy spraw i przypomnień.
 * Zwraca [{key, kind, title, sub, date, amount, days, ref}]
 */
export function agenda(horizonDays = 45) {
  const t = today();
  const items = [];
  for (const p of store.all('platnosci')) {
    if (!czynna(p) || !p.termin) continue;
    const d = daysUntil(p.termin, t);
    if (d > horizonDays) continue;
    const kp = kwotaPrognoza(p);
    items.push({ key: 'p:' + p.id, kind: p.typ === 'zadanie' ? 'zadanie' : 'platnosc', title: p.nazwa, sub: p.grupa,
      date: p.termin, amount: kp ? kp.k : null, szac: !!kp?.szac, days: d, auto: p.sposob === 'auto', ref: p });
  }
  for (const r of modulWlaczony('terminy') ? store.all('terminy') : []) {
    if (!r.aktywny || !r.data) continue;
    const d = daysUntil(r.data, t);
    if (d > oknoTerminu(r)) continue;
    items.push({ key: 't:' + r.id, kind: 'termin', title: r.nazwa + (r.osoba ? ` – ${r.osoba}` : ''), sub: r.kategoria || 'Terminy',
      date: r.data, amount: null, days: d, ref: r });
  }
  for (const n of modulWlaczony('najem') ? store.all('najem') : []) {
    if (n.terminUS && !n.zaplaconoUS && n.podatek) {
      const d = daysUntil(n.terminUS, t);
      if (d <= horizonDays) items.push({ key: 'us:' + n.id, kind: 'podatek', title: `Podatek od najmu (ryczałt) – ${fmtMonth(n.okres)}`,
        sub: n.lokal, date: n.terminUS, amount: n.podatek, days: d, ref: n });
    }
    if (n.terminPlatnosci && !n.zaplacono) {
      const d = daysUntil(n.terminPlatnosci, t);
      if (d <= horizonDays) items.push({ key: 'nj:' + n.id, kind: 'wplyw', title: `Czynsz od najemcy – ${fmtMonth(n.okres)}`,
        sub: n.lokal, date: n.terminPlatnosci, amount: round2((n.czynsz || 0) + (n.garaz || 0)), days: d, ref: n });
    }
  }
  for (const w of modulWlaczony('wspoldzielone') ? store.all('wspoldzielone') : []) {
    if (w.status === 'do_zaplaty' && w.od) {
      const d = daysUntil(w.od, t);
      items.push({ key: 'w:' + w.id, kind: 'wplyw', title: `${w.usluga} – składka: ${w.osoba}`, sub: 'Współdzielone',
        date: w.od, amount: w.kwota, days: d, ref: w });
    } else if (w.do && w.status !== 'wlasciciel') {
      const d = daysUntil(w.do, t);
      if (d <= 30) items.push({ key: 'wk:' + w.id, kind: 'info', title: `${w.usluga} – koniec okresu: ${w.osoba}`, sub: 'Współdzielone',
        date: w.do, amount: w.kwota, days: d, ref: w });
    }
  }
  return items.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** Harmonogram: projekcja wystąpień płatności cyklicznych na N miesięcy do przodu. */
export function schedule(monthsAhead = 12) {
  const t = today();
  const end = addMonths(t.slice(0, 7) + '-01', monthsAhead);
  const out = [];
  for (const p of store.all('platnosci')) {
    if (!czynna(p) || !p.termin) continue;
    let d = p.termin;
    let guard = 0;
    while (d && d < end && guard++ < 400) {
      if (p.koniec && d > p.koniec) break;
      out.push({ p, date: d });
      const m = months(p);
      if (!m) break;
      d = addMonths(d, m);
    }
  }
  out.sort((a, b) => (a.date < b.date ? -1 : 1));
  const byMonth = new Map();
  for (const o of out) {
    const k = o.date.slice(0, 7);
    if (!byMonth.has(k)) byMonth.set(k, []);
    byMonth.get(k).push(o);
  }
  return byMonth;
}

/** Plik iCalendar z przypomnieniami (wydarzenia cykliczne). */
export function buildIcs(daysBefore = 3) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Oplaty i terminy//PL', 'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH', 'X-WR-CALNAME:Opłaty i terminy'];
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const ymd = (iso) => iso.replace(/-/g, '');
  const escTxt = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
  for (const p of store.all('platnosci')) {
    if (!czynna(p) || !p.termin) continue;
    const kw = p.kwota ? ` – ${p.kwota.toFixed(2).replace('.', ',')} zł` : '';
    const desc = [p.grupa, p.sposob === 'auto' ? `płatność automatyczna (${p.konto})` : p.konto, p.odbiorca, p.rachunek && `rachunek: ${p.rachunek}`, p.uwagi]
      .filter(Boolean).join('\n');
    lines.push('BEGIN:VEVENT', `UID:${p.id}@oplaty-app`, `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${ymd(p.termin)}`, `DTEND;VALUE=DATE:${ymd(nextDay(p.termin))}`,
      `SUMMARY:${escTxt((p.typ === 'zadanie' ? '📋 ' : '💳 ') + p.nazwa + kw)}`, `DESCRIPTION:${escTxt(desc)}`);
    const m = months(p);
    if (m) lines.push(`RRULE:FREQ=MONTHLY;INTERVAL=${m}${p.koniec ? `;UNTIL=${ymd(p.koniec)}` : ''}`);
    if (daysBefore >= 0 && p.sposob !== 'auto') {
      // przypomnienie ok. 9:00, N dni przed terminem (wydarzenie całodniowe zaczyna się o 0:00)
      const trig = daysBefore === 0 ? 'PT9H' : `-P${daysBefore - 1}DT15H`;
      lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escTxt(p.nazwa)}`, `TRIGGER:${trig}`, 'END:VALARM');
    }
    lines.push('END:VEVENT');
  }
  for (const r of modulWlaczony('terminy') ? store.all('terminy') : []) {
    if (!r.aktywny || !r.data) continue;
    const n = oknoTerminu(r);
    lines.push('BEGIN:VEVENT', `UID:${r.id}@oplaty-terminy`, `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${ymd(r.data)}`, `DTEND;VALUE=DATE:${ymd(nextDay(r.data))}`,
      `SUMMARY:${escTxt('📅 ' + r.nazwa + (r.osoba ? ' – ' + r.osoba : ''))}`,
      `DESCRIPTION:${escTxt([r.kategoria, r.numer && 'nr: ' + r.numer, r.uwagi].filter(Boolean).join('\n'))}`);
    const m = CYKLE[r.cykl]?.m || 0;
    if (m) lines.push(`RRULE:FREQ=MONTHLY;INTERVAL=${m}`);
    lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escTxt(r.nazwa)}`,
      `TRIGGER:${n === 0 ? 'PT9H' : `-P${n - 1}DT15H`}`, 'END:VALARM', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

function nextDay(iso) {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function fold(line) {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const parts = [];
  let cur = '';
  for (const ch of line) {
    if (enc.encode(cur + ch).length > (parts.length ? 74 : 75)) {
      parts.push(cur);
      cur = '';
    }
    cur += ch;
  }
  parts.push(cur);
  return parts.join('\r\n ');
}

/** Najem: kolejny miesiąc na podstawie ostatniego. */
export function nextRentRow(lokal) {
  const rows = store.all('najem').filter((r) => r.lokal === lokal).sort((a, b) => (a.okres < b.okres ? -1 : 1));
  const last = rows[rows.length - 1];
  const okres = last ? addMonths(last.okres + '-01', 1).slice(0, 7) : today().slice(0, 7);
  const stawka = (store.settings.stawkaNajem || 8.5) / 100;
  const czynsz = last?.czynsz ?? null;
  return {
    id: uid(), lokal, okres, czynsz, garaz: last?.garaz ?? null, wspolnota: last?.wspolnota ?? null,
    prad: last?.prad ?? null, internet: last?.internet ?? null, terminPlatnosci: `${okres}-10`, zaplacono: '',
    podatek: czynsz ? round2(czynsz * stawka) : null, terminUS: `${addMonths(okres + '-01', 1).slice(0, 7)}-20`, zaplaconoUS: '', uwagi: '',
  };
}

// ---------------------------------------------------------------- terminy (nie-płatności)
/** Z ilu dni wyprzedzeniem przypominać (domyślnie 30). */
export const oknoTerminu = (r) => (r.przypomnij === null || r.przypomnij === undefined ? 30 : r.przypomnij);

/** Gotowe szablony do szybkiego dodawania. */
export const SZABLONY_TERMINOW = [
  { nazwa: 'Dowód osobisty', kategoria: 'Dokumenty', cykl: 'JEDN', przypomnij: 60 },
  { nazwa: 'Paszport', kategoria: 'Dokumenty', cykl: 'JEDN', przypomnij: 90 },
  { nazwa: 'Prawo jazdy', kategoria: 'Dokumenty', cykl: 'JEDN', przypomnij: 60 },
  { nazwa: 'Przegląd techniczny', kategoria: 'Samochód', cykl: 'M12', przypomnij: 14 },
  { nazwa: 'OC / AC samochodu', kategoria: 'Samochód', cykl: 'M12', przypomnij: 30 },
  { nazwa: 'Wymiana opon', kategoria: 'Samochód', cykl: 'M6', przypomnij: 14 },
  { nazwa: 'Gwarancja', kategoria: 'Gwarancje', cykl: 'JEDN', przypomnij: 30 },
  { nazwa: 'Badania okresowe', kategoria: 'Zdrowie', cykl: 'JEDN', przypomnij: 30 },
  { nazwa: 'Przegląd kominiarski', kategoria: 'Dom', cykl: 'M12', przypomnij: 30 },
];

/** Stan terminu: 'po' (minął), 'teraz' (w oknie przypomnienia), 'pozniej'. */
export function stanTerminu(r) {
  const d = daysUntil(r.data);
  if (d === null) return 'pozniej';
  if (d < 0) return 'po';
  return d <= oknoTerminu(r) ? 'teraz' : 'pozniej';
}

// ---------------------------------------------------------------- statystyki
/** Zestawienie wydatków za rok: miesiące (zapłacone + zaplanowane), grupy, pozycje, porównanie z rokiem poprzednim. */
/** Od kiedy liczyć statystyki (ustawienie wspólne; domyślnie 1 stycznia 2027). */
export const statystykiOd = () => store.opcja('statystyki.od') || '2027-01-01';

export function statystyki(rok) {
  const od = statystykiOd();
  // opłaty zwracane przez firmę nie wchodzą do statystyk (także ich wcześniejsze zapłaty)
  const zwrot = new Set(store.all('platnosci').filter((p) => p.zwrot).map((p) => p.id));
  const h = store.all('historia').filter((x) => x.kwota && x.dataZaplaty && x.dataZaplaty >= od && !zwrot.has(x.platnoscId));
  const t = today();
  const biezacy = t.slice(0, 4);
  const pierwszy = biezacy > od.slice(0, 4) ? biezacy : od.slice(0, 4);
  const zaplacone = Array(12).fill(0);
  const poprzedni = Array(12).fill(0);
  const plan = Array(12).fill(0);
  const grupy = new Map();
  const pozycje = new Map();
  const g = (k) => (grupy.has(k) ? grupy.get(k) : (grupy.set(k, { rok: 0, poprz: 0, poprzOkres: 0 }), grupy.get(k)));
  // porównanie tego samego okresu; rok przyszły (np. 2027 oglądany w grudniu 2026) = 0 miesięcy za nami
  const doMies = rok === biezacy ? +t.slice(5, 7) : rok > biezacy ? 0 : 12;
  for (const x of h) {
    const y = x.dataZaplaty.slice(0, 4);
    const m = +x.dataZaplaty.slice(5, 7) - 1;
    const grupa = x.grupa || 'Inne';
    if (y === rok) {
      zaplacone[m] += x.kwota;
      g(grupa).rok += x.kwota;
      pozycje.set(x.nazwa, (pozycje.get(x.nazwa) || 0) + x.kwota);
    } else if (+y === +rok - 1) {
      poprzedni[m] += x.kwota;
      g(grupa).poprz += x.kwota;
      if (m < doMies) g(grupa).poprzOkres += x.kwota;
    }
  }
  if (rok >= biezacy) {
    const odMies = rok === biezacy ? +t.slice(5, 7) - 1 : 0;
    for (const list of schedule(25).values()) {
      for (const o of list) {
        if (o.date.slice(0, 4) !== rok || o.p.zwrot) continue;
        const kp = kwotaPrognoza(o.p);
        if (!kp) continue;
        plan[Math.max(odMies, +o.date.slice(5, 7) - 1)] += kp.k;
      }
    }
  }
  const sum = (a, n = 12) => round2(a.slice(0, n).reduce((s, v) => s + v, 0));
  const lata = [...new Set([pierwszy, ...h.map((x) => x.dataZaplaty.slice(0, 4))])].sort().reverse();
  return {
    rok, lata, doMies, od, pierwszy, przyszly: rok > biezacy,
    zaplacone: zaplacone.map(round2), poprzedni: poprzedni.map(round2), plan: plan.map(round2),
    sumaRok: sum(zaplacone), sumaPlan: sum(plan), sumaPoprz: sum(poprzedni), sumaPoprzOkres: sum(poprzedni, doMies),
    grupy: [...grupy.entries()].map(([k, v]) => ({ grupa: k, rok: round2(v.rok), poprz: round2(v.poprz) }))
      .filter((x) => x.rok || x.poprz).sort((a, b) => b.rok - a.rok),
    pozycje: [...pozycje.entries()].map(([k, v]) => ({ nazwa: k, suma: round2(v) })).sort((a, b) => b.suma - a.suma).slice(0, 10),
    odKiedy: h.map((x) => x.dataZaplaty).sort()[0] || '',
    zwrotNazwy: store.all('platnosci').filter((p) => p.zwrot).map((p) => p.nazwa),
  };
}

// ---------------------------------------------------------------- ikonki firm
/** Znane firmy: fragment nazwy → strona (do pobrania ikonki strony). */
const STRONY = [
  [/netflix/i, 'netflix.com'], [/spotify/i, 'spotify.com'], [/youtube/i, 'youtube.com'], [/apple/i, 'apple.com'],
  [/google/i, 'google.com'], [/prime video/i, 'primevideo.com'], [/amazon/i, 'amazon.pl'], [/disney/i, 'disneyplus.com'],
  [/canal\+/i, 'canalplus.com'], [/tauron/i, 'tauron.pl'], [/orlen/i, 'orlen.pl'], [/pgnig/i, 'pgnig.pl'], [/enea/i, 'enea.pl'],
  [/energa/i, 'energa.pl'], [/\bing\b/i, 'ing.pl'], [/\bpko\b/i, 'pkobp.pl'], [/mbank/i, 'mbank.pl'], [/pekao/i, 'pekao.com.pl'],
  [/millennium/i, 'bankmillennium.pl'], [/revolut/i, 'revolut.com'], [/\bnju\b/i, 'njumobile.pl'], [/orange/i, 'orange.pl'],
  [/t-mobile/i, 't-mobile.pl'], [/\bplay\b/i, 'play.pl'], [/toya/i, 'toya.net.pl'], [/vectra/i, 'vectra.pl'], [/netia/i, 'netia.pl'],
  [/mpwik/i, 'wodociagi.krakow.pl'], [/\bmpo\b/i, 'mpo.krakow.pl'], [/\bumk\b|urząd miasta krakowa/i, 'krakow.pl'],
  [/\bovh/i, 'ovh.pl'], [/wp\.pl/i, 'wp.pl'], [/claude/i, 'claude.ai'], [/\baudi\b/i, 'audi.pl'], [/\bbmw\b/i, 'bmw.pl'],
  [/tu europa/i, 'tueuropa.pl'], [/\bpzu\b/i, 'pzu.pl'], [/warta/i, 'warta.pl'], [/allianz/i, 'allianz.pl'], [/hestia/i, 'ergohestia.pl'],
  [/link4/i, 'link4.pl'], [/generali/i, 'generali.pl'], [/uniqa/i, 'uniqa.pl'], [/microsoft|office 365/i, 'microsoft.com'],
  [/adobe/i, 'adobe.com'], [/dropbox/i, 'dropbox.com'], [/chatgpt|openai/i, 'openai.com'], [/allegro/i, 'allegro.pl'],
];

/** Strona firmy do ikonki: wpisana ręcznie albo odgadnięta z nazwy; '-' wyłącza ikonkę. */
export function stronaFirmy(p) {
  const s = (p.strona || '').trim();
  if (s === '-') return '';
  if (s) return s.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  const txt = `${p.nazwa || ''} ${p.odbiorca || ''}`;
  return STRONY.find(([re]) => re.test(txt))?.[1] || '';
}

/**
 * Zmiana nazwy grupy: przenosi pozycje, wpisy historii i ustawienie archiwum.
 * Nazwa istniejącej grupy = połączenie obu grup.
 */
export function zmienNazweGrupy(stara, nowa) {
  nowa = nowa.trim();
  if (!nowa || nowa === stara) return 0;
  const poz = store.all('platnosci').filter((p) => p.grupa === stara);
  const hist = store.all('historia').filter((h) => h.grupa === stara);
  if (hist.length) store.upsert('historia', hist.map((h) => ({ ...h, grupa: nowa })), { silent: true });
  if (store.opcja('grupa.arch.' + stara) === '1' && !store.opcja('grupa.arch.' + nowa)) store.ustawOpcje('grupa.arch.' + nowa, '1');
  if (store.opcja('grupa.arch.' + stara) !== undefined) store.remove('ustawienia', 'grupa.arch.' + stara);
  store.upsert('platnosci', poz.map((p) => ({ ...p, grupa: nowa })));
  return poz.length;
}
