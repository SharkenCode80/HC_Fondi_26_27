/* ==========================================================================
   Pannello di amministrazione online — Worker "hcf-admin" (wrangler-admin.toml).

   Chi entra: Cloudflare Access sta DAVANTI a questo Worker (login con codice via
   email o Google) e lascia passare solo le email della sua policy. Ogni richiesta
   che arriva qui porta l'intestazione "Cf-Access-Jwt-Assertion": un JWT firmato
   da Cloudflare (RS256) con l'email di chi ha fatto il login.
   Il Worker NON si fida a occhi chiusi: verifica di nuovo
     - la firma, con le chiavi pubbliche del team (ACCESS_TEAM_DOMAIN/cdn-cgi/access/certs);
     - l'emittente (iss = ACCESS_TEAM_DOMAIN) e il destinatario (aud contiene ACCESS_AUD);
     - la scadenza;
     - che l'email sia nell'elenco ADMIN_EMAILS (segreto del Worker).
   Se manca la configurazione rifiuta tutto (fallisce chiuso).
   L'email verificata è l'"attore" di ogni operazione nel registro.

   Pagina: cartella ../pannello (la stessa del pannello locale), servita solo dopo
   la verifica (run_worker_first). API: /api/v1/admin/... (come il servizio) e
   /api/v1/risultati; /api/io = chi sono; /calendario.json dal sito.
   ========================================================================== */

import { admin, contesto, errore, json, leggiRisultati, registra, Rifiuto, troppiRifiuti } from "./index.js";

const CERTS_TTL_MS = 60 * 60 * 1000;
const TOLLERANZA_S = 60;
let certsMem = null;   // { dominio, chiavi: Map(kid -> CryptoKey), letto }

function b64url(s) {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}

async function chiaviTeam(dominio, forza, fetchFn) {
  if (!forza && certsMem && certsMem.dominio === dominio && Date.now() - certsMem.letto < CERTS_TTL_MS) {
    return certsMem.chiavi;
  }
  const r = await fetchFn(dominio + "/cdn-cgi/access/certs");
  if (!r.ok) throw new Error("chiavi di Access non disponibili (" + r.status + ")");
  const { keys } = await r.json();
  const chiavi = new Map();
  for (const k of keys || []) {
    if (k.kty !== "RSA" || !k.kid) continue;
    chiavi.set(k.kid, await crypto.subtle.importKey("jwk", k, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false, ["verify"]));
  }
  certsMem = { dominio, chiavi, letto: Date.now() };
  return chiavi;
}

function tokenDa(request) {
  const h = request.headers.get("Cf-Access-Jwt-Assertion");
  if (h) return h;
  const m = (request.headers.get("Cookie") || "").match(/(?:^|;\s*)CF_Authorization=([^;]+)/);
  return m ? m[1] : "";
}

/**
 * Verifica il JWT di Cloudflare Access e restituisce l'email (minuscola).
 * Lancia Error con un motivo leggibile se qualcosa non va.
 */
export async function verificaAccess(request, env, fetchFn = fetch, adessoMs = Date.now()) {
  const dominio = (env.ACCESS_TEAM_DOMAIN || "").replace(/\/+$/, "");
  const aud = env.ACCESS_AUD || "";
  const ammessi = (env.ADMIN_EMAILS || "").toLowerCase().split(/[\s,;]+/).filter(Boolean);
  if (!/^https:\/\/[\w-]+\.cloudflareaccess\.com$/.test(dominio) || !aud || !ammessi.length) {
    throw new Error("pannello non configurato (ACCESS_TEAM_DOMAIN, ACCESS_AUD, ADMIN_EMAILS)");
  }
  const token = tokenDa(request);
  const parti = token.split(".");
  if (parti.length !== 3) throw new Error("accesso senza login di Cloudflare Access");
  let testa, dati;
  try {
    testa = JSON.parse(new TextDecoder().decode(b64url(parti[0])));
    dati = JSON.parse(new TextDecoder().decode(b64url(parti[1])));
  } catch (e) {
    throw new Error("token di Access illeggibile");
  }
  if (testa.alg !== "RS256" || !testa.kid) throw new Error("algoritmo del token non ammesso");
  let chiavi = await chiaviTeam(dominio, false, fetchFn);
  if (!chiavi.has(testa.kid)) chiavi = await chiaviTeam(dominio, true, fetchFn);   // chiavi ruotate
  const chiave = chiavi.get(testa.kid);
  if (!chiave) throw new Error("chiave del token sconosciuta");
  const valida = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", chiave, b64url(parti[2]),
    new TextEncoder().encode(parti[0] + "." + parti[1]));
  if (!valida) throw new Error("firma del token non valida");
  if (dati.iss !== dominio) throw new Error("token emesso da un altro team");
  const auds = Array.isArray(dati.aud) ? dati.aud : [dati.aud];
  if (!auds.includes(aud)) throw new Error("token destinato a un'altra applicazione");
  const ora = adessoMs / 1000;
  if (typeof dati.exp !== "number" || dati.exp < ora - TOLLERANZA_S) throw new Error("login scaduto");
  if (typeof dati.nbf === "number" && dati.nbf > ora + TOLLERANZA_S) throw new Error("token non ancora valido");
  const email = String(dati.email || "").toLowerCase();
  if (!email || !ammessi.includes(email)) throw new Error("email non autorizzata: " + (email || "-"));
  return email;
}

const SICUREZZA = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy":
    "default-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

function conSicurezza(r) {
  const out = new Response(r.body, r);
  for (const [k, v] of Object.entries(SICUREZZA)) out.headers.set(k, v);
  return out;
}

function paginaNegata(motivo) {
  const testo = "<!doctype html><meta charset=utf-8><title>Accesso negato</title>" +
    "<body style='font:16px system-ui;margin:40px'><h1>Accesso negato</h1><p>" +
    motivo.replace(/[<>&]/g, "") + "</p><p><a href='/cdn-cgi/access/logout'>Esci e rientra</a></p>";
  return new Response(testo, { status: 403, headers: Object.assign({ "Content-Type": "text/html; charset=utf-8" }, SICUREZZA) });
}

async function gestisci(c) {
  const { request: req, url, env } = c;
  let email;
  try {
    email = await verificaAccess(req, env);
  } catch (e) {
    if (!(await troppiRifiuti(c))) {
      await registra(c, { azione: "ADMIN_ACCESSO", esito: "NEGATO", dettaglio: e.message.slice(0, 200) });
    }
    return url.pathname.startsWith("/api/") ? errore(403, "accesso", "Accesso negato: " + e.message) : paginaNegata(e.message);
  }

  if (url.pathname.startsWith("/api/")) {
    // contro le richieste fatte da altri siti con il cookie di Access (CSRF)
    if (req.headers.get("X-Pannello") !== "online") return errore(403, "pannello", "Richiesta non ammessa.");
    const origine = req.headers.get("Origin");
    if (req.method !== "GET" && origine !== url.origin) return errore(403, "pannello", "Origine non ammessa.");
    if (req.method === "GET" && url.pathname === "/api/io") {
      const amministratori = (env.ADMIN_EMAILS || "").toLowerCase().split(/[\s,;]+/).filter(Boolean);
      return conSicurezza(json(200, { email, amministratori, logout: "/cdn-cgi/access/logout" }));
    }
    const parti = url.pathname.slice("/api".length).split("/").filter(Boolean);   // ["v1", ...]
    if (req.method === "GET" && parti.join("/") === "v1/risultati") return conSicurezza(await leggiRisultati(c));
    if (parti[0] === "v1" && parti[1] === "admin") return conSicurezza(await admin(c, parti.slice(2), email));
    return errore(404, "percorso", "Percorso sconosciuto.");
  }

  if (req.method === "GET" && url.pathname === "/calendario.json") {
    const r = await fetch(env.CALENDARIO_URL + "?t=" + Date.now());
    return conSicurezza(new Response(r.body, { status: r.status, headers: { "Content-Type": "application/json; charset=utf-8" } }));
  }
  if (req.method !== "GET" && req.method !== "HEAD") return errore(405, "metodo", "Metodo non ammesso.");
  return conSicurezza(await env.ASSETS.fetch(req));
}

export default {
  async fetch(request, env, ctx) {
    const c = contesto(request, env, ctx);
    try {
      return await gestisci(c);
    } catch (e) {
      if (e instanceof Rifiuto) return errore(e.stato, e.codice, e.message, e.extra);
      console.error("errore interno (admin)", c.rid, e && e.stack || e);
      try {
        await registra(c, { azione: "INTERNO", esito: "ERRORE", dettaglio: ("admin: " + String(e && e.message || e)).slice(0, 300) });
      } catch (e2) { /* database non raggiungibile */ }
      return errore(500, "interno", "Errore interno del pannello: riprova.");
    }
  },
};
