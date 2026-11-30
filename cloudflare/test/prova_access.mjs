// Prova del Worker di amministrazione (src/admin-worker.js) senza Cloudflare:
// chiavi RSA generate qui al posto di quelle di Access, database finto.
// Uso:  node test/prova_access.mjs
import assert from "node:assert/strict";
import worker, { verificaAccess } from "../src/admin-worker.js";

const DOMINIO = "https://prova.cloudflareaccess.com";
const AUD = "aud-di-prova-1234";
const EMAIL = "admin@esempio.it";
let ok = 0;
const passo = (n) => { ok++; console.log("✓", n); };

// ---------------------------------------------------------------- chiavi e token
const b64u = (buf) => Buffer.from(buf).toString("base64url");
const coppia = await crypto.subtle.generateKey(
  { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
  true, ["sign", "verify"]);
const estranea = await crypto.subtle.generateKey(
  { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
  true, ["sign", "verify"]);
const jwk = Object.assign(await crypto.subtle.exportKey("jwk", coppia.publicKey), { kid: "k1", alg: "RS256" });
let richiesteCerts = 0;
globalThis.fetch = async (url) => {
  if (String(url) === DOMINIO + "/cdn-cgi/access/certs") { richiesteCerts++; return new Response(JSON.stringify({ keys: [jwk] })); }
  if (String(url).startsWith("https://sito/calendario.json")) return new Response('{"matches":[]}');
  return new Response("non trovato", { status: 404 });
};

async function token(dati = {}, opz = {}) {
  const ora = Math.floor(Date.now() / 1000);
  const testa = Object.assign({ alg: "RS256", kid: "k1", typ: "JWT" }, opz.testa || {});
  const corpo = Object.assign({ iss: DOMINIO, aud: [AUD], email: EMAIL, iat: ora, nbf: ora, exp: ora + 3600 }, dati);
  const t = b64u(JSON.stringify(testa)) + "." + b64u(JSON.stringify(corpo));
  const firma = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", (opz.chiave || coppia).privateKey, new TextEncoder().encode(t));
  return t + "." + b64u(firma);
}

// ---------------------------------------------------------------- ambiente finto
const scritte = [];
function db() {
  const istr = (q) => {
    const s = { q, a: [], bind(...a) { s.a = a; return s; },
      first: async () => (q.includes("COUNT(*)") ? { n: 0 } : null),
      all: async () => ({ results: [] }),
      run: async () => { scritte.push({ q, a: s.a }); return { meta: { changes: 1, last_row_id: 7 } }; } };
    return s;
  };
  return { prepare: istr, batch: async (l) => Promise.all(l.map((x) => x.run())) };
}
const envOk = { ACCESS_TEAM_DOMAIN: DOMINIO, ACCESS_AUD: AUD, ADMIN_EMAILS: "altro@esempio.it, " + EMAIL.toUpperCase(),
  CALENDARIO_URL: "https://sito/calendario.json", DB: db(),
  ASSETS: { fetch: async () => new Response("<html>pannello</html>", { headers: { "Content-Type": "text/html" } }) } };

const BASE = "https://hcf-admin.prova.workers.dev";
async function chiama(percorso, { jwt, metodo = "GET", corpo, intest = {}, env = envOk } = {}) {
  const h = Object.assign({}, intest);
  if (jwt) h["Cf-Access-Jwt-Assertion"] = jwt;
  const r = await worker.fetch(new Request(BASE + percorso, { method: metodo, body: corpo, headers: h }), env, {});
  return { stato: r.status, testo: await r.text(), h: r.headers };
}
const negati = () => scritte.filter((s) => s.q.includes("INSERT INTO registro") && s.a.includes("ADMIN_ACCESSO")).length;

// ---------------------------------------------------------------- prove
let r = await chiama("/", { env: Object.assign({}, envOk, { ACCESS_AUD: "" }), jwt: await token() });
assert.equal(r.stato, 403); assert.match(r.testo, /non configurato/); passo("senza configurazione: tutto rifiutato");

r = await chiama("/");
assert.equal(r.stato, 403); passo("senza login di Access: rifiutato");

const buono = await token();
r = await chiama("/", { jwt: buono });
assert.equal(r.stato, 200); assert.match(r.testo, /pannello/);
assert.match(r.h.get("content-security-policy"), /frame-ancestors 'none'/); passo("login valido: pagina servita con intestazioni di sicurezza");

r = await chiama("/api/io", { jwt: buono, intest: { "X-Pannello": "online" } });
assert.equal(r.stato, 200); assert.equal(JSON.parse(r.testo).email, EMAIL); passo("chi sono: email verificata");

r = await chiama("/", { intest: { Cookie: "altro=1; CF_Authorization=" + buono } });
assert.equal(r.stato, 200); passo("token anche dal cookie CF_Authorization");

const prima = negati();
for (const [nome, t] of [
  ["destinatario diverso (aud)", await token({ aud: ["altra-app"] })],
  ["emittente diverso (iss)", await token({ iss: "https://altro.cloudflareaccess.com" })],
  ["login scaduto", await token({ exp: Math.floor(Date.now() / 1000) - 600 })],
  ["email non autorizzata", await token({ email: "intruso@esempio.it" })],
  ["firmato con un'altra chiave", await token({}, { chiave: estranea })],
  ["chiave sconosciuta (kid)", await token({}, { testa: { kid: "k9" } })],
  ["algoritmo none", (await token({}, { testa: { alg: "none" } })).split(".").slice(0, 2).join(".") + "."],
]) {
  r = await chiama("/api/io", { jwt: t, intest: { "X-Pannello": "online" } });
  assert.equal(r.stato, 403, nome); passo("rifiutato: " + nome);
}
const [t1, t2] = buono.split(".");
const manomesso = t1 + "." + b64u(JSON.stringify(Object.assign(JSON.parse(Buffer.from(t2, "base64url")), { email: "altro@esempio.it" }))) + "." + buono.split(".")[2];
r = await chiama("/api/io", { jwt: manomesso, intest: { "X-Pannello": "online" } });
assert.equal(r.stato, 403); passo("rifiutato: email cambiata nel token (firma non più valida)");
assert.ok(negati() - prima >= 8); passo("ogni accesso rifiutato finisce nel registro");

r = await chiama("/api/io", { jwt: buono });
assert.equal(r.stato, 403); passo("API senza intestazione del pannello: rifiutata (CSRF)");

r = await chiama("/api/v1/admin/utenti", { jwt: buono, metodo: "POST", corpo: '{"nome":"X"}',
  intest: { "X-Pannello": "online", Origin: "https://sito-estraneo.it", "Content-Type": "application/json" } });
assert.equal(r.stato, 403); passo("POST da un altro sito: rifiutata (CSRF)");

r = await chiama("/api/v1/admin/utenti", { jwt: buono, metodo: "POST", corpo: '{"nome":"Mario Rossi"}',
  intest: { "X-Pannello": "online", Origin: BASE, "Content-Type": "application/json" } });
assert.equal(r.stato, 201, r.testo);
const riga = scritte.find((s) => s.q.includes("INSERT INTO registro") && s.a.includes("ADMIN_NUOVO_UTENTE"));
assert.ok(riga && riga.a.includes(EMAIL)); passo("operazione riuscita: nel registro l'attore è l'email verificata");

assert.equal(richiesteCerts, 2); passo("chiavi di Access lette una volta (e riprovate solo per una chiave sconosciuta)");

await assert.rejects(verificaAccess(new Request(BASE), Object.assign({}, envOk, { ACCESS_TEAM_DOMAIN: "https://evil.com" })),
  /non configurato/); passo("dominio del team non di Cloudflare: rifiutato");

console.log(`\n${ok} prove superate`);
