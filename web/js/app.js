// Interfejs aplikacji „Opłaty i terminy”
import { store } from './store.js';
import { gsync } from './gsync.js';
import {
  markPaid, rollAutomatic, monthlyCost, groups, groupsArch, grupaArch, agenda, schedule, buildIcs, nextRentRow, months,
  MODULY, modulWlaczony, statystykiOd, zmienNazweGrupy, szacunek, kwotaPrognoza, stronaFirmy, statystyki, SZABLONY_TERMINOW, stanTerminu, oknoTerminu,
} from './logic.js';
import {
  CYKLE, esc, uid, today, fmtDate, fmtMonth, fmtMoney, relDays, daysUntil, parseNum, round2, debounce, addMonths,
} from './util.js';

const $ = (s, el = document) => el.querySelector(s);
const view = $('#view');
const dlg = $('#dlg');
const form = $('#dlgForm');
const fab = $('#fab');

const ui = { grupa: '', q: '', showOff: false, lokal: '', current: 'platnosci', apk: null, rok: '', terminyWszystkie: false };
const isAndroid = /Android/i.test(navigator.userAgent);
const isApp = document.referrer.startsWith('android-app://') || sessionStorage.getItem('oplaty.twa') === '1'
  || matchMedia('(display-mode: standalone)').matches;
if (document.referrer.startsWith('android-app://')) sessionStorage.setItem('oplaty.twa', '1');

const TITLES = {
  platnosci: 'Płatności', harmonogram: 'Harmonogram', wspoldzielone: 'Współdzielone subskrypcje',
  najem: 'Najem', ustawienia: 'Ustawienia', terminy: 'Terminy', statystyki: 'Statystyki',
};
const MON = ['sty', 'lut', 'mar', 'kwi', 'maj', 'cze', 'lip', 'sie', 'wrz', 'paź', 'lis', 'gru'];
const STATUS_W = { zaplacono: ['zapłacono', 'green'], do_zaplaty: ['do zapłaty', 'amber'], wlasciciel: ['właściciel konta', 'acc'] };

// ---------------------------------------------------------------- pomocnicze UI
function urgency(days) {
  if (days === null) return '';
  if (days < 0) return 'red';
  if (days <= 7) return 'amber';
  return '';
}

function dateBox(iso, days) {
  if (!iso) return '<div class="datebox"><b>—</b><small>&nbsp;</small></div>';
  const [, m, d] = iso.split('-');
  return `<div class="datebox ${urgency(days)}"><b>${+d}</b><small>${MON[+m - 1]}</small></div>`;
}

/** Ikonka firmy (ze strony firmy) albo kółko z pierwszą literą nazwy. */
function logo(p) {
  const nm = String(p.nazwa || p.usluga || '?').trim();
  const lit = (nm.match(/[0-9A-Za-zĄĆĘŁŃÓŚŹŻąćęłńóśźż]/) || ['?'])[0].toUpperCase();
  const hue = [...nm.toLowerCase()].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  const d = store.settings.logo === false ? '' : stronaFirmy(p);
  const img = d ? `<img src="https://www.google.com/s2/favicons?domain=${encodeURIComponent(d)}&sz=64" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : '';
  return `<span class="logo" style="--h:${hue}" aria-hidden="true"><span>${esc(lit)}</span>${img}</span>`;
}

/** Kolor grupy: stały numer 1–8 wg kolejności pojawienia się grupy (archiwizacja nie przesuwa kolorów). */
function kolorGrupy(g) {
  const i = groups(true).indexOf(g);
  return i >= 0 && i < 8 ? i + 1 : 0;
}
const kropka = (g) => `<i class="kropka" style="--gc:var(--g${kolorGrupy(g)})"></i>`;
const pasek = (g) => `style="--gc:var(--g${kolorGrupy(g)})"`;

/** Kwota pozycji: stała albo „≈ średnia” z historii dla kwot zmiennych. */
function kwotaHtml(p) {
  if (p.typ === 'zadanie') return '—';
  if (p.kwota !== null && p.kwota !== undefined) return fmtMoney(p.kwota);
  const sz = szacunek(p);
  return sz ? `<span class="szac" title="kwota zmienna – średnia z ${sz.n} ostatnich zapłat, ostatnio ${fmtMoney(sz.ostatnia)}">≈ ${fmtMoney(sz.srednia)}</span>`
    : '<span class="szac" title="kwota zmienna – podasz ją przy zapłacie">zmienna</span>';
}

let toastTimer;
function toast(msg, undo) {
  const t = $('#toast');
  t.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button type="button">Cofnij</button>' : ''}`;
  if (undo) t.querySelector('button').onclick = () => { undo(); t.classList.remove('show'); };
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), undo ? 6000 : 3000);
}

/** Okno dialogowe z formularzem. handler(akcja, dane, form) – zwróć false, by nie zamykać. */
function dialog(title, body, buttons, handler) {
  form.innerHTML = `<div class="dh"><h3>${esc(title)}</h3><button type="button" class="x" data-close aria-label="Zamknij">×</button></div>
    <div class="db">${body}</div><div class="df">${buttons}</div>`;
  form.onsubmit = (e) => {
    e.preventDefault();
    const act = e.submitter?.value || 'ok';
    const fd = {};
    for (const el of form.elements) {
      if (!el.name) continue;
      fd[el.name] = el.type === 'checkbox' ? (el.checked ? 1 : 0) : el.value;
    }
    if (handler(act, fd, form) !== false) dlg.close();
  };
  form.querySelectorAll('[data-close]').forEach((b) => (b.onclick = () => dlg.close()));
  if (!dlg.open) dlg.showModal();
  const first = form.querySelector('.db input:not([type=hidden]), .db select');
  if (first && matchMedia('(min-width: 900px)').matches) first.focus();
}

const field = (label, html, cls = '') => `<label class="f ${cls}"><span>${esc(label)}</span>${html}</label>`;
const inp = (name, value, attrs = '') => `<input name="${name}" value="${esc(value ?? '')}" ${attrs}>`;
const sel = (name, value, opts) =>
  `<select name="${name}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(value) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
const confirmBox = (title, text, okLabel, fn) =>
  dialog(title, `<p>${text}</p>`, `<button type="button" class="btn" data-close>Anuluj</button><button class="btn primary" value="ok">${esc(okLabel)}</button>`,
    () => fn());

function download(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// ---------------------------------------------------------------- widoki
/** Ekran powitalny, gdy na urządzeniu nie ma jeszcze danych. */
function vPowitanie() {
  return `<div class="card hello">
      <h2>Witaj 👋</h2>
      <p>Brak danych na tym urządzeniu. Jeśli używasz już aplikacji na innym urządzeniu – zaloguj się do Google, a dane pobiorą się z Twojego Dysku.
      Przy pierwszym uruchomieniu zaimportuj plik <b>dane-startowe.json</b>.</p>
      <div class="toolbar">
        ${gsync.configured ? '<button class="btn primary" data-act="sync">Zaloguj przez Google</button>' : '<a class="btn primary" href="#/ustawienia">Skonfiguruj Google</a>'}
        <button class="btn" data-act="import">Importuj plik JSON</button>
        <button class="btn" data-act="new-p">Dodaj płatność</button>
      </div></div>`;
}

/** Cztery kafelki nad listą płatności (dla wybranej grupy – tylko jej pozycje). */
function kafelki() {
  const g = ui.grupa && ui.grupa !== ARCH ? ui.grupa : '';
  const money = agenda(45).filter((i) => (i.kind === 'platnosc' || i.kind === 'podatek') && (!g || i.ref.grupa === g));
  const sum = (arr) => round2(arr.reduce((s, i) => s + (i.amount || 0), 0));
  const overdue = money.filter((i) => i.days < 0 && !i.auto);
  const in7 = money.filter((i) => i.days >= 0 && i.days <= 7);
  const in30 = money.filter((i) => i.days >= 0 && i.days <= 30);
  return `<div class="stats">
    <div class="card stat ${overdue.length ? 'red' : ''}"><div class="lbl">Zaległe</div><div class="val">${overdue.length}</div><div class="sub">${fmtMoney(sum(overdue))}</div></div>
    <div class="card stat ${in7.length ? 'amber' : ''}"><div class="lbl">Najbliższe 7 dni</div><div class="val">${fmtMoney(sum(in7))}</div><div class="sub">${in7.length} poz.</div></div>
    <div class="card stat"><div class="lbl">Najbliższe 30 dni</div><div class="val">${fmtMoney(sum(in30))}</div><div class="sub">${in30.length} poz.${in30.some((i) => i.szac) ? ' · w tym szacunki' : ''}</div></div>
    <div class="card stat"><div class="lbl">Koszt stały / mies.</div><div class="val">${fmtMoney(monthlyCost(g || undefined))}</div><div class="sub">${g ? esc(g) : 'średnio, wszystkie grupy'}</div></div>
  </div>`;
}

/** Sprawy spoza listy płatności, które wymagają uwagi: terminy w oknie przypomnienia, składki, podatek z najmu. */
function pilne() {
  if (ui.grupa) return '';
  // najpierw sprawy do zrobienia (terminy, składki, podatek), potem same informacje (koniec okresu subskrypcji)
  const inne = agenda(45).filter((i) => !i.key.startsWith('p:'))
    .sort((a, b) => (a.kind === 'info') - (b.kind === 'info') || (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  if (!inne.length) return '';
  const widoczne = ui.pilneWszystkie ? inne : inne.slice(0, 3);
  return `<div class="section"><h2>Inne sprawy do załatwienia</h2>${inne.length > 3 ? `<button class="btn sm" data-act="pilne-all">${ui.pilneWszystkie ? 'zwiń' : `pokaż wszystkie (${inne.length})`}</button>` : ''}</div>
  <div class="card"><ul class="list">${widoczne.map(agendaRow).join('')}</ul></div>
  <div class="section"><h2>Płatności</h2></div>`;
}

function agendaRow(i) {
  const pills = [];
  if (i.auto) pills.push('<span class="pill blue">auto</span>');
  if (i.kind === 'zadanie') pills.push('<span class="pill">zadanie</span>');
  if (i.kind === 'podatek') pills.push('<span class="pill amber">US</span>');
  if (i.kind === 'wplyw') pills.push('<span class="pill green">wpływ</span>');
  if (i.kind === 'termin') pills.push('<span class="pill acc">termin</span>');
  const canCheck = i.kind !== 'info';
  const gr = i.key.startsWith('p:') ? i.ref.grupa : null;
  return `<li class="row ${gr ? 'gk' : ''}" ${gr ? pasek(gr) : ''} data-act="open-agenda" data-id="${esc(i.key)}">
    ${dateBox(i.date, i.auto && i.days < 0 ? 0 : i.days)}
    ${i.key.startsWith('p:') ? logo(i.ref) : ''}
    <div class="body"><div class="t">${esc(i.title)}</div>
      <div class="s">${gr ? kropka(gr) : ''}${esc(i.sub)} · ${relDays(i.days)} ${pills.join(' ')}</div></div>
    <div class="r amt">${i.key.startsWith('p:') ? kwotaHtml(i.ref) : i.kind === 'termin' ? '' : i.amount !== null && i.amount !== undefined ? fmtMoney(i.amount) : '—'}</div>
    ${canCheck ? `<button class="check" type="button" data-act="done-agenda" data-id="${esc(i.key)}" title="Oznacz jako zrobione">✓</button>` : ''}
  </li>`;
}

function vPlatnosci() {
  if (store.isEmpty()) return vPowitanie();
  const gs = groups();
  const ga = groupsArch();
  if (ui.grupa && ui.grupa !== ARCH && !gs.includes(ui.grupa)) ui.grupa = '';
  if (ui.grupa === ARCH && !ga.length) ui.grupa = '';
  return `${apkBanner()}
  <div class="toolbar">
    <div class="chips">
      <button class="chip ${ui.grupa ? '' : 'on'}" data-act="chip" data-id="">Wszystkie</button>
      ${gs.map((g) => `<button class="chip ${ui.grupa === g ? 'on' : ''}" data-act="chip" data-id="${esc(g)}">${kropka(g)}${esc(g)}</button>`).join('')}
      ${ga.length ? `<button class="chip arch ${ui.grupa === ARCH ? 'on' : ''}" data-act="chip" data-id="${ARCH}">Archiwum (${ga.length})</button>` : ''}
    </div>
  </div>
  ${ui.grupa === ARCH ? `<div class="card pad archiwum"><div style="flex:1"><b>Grupy w archiwum</b>
    <div class="small muted">Nie pokazują się w kafelkach, harmonogramie, przypomnieniach ani w koszcie stałym. Historia zapłat i statystyki zostają.</div>
    <div class="toolbar" style="margin:8px 0 0">${ga.map((g) => `<button class="btn sm" data-act="grupa-przywroc" data-id="${esc(g)}">Przywróć „${esc(g)}”</button>`).join('')}</div></div></div>` : ''}
  ${ui.grupa === ARCH ? '' : kafelki()}
  <div class="toolbar" style="margin-top:12px">
    <input type="search" class="search" id="q" placeholder="Szukaj…" value="${esc(ui.q)}">
    <label class="inline small"><input type="checkbox" id="showOff" ${ui.showOff ? 'checked' : ''}> zakończone</label>
    <a class="btn sm" href="#/harmonogram">Harmonogram</a>
    <a class="btn sm" href="#/statystyki">Statystyki</a>
    ${ui.grupa && ui.grupa !== ARCH ? `<button class="btn sm" data-act="grupa-nazwa" data-id="${esc(ui.grupa)}">Zmień nazwę grupy</button>
      <button class="btn sm" data-act="grupa-archiwizuj" data-id="${esc(ui.grupa)}" title="Przenieś całą grupę do archiwum">Archiwizuj grupę</button>` : ''}
  </div>
  ${pilne()}
  <div id="plist">${pList()}</div>`;
}

function pList() {
  const q = ui.q.trim().toLowerCase();
  const items = store.all('platnosci')
    .filter((p) => (ui.showOff || ui.grupa === ARCH ? true : p.aktywna))
    .filter((p) => (ui.grupa === ARCH ? grupaArch(p.grupa) : !grupaArch(p.grupa) && (!ui.grupa || p.grupa === ui.grupa)))
    .filter((p) => !q || [p.nazwa, p.grupa, p.konto, p.uwagi, p.odbiorca].join(' ').toLowerCase().includes(q))
    .sort((a, b) => (b.aktywna - a.aktywna) || ((a.termin || '9') < (b.termin || '9') ? -1 : 1));
  if (!items.length) return '<div class="card empty">Brak pozycji.</div>';
  const mc = round2(items.filter((p) => p.aktywna).reduce((s, p) => { const kp = kwotaPrognoza(p); return s + (kp && months(p) ? kp.k / months(p) : 0); }, 0));
  return `<div class="card"><ul class="list">${items.map((p) => {
    const d = p.aktywna ? daysUntil(p.termin) : null;
    const meta = [ui.grupa && ui.grupa !== ARCH ? '' : p.grupa, CYKLE[p.cykl]?.label, p.sposob === 'auto' ? `auto · ${p.konto}` : p.konto].filter(Boolean).join(' · ');
    const arch = grupaArch(p.grupa);
    return `<li class="row gk ${p.aktywna && !arch ? '' : 'off'}" ${pasek(p.grupa)} data-act="edit-p" data-id="${p.id}">
      ${dateBox(p.termin, p.sposob === 'auto' && d < 0 ? 0 : d)}
      ${logo(p)}
      <div class="body"><div class="t">${esc(p.nazwa)}</div><div class="s">${kropka(p.grupa)}<span class="kiedy ${p.aktywna && !arch && d < 0 && p.sposob !== 'auto' ? 'po' : ''}">${arch ? 'archiwum' : p.aktywna ? relDays(d) : 'zakończona'}</span> · ${esc(meta)}${p.typ === 'zadanie' ? ' <span class="pill">zadanie</span>' : ''}${p.zwrot ? ' <span class="pill blue" title="zwracane przez firmę – poza statystykami">zwrot</span>' : ''}</div></div>
      <div class="r"><div class="amt">${kwotaHtml(p)}</div></div>
      ${p.aktywna && !arch ? `<button class="check" type="button" data-act="pay-p" data-id="${p.id}" title="Zapłacone">✓</button>` : ''}
    </li>`;
  }).join('')}</ul></div>
  <p class="small muted">${items.length} poz. · średni koszt stały: <b>${fmtMoney(mc)}</b> / mies.</p>`;
}

function vHarmonogram() {
  const sch = schedule(12);
  if (!sch.size) return '<div class="card empty">Brak zaplanowanych płatności.</div>';
  let total = 0;
  const html = [...sch.entries()].map(([ym, list]) => {
    const s = round2(list.reduce((a, o) => a + (kwotaPrognoza(o.p)?.k || 0), 0));
    total += s;
    return `<div class="card month"><h3><span>${fmtMonth(ym)}</span><span>${fmtMoney(s)}</span></h3><ul class="list">${list.map((o) => {
      const d = daysUntil(o.date);
      return `<li class="row gk" ${pasek(o.p.grupa)} data-act="edit-p" data-id="${o.p.id}">${dateBox(o.date, d)}${logo(o.p)}<div class="body"><div class="t">${esc(o.p.nazwa)}</div>
        <div class="s">${kropka(o.p.grupa)}${esc(o.p.grupa)}${o.p.sposob === 'auto' ? ' · <span class="pill blue">auto</span>' : ''}</div></div><div class="r amt">${kwotaHtml(o.p)}</div></li>`;
    }).join('')}</ul></div>`;
  }).join('');
  return `<p class="muted small">Projekcja płatności cyklicznych na 12 miesięcy na podstawie bieżących kwot (dla kwot zmiennych – średnia z historii, oznaczona ≈). Razem: <b>${fmtMoney(round2(total))}</b>.</p>
    <div class="cols two">${html}</div>`;
}

/** Pasek nad wyłączonym modułem oglądanym jako archiwum. */
function banerArchiwum(m) {
  if (modulWlaczony(m)) return '';
  return `<div class="card pad archiwum"><div style="flex:1"><b>Moduł wyłączony – archiwum</b>
    <div class="small muted">Dane są zachowane (także w arkuszu na Dysku) i dostępne tylko do podglądu. Moduł nie pokazuje się w menu ani wśród spraw do załatwienia.</div></div>
    <button class="btn sm" data-act="modul-on" data-id="${m}">Włącz ponownie</button></div>`;
}

function vWspoldzielone() {
  const arch = !modulWlaczony('wspoldzielone');
  const all = store.all('wspoldzielone');
  if (!all.length) return '<div class="card empty">Brak współdzielonych subskrypcji. Dodaj przyciskiem +.</div>';
  const by = new Map();
  for (const w of all) {
    if (!by.has(w.usluga)) by.set(w.usluga, []);
    by.get(w.usluga).push(w);
  }
  return `${banerArchiwum('wspoldzielone')}<p class="muted small">Rozliczenia za udostępniane konta rodzinne. Pozycje „do zapłaty” i kończące się okresy pojawiają się nad listą płatności.</p>
  <div class="cols two">${[...by.entries()].map(([u, list]) => {
    const others = list.filter((w) => w.status !== 'wlasciciel');
    const got = round2(others.filter((w) => w.status === 'zaplacono').reduce((s, w) => s + (w.kwota || 0), 0));
    const due = round2(others.filter((w) => w.status === 'do_zaplaty').reduce((s, w) => s + (w.kwota || 0), 0));
    return `<div class="card month"><h3><span>${esc(u)}</span><span class="small muted">wpłacone ${fmtMoney(got)}${due ? ` · do zapłaty ${fmtMoney(due)}` : ''}</span></h3>
    <ul class="list">${list.sort((a, b) => a.osoba.localeCompare(b.osoba, 'pl')).map((w) => {
      const d = daysUntil(w.do);
      const [lbl, cls] = STATUS_W[w.status] || [w.status || '—', ''];
      return `<li class="row" ${arch ? '' : `data-act="edit-w" data-id="${w.id}"`}>${logo({ nazwa: w.usluga })}<div class="body"><div class="t">${esc(w.osoba)}</div>
        <div class="s">${fmtDate(w.od)} – ${fmtDate(w.do)}${w.status !== 'wlasciciel' && d !== null && d <= 30 ? ` · <span class="pill ${d < 0 ? 'red' : 'amber'}">${d < 0 ? 'okres minął' : 'kończy się ' + relDays(d)}</span>` : ''}</div></div>
        <div class="r"><div class="amt">${fmtMoney(w.kwota)}</div><span class="pill ${cls}">${esc(lbl)}</span></div></li>`;
    }).join('')}</ul></div>`;
  }).join('')}</div>`;
}

function vNajem() {
  const arch = !modulWlaczony('najem');
  const lokale = [...new Set([...store.all('najem'), ...store.all('najemcy')].map((r) => r.lokal).filter(Boolean))];
  if (!lokale.length) {
    return `<div class="card hello"><h2>Ewidencja najmu</h2><p>Brak danych. Dodaj pierwszy miesiąc najmu.</p>
      <button class="btn primary" data-act="add-rent" data-id="">+ Miesiąc najmu</button></div>`;
  }
  if (!lokale.includes(ui.lokal)) ui.lokal = lokale[0];
  const rows = store.all('najem').filter((r) => r.lokal === ui.lokal).sort((a, b) => (a.okres < b.okres ? 1 : -1));
  const tenants = store.all('najemcy').filter((r) => r.lokal === ui.lokal).sort((a, b) => (a.umowaOd < b.umowaOd ? 1 : -1));
  const S = (k, arr = rows) => round2(arr.reduce((s, r) => s + (r[k] || 0), 0));
  const przychod = round2(S('czynsz') + S('garaz'));
  const years = [...new Set(rows.map((r) => r.okres.slice(0, 4)))].sort().reverse();
  const unpaidUS = rows.filter((r) => r.podatek && !r.zaplaconoUS && r.terminUS);
  const unpaidRent = rows.filter((r) => !r.zaplacono && r.terminPlatnosci);

  return `${banerArchiwum('najem')}
  ${lokale.length > 1 ? `<div class="toolbar"><div class="chips">${lokale.map((l) => `<button class="chip ${l === ui.lokal ? 'on' : ''}" data-act="lokal" data-id="${esc(l)}">${esc(l)}</button>`).join('')}</div></div>` : ''}
  <div class="stats">
    <div class="card stat"><div class="lbl">Przychód (czynsz + garaż)</div><div class="val">${fmtMoney(przychod)}</div><div class="sub">od początku · ${rows.length} mies.</div></div>
    <div class="card stat"><div class="lbl">Podatek (ryczałt)</div><div class="val">${fmtMoney(S('podatek'))}</div><div class="sub">${unpaidUS.length ? `${unpaidUS.length} nieopłacone` : 'wszystko opłacone'}</div></div>
    <div class="card stat"><div class="lbl">Przychód netto</div><div class="val">${fmtMoney(round2(przychod - S('podatek')))}</div><div class="sub">po podatku</div></div>
    <div class="card stat ${unpaidRent.length ? 'amber' : ''}"><div class="lbl">Nieopłacone czynsze</div><div class="val">${unpaidRent.length}</div><div class="sub">${fmtMoney(round2(S('czynsz', unpaidRent) + S('garaz', unpaidRent)))}</div></div>
  </div>
  <div class="section"><h2>Podsumowanie roczne</h2></div>
  <div class="card table-wrap"><table class="t"><thead><tr><th>Rok</th><th>Mies.</th><th>Czynsz</th><th>Garaż</th><th>Opłaty (wspólnota, prąd, internet)</th><th>Podatek</th><th>Netto</th></tr></thead>
  <tbody>${years.map((y) => {
    const ry = rows.filter((r) => r.okres.startsWith(y));
    const media = round2(S('wspolnota', ry) + S('prad', ry) + S('internet', ry));
    return `<tr><td>${y}</td><td>${ry.length}</td><td>${fmtMoney(S('czynsz', ry))}</td><td>${fmtMoney(S('garaz', ry))}</td><td>${fmtMoney(media)}</td><td>${fmtMoney(S('podatek', ry))}</td><td><b>${fmtMoney(round2(S('czynsz', ry) + S('garaz', ry) - S('podatek', ry)))}</b></td></tr>`;
  }).join('')}</tbody></table></div>

  <div class="section"><h2>Ewidencja miesięczna</h2>${arch ? '' : `<button class="btn sm" data-act="add-rent" data-id="${esc(ui.lokal)}">+ Kolejny miesiąc</button>`}</div>
  <div class="card table-wrap"><table class="t"><thead><tr><th>Okres</th><th>Czynsz</th><th>Garaż</th><th>Wspólnota</th><th>Prąd</th><th>Internet</th><th>Wpłata najemcy</th><th>Podatek</th><th>Termin US</th><th>Zapłacono US</th></tr></thead>
  <tbody>${rows.map((r) => `<tr ${arch ? '' : `class="click" data-act="edit-n" data-id="${r.id}"`}>
    <td>${fmtMonth(r.okres)}${r.uwagi ? ' <span class="pill" title="' + esc(r.uwagi) + '">i</span>' : ''}</td><td>${fmtMoney(r.czynsz)}</td><td>${fmtMoney(r.garaz)}</td><td>${fmtMoney(r.wspolnota)}</td>
    <td>${fmtMoney(r.prad)}</td><td>${fmtMoney(r.internet)}</td>
    <td>${r.zaplacono ? fmtDate(r.zaplacono) : r.terminPlatnosci ? `<span class="pill amber">do ${fmtDate(r.terminPlatnosci)}</span>` : '—'}</td>
    <td>${fmtMoney(r.podatek)}</td><td>${fmtDate(r.terminUS)}</td>
    <td>${r.zaplaconoUS ? fmtDate(r.zaplaconoUS) : r.podatek && r.terminUS ? '<span class="pill red">nie</span>' : '—'}</td></tr>`).join('')}</tbody></table></div>
  <p class="small muted">Podatek domyślnie liczony jako ${String(store.settings.stawkaNajem).replace('.', ',')}% czynszu (ryczałt), płatny do 20. dnia następnego miesiąca; zeznanie roczne PIT-28 do końca lutego.</p>

  <div class="section"><h2>Umowy najmu</h2>${arch ? '' : '<button class="btn sm" data-act="add-tenant">+ Umowa</button>'}</div>
  <div class="card"><ul class="list">${tenants.map((t) => {
    const warn = t.umowaDo && t.umowaOd && t.umowaDo < t.umowaOd;
    return `<li class="row" ${arch ? '' : `data-act="edit-t" data-id="${t.id}"`}><div class="body"><div class="t">${t.nr ? `Najemca nr ${t.nr}: ` : ''}${esc(t.osoby)}</div>
    <div class="s">${fmtDate(t.umowaOd)} – ${fmtDate(t.umowaDo)}${warn ? ' <span class="pill red">sprawdź daty</span>' : ''}${t.uwagi ? ' · ' + esc(t.uwagi) : ''}</div></div>
    <div class="r"><div class="amt">${t.kaucja ? fmtMoney(t.kaucja) : ''}</div><div class="s small muted">${t.kaucja ? 'kaucja' : ''}</div></div></li>`;
  }).join('') || '<li class="empty">Brak umów</li>'}</ul></div>`;
}

function vUstawienia() {
  const s = store.settings;
  const st = gsync.status;
  const notifSupported = 'Notification' in window;
  return `<div class="stack">
  <div class="card pad stack">
    <h3 style="margin:0">Dysk Google</h3>
    <p class="small muted" style="margin:0">Dane są przechowywane w arkuszu „Opłaty i terminy – baza aplikacji” na Twoim Dysku Google.
      Aplikacja ma dostęp <b>wyłącznie do plików, które sama utworzyła</b> (uprawnienie <code>drive.file</code>) – nie widzi reszty Twojego Dysku.</p>
    ${field('Identyfikator klienta OAuth (Client ID)', inp('clientId', s.clientId || '', `id="clientId" type="text" placeholder="${esc(window.APP_CONFIG?.googleClientId || 'xxxx.apps.googleusercontent.com')}" autocomplete="off"`))}
    <p class="small muted" style="margin:0">Zostaw puste, jeśli wpisano go w pliku <code>config.js</code>${window.APP_CONFIG?.googleClientId ? ' (jest wpisany ✓)' : ''}.</p>
    <dl class="kv">
      <dt>Status</dt><dd>${esc(gsync.message || (gsync.configured ? (gsync.hasToken ? 'zalogowano' : 'niezalogowano') : 'nieskonfigurowano'))}</dd>
      <dt>Ostatnia synchronizacja</dt><dd>${store.meta.lastSync ? new Date(store.meta.lastSync).toLocaleString('pl-PL') : '—'}</dd>
      <dt>Arkusz</dt><dd>${gsync.sheetUrl ? `<a href="${gsync.sheetUrl}" target="_blank" rel="noopener">otwórz w Arkuszach Google ↗</a>` : '—'}</dd>
    </dl>
    <div class="toolbar" style="margin:0">
      <button class="btn primary" data-act="sync" ${gsync.configured || s.clientId ? '' : 'disabled'}>${gsync.hasToken ? 'Synchronizuj teraz' : 'Zaloguj i synchronizuj'}</button>
      ${gsync.hasToken ? '<button class="btn" data-act="logout">Wyloguj</button>' : ''}
      ${st === 'error' ? `<span class="pill red">${esc(gsync.message)}</span>` : ''}
    </div>
  </div>

  ${apkCard()}

  <div class="card pad stack">
    <h3 style="margin:0">Moduły</h3>
    <p class="small muted" style="margin:0">Wyłączony moduł znika z menu i z listy spraw na wszystkich urządzeniach. Jego dane zostają w arkuszu jako archiwum – można je podejrzeć albo włączyć moduł ponownie.</p>
    ${Object.entries(MODULY).map(([k, m]) => `<div class="modul">
      <label class="inline"><input type="checkbox" data-modul="${k}" ${modulWlaczony(k) ? 'checked' : ''}> <span><b>${esc(m.nazwa)}</b> <span class="muted small">– ${esc(m.opis)}</span></span></label>
      ${modulWlaczony(k) ? '' : `<a class="small" href="#/${k}">podgląd archiwum →</a>`}</div>`).join('')}
  </div>

  <div class="card pad stack">
    <h3 style="margin:0">Grupy płatności</h3>
    <p class="small muted" style="margin:0">Grupa w archiwum (np. po sprzedaży mieszkania) znika z list, kafelków, harmonogramu i przypomnień. Historia zapłat i statystyki zostają.</p>
    ${groups(true).map((g) => {
      const n = store.all('platnosci').filter((p) => p.grupa === g).length;
      const a = grupaArch(g);
      return `<div class="modul"><span>${kropka(g)}<b>${esc(g)}</b> <span class="muted small">– ${n} poz.${a ? ' · w archiwum' : ''}</span></span>
        <span class="przyciski"><button class="btn sm" data-act="grupa-nazwa" data-id="${esc(g)}">Zmień nazwę</button>
        <button class="btn sm" data-act="${a ? 'grupa-przywroc' : 'grupa-archiwizuj'}" data-id="${esc(g)}">${a ? 'Przywróć' : 'Archiwizuj'}</button></span></div>`;
    }).join('')}
    <label class="inline"><input type="checkbox" id="logoOn" ${s.logo === false ? '' : 'checked'}>
      Pokazuj ikonki firm przy opłatach (pobierane z serwisu ikon Google na podstawie strony firmy; przy braku – pierwsza litera nazwy)</label>
  </div>

  <div class="card pad stack">
    <h3 style="margin:0">Przypomnienia</h3>
    <label class="inline"><input type="checkbox" id="autoP" ${s.autoPrzesuwaj ? 'checked' : ''}>
      Płatności automatyczne (polecenia zapłaty, subskrypcje) – po terminie przesuwaj na kolejny okres i zapisuj w historii</label>
    ${field('Przypominaj z wyprzedzeniem (dni)', `<input type="number" id="dniP" min="0" max="30" value="${s.dniPrzypomnienia}">`)}
    ${notifSupported ? `<label class="inline"><input type="checkbox" id="notif" ${s.powiadomienia && Notification.permission === 'granted' ? 'checked' : ''}>
      Powiadomienie przy otwarciu aplikacji, gdy zbliża się termin</label>` : ''}
    <div>
      <button class="btn" data-act="export-ics">Pobierz przypomnienia do kalendarza (.ics)</button>
      <p class="small muted">Plik zawiera wszystkie aktywne płatności jako wydarzenia cykliczne z alarmem. Zaimportuj go do Kalendarza Google (na komputerze: Ustawienia → Importuj i eksportuj) – powiadomienia przyjdą na telefon. Po większych zmianach zaimportuj ponownie (wydarzenia się zaktualizują).</p>
    </div>
  </div>

  ${modulWlaczony('najem') ? `<div class="card pad stack">
    <h3 style="margin:0">Najem</h3>
    ${field('Stawka ryczałtu od najmu (%)', `<input type="number" id="stawka" step="0.5" min="0" max="30" value="${s.stawkaNajem}">`)}
  </div>` : ''}

  <div class="card pad stack">
    <h3 style="margin:0">Statystyki</h3>
    ${field('Licz statystyki od', `<input type="date" id="statOd" value="${statystykiOd()}">`)}
    <p class="small muted" style="margin:0">Zapłaty sprzed tej daty zostają w historii płatności, ale nie wchodzą do statystyk.</p>
  </div>

  <div class="card pad stack">
    <h3 style="margin:0">Dane</h3>
    <div class="toolbar" style="margin:0">
      <button class="btn" data-act="import">Importuj JSON</button>
      <button class="btn" data-act="export-json">Eksportuj kopię (JSON)</button>
      <button class="btn danger" data-act="clear">Wyczyść dane na tym urządzeniu</button>
    </div>
    <p class="small muted" style="margin:0">Na tym urządzeniu: ${store.all('platnosci').length} płatności, ${store.all('historia').length} wpisów historii,
      ${store.all('terminy').length} terminów, ${store.all('wspoldzielone').length} rozliczeń, ${store.all('najem').length} mies. najmu. Aplikacja działa także offline – zmiany wyśle przy następnej synchronizacji.</p>
  </div>
  <p class="small muted">Opłaty i terminy · wersja 1.2</p>
  </div>`;
}

function apkCard() {
  const a = ui.apk;
  if (isApp) return `<div class="card pad"><h3 style="margin:0 0 4px">Aplikacja na Androida</h3>
    <p class="small muted" style="margin:0">Korzystasz z aplikacji${a ? ` · portal w wersji ${esc(a.nazwa)}` : ''}. Zmiany w portalu pojawiają się w aplikacji automatycznie – nie trzeba jej instalować ponownie.</p></div>`;
  if (!a?.apk) return '';
  return `<div class="card pad stack"><h3 style="margin:0">Aplikacja na Androida</h3>
    <p class="small muted" style="margin:0">Otwórz tę stronę w Chrome na telefonie i pobierz plik. Przy instalacji Android zapyta o zgodę na instalowanie z Chrome – zezwól (jednorazowo).</p>
    <div><a class="btn primary" href="oplaty.apk" download>Pobierz aplikację (APK, wersja ${esc(a.nazwa)}, ${Math.round(a.rozmiar / 1024)} kB)</a></div></div>`;
}

function apkBanner() {
  if (isApp || !isAndroid || !ui.apk?.apk || localStorage.getItem('oplaty.bezBanera')) return '';
  return `<div class="card pad" style="margin-bottom:12px;display:flex;gap:12px;align-items:center">
    <div style="flex:1"><b>Aplikacja na Androida</b><div class="small muted">Zainstaluj „Opłaty” jak zwykłą aplikację.</div></div>
    <a class="btn primary sm" href="oplaty.apk" download>Pobierz</a><button class="x" data-act="hide-banner" aria-label="Ukryj">×</button></div>`;
}

const ARCH = '__archiwum__';
const KAT_TERMINOW = ['Dokumenty', 'Samochód', 'Dom', 'Gwarancje', 'Zdrowie', 'Inne'];

function vTerminy() {
  const arch = !modulWlaczony('terminy');
  const all = store.all('terminy').filter((r) => ui.terminyWszystkie || r.aktywny).sort((a, b) => ((a.data || '9') < (b.data || '9') ? -1 : 1));
  if (!store.all('terminy').length) {
    return `${banerArchiwum('terminy')}<div class="card hello"><h2>Terminy do pilnowania</h2>
      <p>Ważność dokumentów, przegląd i OC auta, gwarancje, badania – wszystko, co nie jest płatnością, a ma swój termin.
      Aplikacja przypomni z wyprzedzeniem, które ustawisz dla każdej pozycji (np. paszport – 90 dni wcześniej).</p>
      ${arch ? '' : `<div class="toolbar">${SZABLONY_TERMINOW.map((t, i) => `<button class="chip" data-act="new-t" data-id="${i}">+ ${esc(t.nazwa)}</button>`).join('')}</div>`}</div>`;
  }
  const grp = { po: [], teraz: [], pozniej: [] };
  for (const r of all) grp[r.aktywny ? stanTerminu(r) : 'pozniej'].push(r);
  const row = (r) => {
    const d = daysUntil(r.data);
    const opis = !r.aktywny ? 'zakończony' : d === null ? 'brak daty' : d < 0 ? `minął ${-d} dni temu` : d === 0 ? 'dziś' : `za ${d} dni`;
    return `<li class="row ${r.aktywny ? '' : 'off'}" ${arch ? '' : `data-act="edit-tm" data-id="${r.id}"`}>
      ${dateBox(r.data, r.aktywny ? (d !== null && d <= oknoTerminu(r) ? (d < 0 ? -1 : Math.min(d, 7)) : 99) : 99)}
      <div class="body"><div class="t">${esc(r.nazwa)}${r.osoba ? ` <span class="muted">– ${esc(r.osoba)}</span>` : ''}</div>
      <div class="s">${esc([r.kategoria, CYKLE[r.cykl] && r.cykl !== 'JEDN' ? CYKLE[r.cykl].label : '', r.numer && 'nr ' + r.numer].filter(Boolean).join(' · '))}</div></div>
      <div class="r"><div class="small">${opis}</div><div class="s small muted">${r.data ? fmtDate(r.data).slice(-4) : ''} · przyp. ${oknoTerminu(r)} dni</div></div>
      ${r.aktywny && !arch ? `<button class="check" type="button" data-act="renew-t" data-id="${r.id}" title="Odnowione / załatwione">✓</button>` : ''}</li>`;
  };
  const sekcja = (tytul, arr, pusto = '') => (arr.length || pusto ? `<div class="section"><h2>${tytul}</h2></div>
    <div class="card">${arr.length ? `<ul class="list">${arr.map(row).join('')}</ul>` : `<div class="empty">${pusto}</div>`}</div>` : '');
  return `${banerArchiwum('terminy')}
    <div class="toolbar"><label class="inline small"><input type="checkbox" id="tmAll" ${ui.terminyWszystkie ? 'checked' : ''}> pokaż zakończone</label></div>
    ${sekcja('Po terminie', grp.po)}
    ${sekcja('Do załatwienia teraz', grp.teraz, 'Nic pilnego – wszystkie terminy są poza oknem przypomnienia.')}
    ${sekcja('Później', grp.pozniej)}
    <p class="small muted">Pozycja pojawia się nad listą płatności i w powiadomieniach, gdy wejdzie w swoje okno przypomnienia. ✓ = odnowione / załatwione.</p>`;
}

/** Zaokrąglenie skali osi w górę do „ładnej” wartości. */
function ladneMax(v) {
  const e = Math.pow(10, Math.floor(Math.log10(v)));
  return [1, 2, 2.5, 5, 10].map((k) => k * e).find((x) => x >= v) || v;
}

/** Słupek zaokrąglony tylko u góry (dół przy osi). */
function slupek(x, y, w, h, r = 4) {
  if (h <= 0) return '';
  r = Math.min(r, h, w / 2);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

function wykresMiesieczny(st) {
  const W = innerWidth < 600 ? 400 : 720, H = innerWidth < 600 ? 200 : 240, L = 52, B = 26, T = 12, pw = W - L - 8, ph = H - T - B;
  const tot = st.zaplacone.map((v, i) => v + st.plan[i]);
  const max = ladneMax(Math.max(...tot, ...st.poprzedni, 1));
  const y = (v) => T + ph - (v / max) * ph;
  const kol = pw / 12, bw = Math.min(30, kol * 0.56);
  const k = (v) => (v >= 1000 ? `${String(Math.round(v / 100) / 10).replace('.', ',')} tys.` : `${Math.round(v)}`);
  let g = '';
  for (let t = 0; t <= 4; t++) {
    const v = (max / 4) * t;
    g += `<line x1="${L}" x2="${W - 8}" y1="${y(v)}" y2="${y(v)}" class="siatka"/><text x="${L - 8}" y="${y(v) + 4}" class="os" text-anchor="end">${k(v)}</text>`;
  }
  st.zaplacone.forEach((v, i) => {
    const x = L + kol * i + (kol - bw) / 2;
    const p = st.plan[i], prev = st.poprzedni[i];
    const hP = (v / max) * ph, hPl = (p / max) * ph;
    const tip = `${MIES_PELNE[i]} ${st.rok}: zapłacono ${fmtMoney(v)}${p ? `, zaplanowano ${fmtMoney(p)}` : ''}${prev ? `, rok wcześniej ${fmtMoney(prev)}` : ''}`;
    g += `<g class="kol"><title>${esc(tip)}</title><rect x="${L + kol * i}" y="${T}" width="${kol}" height="${ph}" class="traf"/>`;
    if (v > 0) g += `<path d="${slupek(x, y(v), bw, hP, p > 0 ? 0 : 4)}" class="s-zapl"/>`;
    if (p > 0) g += `<path d="${slupek(x, y(v + p), bw, Math.max(hPl - (v > 0 ? 2 : 0), 1))}" class="s-plan"/>`;
    if (prev > 0) g += `<line x1="${x - 3}" x2="${x + bw + 3}" y1="${y(prev)}" y2="${y(prev)}" class="s-poprz"/>`;
    g += `<text x="${L + kol * i + kol / 2}" y="${H - 8}" class="os" text-anchor="middle">${MON[i]}</text></g>`;
  });
  g += `<line x1="${L}" x2="${W - 8}" y1="${T + ph}" y2="${T + ph}" class="baza"/>`;
  return `<svg viewBox="0 0 ${W} ${H}" class="wykres" role="img" aria-label="Wydatki miesięczne ${st.rok}">
    <defs><pattern id="kreski" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" class="plan-tlo"/><line x1="0" y1="0" x2="0" y2="6" class="plan-kreska"/></pattern></defs>${g}</svg>`;
}

const MIES_DOP = ['stycznia', 'lutego', 'marca', 'kwietnia', 'maja', 'czerwca', 'lipca', 'sierpnia', 'września', 'października', 'listopada', 'grudnia'];
const MIES_PELNE = ['styczeń', 'luty', 'marzec', 'kwiecień', 'maj', 'czerwiec', 'lipiec', 'sierpień', 'wrzesień', 'październik', 'listopad', 'grudzień'];

function vStatystyki() {
  const biez = today().slice(0, 4);
  const odRok = statystykiOd().slice(0, 4);
  if (!ui.rok || ui.rok < odRok) ui.rok = biez > odRok ? biez : odRok;
  const st = statystyki(ui.rok);
  const czyBiez = ui.rok >= biez; // rok bieżący albo przyszły – pokazujemy też plan
  const srednio = st.doMies ? round2(st.sumaRok / st.doMies) : null;
  const przedStartem = today() < st.od;
  const zm = st.sumaPoprzOkres ? Math.round(((st.sumaRok - st.sumaPoprzOkres) / st.sumaPoprzOkres) * 100) : null;
  const legenda = `<div class="legenda"><span><i class="sw zapl"></i>zapłacone</span>${czyBiez ? '<span><i class="sw plan"></i>zaplanowane (do końca roku)</span>' : ''}
    ${st.sumaPoprz ? `<span><i class="sw poprz"></i>${+ui.rok - 1} (ten sam miesiąc)</span>` : ''}</div>`;
  const pct = (a, b) => (b ? `${a >= b ? '+' : ''}${Math.round(((a - b) / b) * 100)}%` : '—');
  return `
  <div class="toolbar"><div class="chips">${st.lata.map((r) => `<button class="chip ${r === ui.rok ? 'on' : ''}" data-act="rok" data-id="${r}">${r}</button>`).join('')}</div></div>
  ${przedStartem ? `<div class="card pad archiwum"><div style="flex:1"><b>Statystyki ruszają ${fmtDate(st.od)}</b>
    <div class="small muted">Od tego dnia liczone są wszystkie zapłaty. Do tego czasu widać prognozę na ${ui.rok} z harmonogramu. Datę początku zmienisz w Ustawieniach.</div></div></div>` : ''}
  <div class="stats">
    <div class="card stat"><div class="lbl">Zapłacono w ${ui.rok}</div><div class="val">${fmtMoney(st.sumaRok)}</div><div class="sub">${st.przyszly ? 'rok jeszcze się nie zaczął' : czyBiez ? `do ${MIES_DOP[st.doMies - 1]}` : 'cały rok'}</div></div>
    <div class="card stat"><div class="lbl">Średnio / miesiąc</div><div class="val">${srednio === null ? '—' : fmtMoney(srednio)}</div><div class="sub">${st.doMies ? `z ${st.doMies} mies.` : 'brak zapłat'}</div></div>
    ${czyBiez ? `<div class="card stat"><div class="lbl">Prognoza na ${ui.rok}</div><div class="val">${fmtMoney(round2(st.sumaRok + st.sumaPlan))}</div><div class="sub">zapłacone + zaplanowane</div></div>` : ''}
    <div class="card stat"><div class="lbl">Zmiana r/r</div><div class="val">${zm === null ? '—' : `${zm > 0 ? '+' : ''}${zm}%`}</div><div class="sub">${zm === null ? `brak danych za ${+ui.rok - 1}` : `vs ${+ui.rok - 1}, ten sam okres`}</div></div>
  </div>
  <div class="section"><h2>Wydatki miesięczne</h2></div>
  <div class="card pad">${legenda}${wykresMiesieczny(st)}
    <details class="small"><summary>Tabela miesięczna</summary><div class="table-wrap"><table class="t"><thead><tr><th>Miesiąc</th><th>Zapłacono</th>${czyBiez ? '<th>Zaplanowano</th>' : ''}<th>${+ui.rok - 1}</th></tr></thead>
    <tbody>${MIES_PELNE.map((m, i) => `<tr><td>${m}</td><td>${fmtMoney(st.zaplacone[i])}</td>${czyBiez ? `<td>${st.plan[i] ? fmtMoney(st.plan[i]) : '—'}</td>` : ''}<td>${st.poprzedni[i] ? fmtMoney(st.poprzedni[i]) : '—'}</td></tr>`).join('')}</tbody></table></div></details>
  </div>
  <div class="cols two">
    <div><div class="section"><h2>Według grup</h2></div>
      <div class="card table-wrap">${st.grupy.length ? `<table class="t"><thead><tr><th>Grupa</th><th>${ui.rok}</th><th>${+ui.rok - 1}</th><th>Zmiana</th></tr></thead>
      <tbody>${st.grupy.map((x) => `<tr><td>${kropka(x.grupa)}${esc(x.grupa)}${grupaArch(x.grupa) ? ' <span class="pill">archiwum</span>' : ''}</td><td>${fmtMoney(x.rok)}</td><td>${x.poprz ? fmtMoney(x.poprz) : '—'}</td><td>${pct(x.rok, x.poprz)}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">Brak zapłat w tym roku.</div>'}</div></div>
    <div><div class="section"><h2>Największe pozycje ${ui.rok}</h2></div>
      <div class="card">${st.pozycje.length ? `<ul class="list">${st.pozycje.map((x) => `<li class="row">${logo({ nazwa: x.nazwa, strona: store.all('platnosci').find((p) => p.nazwa === x.nazwa)?.strona })}<div class="body"><div class="t">${esc(x.nazwa)}</div></div><div class="r amt">${fmtMoney(x.suma)}</div></li>`).join('')}</ul>` : '<div class="empty">Brak zapłat w tym roku.</div>'}</div></div>
  </div>
  <p class="small muted">Liczone z historii zapłat w aplikacji od ${fmtDate(st.od)} (wcześniejsze zapłaty są w historii płatności, ale nie wchodzą do statystyk).${st.zwrotNazwy.length ? ` Pominięte jako zwracane przez firmę: ${esc(st.zwrotNazwy.join(', '))}.` : ''} „Zaplanowane” to terminy z harmonogramu do końca roku.</p>`;
}

const VIEWS = { platnosci: vPlatnosci, harmonogram: vHarmonogram, terminy: vTerminy, statystyki: vStatystyki, wspoldzielone: vWspoldzielone, najem: vNajem, ustawienia: vUstawienia };

// ---------------------------------------------------------------- formularze
function editPayment(p) {
  const isNew = !p;
  p = p || { id: uid(), grupa: ui.grupa || groups()[0] || '', typ: 'oplata', cykl: 'M1', sposob: 'reczna', aktywna: 1, termin: today() };
  const hist = isNew ? [] : store.all('historia').filter((h) => h.platnoscId === p.id).sort((a, b) => (a.termin < b.termin ? 1 : -1));
  const body = `<div class="grid2">
    ${field('Nazwa', inp('nazwa', p.nazwa, 'type="text" required'), 'wide')}
    ${field('Grupa', inp('grupa', p.grupa, 'type="text" list="grupyList" required') + `<datalist id="grupyList">${groups(true).map((g) => `<option value="${esc(g)}">`).join('')}</datalist>`)}
    ${field('Rodzaj', sel('typ', p.typ, [['oplata', 'opłata'], ['zadanie', 'zadanie (bez kwoty)']]))}
    ${field('Kwota [zł]', inp('kwota', p.kwota ?? '', 'type="text" inputmode="decimal" placeholder="zmienna"'))}
    ${field('Najbliższy termin', inp('termin', p.termin, 'type="date"'))}
    <label class="inline wide zwrot-pole"><input type="checkbox" name="zwrot" ${p.zwrot ? 'checked' : ''}> <span><b>Zwracane przez firmę</b> <span class="muted small">– nie liczy się do statystyk ani kosztu stałego; termin i przypomnienia zostają</span></span></label>
    ${field('Powtarzanie', sel('cykl', p.cykl, Object.entries(CYKLE).map(([k, v]) => [k, v.label])))}
    ${field('Powtarzaj do (opcjonalnie)', inp('koniec', p.koniec, 'type="date"'))}
    ${field('Sposób płatności', sel('sposob', p.sposob, [['reczna', 'ręczna'], ['auto', 'automatyczna']]))}
    ${field('Konto / metoda', inp('konto', p.konto, 'type="text" placeholder="np. Revolut, ING, BLIK"'))}
    ${field('Odbiorca', inp('odbiorca', p.odbiorca, 'type="text"'), 'wide')}
    ${field('Numer rachunku', inp('rachunek', p.rachunek, 'type="text" inputmode="numeric"'), 'wide')}
    ${field('Strona firmy (do ikonki)', inp('strona', p.strona, `type="text" placeholder="${esc(stronaFirmy({ ...p, strona: '' }) || 'np. netflix.com')}" autocapitalize="off"`), 'wide')}
    ${field('Uwagi', `<textarea name="uwagi">${esc(p.uwagi)}</textarea>`, 'wide')}
    <label class="inline wide"><input type="checkbox" name="aktywna" ${p.aktywna ? 'checked' : ''}> aktywna</label>
    <p class="small muted wide" style="margin:0">Puste pole kwoty = kwota zmienna (np. karta kredytowa, prąd) – podasz ją przy zapłacie, a prognozy użyją średniej. Strona firmy: puste = odgadnięta z nazwy, „-” = bez ikonki.</p>
  </div>
  ${hist.length ? `<div class="section"><h2>Historia (${hist.length})</h2></div><div class="table-wrap"><table class="t"><thead><tr><th>Termin</th><th>Zapłacono</th><th>Kwota</th><th></th></tr></thead>
    <tbody>${hist.map((h) => `<tr><td>${fmtDate(h.termin)}</td><td>${fmtDate(h.dataZaplaty)}${h.auto ? ' <span class="pill blue">auto</span>' : ''}</td><td>${fmtMoney(h.kwota)}</td>
    <td><button type="submit" class="btn sm" value="delhist:${h.id}" formnovalidate title="Usuń wpis">✕</button></td></tr>`).join('')}</tbody></table></div>` : ''}`;
  const btns = `${isNew ? '' : '<button class="btn danger" value="delete" formnovalidate>Usuń</button>'}<span class="spacer"></span>
    <button type="button" class="btn" data-close>Anuluj</button><button class="btn primary" value="save">Zapisz</button>`;
  dialog(isNew ? 'Nowa płatność' : 'Edycja płatności', `<div class="dlg-logo">${isNew ? '' : logo(p)}</div>` + body, btns, (act, fd) => {
    if (act === 'delete') {
      confirmDelete('platnosci', p.id, p.nazwa);
      return false;
    }
    if (act.startsWith('delhist:')) {
      store.remove('historia', act.slice(8));
      editPayment(store.get('platnosci', p.id));
      return false;
    }
    store.upsert('platnosci', { ...p, ...fd, kwota: parseNum(fd.kwota), nazwa: fd.nazwa.trim(), grupa: fd.grupa.trim() });
    toast(isNew ? 'Dodano płatność' : 'Zapisano');
  });
}

function confirmDelete(table, id, name) {
  const before = store.get(table, id);
  dialog('Usunąć?', `<p>Czy na pewno usunąć „${esc(name)}”?</p>`,
    '<button type="button" class="btn" data-close>Anuluj</button><button class="btn primary" value="ok">Usuń</button>', () => {
      store.remove(table, id);
      toast('Usunięto', () => store.upsert(table, { ...before, usuniety: 0 }));
    });
}

function payDialog(p) {
  const sz = szacunek(p);
  const zmienna = p.typ !== 'zadanie' && (p.kwota === null || p.kwota === undefined);
  const podpowiedz = zmienna ? (sz ? `Kwota zmienna – ostatnio ${fmtMoney(sz.ostatnia)}, średnio ${fmtMoney(sz.srednia)} (z ${sz.n}).` : 'Kwota zmienna – wpisz, ile zapłacono (posłuży do prognoz).') : '';
  const body = `<p class="muted" style="margin-top:0">${esc(p.nazwa)} · termin ${fmtDate(p.termin)}${months(p) ? ` → kolejny ${fmtDate(addMonths(p.termin, months(p)))}` : ''}</p>
    ${podpowiedz ? `<p class="small" style="margin-top:0">${podpowiedz}</p>` : ''}
    <div class="grid2">
      ${field('Data zapłaty', inp('data', today(), 'type="date" required'))}
      ${p.typ === 'zadanie' ? '' : field('Kwota [zł]', inp('kwota', p.kwota ?? sz?.ostatnia ?? '', `type="text" inputmode="decimal" ${zmienna ? 'required autofocus' : ''}`))}
      ${field('Uwagi', inp('uwagi', '', 'type="text"'), 'wide')}
    </div>`;
  dialog(p.typ === 'zadanie' ? 'Oznacz jako zrobione' : 'Zapłacono', body,
    '<button type="button" class="btn" data-close>Anuluj</button><button class="btn primary" value="ok">Zapisz</button>', (act, fd) => {
      const undo = markPaid(p, { data: fd.data, kwota: parseNum(fd.kwota), uwagi: fd.uwagi });
      toast(`${p.nazwa}: ${p.typ === 'zadanie' ? 'zrobione' : 'zapłacono'}`, undo);
    });
}

function quickPay(p) {
  // kwota zmienna – zapytaj o kwotę zamiast zapisywać pustą
  if (p.typ !== 'zadanie' && (p.kwota === null || p.kwota === undefined)) return payDialog(p);
  const undo = markPaid(p);
  toast(`${p.nazwa}: ${p.typ === 'zadanie' ? 'zrobione' : 'zapłacono'} ${fmtDate(today())}`, undo);
}

function editTermin(r, szablon) {
  const isNew = !r;
  r = r || { id: uid(), kategoria: 'Dokumenty', cykl: 'JEDN', przypomnij: 30, aktywny: 1, ...(szablon || {}) };
  const kat = [...new Set([...KAT_TERMINOW, ...store.all('terminy').map((x) => x.kategoria).filter(Boolean)])];
  const body = `${isNew ? `<div class="chips szablony">${SZABLONY_TERMINOW.map((t, i) => `<button type="button" class="chip" data-tpl="${i}">${esc(t.nazwa)}</button>`).join('')}</div>` : ''}
  <div class="grid2">
    ${field('Nazwa', inp('nazwa', r.nazwa, 'type="text" required'), 'wide')}
    ${field('Kategoria', inp('kategoria', r.kategoria, 'type="text" list="katList"') + `<datalist id="katList">${kat.map((k) => `<option value="${esc(k)}">`).join('')}</datalist>`)}
    ${field('Czyje / czego (opcjonalnie)', inp('osoba', r.osoba, 'type="text" placeholder="np. Patryk, BMW X2"'))}
    ${field('Ważne do / termin', inp('data', r.data, 'type="date" required'))}
    ${field('Powtarzanie', sel('cykl', r.cykl || 'JEDN', Object.entries(CYKLE).map(([k, v]) => [k, v.label])))}
    ${field('Przypomnij (dni wcześniej)', inp('przypomnij', oknoTerminu(r), 'type="number" min="0" max="365"'))}
    ${field('Numer (dokumentu, polisy…)', inp('numer', r.numer, 'type="text"'))}
    ${field('Uwagi', `<textarea name="uwagi">${esc(r.uwagi)}</textarea>`, 'wide')}
    <label class="inline wide"><input type="checkbox" name="aktywny" ${r.aktywny ? 'checked' : ''}> aktywny (przypominaj)</label>
  </div>`;
  const btns = `${isNew ? '' : '<button class="btn danger" value="delete" formnovalidate>Usuń</button>'}<span class="spacer"></span>
    <button type="button" class="btn" data-close>Anuluj</button><button class="btn primary" value="save">Zapisz</button>`;
  dialog(isNew ? 'Nowy termin' : 'Termin', body, btns, (act, fd) => {
    if (act === 'delete') { confirmDelete('terminy', r.id, r.nazwa); return false; }
    store.upsert('terminy', { ...r, ...fd, nazwa: fd.nazwa.trim(), przypomnij: parseNum(fd.przypomnij) ?? 30 });
    toast(isNew ? 'Dodano termin' : 'Zapisano');
  });
  form.querySelectorAll('[data-tpl]').forEach((b) => (b.onclick = () => {
    const t = SZABLONY_TERMINOW[+b.dataset.tpl];
    form.elements.nazwa.value = t.nazwa;
    form.elements.kategoria.value = t.kategoria;
    form.elements.cykl.value = t.cykl;
    form.elements.przypomnij.value = t.przypomnij;
    form.elements.data.focus();
  }));
}

function renewTermin(r) {
  const m = CYKLE[r.cykl]?.m || 0;
  const body = `<p class="muted" style="margin-top:0">${esc(r.nazwa)}${r.osoba ? ` – ${esc(r.osoba)}` : ''} · dotychczas ${fmtDate(r.data)}</p>
    <div class="grid2">
      ${field('Nowa data ważności / kolejny termin', inp('data', m ? addMonths(r.data, m) : '', 'type="date"'))}
      ${field('Nowy numer (opcjonalnie)', inp('numer', r.numer, 'type="text"'))}
      <label class="inline wide"><input type="checkbox" name="koniec"> zakończ – nie przypominaj więcej</label>
    </div>
    <p class="small muted">Np. nowy dowód: wpisz datę ważności z nowego dokumentu. Przegląd co rok: data podpowiada się sama.</p>`;
  dialog('Odnowione / załatwione', body,
    '<button type="button" class="btn" data-close>Anuluj</button><button class="btn primary" value="ok">Zapisz</button>', (act, fd) => {
      if (!fd.koniec && !fd.data) { toast('Wpisz nową datę albo zaznacz „zakończ”'); return false; }
      const notka = `${fmtDate(today())}: ${fd.koniec ? 'zakończono' : `odnowiono (poprzednio do ${fmtDate(r.data)})`}`;
      store.upsert('terminy', { ...r, data: fd.koniec ? r.data : fd.data, numer: fd.numer, aktywny: fd.koniec ? 0 : 1,
        uwagi: [notka, r.uwagi].filter(Boolean).join('\n') });
      toast(fd.koniec ? 'Termin zakończony' : `Zapisano nowy termin: ${fmtDate(fd.data)}`, () => store.upsert('terminy', r));
    });
}

function grupaNazwa(g) {
  const inne = groups(true).filter((x) => x !== g);
  dialog('Zmień nazwę grupy', `<div class="grid2">${field('Nowa nazwa', inp('nazwa', g, 'type="text" required autocomplete="off"'), 'wide')}</div>
    <p class="small muted">Zmiana obejmie wszystkie pozycje grupy i ich historię zapłat (także w arkuszu na Dysku). Wpisanie nazwy innej istniejącej grupy połączy obie grupy.</p>`,
  '<button type="button" class="btn" data-close>Anuluj</button><button class="btn primary" value="ok">Zapisz</button>', (act, fd) => {
    const nowa = fd.nazwa.trim();
    if (!nowa || nowa === g) return;
    const n = zmienNazweGrupy(g, nowa);
    if (ui.grupa === g) ui.grupa = nowa;
    // przy połączeniu grup cofnięcie przeniosłoby też pozycje grupy docelowej – wtedy bez „Cofnij”
    if (inne.includes(nowa)) toast(`Połączono z grupą „${nowa}” (${n} poz.)`);
    else toast(`Zmieniono nazwę na „${nowa}” (${n} poz.)`, () => { zmienNazweGrupy(nowa, g); if (ui.grupa === nowa) ui.grupa = g; });
  });
}

function grupaArchiwizuj(g) {
  const n = store.all('platnosci').filter((p) => p.grupa === g).length;
  confirmBox(`Archiwizować grupę „${g}”?`, `${n} poz. zniknie z list, kafelków, harmonogramu, przypomnień i kosztu stałego. Historia zapłat i statystyki zostają.
    Przywrócisz ją w Płatności → Archiwum albo w Ustawieniach.`, 'Archiwizuj', () => {
    store.ustawOpcje('grupa.arch.' + g, '1');
    if (ui.grupa === g) ui.grupa = '';
    toast(`Grupa „${g}” w archiwum`, () => store.ustawOpcje('grupa.arch.' + g, '0'));
  });
}

function editShared(w) {
  const isNew = !w;
  w = w || { id: uid(), usluga: '', status: 'do_zaplaty', od: today(), do: addMonths(today(), 12) };
  const uslugi = [...new Set(store.all('wspoldzielone').map((x) => x.usluga))];
  const body = `<div class="grid2">
    ${field('Usługa', inp('usluga', w.usluga, 'type="text" list="uslList" required') + `<datalist id="uslList">${uslugi.map((u) => `<option value="${esc(u)}">`).join('')}</datalist>`)}
    ${field('Osoba', inp('osoba', w.osoba, 'type="text" required'))}
    ${field('Od', inp('od', w.od, 'type="date"'))}
    ${field('Do', inp('do', w.do, 'type="date"'))}
    ${field('Kwota za okres [zł]', inp('kwota', w.kwota ?? '', 'type="text" inputmode="decimal"'))}
    ${field('Status', sel('status', w.status, Object.entries(STATUS_W).map(([k, v]) => [k, v[0]])))}
    ${field('Uwagi', inp('uwagi', w.uwagi, 'type="text"'), 'wide')}
  </div>`;
  const btns = `${isNew ? '' : '<button class="btn danger" value="delete" formnovalidate>Usuń</button><button class="btn" value="extend" formnovalidate>Przedłuż o rok</button>'}
    <span class="spacer"></span><button type="button" class="btn" data-close>Anuluj</button><button class="btn primary" value="save">Zapisz</button>`;
  dialog(isNew ? 'Nowe rozliczenie' : 'Rozliczenie subskrypcji', body, btns, (act, fd) => {
    if (act === 'delete') { confirmDelete('wspoldzielone', w.id, `${w.usluga} – ${w.osoba}`); return false; }
    if (act === 'extend') {
      const start = w.do || today();
      store.upsert('wspoldzielone', { ...w, od: start, do: addMonths(start, 12), status: w.status === 'wlasciciel' ? 'wlasciciel' : 'do_zaplaty', uwagi: '' });
      toast('Przedłużono o rok – oznaczono „do zapłaty”');
      return;
    }
    store.upsert('wspoldzielone', { ...w, ...fd, kwota: parseNum(fd.kwota) });
    toast('Zapisano');
  });
}

function editRent(r) {
  const isNew = !r.zm;
  const body = `<div class="grid2">
    ${field('Lokal', inp('lokal', r.lokal, 'type="text" required'))}
    ${field('Okres (miesiąc)', inp('okres', r.okres, 'type="month" required'))}
    ${field('Czynsz [zł]', inp('czynsz', r.czynsz ?? '', 'type="text" inputmode="decimal"'))}
    ${field('Garaż [zł]', inp('garaz', r.garaz ?? '', 'type="text" inputmode="decimal"'))}
    ${field('Czynsz do wspólnoty [zł]', inp('wspolnota', r.wspolnota ?? '', 'type="text" inputmode="decimal"'))}
    ${field('Prąd [zł]', inp('prad', r.prad ?? '', 'type="text" inputmode="decimal"'))}
    ${field('Internet [zł]', inp('internet', r.internet ?? '', 'type="text" inputmode="decimal"'))}
    ${field('Termin płatności najemcy', inp('terminPlatnosci', r.terminPlatnosci, 'type="date"'))}
    ${field('Wpłata najemcy (data)', inp('zaplacono', r.zaplacono, 'type="date"'))}
    ${field('Podatek [zł]', inp('podatek', r.podatek ?? '', 'type="text" inputmode="decimal"') )}
    ${field('Termin wpłaty do US', inp('terminUS', r.terminUS, 'type="date"'))}
    ${field('Zapłacono do US (data)', inp('zaplaconoUS', r.zaplaconoUS, 'type="date"'))}
    ${field('Uwagi', `<textarea name="uwagi">${esc(r.uwagi)}</textarea>`, 'wide')}
  </div><p class="small muted">Puste pole podatku zostanie wyliczone jako ${String(store.settings.stawkaNajem).replace('.', ',')}% czynszu.</p>`;
  const btns = `${isNew ? '' : '<button class="btn danger" value="delete" formnovalidate>Usuń</button>'}<span class="spacer"></span>
    <button type="button" class="btn" data-close>Anuluj</button><button class="btn primary" value="save">Zapisz</button>`;
  dialog(isNew ? 'Nowy miesiąc najmu' : `Najem – ${fmtMonth(r.okres)}`, body, btns, (act, fd) => {
    if (act === 'delete') { confirmDelete('najem', r.id, `najem ${fmtMonth(r.okres)}`); return false; }
    const czynsz = parseNum(fd.czynsz);
    let podatek = parseNum(fd.podatek);
    if (podatek === null && czynsz) podatek = round2(czynsz * store.settings.stawkaNajem / 100);
    store.upsert('najem', { ...r, ...fd, czynsz, podatek, garaz: parseNum(fd.garaz), wspolnota: parseNum(fd.wspolnota),
      prad: parseNum(fd.prad), internet: parseNum(fd.internet) });
    ui.lokal = fd.lokal;
    toast('Zapisano');
  });
}

function editTenant(t) {
  const isNew = !t;
  t = t || { id: uid(), lokal: ui.lokal, umowaOd: today() };
  const body = `<div class="grid2">
    ${field('Lokal', inp('lokal', t.lokal, 'type="text" required'))}
    ${field('Nr najemcy', inp('nr', t.nr || '', 'type="number" min="0"'))}
    ${field('Najemcy (osoby)', inp('osoby', t.osoby, 'type="text" required'), 'wide')}
    ${field('Umowa od', inp('umowaOd', t.umowaOd, 'type="date"'))}
    ${field('Umowa do', inp('umowaDo', t.umowaDo, 'type="date"'))}
    ${field('Kaucja [zł]', inp('kaucja', t.kaucja ?? '', 'type="text" inputmode="decimal"'))}
    ${field('Uwagi', `<textarea name="uwagi">${esc(t.uwagi)}</textarea>`, 'wide')}
  </div>`;
  const btns = `${isNew ? '' : '<button class="btn danger" value="delete" formnovalidate>Usuń</button>'}<span class="spacer"></span>
    <button type="button" class="btn" data-close>Anuluj</button><button class="btn primary" value="save">Zapisz</button>`;
  dialog(isNew ? 'Nowa umowa najmu' : 'Umowa najmu', body, btns, (act, fd) => {
    if (act === 'delete') { confirmDelete('najemcy', t.id, t.osoby); return false; }
    store.upsert('najemcy', { ...t, ...fd, kaucja: parseNum(fd.kaucja) });
    toast('Zapisano');
  });
}

function agendaItem(key) {
  return agenda(3650).find((i) => i.key === key);
}

function doneAgenda(key) {
  const i = agendaItem(key);
  if (!i) return;
  if (i.kind === 'platnosc' || i.kind === 'zadanie') return quickPay(i.ref);
  if (i.kind === 'termin') return renewTermin(i.ref);
  const r = i.ref;
  if (key.startsWith('us:')) {
    store.upsert('najem', { ...r, zaplaconoUS: today() });
    toast('Podatek oznaczony jako zapłacony', () => store.upsert('najem', r));
  } else if (key.startsWith('nj:')) {
    store.upsert('najem', { ...r, zaplacono: today() });
    toast('Wpłata najemcy zaksięgowana', () => store.upsert('najem', r));
  } else if (key.startsWith('w:')) {
    store.upsert('wspoldzielone', { ...r, status: 'zaplacono', uwagi: r.uwagi || `zapłacono ${fmtDate(today())}` });
    toast('Składka oznaczona jako zapłacona', () => store.upsert('wspoldzielone', r));
  }
}

function openAgenda(key) {
  const i = agendaItem(key);
  if (!i) return;
  if (key.startsWith('p:')) editPayment(i.ref);
  else if (key.startsWith('t:')) editTermin(i.ref);
  else if (key.startsWith('us:') || key.startsWith('nj:')) editRent(i.ref);
  else editShared(i.ref);
}

function importDialog() {
  const fi = Object.assign(document.createElement('input'), { type: 'file', accept: '.json,application/json' });
  fi.onchange = async () => {
    const f = fi.files[0];
    if (!f) return;
    let obj;
    try {
      obj = JSON.parse(await f.text());
    } catch {
      return toast('To nie jest poprawny plik JSON');
    }
    const n = ['platnosci', 'terminy', 'wspoldzielone', 'najem', 'najemcy', 'historia'].reduce((s, t) => s + (obj[t]?.length || 0), 0);
    if (!n) return toast('Plik nie zawiera danych aplikacji');
    if (store.isEmpty()) {
      store.importJson(obj, 'merge');
      rollAutomatic();
      return toast(`Zaimportowano ${n} rekordów`);
    }
    dialog('Import danych', `<p>Plik zawiera ${n} rekordów. Jak je zaimportować?</p>
      <p class="small muted">„Scal” dodaje nowe i aktualizuje istniejące pozycje (o tych samych identyfikatorach). „Zastąp” usuwa obecne dane i wstawia dane z pliku.</p>`,
    '<button type="button" class="btn" data-close>Anuluj</button><button class="btn" value="replace">Zastąp wszystko</button><button class="btn primary" value="merge">Scal</button>',
    (act) => {
      store.importJson(obj, act);
      rollAutomatic();
      toast(`Zaimportowano ${n} rekordów`);
    });
  };
  fi.click();
}

// ---------------------------------------------------------------- render i zdarzenia
function render() {
  const v = ui.current;
  $('#title').textContent = (TITLES[v] || '') + (MODULY[v] && !modulWlaczony(v) ? ' – archiwum' : '');
  let widoczne = 0;
  document.querySelectorAll('.nav a').forEach((a) => {
    const m = a.dataset.view;
    const ukryj = MODULY[m] && !modulWlaczony(m);
    a.classList.toggle('ukryty', !!ukryj);
    if (!ukryj && m !== 'harmonogram' && m !== 'statystyki') widoczne++;
  });
  // na telefonie Harmonogram wchodzi do dolnego menu, gdy jest na niego miejsce
  $('#nav').classList.toggle('z-harm', widoczne < 5);
  document.querySelectorAll('.nav a').forEach((a) => a.classList.toggle('active', a.dataset.view === v || (v === 'harmonogram' && a.dataset.view === 'platnosci' && innerWidth < 900)));
  fab.hidden = !['platnosci', 'terminy', 'wspoldzielone', 'najem', 'harmonogram'].includes(v) || (v === 'platnosci' && store.isEmpty())
    || (MODULY[v] && !modulWlaczony(v));
  const y = scrollY;
  view.innerHTML = VIEWS[v]();
  scrollTo(0, y);
  updateBadge();
}

function route() {
  const v = location.hash.replace(/^#\/?/, '') || 'platnosci';
  const next = VIEWS[v] ? v : 'platnosci'; // dawny „Pulpit” i nieznane adresy → Płatności
  if (next !== ui.current) scrollTo(0, 0);
  ui.current = next;
  render();
}

view.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const { act, id } = el.dataset;
  if (el.classList.contains('check')) e.stopPropagation();
  switch (act) {
    case 'edit-p': return editPayment(store.get('platnosci', id));
    case 'pay-p': { const p = store.get('platnosci', id); return e.shiftKey || e.altKey ? payDialog(p) : quickPay(p); }
    case 'new-p': return editPayment();
    case 'chip': ui.grupa = id; return render();
    case 'open-agenda': return openAgenda(id);
    case 'done-agenda': return doneAgenda(id);
    case 'edit-w': return editShared(store.get('wspoldzielone', id));
    case 'edit-n': return editRent(store.get('najem', id));
    case 'edit-t': return editTenant(store.get('najemcy', id));
    case 'add-rent': return editRent(nextRentRow(id || ui.lokal || 'Mieszkanie'));
    case 'add-tenant': return editTenant();
    case 'lokal': ui.lokal = id; return render();
    case 'edit-tm': return editTermin(store.get('terminy', id));
    case 'new-t': return editTermin(null, SZABLONY_TERMINOW[+id]);
    case 'renew-t': return renewTermin(store.get('terminy', id));
    case 'rok': ui.rok = id; return render();
    case 'pilne-all': ui.pilneWszystkie = !ui.pilneWszystkie; return render();
    case 'grupa-archiwizuj': return grupaArchiwizuj(id);
    case 'grupa-nazwa': return grupaNazwa(id);
    case 'grupa-przywroc': store.ustawOpcje('grupa.arch.' + id, '0'); return toast(`Przywrócono grupę „${id}”`);
    case 'modul-on': store.ustawOpcje('modul.' + id, '1'); return toast(`Włączono moduł: ${MODULY[id].nazwa}`);
    case 'hide-banner': localStorage.setItem('oplaty.bezBanera', '1'); return render();
    case 'sync': return doSync(true);
    case 'logout': gsync.logout(); return render();
    case 'import': return importDialog();
    case 'export-json':
      return download(`oplaty-kopia-${today()}.json`, JSON.stringify(store.exportJson(), null, 1), 'application/json');
    case 'export-ics':
      return download('oplaty-przypomnienia.ics', buildIcs(store.settings.dniPrzypomnienia), 'text/calendar');
    case 'clear':
      return confirmBox('Wyczyścić dane lokalne?', 'Dane zostaną usunięte z tego urządzenia. Kopia na Dysku Google (jeśli była synchronizacja) pozostanie i zostanie pobrana ponownie po zalogowaniu.', 'Wyczyść', () => {
        Object.keys(localStorage).filter((k) => k.startsWith('oplaty.dane') || k.startsWith('oplaty.meta')).forEach((k) => localStorage.removeItem(k));
        location.reload();
      });
    default:
  }
});

view.addEventListener('input', (e) => {
  if (e.target.id === 'q') {
    ui.q = e.target.value;
    $('#plist').innerHTML = pList();
  }
});

view.addEventListener('change', async (e) => {
  const t = e.target;
  if (t.dataset.modul) {
    const m = t.dataset.modul;
    store.ustawOpcje('modul.' + m, t.checked ? '1' : '0');
    toast(t.checked ? `Włączono moduł: ${MODULY[m].nazwa}` : `Wyłączono moduł: ${MODULY[m].nazwa} (dane zachowane w archiwum)`);
  }
  if (t.id === 'statOd' && t.value) { store.ustawOpcje('statystyki.od', t.value); ui.rok = ''; toast(`Statystyki liczone od ${fmtDate(t.value)}`); }
  if (t.id === 'tmAll') { ui.terminyWszystkie = t.checked; render(); }
  if (t.id === 'logoOn') { store.saveSettings({ logo: t.checked }); render(); }
  if (t.id === 'showOff') { ui.showOff = t.checked; $('#plist').innerHTML = pList(); }
  if (t.id === 'clientId') { store.saveSettings({ clientId: t.value.trim() }); render(); }
  if (t.id === 'autoP') { store.saveSettings({ autoPrzesuwaj: t.checked }); if (t.checked && rollAutomatic()) toast('Przesunięto terminy płatności automatycznych'); }
  if (t.id === 'dniP') store.saveSettings({ dniPrzypomnienia: Math.max(0, Number(t.value) || 0) });
  if (t.id === 'stawka') store.saveSettings({ stawkaNajem: Number(String(t.value).replace(',', '.')) || 8.5 });
  if (t.id === 'notif') {
    if (t.checked) {
      const perm = await Notification.requestPermission();
      store.saveSettings({ powiadomienia: perm === 'granted' });
      if (perm !== 'granted') { t.checked = false; toast('Brak zgody na powiadomienia w przeglądarce'); } else notifyDue(true);
    } else store.saveSettings({ powiadomienia: false });
  }
});

fab.addEventListener('click', () => {
  if (ui.current === 'wspoldzielone') return editShared();
  if (ui.current === 'najem') return editRent(nextRentRow(ui.lokal || 'Mieszkanie'));
  if (ui.current === 'terminy') return editTermin();
  return editPayment();
});

// ---------------------------------------------------------------- synchronizacja
const syncBtn = $('#syncBtn');
function paintSync() {
  syncBtn.className = `sync ${gsync.status}`;
  let txt = gsync.message;
  if (!gsync.configured) txt = 'Tryb lokalny';
  else if (gsync.status === 'ok' && store.meta.lastSync) txt = `Zsynchronizowano ${new Date(store.meta.lastSync).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' })}`;
  else if (!txt) txt = gsync.hasToken ? 'Dysk Google' : 'Zaloguj (Google)';
  if (store.meta.dirty && gsync.configured && gsync.status !== 'syncing') txt += ' • niezapisane zmiany';
  $('#syncTxt').textContent = txt;
}

async function doSync(interactive = false) {
  if (!gsync.configured) { location.hash = '#/ustawienia'; return toast('Najpierw wpisz identyfikator klienta Google'); }
  const ok = await gsync.sync({ interactive });
  if (ok && interactive) toast('Zsynchronizowano z Dyskiem Google');
  if (!ok && interactive && gsync.status === 'error') toast(gsync.message);
  if (ok) rollAutomatic();
}

syncBtn.addEventListener('click', () => doSync(true));
gsync.addEventListener('status', () => { paintSync(); if (ui.current === 'ustawienia') render(); });

const autoSync = debounce(() => { if (gsync.hasToken) gsync.sync(); }, 2500);
store.addEventListener('change', (e) => {
  if (!dlg.open || e.detail.source === 'local') render();
  paintSync();
  if (e.detail.source === 'local') autoSync();
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  rollAutomatic();
  const age = Date.now() - new Date(store.meta.lastSync || 0).getTime();
  if (gsync.hasToken && age > 60000) gsync.sync();
  render();
});

// ---------------------------------------------------------------- powiadomienia i odznaka
function dueSoon() {
  const n = store.settings.dniPrzypomnienia;
  // terminy mają własne okno przypomnienia (agenda dodaje je dopiero w tym oknie)
  return agenda(n).filter((i) => i.kind !== 'info' && !i.auto && (i.kind === 'termin' || i.days <= n));
}

function updateBadge() {
  if (!('setAppBadge' in navigator)) return;
  const c = dueSoon().length;
  (c ? navigator.setAppBadge(c) : navigator.clearAppBadge()).catch(() => {});
}

async function notifyDue(force = false) {
  if (!store.settings.powiadomienia || !('Notification' in window) || Notification.permission !== 'granted') return;
  const key = 'oplaty.powiadomiono';
  if (!force && localStorage.getItem(key) === today()) return;
  const due = dueSoon();
  if (!due.length) return;
  localStorage.setItem(key, today());
  const body = due.slice(0, 6).map((i) => `${fmtDate(i.date)} · ${i.title}${i.amount ? ' – ' + fmtMoney(i.amount) : ''}`).join('\n');
  const title = `${due.length} ${due.length === 1 ? 'termin' : 'terminy/-ów'} do pilnowania`;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) reg.showNotification(title, { body, tag: 'oplaty', icon: 'icons/icon-192.png', badge: 'icons/icon-192.png' });
    else new Notification(title, { body });
  } catch { /* ignoruj */ }
}

// ---------------------------------------------------------------- start
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  // nowa wersja aplikacji przejmuje stronę → przeładuj raz, żeby od razu działała (nie przy pierwszej instalacji)
  const mialKontroler = !!navigator.serviceWorker.controller;
  let przeladowano = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!mialKontroler || przeladowano) return;
    przeladowano = true;
    if (dlg.open) toast('Dostępna nowa wersja aplikacji – zamknij okno, a odświeży się sama');
    else location.reload();
  });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
    .then((reg) => document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); }))
    .catch((e) => console.warn('SW', e));
}
window.addEventListener('hashchange', route);
const rolled = rollAutomatic();
route();
paintSync();
if (rolled) toast(`Przesunięto ${rolled} ${rolled === 1 ? 'termin płatności automatycznej' : 'terminów płatności automatycznych'}`);
if (gsync.hasToken) gsync.sync();
else if (gsync.configured) gsync.setStatus('auth', 'Zaloguj (Google)');
notifyDue();
fetch('wersja.json', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((a) => {
  ui.apk = a;
  if (a && ['ustawienia', 'platnosci'].includes(ui.current) && !dlg.open) render();
}).catch(() => {});

// dostęp do debugowania z konsoli
window.__oplaty = { store, gsync };
