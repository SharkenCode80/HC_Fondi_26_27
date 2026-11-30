# Servizio risultati HC Fondi — protocollo (v1)

Cloudflare Worker + database D1. Il sito resta su GitHub Pages; qui stanno solo i risultati.

- **Lettura**: pubblica, senza credenziali (pagine web, app, GitHub Action).
- **Scrittura**: solo dai telefoni attivati (app Android), con richieste firmate da una chiave
  EC P-256 dell'Android Keystore utilizzabile solo dopo l'impronta.
- **Amministrazione**: `gestione_risultati.py` dal computer, con il token amministratore
  (segreto del Worker `ADMIN_TOKEN`).
- **Registro**: ogni operazione (riuscita o rifiutata) è una riga della tabella `registro`,
  che si può solo allungare (trigger SQL; unica eccezione: l'IP cancellato dopo 90 giorni).

Tutte le risposte sono JSON UTF-8. Errori: `{"errore": "<codice>", "messaggio": "<testo italiano>"}`.

## Lettura pubblica

`GET /v1/risultati` → 200
```json
{ "updated": "29/11/2026 00:10", "source": "servizio risultati",
  "results": [ { "id": "20261103-1800-u16f-hcf-pdo", "hs": 28, "as": 20, "status": "FINE", "v": 3 } ] }
```
Stesso formato di `risultati.json` più `v` (versione della riga, intero ≥ 0).
`Cache-Control: public, max-age=5`; CORS `Access-Control-Allow-Origin: *`; solo GET/OPTIONS.

`GET /v1/stato` → `{"ok": true, "versione": "1"}`

## Firma dei telefoni

Intestazioni:
- `X-HCF-Dispositivo`: id del telefono (`d_…`); nell'attivazione `-`.
- `X-HCF-Tempo`: millisecondi Unix del telefono.
- `X-HCF-Firma`: firma `SHA256withECDSA` (DER, Base64 standard) del testo

```
HCF-1\n<METODO>\n<PERCORSO>\n<DISPOSITIVO>\n<TEMPO>\n<SHA-256 esadecimale minuscolo del corpo>
```
`PERCORSO` senza dominio e senza query (es. `/v1/risultati/20261128-1200-u16f-gae-hcf`); corpo vuoto → SHA-256 di zero byte.

Telefono inesistente → 401 `sconosciuto` (l'app torna "non attivato"). Il server rifiuta anche se: firma non valida, `|ora server − TEMPO| > 5 minuti`, `TEMPO` ≤ ultimo `TEMPO`
accettato per quel telefono (niente richieste ripetute), telefono revocato, utente disattivato.
Attivazioni con codice sbagliato o accessi amministratore rifiutati: oltre 20 dallo stesso IP in 15 minuti → 429 (le richieste firmate dei telefoni e l'amministratore con token valido non sono limitati per IP).

## Attivazione di un telefono (una volta sola)

`POST /v1/attiva` firmata con la chiave nuova (dispositivo `-`), corpo:
```json
{ "codice": "ABCD-EFGH-JKMN-PQRS", "chiave": "<chiave pubblica X.509 SubjectPublicKeyInfo DER, Base64>",
  "nome_dispositivo": "Pixel 7" }
```
→ 201 `{"dispositivo": "d_…", "utente": "Mario Rossi", "ruolo": "segnapunti"}`.
Il codice è monouso, scade (48 ore di norma), maiuscole/minuscole e trattini indifferenti.
Errori: 400 `dati`, 401 `firma`, 403 `codice` (inesistente, usato, scaduto, utente disattivato).

## Chi sono

`GET /v1/io` firmata → `{"utente": "Mario Rossi", "ruolo": "segnapunti", "dispositivo": "d_…",
"nome_dispositivo": "Pixel 7", "attivato_il": "2026-11-30T10:00:00Z"}`.
403 `revocato` se telefono revocato o utente disattivato: l'app torna "non attivato".

## Ultime modifiche (per l'app)

`GET /v1/registro?limite=100` firmata (percorso firmato: `/v1/registro`, senza query; limite 1–200)
→ `{"righe": [{"id", "quando" (UTC ISO), "utente", "dispositivo" (nome del telefono o null),
"azione" ("RISULTATO" | "IMPORT"), "partita", "prima": {"hs","as","status","v"} | null,
"dopo": {"hs","as","status"[,"v"]}}]}`, dalla più recente. Solo modifiche riuscite: niente IP,
niente tentativi rifiutati. Per `IMPORT` l'utente è `admin`. Ogni lettura è registrata (`REGISTRO`),
quindi l'app legge solo su richiesta, non periodicamente.

## Modifica di un risultato

`PUT /v1/risultati/{id}` firmata, corpo `{"hs": 12, "as": 10, "status": "1T", "v": 7}`
- `id` deve essere una partita di `calendario.json` (letto dal sito).
- `hs`, `as`: interi 0–199. `status`: `DA_INIZIARE`, `PARZIALE`, `1T`, `INTERVALLO`, `2T`, `FINE`.
- `v`: versione su cui si basa la modifica (quella letta). Se nel frattempo è cambiata →
  409 `{"errore": "conflitto", "messaggio": …, "attuale": {"id", "hs", "as", "status", "v"}}`:
  l'app mostra il valore attuale e **non** reinvia la sua modifica (si rifà a mano).
→ 200 `{"id", "hs", "as", "status", "v"}` con la versione nuova. Valore identico → 200 senza
nuova versione (registrato come `INVARIATO`).

## Amministrazione (`Authorization: Bearer <ADMIN_TOKEN>`)

| Richiesta | Effetto |
|---|---|
| `GET /v1/admin/utenti` | utenti con i loro telefoni e i codici in attesa |
| `POST /v1/admin/utenti` `{"nome", "ruolo"?}` | nuovo utente |
| `POST /v1/admin/utenti/{id}/codice` `{"ore"?: 48, "revoca_dispositivi"?: false}` | nuovo codice di attivazione (mostrato una sola volta); i codici non ancora usati dell'utente vengono **annullati**; con `revoca_dispositivi: true` ("telefono perso") sono revocati anche tutti i suoi telefoni |
| `POST /v1/admin/utenti/{id}/disattiva` · `/riattiva` | utente escluso / riammesso |
| `POST /v1/admin/utenti/{id}/ruolo` `{"ruolo": "segnapunti" \| "admin"}` | cambia il ruolo (registrato come `ADMIN_RUOLO`) |
| `POST /v1/admin/dispositivi/{id}/revoca` | telefono escluso per sempre |
| `GET /v1/admin/registro?dopo=<id>&limite=<n>` | righe del registro in ordine (max 1000), per l'esportazione |
| `GET /v1/admin/registro?utente=<id>&limite=<n>` · `?ultime=1` | righe più recenti per prime, eventualmente di un solo utente |
| `POST /v1/admin/importa` `{"results": [...]}` | carica risultati (es. da `risultati.json`) |
| `POST /v1/admin/risultati/{id}` `{"hs", "as", "status", "v"?}` | correzione di un risultato (con `v`: 409 se nel frattempo è cambiato); registrata come `ADMIN_RISULTATO` |
| `GET /v1/admin/avvisi?ore=24` | avvisi calcolati dal registro: telefoni con ≥ 3 rifiuti, IP con ≥ 5 rifiuti senza telefono, accessi admin rifiutati, errori interni, conflitti, dati non validi |

Le stesse operazioni sono servite dal **pannello online** (Worker `hcf-admin`, `src/admin-worker.js`)
sotto `/api/v1/admin/...`, protetto da Cloudflare Access invece che dal token: l'attore nel
registro è l'email verificata.

## Registro (tabella `registro`)

`id`, `quando` (UTC ISO), `richiesta` (id univoco), `utente_id` (utente **interessato**), `utente_nome`
(chi ha **agito**: il segnapunti oppure `admin`), `dispositivo_id`,
`azione` (`ATTIVAZIONE`, `RISULTATO`, `IO`, `REGISTRO`, `ADMIN_…`, `IMPORT`), `partita`, `prima`, `dopo`
(JSON), `esito` (`OK`, `INVARIATO`, `CONFLITTO`, `NEGATO`, `ERRORE`), `dettaglio`, `ip`, `agente`.
La modifica di un risultato e la sua riga di registro sono scritte nella stessa transazione.
