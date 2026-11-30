/* ==========================================================================
   Servizio risultati HC Fondi — Cloudflare Worker + D1.
   Protocollo: cloudflare/PROTOCOLLO.md.

   - GET  /v1/risultati          pubblico, nessuna credenziale (pagine, app, archivio)
   - POST /v1/attiva             attivazione di un telefono con il codice personale
   - GET  /v1/io                 chi sono (firmata)
   - GET  /v1/registro           ultime modifiche dei risultati (firmata)
   - PUT  /v1/risultati/{id}     modifica di un risultato (firmata)
   - /v1/admin/...               amministrazione (Authorization: Bearer ADMIN_TOKEN);
                                 la stessa logica è usata da src/admin-worker.js (Cloudflare Access)
   Ogni operazione, anche rifiutata, finisce nella tabella "registro".
   ========================================================================== */

const VERSIONE = "1";
const STATI = new Set(["DA_INIZIARE", "PARZIALE", "1T", "INTERVALLO", "2T", "FINE"]);
const MAX_GOL = 199;
const SCARTO_MAX_MS = 5 * 60 * 1000;          // differenza ammessa tra orologio del telefono e server
const RIFIUTI_MAX = 20;                       // rifiuti dallo stesso IP ...
const RIFIUTI_FINESTRA_MS = 15 * 60 * 1000;   // ... in questa finestra -> 429 (solo attivazioni e admin)
const RIFIUTI_REGISTRATI_MAX = 300;           // oltre, i rifiuti dello stesso IP non si registrano
const LETTURA_CACHE_MS = 3000;                // copia in memoria della risposta pubblica
const CALENDARIO_TTL_MS = 10 * 60 * 1000;
const IP_GIORNI = 90;
const ORE_CODICE = 48;

export class Rifiuto extends Error {
  constructor(stato, codice, messaggio, extra) {
    super(messaggio);
    this.stato = stato; this.codice = codice; this.extra = extra || null;
  }
}

// ------------------------------------------------------------------ utilità
const enc = new TextEncoder();

export function json(stato, dati, intestazioni) {
  return new Response(JSON.stringify(dati), {
    status: stato,
    headers: Object.assign({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
      intestazioni || {}),
  });
}

export function errore(stato, codice, messaggio, extra) {
  return json(stato, Object.assign({ errore: codice, messaggio }, extra || {}));
}

function hex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha256Hex(dati) {
  return hex(await crypto.subtle.digest("SHA-256", typeof dati === "string" ? enc.encode(dati) : dati));
}

function daBase64(s) {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const ALFABETO = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";   // niente I, L, O, 0, 1
function casuale(n) {
  const b = crypto.getRandomValues(new Uint8Array(n));
  let s = "";
  for (const x of b) s += ALFABETO[x % ALFABETO.length];   // 256 % 31 -> scarto trascurabile
  return s;
}

function normalizzaCodice(c) {
  return String(c || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function oraRoma(d) {
  const p = {};
  for (const x of new Intl.DateTimeFormat("it-IT", {
    timeZone: "Europe/Rome", day: "2-digit", month: "2-digit", year: "numeric",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(d)) p[x.type] = x.value;
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
}

/** Firma ECDSA DER (Android, Java) -> formato r||s di WebCrypto. */
function derARaw(der) {
  let i = 0;
  if (der[i++] !== 0x30) throw new Error("DER");
  let len = der[i++];
  if (len & 0x80) i += len & 0x7f;
  const intero = () => {
    if (der[i++] !== 0x02) throw new Error("DER");
    const l = der[i++];
    let v = der.slice(i, i + l);
    i += l;
    while (v.length > 32 && v[0] === 0) v = v.slice(1);
    if (v.length > 32) throw new Error("DER");
    const out = new Uint8Array(32);
    out.set(v, 32 - v.length);
    return out;
  };
  const r = intero(), s = intero();
  const raw = new Uint8Array(64);
  raw.set(r, 0); raw.set(s, 32);
  return raw;
}

async function verificaEcdsa(chiaveB64, firmaB64, testo) {
  let chiave, firma;
  try {
    chiave = await crypto.subtle.importKey("spki", daBase64(chiaveB64),
      { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    firma = derARaw(daBase64(firmaB64));
  } catch (e) {
    return false;
  }
  return crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, chiave, firma, enc.encode(testo));
}

// ------------------------------------------------------------------ contesto e registro
export function contesto(request, env, ctx) {
  const url = new URL(request.url);
  const d = new Date();
  return {
    request, env, ctx, url, db: env.DB,
    rid: crypto.randomUUID(),
    adesso: d, iso: d.toISOString(),
    ip: request.headers.get("CF-Connecting-IP") || "",
    agente: (request.headers.get("User-Agent") || "").slice(0, 200),
  };
}

/** Istruzione che aggiunge una riga al registro (da eseguire da sola o in un batch). */
export function rigaRegistro(c, r) {
  return c.db.prepare(
    `INSERT INTO registro (quando, richiesta, utente_id, utente_nome, dispositivo_id, azione, partita,
                           prima, dopo, esito, dettaglio, ip, agente)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(c.iso, c.rid, r.utente_id ?? null, r.utente_nome ?? null, r.dispositivo_id ?? null,
    r.azione, r.partita ?? null,
    r.prima == null ? null : JSON.stringify(r.prima), r.dopo == null ? null : JSON.stringify(r.dopo),
    r.esito, r.dettaglio ?? null, c.ip || null, c.agente || null);
}

export async function registra(c, r) {
  await rigaRegistro(c, r).run();
}

/**
 * Limite contro chi prova a indovinare: conta solo i rifiuti di ATTIVAZIONE (codici) e di
 * accesso amministratore dallo stesso IP. Le richieste firmate dei telefoni non si possono
 * indovinare e non sono limitate per IP: al palazzetto molti telefoni hanno lo stesso IP
 * e uno che sbaglia non deve bloccare gli altri.
 */
export async function troppiRifiuti(c) {
  if (!c.ip) return false;
  const da = new Date(c.adesso.getTime() - RIFIUTI_FINESTRA_MS).toISOString();
  const r = await c.db.prepare(
    `SELECT COUNT(*) AS n FROM registro WHERE ip = ? AND quando >= ? AND esito = 'NEGATO'
       AND azione IN ('ATTIVAZIONE', 'ADMIN', 'ADMIN_ACCESSO')`
  ).bind(c.ip, da).first();
  return r.n >= RIFIUTI_MAX;
}

/** Oltre questa soglia di rifiuti dallo stesso IP i rifiuti non si registrano più (registro protetto da raffiche). */
async function registroSaturo(c) {
  if (!c.ip) return false;
  const da = new Date(c.adesso.getTime() - RIFIUTI_FINESTRA_MS).toISOString();
  const r = await c.db.prepare(
    "SELECT COUNT(*) AS n FROM registro WHERE ip = ? AND quando >= ? AND esito = 'NEGATO'"
  ).bind(c.ip, da).first();
  return r.n >= RIFIUTI_REGISTRATI_MAX;
}

// ------------------------------------------------------------------ calendario (partite valide)
let calendarioMem = null;   // { ids: Set, letto: ms }

export async function partite(c) {
  const ora = Date.now();
  if (calendarioMem && ora - calendarioMem.letto < CALENDARIO_TTL_MS) return calendarioMem.ids;
  try {
    const r = await fetch(c.env.CALENDARIO_URL + "?t=" + ora, { cf: { cacheTtl: 0 } });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const cal = await r.json();
    const lista = (cal.matches || []).map((m) => m.id).filter(Boolean);
    if (!lista.length) throw new Error("calendario senza partite");
    const testo = JSON.stringify(lista.sort());
    const prec = await c.db.prepare("SELECT valore FROM meta WHERE chiave = 'calendario_ids'").first();
    if (!prec || prec.valore !== testo) {
      await c.db.prepare(
        "INSERT INTO meta (chiave, valore) VALUES ('calendario_ids', ?) " +
        "ON CONFLICT(chiave) DO UPDATE SET valore = excluded.valore"
      ).bind(testo).run();
    }
    calendarioMem = { ids: new Set(lista), letto: ora };
  } catch (e) {
    // sito non raggiungibile: si usa l'ultimo elenco salvato
    const prec = await c.db.prepare("SELECT valore FROM meta WHERE chiave = 'calendario_ids'").first();
    if (!prec) throw new Rifiuto(503, "calendario", "Calendario non raggiungibile: riprova tra poco.");
    calendarioMem = { ids: new Set(JSON.parse(prec.valore)), letto: ora - CALENDARIO_TTL_MS + 60000 };
  }
  return calendarioMem.ids;
}

// ------------------------------------------------------------------ lettura pubblica
let letturaMem = null;   // { testo, quando }

/** Ricostruisce la copia pronta della risposta pubblica (una sola riga da leggere per GET). */
export function istantanea(c, updated, condizione) {
  return c.db.prepare(
    `INSERT INTO meta (chiave, valore)
     SELECT 'istantanea', json_object('updated', ?1, 'source', 'servizio risultati', 'results',
            (SELECT json_group_array(json_object('id', id, 'hs', gol_casa, 'as', gol_ospiti,
                                                 'status', status, 'v', v))
             FROM (SELECT * FROM risultati ORDER BY id)))
     WHERE ?2 IS NULL OR EXISTS (SELECT 1 FROM risultati WHERE richiesta = ?2)
     ON CONFLICT(chiave) DO UPDATE SET valore = excluded.valore`
  ).bind(updated, condizione ?? null);
}

export async function leggiRisultati(c) {
  const ora = Date.now();
  let testo;
  if (letturaMem && ora - letturaMem.quando < LETTURA_CACHE_MS) {
    testo = letturaMem.testo;
  } else {
    const r = await c.db.prepare("SELECT valore FROM meta WHERE chiave = 'istantanea'").first();
    testo = r ? r.valore : JSON.stringify({ updated: "", source: "servizio risultati", results: [] });
    letturaMem = { testo, quando: ora };
  }
  return new Response(testo, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=5",
      "Access-Control-Allow-Origin": "*",
    },
  });
}

// ------------------------------------------------------------------ firma dei telefoni
async function leggiCorpo(c) {
  const buf = await c.request.arrayBuffer();
  if (buf.byteLength > 16 * 1024) throw new Rifiuto(413, "dati", "Richiesta troppo grande.");
  return { buf, hash: await sha256Hex(buf), testo: new TextDecoder().decode(buf) };
}

function testoDaFirmare(c, dispositivo, tempo, hashCorpo) {
  return ["HCF-1", c.request.method, c.url.pathname, dispositivo, tempo, hashCorpo].join("\n");
}

function tempoValido(c) {
  const t = c.request.headers.get("X-HCF-Tempo") || "";
  if (!/^\d{1,16}$/.test(t)) return null;
  const n = Number(t);
  return Math.abs(c.adesso.getTime() - n) <= SCARTO_MAX_MS ? n : null;
}

/** Verifica la firma di un telefono attivato: restituisce { dispositivo, utente } o lancia Rifiuto. */
async function autentica(c, corpo, azione) {
  const id = c.request.headers.get("X-HCF-Dispositivo") || "";
  const firma = c.request.headers.get("X-HCF-Firma") || "";
  const nega = async (stato, codice, messaggio, dettaglio, d) => {
    if (await registroSaturo(c)) return new Rifiuto(stato, codice, messaggio);
    await registra(c, {
      azione, esito: "NEGATO", dettaglio, dispositivo_id: id || null,
      utente_id: d ? d.utente_id : null, utente_nome: d ? d.utente_nome : null,
    });
    return new Rifiuto(stato, codice, messaggio);
  };
  if (!/^d_[A-Z0-9]{8,32}$/.test(id) || !firma) throw await nega(401, "firma", "Richiesta non firmata.", "intestazioni mancanti");
  const tempo = tempoValido(c);
  if (tempo === null) {
    throw await nega(401, "orologio", "Orologio del telefono non allineato: controlla data e ora.", "tempo fuori finestra");
  }
  const d = await c.db.prepare(
    `SELECT d.id, d.chiave, d.nome, d.creato_il, d.revocato_il, d.utente_id,
            u.nome AS utente_nome, u.ruolo, u.attivo
     FROM dispositivi d JOIN utenti u ON u.id = d.utente_id WHERE d.id = ?`
  ).bind(id).first();
  if (!d) throw await nega(401, "sconosciuto", "Telefono non riconosciuto: va attivato di nuovo.", "dispositivo inesistente");
  if (!(await verificaEcdsa(d.chiave, firma, testoDaFirmare(c, id, String(tempo), corpo.hash)))) {
    throw await nega(401, "firma", "Firma non valida.", "firma errata", d);
  }
  if (d.revocato_il || !d.attivo) {
    throw await nega(403, "revocato", "Questo telefono non è più abilitato.",
      d.revocato_il ? "dispositivo revocato" : "utente disattivato", d);
  }
  const agg = await c.db.prepare(
    "UPDATE dispositivi SET ultimo_tempo = ?, ultimo_uso = ? WHERE id = ? AND ultimo_tempo < ?"
  ).bind(tempo, c.iso, id, tempo).run();
  if (agg.meta.changes !== 1) throw await nega(401, "ripetuta", "Richiesta già ricevuta.", "tempo non crescente", d);
  return d;
}

// ------------------------------------------------------------------ attivazione
async function attiva(c) {
  if (await troppiRifiuti(c)) throw new Rifiuto(429, "troppi", "Troppi tentativi non validi: riprova tra 15 minuti.");
  const corpo = await leggiCorpo(c);
  let dati;
  try { dati = JSON.parse(corpo.testo); } catch (e) { dati = null; }
  const nega = async (stato, codice, messaggio, dettaglio, u) => {
    await registra(c, {
      azione: "ATTIVAZIONE", esito: "NEGATO", dettaglio,
      utente_id: u ? u.utente_id : null, utente_nome: u ? u.nome : null,
    });
    return new Rifiuto(stato, codice, messaggio);
  };
  if (!dati || typeof dati.codice !== "string" || typeof dati.chiave !== "string") {
    throw await nega(400, "dati", "Dati di attivazione mancanti.", "corpo non valido");
  }
  const tempo = tempoValido(c);
  if (tempo === null) throw await nega(401, "orologio", "Orologio del telefono non allineato: controlla data e ora.", "tempo fuori finestra");
  const firma = c.request.headers.get("X-HCF-Firma") || "";
  if (c.request.headers.get("X-HCF-Dispositivo") !== "-" ||
      !(await verificaEcdsa(dati.chiave, firma, testoDaFirmare(c, "-", String(tempo), corpo.hash)))) {
    throw await nega(401, "firma", "Firma non valida o chiave non P-256.", "firma attivazione errata");
  }
  const hash = await sha256Hex(normalizzaCodice(dati.codice));
  const k = await c.db.prepare(
    `SELECT k.hash, k.scade_il, k.usato_il, k.utente_id, u.nome, u.ruolo, u.attivo
     FROM codici k JOIN utenti u ON u.id = k.utente_id WHERE k.hash = ?`
  ).bind(hash).first();
  if (!k) throw await nega(403, "codice", "Codice non valido.", "codice inesistente");
  if (k.usato_il) throw await nega(403, "codice", "Codice già usato: chiedine uno nuovo.", "codice già usato", k);
  if (k.scade_il < c.iso) throw await nega(403, "codice", "Codice scaduto: chiedine uno nuovo.", "codice scaduto", k);
  if (!k.attivo) throw await nega(403, "codice", "Utente non abilitato.", "utente disattivato", k);

  const id = "d_" + casuale(16);
  const nome = String(dati.nome_dispositivo || "").slice(0, 80);
  const esito = await c.db.batch([
    c.db.prepare("UPDATE codici SET usato_il = ?, dispositivo_id = ? WHERE hash = ? AND usato_il IS NULL")
      .bind(c.iso, id, hash),
    c.db.prepare(
      `INSERT INTO dispositivi (id, utente_id, chiave, nome, creato_il, ultimo_uso, ultimo_tempo)
       SELECT ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM codici WHERE hash = ? AND dispositivo_id = ?)`
    ).bind(id, k.utente_id, dati.chiave, nome, c.iso, c.iso, tempo, hash, id),
  ]);
  if (esito[0].meta.changes !== 1) throw await nega(403, "codice", "Codice già usato: chiedine uno nuovo.", "codice usato in contemporanea", k);
  await registra(c, {
    azione: "ATTIVAZIONE", esito: "OK", utente_id: k.utente_id, utente_nome: k.nome, dispositivo_id: id,
    dopo: { dispositivo: id, nome_dispositivo: nome },
  });
  return json(201, { dispositivo: id, utente: k.nome, ruolo: k.ruolo });
}

// ------------------------------------------------------------------ chi sono
async function io(c) {
  const corpo = await leggiCorpo(c);
  const d = await autentica(c, corpo, "IO");
  await registra(c, { azione: "IO", esito: "OK", utente_id: d.utente_id, utente_nome: d.utente_nome, dispositivo_id: d.id });
  return json(200, {
    utente: d.utente_nome, ruolo: d.ruolo, dispositivo: d.id, nome_dispositivo: d.nome, attivato_il: d.creato_il,
  });
}

// ------------------------------------------------------------------ registro per i telefoni
/** Ultime modifiche dei risultati (riuscite), senza IP né tentativi rifiutati. */
async function registroTelefono(c) {
  const corpo = await leggiCorpo(c);
  const d = await autentica(c, corpo, "REGISTRO");
  const limite = Math.min(Math.max(Number(c.url.searchParams.get("limite")) || 100, 1), 200);
  const righe = (await c.db.prepare(
    `SELECT r.id, r.quando, r.utente_nome, r.azione, r.partita, r.prima, r.dopo, x.nome AS dispositivo
     FROM registro r LEFT JOIN dispositivi x ON x.id = r.dispositivo_id
     WHERE r.azione IN ('RISULTATO', 'IMPORT') AND r.esito = 'OK' AND r.partita IS NOT NULL
     ORDER BY r.id DESC LIMIT ?`
  ).bind(limite).all()).results;
  await registra(c, {
    azione: "REGISTRO", esito: "OK", utente_id: d.utente_id, utente_nome: d.utente_nome, dispositivo_id: d.id,
    dettaglio: `righe=${righe.length}`,
  });
  const leggi = (t) => { try { return t ? JSON.parse(t) : null; } catch (e) { return null; } };
  return json(200, {
    righe: righe.map((r) => {
      const prima = leggi(r.prima);
      return {
        id: r.id, quando: r.quando, utente: r.utente_nome, dispositivo: r.dispositivo || null,
        azione: r.azione, partita: r.partita,
        prima: prima && { hs: prima.hs, as: prima.as, status: prima.status, v: prima.v },
        dopo: leggi(r.dopo),
      };
    }),
  });
}

// ------------------------------------------------------------------ modifica di un risultato
export function riga(r) {
  return { id: r.id, hs: r.gol_casa, as: r.gol_ospiti, status: r.status, v: r.v };
}

export function valida(dati) {
  if (!dati || typeof dati !== "object") return "corpo non valido";
  for (const k of ["hs", "as", "v"]) {
    if (!Number.isInteger(dati[k]) || dati[k] < 0) return `"${k}" deve essere un intero ≥ 0`;
  }
  if (dati.hs > MAX_GOL || dati.as > MAX_GOL) return `gol oltre ${MAX_GOL}`;
  if (!STATI.has(dati.status)) return `stato "${dati.status}" non ammesso`;
  return null;
}

async function modificaRisultato(c, idPartita) {
  const corpo = await leggiCorpo(c);
  const d = await autentica(c, corpo, "RISULTATO");
  const chi = { utente_id: d.utente_id, utente_nome: d.utente_nome, dispositivo_id: d.id, partita: idPartita };
  let dati;
  try { dati = JSON.parse(corpo.testo); } catch (e) { dati = null; }
  const problema = valida(dati);
  if (problema) {
    await registra(c, Object.assign({ azione: "RISULTATO", esito: "ERRORE", dettaglio: problema, dopo: dati }, chi));
    throw new Rifiuto(400, "dati", "Dati non validi: " + problema + ".");
  }
  const ids = await partite(c);
  if (!ids.has(idPartita)) {
    await registra(c, Object.assign({ azione: "RISULTATO", esito: "ERRORE", dettaglio: "partita non in calendario", dopo: dati }, chi));
    throw new Rifiuto(404, "partita", "Partita non presente nel calendario.");
  }
  await c.db.prepare("INSERT OR IGNORE INTO risultati (id) VALUES (?)").bind(idPartita).run();
  const attuale = await c.db.prepare("SELECT * FROM risultati WHERE id = ?").bind(idPartita).first();
  const nuovo = { hs: dati.hs, as: dati.as, status: dati.status };

  const conflitto = async (corrente) => {
    await registra(c, Object.assign({
      azione: "RISULTATO", esito: "CONFLITTO", prima: riga(corrente), dopo: Object.assign({ v_base: dati.v }, nuovo),
    }, chi));
    return new Rifiuto(409, "conflitto",
      "Un altro segnapunti ha modificato la partita: valore aggiornato, ripeti la modifica se serve.",
      { attuale: riga(corrente) });
  };
  if (attuale.v !== dati.v) throw await conflitto(attuale);
  if (attuale.gol_casa === nuovo.hs && attuale.gol_ospiti === nuovo.as && attuale.status === nuovo.status) {
    await registra(c, Object.assign({ azione: "RISULTATO", esito: "INVARIATO", prima: riga(attuale) }, chi));
    return json(200, riga(attuale));
  }

  const esito = await c.db.batch([
    c.db.prepare(
      `UPDATE risultati SET gol_casa = ?, gol_ospiti = ?, status = ?, v = v + 1, aggiornato_il = ?,
              utente_id = ?, dispositivo_id = ?, richiesta = ?
       WHERE id = ? AND v = ?`
    ).bind(nuovo.hs, nuovo.as, nuovo.status, c.iso, d.utente_id, d.id, c.rid, idPartita, dati.v),
    // la riga di registro esiste solo se la modifica è avvenuta (stessa transazione)
    c.db.prepare(
      `INSERT INTO registro (quando, richiesta, utente_id, utente_nome, dispositivo_id, azione, partita,
                             prima, dopo, esito, ip, agente)
       SELECT ?, ?, ?, ?, ?, 'RISULTATO', ?, ?, json_object('hs', gol_casa, 'as', gol_ospiti, 'status', status, 'v', v),
              'OK', ?, ?
       FROM risultati WHERE id = ? AND richiesta = ?`
    ).bind(c.iso, c.rid, d.utente_id, d.utente_nome, d.id, idPartita, JSON.stringify(riga(attuale)),
      c.ip || null, c.agente || null, idPartita, c.rid),
    istantanea(c, oraRoma(c.adesso), c.rid),
  ]);
  if (esito[0].meta.changes !== 1) {
    const corrente = await c.db.prepare("SELECT * FROM risultati WHERE id = ?").bind(idPartita).first();
    throw await conflitto(corrente);
  }
  letturaMem = null;
  return json(200, { id: idPartita, hs: nuovo.hs, as: nuovo.as, status: nuovo.status, v: attuale.v + 1 });
}

// ------------------------------------------------------------------ amministrazione
async function adminAutorizzato(c) {
  const atteso = c.env.ADMIN_TOKEN || "";
  const dato = (c.request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (atteso.length < 32 || !dato) return false;
  const [a, b] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(atteso)),
                                    crypto.subtle.digest("SHA-256", enc.encode(dato))]);
  return crypto.subtle.timingSafeEqual(a, b);
}

/**
 * Operazioni di amministrazione. L'autenticazione è fatta PRIMA da chi chiama:
 * - questo Worker: token amministratore (attore "admin");
 * - Worker hcf-admin (src/admin-worker.js): Cloudflare Access (attore = email verificata).
 * L'attore finisce in "utente_nome" di ogni riga di registro.
 */
export async function admin(c, parti, attore) {
  if (!attore) throw new Rifiuto(401, "admin", "Amministratore non identificato.");
  const A = { utente_nome: attore };
  const metodo = c.request.method;
  const corpo = metodo === "POST" ? await leggiCorpo(c) : null;
  let dati = {};
  if (corpo && corpo.testo) {
    try { dati = JSON.parse(corpo.testo); } catch (e) { throw new Rifiuto(400, "dati", "JSON non valido."); }
  }
  const [risorsa, id, azione] = parti;

  if (risorsa === "utenti" && !id && metodo === "GET") {
    const utenti = (await c.db.prepare("SELECT * FROM utenti ORDER BY id").all()).results;
    const disp = (await c.db.prepare(
      "SELECT id, utente_id, nome, creato_il, ultimo_uso, revocato_il FROM dispositivi ORDER BY creato_il"
    ).all()).results;
    const codici = (await c.db.prepare(
      "SELECT utente_id, creato_il, scade_il FROM codici WHERE usato_il IS NULL AND scade_il > ? ORDER BY creato_il"
    ).bind(c.iso).all()).results;
    await registra(c, Object.assign({ azione: "ADMIN_ELENCO", esito: "OK" }, A));
    return json(200, { utenti: utenti.map((u) => Object.assign(u, {
      dispositivi: disp.filter((d) => d.utente_id === u.id),
      codici_in_attesa: codici.filter((k) => k.utente_id === u.id).map((k) => ({ creato_il: k.creato_il, scade_il: k.scade_il })),
    })) });
  }

  if (risorsa === "utenti" && !id && metodo === "POST") {
    const nome = String(dati.nome || "").trim().slice(0, 80);
    const ruolo = dati.ruolo === "admin" ? "admin" : "segnapunti";
    if (!nome) throw new Rifiuto(400, "dati", "Nome mancante.");
    const r = await c.db.prepare("INSERT OR IGNORE INTO utenti (nome, ruolo, creato_il) VALUES (?, ?, ?)")
      .bind(nome, ruolo, c.iso).run();
    if (r.meta.changes !== 1) throw new Rifiuto(409, "dati", "Esiste già un utente con questo nome.");
    const uid = r.meta.last_row_id;
    await registra(c, Object.assign({ azione: "ADMIN_NUOVO_UTENTE", esito: "OK", utente_id: uid, dopo: { id: uid, nome, ruolo } }, A));
    return json(201, { id: uid, nome, ruolo });
  }

  if (risorsa === "utenti" && id && metodo === "POST") {
    const u = await c.db.prepare("SELECT * FROM utenti WHERE id = ?").bind(Number(id)).first();
    if (!u) throw new Rifiuto(404, "utente", "Utente inesistente.");
    if (azione === "codice") {
      const ore = Math.min(Math.max(Number(dati.ore) || ORE_CODICE, 1), 24 * 14);
      const grezzo = casuale(16);
      const codice = grezzo.match(/.{4}/g).join("-");
      const scade = new Date(c.adesso.getTime() + ore * 3600 * 1000).toISOString();
      const revoca = dati.revoca_dispositivi === true;   // "telefono perso": anche i telefoni attuali
      const esiti = await c.db.batch([
        // un solo codice valido per utente: quelli non ancora usati vengono annullati
        c.db.prepare("UPDATE codici SET usato_il = ?, dispositivo_id = 'ANNULLATO' WHERE utente_id = ? AND usato_il IS NULL")
          .bind(c.iso, u.id),
        c.db.prepare("UPDATE dispositivi SET revocato_il = ? WHERE utente_id = ? AND revocato_il IS NULL AND ?")
          .bind(c.iso, u.id, revoca ? 1 : 0),
        c.db.prepare("INSERT INTO codici (hash, utente_id, creato_il, scade_il) VALUES (?, ?, ?, ?)")
          .bind(await sha256Hex(grezzo), u.id, c.iso, scade),
      ]);
      const annullati = esiti[0].meta.changes, revocati = esiti[1].meta.changes;
      await registra(c, Object.assign({
        azione: "ADMIN_CODICE", esito: "OK", utente_id: u.id,
        dopo: { utente: u.nome, scade_il: scade, codici_annullati: annullati, dispositivi_revocati: revocati },
      }, A));
      return json(201, { utente: u.nome, codice, scade_il: scade, codici_annullati: annullati, dispositivi_revocati: revocati });
    }
    if (azione === "ruolo") {
      // admin = persona che amministra (la console si apre solo con email autorizzata in
      // Cloudflare Access + ADMIN_EMAILS); segnapunti = inserisce i risultati dall'app.
      // Entrambi possono usare l'app; il ruolo non cambia i permessi dell'app.
      const ruolo = dati.ruolo === "admin" ? "admin" : dati.ruolo === "segnapunti" ? "segnapunti" : null;
      if (!ruolo) throw new Rifiuto(400, "dati", "Ruolo non valido: segnapunti o admin.");
      await c.db.batch([
        c.db.prepare("UPDATE utenti SET ruolo = ? WHERE id = ?").bind(ruolo, u.id),
        rigaRegistro(c, Object.assign({
          azione: "ADMIN_RUOLO", esito: "OK", utente_id: u.id, prima: { ruolo: u.ruolo }, dopo: { ruolo }, dettaglio: u.nome,
        }, A)),
      ]);
      return json(200, { id: u.id, nome: u.nome, ruolo });
    }
    if (azione === "disattiva" || azione === "riattiva") {
      const attivo = azione === "riattiva" ? 1 : 0;
      await c.db.batch([
        c.db.prepare("UPDATE utenti SET attivo = ? WHERE id = ?").bind(attivo, u.id),
        rigaRegistro(c, Object.assign({
          azione: "ADMIN_" + azione.toUpperCase(), esito: "OK", utente_id: u.id, prima: { attivo: u.attivo }, dopo: { attivo }, dettaglio: u.nome,
        }, A)),
      ]);
      return json(200, { id: u.id, nome: u.nome, attivo });
    }
  }

  if (risorsa === "dispositivi" && id && azione === "revoca" && metodo === "POST") {
    const d = await c.db.prepare("SELECT * FROM dispositivi WHERE id = ?").bind(id).first();
    if (!d) throw new Rifiuto(404, "dispositivo", "Telefono inesistente.");
    if (!d.revocato_il) {
      await c.db.batch([
        c.db.prepare("UPDATE dispositivi SET revocato_il = ? WHERE id = ?").bind(c.iso, id),
        rigaRegistro(c, Object.assign({ azione: "ADMIN_REVOCA", esito: "OK", utente_id: d.utente_id, dispositivo_id: id, dettaglio: d.nome }, A)),
      ]);
    }
    return json(200, { id, revocato_il: d.revocato_il || c.iso });
  }

  if (risorsa === "registro" && metodo === "GET") {
    const q = c.url.searchParams;
    const dopo = Math.max(Number(q.get("dopo")) || 0, 0);
    const limite = Math.min(Math.max(Number(q.get("limite")) || 500, 1), 1000);
    const utente = q.get("utente") ? Number(q.get("utente")) : null;
    // ?ultime=1 (o ?utente=ID): le righe più recenti per prime; altrimenti in ordine da "dopo" (esportazione)
    const recenti = q.get("ultime") === "1" || utente !== null;
    const righe = (await c.db.prepare(
      `SELECT * FROM registro WHERE id > ?1 AND (?2 IS NULL OR utente_id = ?2)
       ORDER BY id ${recenti ? "DESC" : "ASC"} LIMIT ?3`
    ).bind(dopo, utente, limite).all()).results;
    await registra(c, Object.assign({
      azione: "ADMIN_REGISTRO", esito: "OK", dettaglio: `dopo=${dopo} utente=${utente ?? "-"} righe=${righe.length}`,
    }, A));
    return json(200, { righe });
  }

  if (risorsa === "importa" && metodo === "POST") {
    const lista = Array.isArray(dati.results) ? dati.results : null;
    if (!lista) throw new Rifiuto(400, "dati", "Manca l'elenco \"results\".");
    const ids = await partite(c);
    const attuali = new Map((await c.db.prepare("SELECT * FROM risultati").all()).results.map((r) => [r.id, r]));
    const istr = [], scartate = [];
    let importate = 0, invariate = 0;
    for (const r of lista) {
      const status = r.status === undefined || r.status === "" ? "FINE" : r.status;
      const dati1 = { hs: r.hs, as: r.as, status, v: 0 };
      const p = valida(dati1);
      if (!r.id || !ids.has(r.id) || p) { scartate.push({ id: r.id || null, motivo: p || "partita non in calendario" }); continue; }
      const a = attuali.get(r.id);
      if (a && a.gol_casa === r.hs && a.gol_ospiti === r.as && a.status === status) { invariate++; continue; }
      istr.push(c.db.prepare(
        `INSERT INTO risultati (id, gol_casa, gol_ospiti, status, v, aggiornato_il, richiesta) VALUES (?, ?, ?, ?, 1, ?, ?)
         ON CONFLICT(id) DO UPDATE SET gol_casa = excluded.gol_casa, gol_ospiti = excluded.gol_ospiti,
           status = excluded.status, v = risultati.v + 1, aggiornato_il = excluded.aggiornato_il,
           utente_id = NULL, dispositivo_id = NULL, richiesta = excluded.richiesta`
      ).bind(r.id, r.hs, r.as, status, c.iso, c.rid));
      istr.push(rigaRegistro(c, Object.assign({
        azione: "IMPORT", esito: "OK", partita: r.id, prima: a ? riga(a) : null, dopo: { hs: r.hs, as: r.as, status },
      }, A)));
      importate++;
    }
    istr.push(istantanea(c, String(dati.updated || oraRoma(c.adesso)), null));
    istr.push(rigaRegistro(c, Object.assign({
      azione: "IMPORT", esito: "OK", dettaglio: `importate=${importate} invariate=${invariate} scartate=${scartate.length}`,
    }, A)));
    for (let i = 0; i < istr.length; i += 50) await c.db.batch(istr.slice(i, i + 50));
    letturaMem = null;
    return json(200, { importate, invariate, scartate });
  }

  if (risorsa === "risultati" && id && metodo === "POST") {
    return correggiRisultato(c, decodeURIComponent(id), dati, A);
  }

  if (risorsa === "avvisi" && metodo === "GET") {
    const ore = Math.min(Math.max(Number(c.url.searchParams.get("ore")) || 24, 1), 24 * 30);
    const r = await avvisi(c, ore);
    await registra(c, Object.assign({ azione: "ADMIN_AVVISI", esito: "OK", dettaglio: `ore=${ore} avvisi=${r.avvisi.length}` }, A));
    return json(200, r);
  }

  throw new Rifiuto(404, "percorso", "Operazione di amministrazione sconosciuta.");
}

/** Correzione di un risultato da parte dell'amministratore (stesse regole dei telefoni). */
async function correggiRisultato(c, idPartita, dati, A) {
  const chi = Object.assign({ partita: idPartita }, A);
  const v = dati.v === undefined || dati.v === null ? null : dati.v;
  const problema = valida({ hs: dati.hs, as: dati.as, status: dati.status, v: v === null ? 0 : v });
  if (problema) {
    await registra(c, Object.assign({ azione: "ADMIN_RISULTATO", esito: "ERRORE", dettaglio: problema, dopo: dati }, chi));
    throw new Rifiuto(400, "dati", "Dati non validi: " + problema + ".");
  }
  if (!(await partite(c)).has(idPartita)) {
    await registra(c, Object.assign({ azione: "ADMIN_RISULTATO", esito: "ERRORE", dettaglio: "partita non in calendario" }, chi));
    throw new Rifiuto(404, "partita", "Partita non presente nel calendario.");
  }
  await c.db.prepare("INSERT OR IGNORE INTO risultati (id) VALUES (?)").bind(idPartita).run();
  const attuale = await c.db.prepare("SELECT * FROM risultati WHERE id = ?").bind(idPartita).first();
  const nuovo = { hs: dati.hs, as: dati.as, status: dati.status };
  const conflitto = async (corrente) => {
    await registra(c, Object.assign({ azione: "ADMIN_RISULTATO", esito: "CONFLITTO", prima: riga(corrente),
      dopo: Object.assign({ v_base: v }, nuovo) }, chi));
    return new Rifiuto(409, "conflitto", "La partita è stata modificata nel frattempo: ricarica e riprova.",
      { attuale: riga(corrente) });
  };
  if (v !== null && v !== attuale.v) throw await conflitto(attuale);
  if (attuale.gol_casa === nuovo.hs && attuale.gol_ospiti === nuovo.as && attuale.status === nuovo.status) {
    await registra(c, Object.assign({ azione: "ADMIN_RISULTATO", esito: "INVARIATO", prima: riga(attuale) }, chi));
    return json(200, riga(attuale));
  }
  const esito = await c.db.batch([
    c.db.prepare(
      `UPDATE risultati SET gol_casa = ?, gol_ospiti = ?, status = ?, v = v + 1, aggiornato_il = ?,
              utente_id = NULL, dispositivo_id = NULL, richiesta = ? WHERE id = ? AND v = ?`
    ).bind(nuovo.hs, nuovo.as, nuovo.status, c.iso, c.rid, idPartita, attuale.v),
    c.db.prepare(
      `INSERT INTO registro (quando, richiesta, utente_nome, azione, partita, prima, dopo, esito, ip, agente)
       SELECT ?, ?, ?, 'ADMIN_RISULTATO', ?, ?, json_object('hs', gol_casa, 'as', gol_ospiti, 'status', status, 'v', v),
              'OK', ?, ? FROM risultati WHERE id = ? AND richiesta = ?`
    ).bind(c.iso, c.rid, A.utente_nome, idPartita, JSON.stringify(riga(attuale)), c.ip || null, c.agente || null,
      idPartita, c.rid),
    istantanea(c, oraRoma(c.adesso), c.rid),
  ]);
  if (esito[0].meta.changes !== 1) {
    throw await conflitto(await c.db.prepare("SELECT * FROM risultati WHERE id = ?").bind(idPartita).first());
  }
  letturaMem = null;
  return json(200, { id: idPartita, hs: nuovo.hs, as: nuovo.as, status: nuovo.status, v: attuale.v + 1 });
}

/** Avvisi calcolati dal registro delle ultime "ore": rifiuti, conflitti, errori. */
export async function avvisi(c, ore) {
  const da = new Date(c.adesso.getTime() - ore * 3600 * 1000).toISOString();
  const tutti = (q, ...b) => c.db.prepare(q).bind(da, ...b).all().then((r) => r.results);
  const out = [];
  for (const r of await tutti(
    `SELECT r.dispositivo_id, MAX(r.utente_nome) AS utente, x.nome AS telefono, COUNT(*) AS n,
            GROUP_CONCAT(DISTINCT r.dettaglio) AS motivi, MAX(r.quando) AS ultimo
     FROM registro r LEFT JOIN dispositivi x ON x.id = r.dispositivo_id
     WHERE r.quando >= ? AND r.esito = 'NEGATO' AND r.dispositivo_id IS NOT NULL
     GROUP BY r.dispositivo_id HAVING n >= 3 ORDER BY n DESC`)) {
    out.push({ livello: "alto", quanti: r.n, ultimo: r.ultimo,
      testo: `Telefono ${r.telefono || r.dispositivo_id}${r.utente ? " (" + r.utente + ")" : ""}: ${r.n} richieste rifiutate (${r.motivi || "-"})` });
  }
  for (const r of await tutti(
    `SELECT ip, COUNT(*) AS n, GROUP_CONCAT(DISTINCT azione) AS azioni, MAX(quando) AS ultimo FROM registro
     WHERE quando >= ? AND esito = 'NEGATO' AND dispositivo_id IS NULL AND ip IS NOT NULL
     GROUP BY ip HAVING n >= 5 ORDER BY n DESC`)) {
    out.push({ livello: "alto", quanti: r.n, ultimo: r.ultimo,
      testo: `${r.n} tentativi rifiutati dall'indirizzo ${r.ip} (${r.azioni}): possibile tentativo di accesso` });
  }
  const conta = async (cond) => (await tutti(`SELECT COUNT(*) AS n, MAX(quando) AS ultimo FROM registro WHERE quando >= ? AND ${cond}`))[0];
  const adminNeg = await conta("azione IN ('ADMIN', 'ADMIN_ACCESSO') AND esito = 'NEGATO'");
  if (adminNeg.n) out.push({ livello: "alto", quanti: adminNeg.n, ultimo: adminNeg.ultimo,
    testo: `${adminNeg.n} accessi di amministrazione rifiutati` });
  const errori = await conta("azione = 'INTERNO'");
  if (errori.n) out.push({ livello: "medio", quanti: errori.n, ultimo: errori.ultimo,
    testo: `${errori.n} errori interni del servizio (dettagli nel registro)` });
  const conflitti = await conta("esito = 'CONFLITTO'");
  if (conflitti.n) out.push({ livello: "info", quanti: conflitti.n, ultimo: conflitti.ultimo,
    testo: `${conflitti.n} conflitti: due segnapunti hanno modificato la stessa partita` });
  const scartati = await conta("azione IN ('RISULTATO', 'ADMIN_RISULTATO') AND esito = 'ERRORE'");
  if (scartati.n) out.push({ livello: "info", quanti: scartati.n, ultimo: scartati.ultimo,
    testo: `${scartati.n} modifiche con dati non validi o partita inesistente` });
  return { da, ore, avvisi: out };
}

// ------------------------------------------------------------------ smistamento
async function gestisci(c) {
  const { request: req, url } = c;
  const p = url.pathname.replace(/\/+$/, "");
  const parti = p.split("/").filter(Boolean);   // ["v1", ...]

  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: {
      "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Max-Age": "86400",
    } });
  }
  if (parti[0] !== "v1") return errore(404, "percorso", "Percorso sconosciuto.");
  if (req.method === "GET" && p === "/v1/stato") return json(200, { ok: true, versione: VERSIONE });
  if (req.method === "GET" && p === "/v1/risultati") return leggiRisultati(c);

  // da qui in poi: operazioni con credenziali
  if (req.method === "POST" && p === "/v1/attiva") return attiva(c);
  if (req.method === "GET" && p === "/v1/io") return io(c);
  if (req.method === "GET" && p === "/v1/registro") return registroTelefono(c);
  if (req.method === "PUT" && parti[1] === "risultati" && parti.length === 3) {
    return modificaRisultato(c, decodeURIComponent(parti[2]));
  }
  if (parti[1] === "admin") {
    if (!(await adminAutorizzato(c))) {
      if (await troppiRifiuti(c)) return errore(429, "troppi", "Troppi tentativi non validi: riprova tra 15 minuti.");
      await registra(c, { azione: "ADMIN", esito: "NEGATO", dettaglio: req.method + " " + url.pathname });
      throw new Rifiuto(401, "admin", "Token amministratore non valido.");
    }
    return admin(c, parti.slice(2), "admin");
  }
  return errore(404, "percorso", "Percorso sconosciuto.");
}

export default {
  async fetch(request, env, ctx) {
    const c = contesto(request, env, ctx);
    try {
      return await gestisci(c);
    } catch (e) {
      if (e instanceof Rifiuto) return errore(e.stato, e.codice, e.message, e.extra);
      console.error("errore interno", c.rid, e && e.stack || e);
      try {
        await registra(c, { azione: "INTERNO", esito: "ERRORE", dettaglio: String(e && e.message || e).slice(0, 300) });
      } catch (e2) { /* database non raggiungibile */ }
      return errore(500, "interno", "Errore interno del servizio: riprova.");
    }
  },

  // ogni giorno: toglie l'indirizzo IP dalle righe del registro più vecchie di 90 giorni
  async scheduled(event, env, ctx) {
    const limite = new Date(Date.now() - IP_GIORNI * 86400 * 1000).toISOString();
    await env.DB.prepare("UPDATE registro SET ip = NULL WHERE ip IS NOT NULL AND quando < ?").bind(limite).run();
  },
};
