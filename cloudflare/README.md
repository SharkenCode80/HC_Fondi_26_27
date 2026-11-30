# Servizio risultati HC Fondi (Cloudflare)

Il sito, i `.ics` e `calendario.json` restano su GitHub Pages. Qui c'è solo il servizio dei
risultati: lettura pubblica, scrittura dall'app Android con telefoni attivati e impronta,
registro di tutte le operazioni. Protocollo: [PROTOCOLLO.md](PROTOCOLLO.md); architettura
con grafici: [../docs/ARCHITETTURA.md](../docs/ARCHITETTURA.md).

| File | Contenuto |
|---|---|
| `src/index.js` | il Worker del servizio (`hcf-risultati`, pubblico + app + admin con token) |
| `src/admin-worker.js` + `wrangler-admin.toml` | il pannello online (`hcf-admin`), dietro Cloudflare Access |
| `schema.sql` | tabelle D1 (utenti, codici, dispositivi, risultati, meta, registro + trigger) |
| `wrangler.toml` | configurazione (nome, database, calendario, operazione giornaliera) |
| `test/prova_locale.mjs` | prova completa contro il servizio in locale (telefono simulato) |
| `test/prova_access.mjs` | prova del login di Access e del pannello online (senza rete) |
| `../gestione_risultati.py` | amministrazione dal computer (terminale) |
| `../pannello_admin.py` + `../pannello/` | pannello di amministrazione locale (browser) |
| `../archivia_risultati.py` + `../.github/workflows/archivia-risultati.yml` | archivio orario in risultati.json e .ics |

## Prova in locale

```bash
cd cloudflare
python3 -c "import secrets;print('ADMIN_TOKEN='+secrets.token_urlsafe(32))" > .dev.vars   # una volta
npx wrangler@4.169.1 d1 execute hcf-risultati --local --file=schema.sql
npx wrangler@4.169.1 dev --local --port 8787 --test-scheduled     # in un altro terminale
node test/prova_locale.mjs                                          # 37 prove
node test/prova_access.mjs                                          # 19 prove (pannello online)
# sul servizio vero: HCF_API=https://hcf-risultati.hcfondi.workers.dev HCF_ADMIN_TOKEN=… node test/prova_locale.mjs
```
`.dev.vars` e `.wrangler/` sono esclusi da git. Ogni prova genera rifiuti voluti: dopo circa
tre esecuzioni di fila entro 15 minuti il limite anti-tentativi (429) blocca le attivazioni da
quell'IP, com'è giusto.

## Messa in linea (una volta)

1. Account gratuito su <https://dash.cloudflare.com/sign-up>.
2. `npx wrangler@4.169.1 login` (si apre il browser).
3. `npx wrangler@4.169.1 d1 create hcf-risultati` → copiare `database_id` in `wrangler.toml`.
4. `npx wrangler@4.169.1 d1 execute hcf-risultati --remote --file=schema.sql`
5. Token amministratore (segreto, mai nel repository):
   `python3 -c "import secrets;print(secrets.token_urlsafe(32))"` → `npx wrangler@4.169.1 secret put ADMIN_TOKEN`
   e lo stesso valore in `~/.config/hcf-risultati/config.json`
   (`{"api": "https://hcf-risultati.<account>.workers.dev", "admin_token": "…"}`, `chmod 600`).
6. `npx wrangler@4.169.1 deploy` → indirizzo `https://hcf-risultati.<account>.workers.dev`.
7. `python3 gestione_risultati.py importa` (carica l'attuale risultati.json).
8. Collegamenti:
   - sito: `SERVIZIO_PREDEFINITO` in `js/aggiornamento.js`, poi `python3 aggiorna_versione.py X.Y.Z`;
   - archivio: variabile `RISULTATI_API` del repository (Settings → Secrets and variables →
     Actions → Variables);
   - app: indirizzo del servizio (Impostazioni o `Config.DEFAULT_API`).
9. Utenti: `python3 pannello_admin.py` (oppure `gestione_risultati.py nuovo-utente "Nome"` →
   `codice ID`) → il codice si inserisce una volta nell'app (Impostazioni → Attiva questo telefono).
10. Quando l'app nuova è in uso: revocare il vecchio token GitHub dell'app
    (github.com → Settings → Developer settings → Personal access tokens).

## Pannello online (Worker `hcf-admin` + Cloudflare Access)

Pubblicazione: `npx wrangler@4.169.1 deploy -c wrangler-admin.toml` → <https://hcf-admin.hcfondi.workers.dev>.
Finché la configurazione non è completa il Worker **rifiuta tutto** (403 «non configurato»).

Configurazione (una volta):
1. **Zero Trust**: dal pannello Cloudflare, menu *Zero Trust* → scegliere il nome del team (es.
   `hcfondi` → `https://hcfondi.cloudflareaccess.com`) → piano **Free** (fino a 50 utenti;
   Cloudflare chiede comunque una carta, senza addebiti).
2. **Metodo di login**: *Settings → Authentication → Login methods*: «One-time PIN» (codice via
   email) è già attivo; facoltativo Google.
3. **Proteggere il Worker**: *Workers & Pages* → `hcf-admin` → *Settings → Domains & Routes* →
   accanto a `workers.dev` **Enable Cloudflare Access**. Poi *Manage Cloudflare Access*: nella
   policy, *Include → Emails* → le email degli amministratori.
4. **Dati per il Worker**: in *Zero Trust → Access → Applications* → l'applicazione di `hcf-admin`
   → copiare l'**Application Audience (AUD) Tag**. In `wrangler-admin.toml` impostare
   `ACCESS_TEAM_DOMAIN` (es. `https://hcfondi.cloudflareaccess.com`) e `ACCESS_AUD`.
5. **Email autorizzate** (segreto, non nel repository; le stesse della policy):
   `npx wrangler@4.169.1 secret put ADMIN_EMAILS -c wrangler-admin.toml` (separate da virgole).
6. `npx wrangler@4.169.1 deploy -c wrangler-admin.toml`, poi aprire il pannello: login di Access →
   pannello con la propria email in alto a destra.

Per aggiungere o togliere un amministratore: policy di Access **e** `ADMIN_EMAILS`.

## Limiti del piano gratuito (verificati il 30/11/2026)
Workers 100.000 richieste/giorno; D1 5 milioni di righe lette e 100.000 scritte al giorno
(oltre, le query falliscono fino a mezzanotte UTC). La lettura pubblica legge **una** riga
(`meta.istantanea`, ricostruita a ogni modifica) e ne tiene una copia in memoria per 3 secondi.

## Sicurezza e registro
- Nelle pagine e nel repository non ci sono segreti: la lettura è pubblica, la scrittura
  richiede la firma di un telefono attivato (chiave nel Keystore, usabile solo dopo l'impronta).
- I codici di attivazione sono monouso, scadono e sono salvati solo come SHA-256.
- Il registro si può solo allungare (trigger SQL); l'unica modifica ammessa è togliere l'IP
  dopo 90 giorni (operazione pianificata del Worker). Chi ha l'accesso all'account Cloudflare
  può comunque agire sul database: per questo `gestione_risultati.py esporta-registro` ne tiene
  una copia sul computer (`Documenti/registro-risultati.jsonl`, fuori da git).
