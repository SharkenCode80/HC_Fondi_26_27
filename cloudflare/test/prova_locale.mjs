// Prova completa del servizio contro "wrangler dev --local" (http://localhost:8787).
// Uso:  node test/prova_locale.mjs   (servizio vero: HCF_API=… HCF_ADMIN_TOKEN=…)
//       node test/prova_locale.mjs   (dalla cartella cloudflare, con il database locale vuoto o già usato)
// Simula un telefono: chiave EC P-256, firma SHA256withECDSA in formato DER come Android.
import { generateKeyPairSync, sign, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const BASE = process.env.HCF_API || "http://localhost:8787";
// token: HCF_ADMIN_TOKEN, altrimenti .dev.vars (prova in locale)
const ADMIN = process.env.HCF_ADMIN_TOKEN ||
  readFileSync(new URL("../.dev.vars", import.meta.url), "utf8").match(/ADMIN_TOKEN=(.+)/)[1].trim();
const risultatiJson = JSON.parse(readFileSync(new URL("../../risultati.json", import.meta.url), "utf8"));

let ok = 0;
function passo(nome) { ok++; console.log("✓", nome); }

async function http(metodo, percorso, { corpo, intest } = {}) {
  const r = await fetch(BASE + percorso, { method: metodo, body: corpo, headers: intest || {} });
  const t = await r.text();
  let j = null;
  try { j = JSON.parse(t); } catch (e) { /* non JSON */ }
  return { stato: r.status, j, t, h: r.headers };
}
const admin = (metodo, percorso, dati) => http(metodo, percorso, {
  corpo: dati === undefined ? undefined : JSON.stringify(dati),
  intest: { Authorization: "Bearer " + ADMIN, "Content-Type": "application/json" },
});

class Telefono {
  constructor() {
    const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    this.priv = privateKey;
    this.pubB64 = publicKey.export({ type: "spki", format: "der" }).toString("base64");
    this.id = "-";
    this.ultimo = 0;
  }
  tempo() { this.ultimo = Math.max(Date.now(), this.ultimo + 1); return this.ultimo; }
  intestazioni(metodo, percorso, corpo, tempo = this.tempo(), id = this.id) {
    const hash = createHash("sha256").update(corpo || "").digest("hex");
    const testo = ["HCF-1", metodo, percorso, id, tempo, hash].join("\n");
    const firma = sign("sha256", Buffer.from(testo), this.priv).toString("base64");   // DER
    return { "X-HCF-Dispositivo": id, "X-HCF-Tempo": String(tempo), "X-HCF-Firma": firma, "Content-Type": "application/json" };
  }
  async chiama(metodo, percorso, dati, opz = {}) {
    const corpo = dati === undefined ? "" : JSON.stringify(dati);
    const intest = opz.intest || this.intestazioni(metodo, percorso, corpo);
    return http(metodo, percorso, { corpo: corpo || undefined, intest });
  }
}

// lettura pubblica dopo una modifica: il servizio tiene una copia in memoria per 3 s e su
// Cloudflare ci sono più copie del Worker, quindi si riprova per qualche secondo
async function pubblico(id, attesoFn) {
  let x;
  for (let i = 0; i < 16; i++) {
    x = (await http("GET", "/v1/risultati")).j.results.find((r) => r.id === id);
    if (attesoFn(x)) return x;
    await new Promise((r) => setTimeout(r, 500));
  }
  return x;
}

// ---------------------------------------------------------------- prove
let r = await http("GET", "/v1/stato");
assert.equal(r.stato, 200); passo("stato del servizio");

r = await http("PUT", "/v1/risultati/x", { corpo: "{}" });
assert.equal(r.stato, 401); passo("PUT senza firma rifiutata");

r = await http("GET", "/v1/admin/utenti", { intest: { Authorization: "Bearer sbagliato" } });
assert.equal(r.stato, 401); passo("token amministratore errato rifiutato");

r = await admin("POST", "/v1/admin/importa", { results: risultatiJson.results, updated: risultatiJson.updated });
assert.equal(r.stato, 200, r.t);
assert.equal(r.j.scartate.length, 0, JSON.stringify(r.j.scartate));
passo(`importa risultati.json (importate ${r.j.importate}, invariate ${r.j.invariate})`);

r = await http("GET", "/v1/risultati");
assert.equal(r.stato, 200);
assert.equal(r.h.get("access-control-allow-origin"), "*");
assert.equal(r.j.results.length, risultatiJson.results.length);
const finita = risultatiJson.results.find((x) => x.status === "FINE");
const pubblicata = r.j.results.find((x) => x.id === finita.id);
assert.deepEqual([pubblicata.hs, pubblicata.as, pubblicata.status], [finita.hs, finita.as, finita.status]);
passo("lettura pubblica: stesso contenuto di risultati.json + versione");

const nome = "Prova " + Date.now();
r = await admin("POST", "/v1/admin/utenti", { nome });
assert.equal(r.stato, 201, r.t);
const uid = r.j.id;
// (se la prova si ferma prima della fine: python3 gestione_risultati.py disattiva <id>)
r = await admin("POST", `/v1/admin/utenti/${uid}/codice`, { ore: 1 });
assert.equal(r.stato, 201);
const codice = r.j.codice;
assert.match(codice, /^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/);
passo("utente e codice di attivazione creati");

const tel = new Telefono();
r = await tel.chiama("POST", "/v1/attiva", { codice: "x", chiave: tel.pubB64, nome_dispositivo: "Prova" });
assert.equal(r.stato, 403); passo("codice inesistente rifiutato");

// firma fatta con un'altra chiave
const altro = new Telefono();
r = await http("POST", "/v1/attiva", {
  corpo: JSON.stringify({ codice, chiave: tel.pubB64, nome_dispositivo: "Prova" }),
  intest: altro.intestazioni("POST", "/v1/attiva", JSON.stringify({ codice, chiave: tel.pubB64, nome_dispositivo: "Prova" })),
});
assert.equal(r.stato, 401); passo("attivazione con firma di un'altra chiave rifiutata");

r = await tel.chiama("POST", "/v1/attiva", { codice: codice.toLowerCase().replace(/-/g, " "), chiave: tel.pubB64, nome_dispositivo: "Telefono di prova" });
assert.equal(r.stato, 201, r.t);
tel.id = r.j.dispositivo;
assert.equal(r.j.utente, nome);
passo("telefono attivato (codice minuscolo e con spazi accettato)");

const tel2 = new Telefono();
r = await tel2.chiama("POST", "/v1/attiva", { codice, chiave: tel2.pubB64, nome_dispositivo: "Secondo" });
assert.equal(r.stato, 403); passo("codice già usato rifiutato");

const ignoto = new Telefono(); ignoto.id = "d_" + "Z".repeat(16);
r = await ignoto.chiama("GET", "/v1/io");
assert.equal(r.stato, 401); assert.equal(r.j.errore, "sconosciuto"); passo("telefono sconosciuto: errore distinto");

r = await tel.chiama("GET", "/v1/io");
assert.equal(r.stato, 200, r.t);
assert.equal(r.j.dispositivo, tel.id); passo("chi sono");

// partita da modificare: la prima ancora da iniziare
const p = (await http("GET", "/v1/risultati")).j.results.find((x) => x.status === "DA_INIZIARE");
const percorso = "/v1/risultati/" + p.id;
try {
r = await tel.chiama("PUT", percorso, { hs: 1, as: 0, status: "1T", v: p.v });
assert.equal(r.stato, 200, r.t);
assert.equal(r.j.v, p.v + 1); passo("risultato modificato, versione aumentata");

r = await tel.chiama("PUT", percorso, { hs: 1, as: 0, status: "1T", v: p.v + 1 });
assert.equal(r.stato, 200); assert.equal(r.j.v, p.v + 1); passo("valore identico: nessuna nuova versione");

r = await tel.chiama("PUT", percorso, { hs: 2, as: 0, status: "1T", v: p.v });
assert.equal(r.stato, 409);
assert.deepEqual([r.j.attuale.hs, r.j.attuale.v], [1, p.v + 1]); passo("versione vecchia: conflitto con valore attuale");

const corpo = JSON.stringify({ hs: 2, as: 0, status: "1T", v: p.v + 1 });
const intest = tel.intestazioni("PUT", percorso, corpo);
r = await http("PUT", percorso, { corpo, intest });
assert.equal(r.stato, 200);
r = await http("PUT", percorso, { corpo, intest });
assert.equal(r.stato, 401); assert.equal(r.j.errore, "ripetuta"); passo("richiesta ripetuta rifiutata");

const corpoAlterato = JSON.stringify({ hs: 9, as: 0, status: "1T", v: p.v + 2 });
r = await http("PUT", percorso, { corpo: corpoAlterato, intest: tel.intestazioni("PUT", percorso, corpo) });
assert.equal(r.stato, 401); assert.equal(r.j.errore, "firma"); passo("corpo alterato: firma non valida");

r = await http("PUT", percorso, { corpo, intest: tel.intestazioni("PUT", percorso, corpo, Date.now() - 10 * 60 * 1000) });
assert.equal(r.stato, 401); assert.equal(r.j.errore, "orologio"); passo("orologio fuori finestra rifiutato");

r = await tel.chiama("PUT", percorso, { hs: 2, as: 0, status: "FINITA", v: p.v + 2 });
assert.equal(r.stato, 400); passo("stato non ammesso rifiutato");

r = await tel.chiama("PUT", "/v1/risultati/20991231-2359-u16f-xxx-yyy", { hs: 0, as: 0, status: "1T", v: 0 });
assert.equal(r.stato, 404); passo("partita fuori calendario rifiutata");

r = await tel.chiama("GET", "/v1/registro");
assert.equal(r.stato, 200, r.t);
const ultima = r.j.righe[0];
assert.equal(ultima.partita, p.id); assert.equal(ultima.utente, nome); assert.equal(ultima.dispositivo, "Telefono di prova");
assert.deepEqual([ultima.dopo.hs, ultima.dopo.v], [2, p.v + 2]);
assert.ok(!("ip" in ultima) && r.j.righe.every((x) => x.azione === "RISULTATO" || x.azione === "IMPORT"));
passo("registro per il telefono: ultime modifiche, senza IP");

r = await http("GET", "/v1/registro");
assert.equal(r.stato, 401); passo("registro senza firma rifiutato");

const ora = await pubblico(p.id, (x) => x && x.v === p.v + 2);
assert.deepEqual([ora.hs, ora.as, ora.status, ora.v], [2, 0, "1T", p.v + 2]); passo("lettura pubblica aggiornata");

r = await admin("POST", `/v1/admin/dispositivi/${tel.id}/revoca`, {});
assert.equal(r.stato, 200);
r = await tel.chiama("PUT", percorso, { hs: 3, as: 0, status: "1T", v: p.v + 2 });
assert.equal(r.stato, 403); assert.equal(r.j.errore, "revocato"); passo("telefono revocato non può più scrivere");

// correzione dall'amministratore (stesse regole: versione, partita, dati)
r = await http("GET", "/v1/risultati");
const vAdmin = r.j.results.find((x) => x.id === p.id).v;
r = await admin("POST", "/v1/admin/risultati/" + p.id, { hs: 4, as: 4, status: "INTERVALLO", v: vAdmin - 1 });
assert.equal(r.stato, 409); assert.equal(r.j.attuale.v, vAdmin); passo("correzione admin con versione vecchia: conflitto");
r = await admin("POST", "/v1/admin/risultati/" + p.id, { hs: 4, as: 4, status: "INTERVALLO", v: vAdmin });
assert.equal(r.stato, 200, r.t); assert.equal(r.j.v, vAdmin + 1); passo("correzione admin riuscita");
r = await admin("POST", "/v1/admin/risultati/" + p.id, { hs: 4, as: 4, status: "FINITA" });
assert.equal(r.stato, 400); passo("correzione admin con stato non ammesso: rifiutata");
assert.equal((await pubblico(p.id, (x) => x && x.status === "INTERVALLO")).status, "INTERVALLO");
passo("correzione visibile nella lettura pubblica");

r = await admin("GET", "/v1/admin/avvisi?ore=1");
assert.equal(r.stato, 200);
assert.ok(r.j.avvisi.some((x) => x.livello === "alto" && x.testo.includes("Telefono di prova")), JSON.stringify(r.j.avvisi));
assert.ok(r.j.avvisi.some((x) => x.testo.includes("conflitti"))); passo("avvisi: rifiuti del telefono e conflitti");

} finally {
  // sempre, anche se una prova è fallita: la partita torna com'era (DA_INIZIARE)
  const fine = await admin("POST", "/v1/admin/importa", { results: [{ id: p.id, hs: 0, as: 0, status: "DA_INIZIARE" }] });
  if (fine.stato !== 200) console.error("ATTENZIONE: partita di prova non ripristinata:", p.id, fine.t);
}
passo("partita di prova riportata a DA_INIZIARE");

// ruolo: segnapunti di partenza, poi admin e di nuovo segnapunti
r = await admin("GET", "/v1/admin/utenti");
assert.equal(r.j.utenti.find((u) => u.id === uid).ruolo, "segnapunti");
r = await admin("POST", `/v1/admin/utenti/${uid}/ruolo`, { ruolo: "admin" });
assert.equal(r.j.ruolo, "admin");
r = await admin("POST", `/v1/admin/utenti/${uid}/ruolo`, { ruolo: "capo" });
assert.equal(r.stato, 400);
r = await admin("POST", `/v1/admin/utenti/${uid}/ruolo`, { ruolo: "segnapunti" });
assert.equal(r.j.ruolo, "segnapunti"); passo("ruolo: segnapunti di partenza, cambio in admin e ritorno, valori non ammessi rifiutati");

// telefono perso: nuovo codice che annulla il precedente e revoca i telefoni
r = await admin("POST", `/v1/admin/utenti/${uid}/codice`, { ore: 1 });
const codiceVecchio = r.j.codice;
assert.equal(r.j.codici_annullati, 0);
const tel3 = new Telefono();
r = await tel3.chiama("POST", "/v1/attiva", { codice: codiceVecchio, chiave: tel3.pubB64, nome_dispositivo: "Terzo" });
assert.equal(r.stato, 201); tel3.id = r.j.dispositivo;
r = await admin("POST", `/v1/admin/utenti/${uid}/codice`, { ore: 1 });           // codice non usato...
const codiceAnnullato = r.j.codice;
r = await admin("POST", `/v1/admin/utenti/${uid}/codice`, { ore: 1, revoca_dispositivi: true });
assert.equal(r.j.codici_annullati, 1); assert.equal(r.j.dispositivi_revocati, 1);
const codiceNuovo = r.j.codice;
const tel4 = new Telefono();
r = await tel4.chiama("POST", "/v1/attiva", { codice: codiceAnnullato, chiave: tel4.pubB64, nome_dispositivo: "Quarto" });
assert.equal(r.stato, 403); passo("nuovo codice: il precedente non usato è annullato");
r = await tel3.chiama("GET", "/v1/io");
assert.equal(r.stato, 403); passo("telefono perso: i telefoni dell'utente sono revocati");
r = await tel4.chiama("POST", "/v1/attiva", { codice: codiceNuovo, chiave: tel4.pubB64, nome_dispositivo: "Quarto" });
assert.equal(r.stato, 201); passo("telefono perso: il nuovo codice funziona");

r = await admin("GET", `/v1/admin/registro?utente=${uid}&limite=200`);
assert.ok(r.j.righe.length > 5 && r.j.righe.every((x) => x.utente_id === uid));
assert.ok(r.j.righe[0].id > r.j.righe[r.j.righe.length - 1].id);
const az = new Set(r.j.righe.map((x) => x.azione));
for (const x of ["ADMIN_NUOVO_UTENTE", "ADMIN_CODICE", "ADMIN_REVOCA", "ATTIVAZIONE", "RISULTATO"]) assert.ok(az.has(x), "manca " + x);
passo("registro per utente: sue azioni e azioni dell'admin su di lui, dalla più recente");

r = await admin("GET", "/v1/admin/utenti");
const io3 = r.j.utenti.find((u) => u.id === uid);
assert.equal(io3.codici_in_attesa.length, 0);
assert.equal(io3.dispositivi.filter((d) => !d.revocato_il).length, 1); passo("elenco utenti con telefoni e codici in attesa");

r = await admin("GET", "/v1/admin/registro?limite=1000");
const mie = r.j.righe.filter((x) => x.dispositivo_id === tel.id || x.utente_nome === nome);
const azioni = mie.map((x) => `${x.azione}:${x.esito}`);
for (const atteso of ["ATTIVAZIONE:OK", "IO:OK", "REGISTRO:OK", "RISULTATO:OK", "RISULTATO:INVARIATO", "RISULTATO:CONFLITTO",
                      "RISULTATO:NEGATO", "RISULTATO:ERRORE"]) {
  assert.ok(azioni.includes(atteso), "manca nel registro: " + atteso + " in " + azioni.join(", "));
}
const modifica = mie.find((x) => x.azione === "RISULTATO" && x.esito === "OK");
assert.ok(modifica.prima && modifica.dopo && modifica.ip !== undefined);
passo(`registro completo (${mie.length} righe per questo telefono/utente, con prima e dopo)`);

r = await admin("POST", `/v1/admin/utenti/${uid}/disattiva`, {});
assert.equal(r.stato, 200); passo("utente di prova disattivato");

console.log(`\n${ok} prove superate`);
