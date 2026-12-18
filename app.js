/*
 * Radar-Statistik für GitHub Pages
 * Holt die Daten über einen Cloudflare Worker vom WordPress-Plugin
 * „Radar-Statistik“ (ab Version 1.3.0).
 */

// ===== Einstellungen ======================================================
// Adresse des Cloudflare Workers (holt die Daten von WordPress, siehe cloudflare_worker.js).
const WORKER_URL = 'https://radar.fleissiger-beamter.workers.dev';
const API_URL = WORKER_URL + '/daten';
// Inhalt der WordPress-Startseite oben anzeigen ('' = nicht anzeigen).
const STARTSEITE_URL = WORKER_URL + '/startseite';
const AKTUALISIEREN_MIN = 5;     // automatisch neu laden alle x Minuten
const TABELLE_TAGE = 14;         // Tage in der Tagestabelle
const ZU_SCHNELL_TAGE = 7;       // Tage in der Liste zu schneller Fahrzeuge
const ZEITZONE = 'Europe/Vienna';
// ==========================================================================

const $ = (id) => document.getElementById(id);
const zahl = new Intl.NumberFormat('de-AT');

// Datum "JJJJ-MM-TT" ohne Zeitzonen-Verschiebung formatieren.
function datumText(ymd, optionen) {
	const [j, m, t] = ymd.split('-').map(Number);
	return new Intl.DateTimeFormat('de-AT', { timeZone: 'UTC', ...optionen }).format(new Date(Date.UTC(j, m - 1, t, 12)));
}
const kurzDatum = (ymd) => datumText(ymd, { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
const langDatum = (ymd) => datumText(ymd, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
// Heutiges Datum JJJJ-MM-TT in der Zeitzone der Anlage (unabhängig von der WordPress-Zeitzone).
const heuteLokal = () => new Intl.DateTimeFormat('en-CA', { timeZone: ZEITZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

// Element mit Text erzeugen (Text immer über textContent, nie als HTML).
function el(tag, text, klasse) {
	const e = document.createElement(tag);
	if (text !== undefined && text !== null) e.textContent = String(text);
	if (klasse) e.className = klasse;
	return e;
}
function zeile(zellen) {
	const tr = document.createElement('tr');
	zellen.forEach((z) => tr.appendChild(z));
	return tr;
}

// Auswahl (Standort, Tag) steht in der Adresszeile, damit man Links teilen kann.
function auswahl() {
	const p = new URLSearchParams(location.search);
	return { ort: p.get('ort') || '', tag: p.get('tag') || '' };
}
function auswahlSetzen(neu) {
	const p = new URLSearchParams(location.search);
	for (const [k, v] of Object.entries(neu)) {
		if (v) p.set(k, v); else p.delete(k);
	}
	const qs = p.toString();
	history.pushState(null, '', (qs ? '?' + qs : location.pathname) + '#statistik');
	laden();
}
window.addEventListener('popstate', laden);

let ladeNr = 0;
async function laden() {
	const nr = ++ladeNr;
	const { ort, tag } = auswahl();
	const url = new URL(API_URL);
	url.searchParams.set('tage', TABELLE_TAGE);
	url.searchParams.set('zs_tage', ZU_SCHNELL_TAGE);
	if (ort) url.searchParams.set('ort', ort);
	if (tag) url.searchParams.set('tag', tag);

	try {
		const antwort = await fetch(url, { headers: { Accept: 'application/json' }, cache: 'no-cache' });
		if (!antwort.ok) throw new Error('Server antwortet mit Fehler ' + antwort.status);
		const d = await antwort.json();
		if (!d || !d.ok) throw new Error('Unerwartete Antwort vom Server');
		if (nr !== ladeNr) return; // inzwischen neuere Anfrage
		anzeigen(d);
		$('fehler').hidden = true;
	} catch (e) {
		if (nr !== ladeNr) return;
		const f = $('fehler');
		const grund = e instanceof TypeError ? 'Server nicht erreichbar oder Zugriff blockiert' : e.message;
		f.textContent = 'Die Daten konnten nicht geladen werden (' + grund + '). '
			+ 'Die Anzeige zeigt ggf. den letzten Stand. Neuer Versuch in ' + AKTUALISIEREN_MIN + ' Minuten.';
		f.hidden = false;
		console.error(e);
	}
}

function anzeigen(d) {
	// Kopf: Stand
	const jetzt = new Intl.DateTimeFormat('de-AT', { timeZone: ZEITZONE, hour: '2-digit', minute: '2-digit' }).format(new Date());
	let stand = 'Abgerufen ' + jetzt + ' Uhr';
	if (d.letztes_paket) {
		stand += ' · letzte Messung ' + kurzDatum(d.letztes_paket.slice(0, 10)) + ', ' + d.letztes_paket.slice(11, 16) + ' Uhr';
	}
	$('stand').textContent = stand;

	// Standortauswahl (nur bei mehreren Standorten)
	const sel = $('ort');
	sel.length = 1;
	d.standorte.forEach((o) => {
		const opt = el('option', o === '' ? '(ohne Namen)' : o);
		opt.value = o;
		sel.appendChild(opt);
	});
	sel.value = d.ort;
	$('ort-feld').hidden = d.standorte.length < 2;

	const heute = heuteLokal();
	$('tag').value = d.tag || '';
	$('tag').max = d.tag && d.tag > heute ? d.tag : heute;
	$('neueste').hidden = !auswahl().tag;

	if (!d.tag || !d.kacheln) {
		$('titel').textContent = 'Noch keine Messwerte vorhanden.';
	} else {
		const k = d.kacheln;
		const titel = $('titel');
		titel.textContent = d.tag === heute ? 'Heute' : langDatum(d.tag);
		if (d.ort) titel.appendChild(el('span', ' · ' + d.ort, 'radar-statistik__ort'));
		if (k.limit) titel.appendChild(el('span', ' · Limit ' + k.limit + ' km/h', 'radar-statistik__ort'));

		$('k-anzahl').textContent = zahl.format(k.anzahl);
		$('k-zu').textContent = zahl.format(k.zu_schnell);
		$('k-zu-label').textContent = 'Zu schnelle Fahrzeuge (' + k.prozent + ' %)';
		$('k-max').textContent = k.anzahl ? k.max : '–';
		$('k-max-label').textContent = 'Höchstwert' + (k.max_zeit && k.anzahl ? ' um ' + k.max_zeit : '');
		$('k-v85').textContent = k.v85 !== null && k.anzahl ? k.v85 : '–';
	}

	diagramm(d.stunden || [], d.tag);
	tagesTabelle(d);
	zuSchnell(d);
	window.radarTabellenSortieren?.erneut();      // gewählte Sortierung beibehalten
}

// ----- Stundendiagramm (SVG, wie im WordPress-Block) ------------------------
function diagramm(stunden, tag) {
	const svg = $('diagramm');
	const tbody = $('stunden-tabelle');
	svg.replaceChildren();
	tbody.replaceChildren();
	if (stunden.length !== 24) return;

	const NS = 'http://www.w3.org/2000/svg';
	const s = (name, attr, text) => {
		const e = document.createElementNS(NS, name);
		for (const [k, v] of Object.entries(attr)) e.setAttribute(k, v);
		if (text !== undefined) e.textContent = text;
		return e;
	};

	const hoch = Math.max(1, ...stunden.map((h) => h.anzahl));
	let schritt = 1;
	for (const st of [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000]) {
		schritt = st;
		if (hoch / st <= 4) break;
	}
	const ymax = Math.ceil(hoch / schritt) * schritt;
	const x0 = 40, x1 = 712, y0 = 190, y1 = 12;
	const bw = (x1 - x0) / 24;
	const py = (v) => y0 - (y0 - y1) * v / ymax;
	const r1 = (v) => Math.round(v * 10) / 10;

	for (let v = 0; v <= ymax; v += schritt) {
		svg.appendChild(s('line', { class: 'radar-statistik__gitter', x1: x0, x2: x1, y1: r1(py(v)), y2: r1(py(v)) }));
		svg.appendChild(s('text', { class: 'radar-statistik__achse', x: x0 - 6, y: r1(py(v)) + 4, 'text-anchor': 'end' }, v));
	}

	const zwei = (n) => String(n).padStart(2, '0');
	stunden.forEach((w, h) => {
		const ok = w.anzahl - w.zu_schnell;
		const bx = x0 + h * bw + 4, bww = bw - 8;
		const yok = py(ok), yall = py(w.anzahl);
		const g = s('g', { class: 'radar-statistik__balken' });
		g.appendChild(s('title', {}, zwei(h) + '–' + zwei(h + 1) + ' Uhr: ' + w.anzahl + ' Fahrzeuge, ' + w.zu_schnell + ' zu schnell, max. ' + w.max + ' km/h'));
		g.appendChild(s('rect', { class: 'radar-statistik__treffer', x: r1(x0 + h * bw), y: y1, width: r1(bw), height: y0 - y1 }));
		if (ok > 0) {
			g.appendChild(s('rect', { class: 'radar-statistik__ok', x: r1(bx), y: r1(yok), width: r1(bww), height: r1(y0 - yok), rx: 2 }));
		}
		if (w.zu_schnell > 0) {
			g.appendChild(s('rect', { class: 'radar-statistik__schnell', x: r1(bx), y: r1(yall), width: r1(bww), height: Math.max(1, r1(yok - yall - (ok > 0 ? 2 : 0))), rx: 2 }));
		}
		svg.appendChild(g);
		if (h % 3 === 0) {
			svg.appendChild(s('text', { class: 'radar-statistik__achse', x: r1(x0 + h * bw), y: 208 }, zwei(h)));
		}
		if (w.anzahl) {
			tbody.appendChild(zeile([el('td', zwei(h) + '–' + zwei(h + 1)), el('td', w.anzahl), el('td', w.zu_schnell), el('td', w.max)]));
		}
	});
	svg.appendChild(s('line', { class: 'radar-statistik__grundlinie', x1: x0, x2: x1, y1: y0, y2: y0 }));
	if (tag) svg.setAttribute('aria-label', 'Fahrzeuge je Stunde am ' + langDatum(tag));
}

// ----- Tagestabelle -------------------------------------------------------
function tagesTabelle(d) {
	const tbody = $('tage');
	tbody.replaceChildren();
	if (!d.tage.length) {
		const td = el('td', 'Keine Daten in diesem Zeitraum.');
		td.colSpan = 7;
		tbody.appendChild(zeile([td]));
		return;
	}
	d.tage.forEach((t) => {
		const a = el('a', kurzDatum(t.datum));
		const p = new URLSearchParams(location.search);
		p.set('tag', t.datum);
		a.href = '?' + p.toString() + '#statistik';
		a.addEventListener('click', (ev) => {
			ev.preventDefault();
			auswahlSetzen({ tag: t.datum });
			window.scrollTo({ top: 0, behavior: 'smooth' });
		});
		const datum = el('td');
		datum.dataset.wert = t.datum;                 // zum Sortieren
		datum.appendChild(a);
		const pct = t.anzahl ? Math.round(100 * t.zu_schnell / t.anzahl) : 0;
		const tr = zeile([
			datum,
			el('td', t.standort),
			el('td', t.limit),
			el('td', zahl.format(t.anzahl), 'zahl'),
			el('td', t.zu_schnell + ' (' + pct + ' %)', 'zahl'),
			el('td', t.anzahl ? t.max : '–', 'zahl'),
			el('td', t.v85 !== null && t.anzahl ? t.v85 : '–', 'zahl'),
		]);
		if (t.datum === d.tag) tr.className = 'ist-aktiv';
		tbody.appendChild(tr);
	});
}

// ----- Zu schnelle Fahrzeuge ----------------------------------------------
function zuSchnell(d) {
	const tbody = $('zs');
	tbody.replaceChildren();
	const zeitraum = d.zs_tag ? langDatum(d.zs_tag) : 'letzte ' + d.zs_tage + ' Tage';
	$('zs-titel').textContent = 'Zu schnelle Fahrzeuge: ' + d.zu_schnell.length + ' (' + zeitraum + (d.ort ? ', ' + d.ort : '') + ')'
		+ (d.zu_schnell.length >= 200 ? ' – nur die neuesten 200' : '');
	if (!d.zu_schnell.length) {
		const td = el('td', 'Keine zu schnellen Fahrzeuge in diesem Zeitraum.');
		td.colSpan = 8;
		tbody.appendChild(zeile([td]));
		return;
	}
	d.zu_schnell.forEach((z) => {
		const diff = z.kmh - z.limit;
		const kmh = el('td', null, 'mitte');
		kmh.appendChild(el('strong', z.kmh));
		const datum = el('td', kurzDatum(z.zeitpunkt.slice(0, 10)));
		datum.dataset.wert = z.zeitpunkt;             // zum Sortieren
		tbody.appendChild(zeile([
			datum,
			el('td', z.zeitpunkt.slice(11, 19)),
			kmh,
			el('td', diff > 0 ? '+' + diff + ' km/h' : '–', 'zahl radar-statistik__plus'),
			el('td', z.richtung === 'k' ? 'kommt' : z.richtung === 'g' ? 'geht' : '–'),
			el('td', z.limit, 'zahl'),
			el('td', z.entfernung != null ? z.entfernung + ' m' : '–', 'zahl'),   // fehlt bei alten Einträgen
			el('td', z.standort),
		]));
	});
}

// ----- Inhalt der WordPress-Startseite --------------------------------------
// Unsichere Teile entfernen (Skripte, onclick=…, javascript:-Links), Rest übernehmen.
function bereinigen(html) {
	const doc = new DOMParser().parseFromString('<div>' + html + '</div>', 'text/html');
	doc.querySelectorAll('script, noscript, object, embed, base, meta, link, form').forEach((e) => e.remove());
	doc.querySelectorAll('*').forEach((e) => {
		for (const a of [...e.attributes]) {
			const n = a.name.toLowerCase();
			if (n.startsWith('on')) e.removeAttribute(a.name);
			else if (['href', 'src', 'action', 'formaction', 'xlink:href'].includes(n) && /^\s*(javascript|data|vbscript):/i.test(a.value) && !(n === 'src' && /^\s*data:image\//i.test(a.value))) e.removeAttribute(a.name);
		}
		if (e.tagName === 'IFRAME' && !/^https:\/\//i.test(e.getAttribute('src') || '')) e.remove();
	});
	return doc.body.firstChild;
}

async function startseiteLaden() {
	if (!STARTSEITE_URL) return;
	try {
		const antwort = await fetch(STARTSEITE_URL, { headers: { Accept: 'application/json' }, cache: 'no-cache' });
		if (!antwort.ok) throw new Error('Fehler ' + antwort.status);
		const d = await antwort.json();
		if (!d || !d.ok || !d.html) return;

		// Stile von WordPress (nur vom selben Server wie die API).
		const wpHost = new URL(STARTSEITE_URL).origin;
		if (!document.getElementById('wp-global-css')) {
			(d.css_urls || []).filter((u) => u.startsWith(wpHost + '/')).forEach((u) => {
				const l = document.createElement('link');
				l.rel = 'stylesheet';
				l.href = u;
				document.head.insertBefore(l, document.head.querySelector('link[href="style.css"]'));
			});
			if (d.css) {
				const st = document.createElement('style');
				st.id = 'wp-global-css';
				// Nur auf die Start-Ansicht anwenden (sonst ändert das Theme Schrift/Abstände der Statistik).
				// :root, html und body des Themes gelten dann für den Start-Bereich.
				const scoped = d.css.replace(/(^|[},;\s])(:root|html|body)(?=\s*[,{:\s.[])/g, '$1:scope');
				st.textContent = '@scope (#ansicht-start) {\n' + scoped + '\n}';
				document.head.insertBefore(st, document.head.querySelector('link[href="style.css"]'));
			}
		}

		const ziel = $('startseite-inhalt');
		ziel.replaceChildren(bereinigen(d.html));
		ziel.querySelectorAll('a[href]').forEach((a) => {
			let pfad = '';
			try { pfad = new URL(a.getAttribute('href'), location.href).pathname; } catch (e) { return; }
			if (RADAR_LINK.test(pfad)) {
				// Link auf die WordPress-Radar-Seite → Statistik hier auf der Seite.
				a.href = '#statistik';
				a.removeAttribute('target');
			} else if (/^https?:/i.test(a.href)) {
				// Andere Links zu WordPress in neuem Tab öffnen.
				a.target = '_blank';
				a.rel = 'noopener';
			}
		});
		if (d.titel) seitenTitel = d.titel;
		ansichtZeigen();
	} catch (e) {
		console.error('Startseite:', e); // Statistik läuft trotzdem weiter.
		$('startseite-inhalt').replaceChildren(el('p', 'Die Startseite konnte nicht geladen werden. Die Statistik findest du oben im Menü.', 'startseite__hinweis'));
	}
}

// ----- Zwei Seiten: Start und Statistik (#start / #statistik) -------------
// Links der Startseite, die auf diese WordPress-Seite zeigen, öffnen die Statistik.
const RADAR_LINK = /\/radar\/?$/i;
let seitenTitel = '';
function ansichtZeigen() {
	const p = new URLSearchParams(location.search);
	const statistik = location.hash === '#statistik' || (location.hash !== '#start' && (p.has('tag') || p.has('ort')));
	$('ansicht-start').hidden = statistik;
	$('ansicht-statistik').hidden = !statistik;
	$('menue-start').toggleAttribute('aria-current', false);
	$('menue-statistik').toggleAttribute('aria-current', false);
	$(statistik ? 'menue-statistik' : 'menue-start').setAttribute('aria-current', 'page');
	document.title = (statistik ? 'Statistik' : (seitenTitel || 'Start')) + ' – Radar';
}
window.addEventListener('hashchange', () => {
	ansichtZeigen();
	window.scrollTo(0, 0);
});
window.addEventListener('popstate', ansichtZeigen);

// ----- Bedienung ----------------------------------------------------------
$('ort').addEventListener('change', (e) => auswahlSetzen({ ort: e.target.value }));
$('tag').addEventListener('change', (e) => auswahlSetzen({ tag: e.target.value }));
$('neueste').addEventListener('click', () => auswahlSetzen({ tag: '' }));
$('filter').addEventListener('submit', (e) => e.preventDefault());

ansichtZeigen();
startseiteLaden();
laden();
setInterval(laden, AKTUALISIEREN_MIN * 60 * 1000);
setInterval(startseiteLaden, 30 * 60 * 1000);
// Beim Zurückkehren in den Tab sofort aktualisieren.
document.addEventListener('visibilitychange', () => {
	if (document.visibilityState === 'visible') laden();
});

// ----- Tabellen sortieren (gleicher Code wie sortieren.js im WP-Plugin) -----
/**
 * Radar-Statistik: Tabellen per Klick auf die Spaltenüberschrift sortieren
 * (1. Klick aufsteigend, 2. Klick absteigend). Gleiche Datei im WP-Plugin
 * (beide Blöcke) und – eingebaut in app.js – auf der GitHub-Seite. 13.12.2026
 *
 * Sortiert wird nach data-wert der Zelle, sonst nach dem sichtbaren Text.
 * Zahlen ("63 km/h", "+13 km/h", "1.234", "9 (11 %)") werden als Zahl verglichen,
 * leere Werte und "–" kommen immer ans Ende.
 */
( function () {
	if ( window.radarTabellenSortieren ) {
		return; // schon geladen (beide Blöcke auf einer Seite)
	}

	function zellWert( tr, i ) {
		const td = tr.cells[ i ];
		if ( ! td ) {
			return '';
		}
		const w = td.dataset.wert !== undefined ? td.dataset.wert : td.textContent;
		return w.trim() === '–' ? '' : w.trim();
	}
	function alsZahl( w ) {
		const m = /^[+-]?\d[\d.]*(,\d+)?/.exec( w );
		if ( ! m || /^\d{4}-\d{2}-\d{2}/.test( w ) || /^\d{1,2}:\d{2}/.test( w ) ) {
			return null;
		}
		return parseFloat( m[ 0 ].replace( /\./g, '' ).replace( ',', '.' ) );
	}
	function vergleiche( a, b ) {
		if ( a === '' || b === '' ) {
			return a === b ? 0 : a === '' ? 1 : -1;
		}
		const za = alsZahl( a ), zb = alsZahl( b );
		if ( za !== null && zb !== null ) {
			return za - zb;
		}
		return a.localeCompare( b, 'de', { numeric: true } );
	}
	function anwenden( table ) {
		const i = parseInt( table.dataset.sortSpalte, 10 );
		if ( isNaN( i ) || ! table.tBodies[ 0 ] ) {
			return;
		}
		const ab = table.dataset.sortRichtung === 'ab';
		const tbody = table.tBodies[ 0 ];
		const zeilen = Array.from( tbody.rows );
		if ( zeilen.length < 2 ) {
			return;
		}
		zeilen
			.map( ( tr, n ) => ( { tr, n, w: zellWert( tr, i ) } ) )
			.sort( ( x, y ) => {
				let c = vergleiche( x.w, y.w );
				if ( ab && x.w !== '' && y.w !== '' ) {
					c = -c; // leere Werte bleiben auch absteigend unten
				}
				return c || x.n - y.n;
			} )
			.forEach( ( z ) => tbody.appendChild( z.tr ) );
	}
	function klick( table, i ) {
		const gleich = table.dataset.sortSpalte === String( i );
		table.dataset.sortSpalte = i;
		table.dataset.sortRichtung = gleich && table.dataset.sortRichtung === 'auf' ? 'ab' : 'auf';
		table.querySelectorAll( 'thead th' ).forEach( ( th, n ) => {
			th.setAttribute( 'aria-sort', n === i ? ( table.dataset.sortRichtung === 'auf' ? 'ascending' : 'descending' ) : 'none' );
		} );
		anwenden( table );
	}
	function einrichten( wurzel ) {
		( wurzel || document ).querySelectorAll( '.radar-statistik__tabelle table, .radar-statistik__details table' ).forEach( ( table ) => {
			if ( table.dataset.sortierbar ) {
				return;
			}
			table.dataset.sortierbar = '1';
			table.querySelectorAll( 'thead th' ).forEach( ( th, i ) => {
				th.classList.add( 'radar-sortierbar' );
				th.tabIndex = 0;
				th.setAttribute( 'aria-sort', 'none' );
				th.title = ( th.title ? th.title + ' – ' : '' ) + 'Klicken zum Sortieren';
				th.addEventListener( 'click', () => klick( table, i ) );
				th.addEventListener( 'keydown', ( e ) => {
					if ( e.key === 'Enter' || e.key === ' ' ) {
						e.preventDefault();
						klick( table, i );
					}
				} );
			} );
		} );
	}
	// Nach neuem Inhalt (GitHub-Seite lädt alle 5 min neu) die gewählte Sortierung wieder anwenden.
	function erneut() {
		document.querySelectorAll( 'table[data-sort-spalte]' ).forEach( anwenden );
	}
	window.radarTabellenSortieren = { einrichten, erneut };
	if ( document.readyState === 'loading' ) {
		document.addEventListener( 'DOMContentLoaded', () => einrichten( document ) );
	} else {
		einrichten( document );
	}
}() );
