/*
 * Cloudflare Worker „radar“ – Zwischenstation zwischen GitHub-Seite und WordPress.
 * Die GitHub-Seite kennt nur die Worker-Adresse, die WordPress-Adresse steht
 * nur hier als geheime Variable WP_URL (Cloudflare → Worker → Settings → Variables and Secrets).
 *
 * Wege:
 *   /daten?ort=&tag=&tage=&zs_tage=   → WordPress radar/v1/oeffentlich (nur diese Parameter)
 *   /startseite                       → WordPress radar/v1/startseite (Adressen umgeschrieben)
 *   /wp/wp-content/…, /wp/wp-includes/… → Bilder, Schriften, CSS von WordPress durchreichen
 *   /wp/<sonstiges>                   → Weiterleitung zu WordPress (Links auf andere Seiten)
 *
 * Variablen:
 *   WP_URL          (Secret)  z. B. https://wordpress.hydrox.info   – Pflicht
 *   ERLAUBTE_SEITE  (Text)    Standard https://vielzuschnell.github.io – optional
 *
 * Stand 11.12.2026 (mit X-Robots-Tag noindex), zum Einfügen im Cloudflare-Dashboard (kein wrangler nötig).
 */

const DATEN_SEKUNDEN = 60;          // Zwischenspeicher Statistik
const STARTSEITE_SEKUNDEN = 300;    // Zwischenspeicher Startseite
const DATEIEN_SEKUNDEN = 86400;     // Zwischenspeicher Bilder/CSS (1 Tag)

export default {
	async fetch(request, env) {
		const wp = String(env.WP_URL || '').trim().replace(/\/+$/, '');
		const erlaubt = String(env.ERLAUBTE_SEITE || 'https://vielzuschnell.github.io').trim().replace(/\/+$/, '');
		const url = new URL(request.url);
		const ich = url.origin;
		const origin = request.headers.get('Origin');

		// X-Robots-Tag: Suchmaschinen sollen nichts vom Worker aufnehmen.
		const cors = { 'Access-Control-Allow-Origin': erlaubt, 'Vary': 'Origin', 'X-Robots-Tag': 'noindex, nofollow' };
		const json = (obj, status = 200, sekunden = 0) =>
			new Response(JSON.stringify(obj), {
				status,
				headers: {
					...cors,
					'Content-Type': 'application/json; charset=utf-8',
					'Cache-Control': sekunden ? 'public, max-age=' + sekunden : 'no-store',
				},
			});

		if (request.method === 'OPTIONS') {
			return new Response(null, {
				status: 204,
				headers: { ...cors, 'Access-Control-Allow-Methods': 'GET', 'Access-Control-Allow-Headers': 'Accept', 'Access-Control-Max-Age': '86400' },
			});
		}
		if (request.method !== 'GET' && request.method !== 'HEAD') {
			return json({ ok: false, fehler: 'Nur GET erlaubt' }, 405);
		}
		if (!/^https:\/\/[^/]+$/.test(wp)) {
			return json({ ok: false, fehler: 'Variable WP_URL fehlt oder ist ungültig (https://…)' }, 500);
		}
		// Fremde Webseiten (anderer Origin) bekommen nichts. Direkter Aufruf im Browser (ohne Origin) geht zum Testen.
		if (origin && origin !== erlaubt && origin !== ich) {
			return json({ ok: false, fehler: 'Nicht erlaubt' }, 403);
		}

		// WordPress-Adresse (mit/ohne https:, auch JSON-escaped) durch Worker-Adresse ersetzen.
		const wpHost = new URL(wp).host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
		const umschreiben = (s) =>
			typeof s === 'string'
				? s.replace(new RegExp('(?:https?:)?(?:\\\\?/){2}' + wpHost, 'gi'), ich + '/wp')
				: s;

		const holen = (pfad, sekunden) =>
			fetch(wp + pfad, {
				headers: { Accept: 'application/json', 'User-Agent': 'radar-worker' },
				cf: { cacheTtl: sekunden, cacheEverything: true },
			});

		try {
			// ----- Statistik -----
			if (url.pathname === '/daten') {
				const q = new URLSearchParams();
				const ort = url.searchParams.get('ort') || '';
				const tag = url.searchParams.get('tag') || '';
				if (ort && ort.length <= 40) q.set('ort', ort);
				if (/^\d{4}-\d{2}-\d{2}$/.test(tag)) q.set('tag', tag);
				for (const k of ['tage', 'zs_tage']) {
					const n = parseInt(url.searchParams.get(k) || '', 10);
					if (n >= 1 && n <= 31) q.set(k, String(n));
				}
				const qs = q.toString();
				const r = await holen('/?rest_route=/radar/v1/oeffentlich' + (qs ? '&' + qs : ''), DATEN_SEKUNDEN);
				if (!r.ok) return json({ ok: false, fehler: 'WordPress antwortet mit ' + r.status }, 502);
				return json(await r.json(), 200, DATEN_SEKUNDEN);
			}

			// ----- Startseite -----
			if (url.pathname === '/startseite') {
				const r = await holen('/?rest_route=/radar/v1/startseite', STARTSEITE_SEKUNDEN);
				if (!r.ok) return json({ ok: false, fehler: 'WordPress antwortet mit ' + r.status }, 502);
				const d = await r.json();
				d.titel = umschreiben(d.titel);
				d.html = umschreiben(d.html);
				d.css = umschreiben(d.css);
				d.css_urls = (d.css_urls || []).map(umschreiben);
				delete d.link;
				return json(d, 200, STARTSEITE_SEKUNDEN);
			}

			// ----- Dateien von WordPress (Bilder, Schriften, CSS) -----
			if (url.pathname.startsWith('/wp/')) {
				const pfad = url.pathname.slice(3); // beginnt mit /
				const datei = /^\/wp-(content|includes)\//.test(pfad) && !/\.php$/i.test(pfad) && !pfad.includes('..');
				if (!datei) {
					// Link auf eine andere WordPress-Seite: dorthin weiterleiten.
					return Response.redirect(wp + pfad + url.search, 302);
				}
				const r = await fetch(wp + pfad + url.search, { cf: { cacheTtl: DATEIEN_SEKUNDEN, cacheEverything: true } });
				const typ = r.headers.get('Content-Type') || 'application/octet-stream';
				const kopf = { ...cors, 'Content-Type': typ, 'Cache-Control': 'public, max-age=' + DATEIEN_SEKUNDEN };
				if (/text\/css/i.test(typ)) {
					return new Response(umschreiben(await r.text()), { status: r.status, headers: kopf });
				}
				return new Response(r.body, { status: r.status, headers: kopf });
			}

			if (url.pathname === '/') {
				return new Response('Radar-Daten. Wege: /daten, /startseite', { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Robots-Tag': 'noindex, nofollow' } });
			}
			return json({ ok: false, fehler: 'Unbekannter Weg' }, 404);
		} catch (e) {
			return json({ ok: false, fehler: 'WordPress nicht erreichbar' }, 502);
		}
	},
};
