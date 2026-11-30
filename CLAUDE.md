# CLAUDE.md — HC Fondi Campionati 26-27

Sito statico (GitHub Pages da `main`) con il calendario delle squadre HC Fondi, stagione
2026/2027: <https://sharkencode80.github.io/HC_Fondi_26_27/>. Documentazione completa
nel `README.md`; appunti di lavoro locali in `STATO_LAVORI.md` (non nel repository).
Testi, commenti e messaggi di commit in **italiano**.

## Struttura in breve
- `index.html` (tabellone) e `mobile.html` (agenda): `js/vista.js` sceglie in base allo
  schermo. Pulsante **📅 Sincronizza** + guida **?** (`js/sincronizza-aiuto.js`) →
  `sincronizza.html`. `index-old.html`/`mobile-old.html`: versioni precedenti (`noindex`).
  `calendario-google.html`: nascosta (link commentati).
- Dati: `calendario.json` (dall'Excel in `Documenti/` con `converti_excel.py`, che ignora
  i `*_backup*`; ogni partita ha un `id` = data+ora+categoria+sigle, tabella `sigle`) e `risultati.json` (solo `id`, gol, `status`;
  già una riga `DA_INIZIARE` per ogni partita, l'utente cambia solo gol e stato).
- JS comuni alle due pagine: `js/dettagli.js` (pannello dettagli, `Dettagli.punteggio` con i
  gol HC Fondi in rosso) e `js/aggiornamento.js` (risultati aggiornati senza ricaricare:
  ogni minuto durante le partite, 10 minuti altrimenti, subito al ritorno sulla pagina).
- `genera_ics.py` → `calendario*.ics` + `calendari.json` (UID da `eventi_comuni.py`).
- `sincronizza_google.py`: sincronizzazione con un calendario Google proprio (oggi non
  usata: i calendari Google pubblici sono "Da URL", ID in `js/calendari-google.js`).
- `verifica_figh.py`: confronto con il sito FIGH (Area 7, U14 F e U14 M girone Lazio comprese) e
  caricamento dei risultati. U14 F (`u14`) e U14 M (`u14m`) a concentramento: ordine squadre = FIGH,
  `gir` = solo il luogo. Nell'Excel più gare nella stessa cella, separate da una riga vuota.
- Servizio risultati (in preparazione, non ancora in linea): `cloudflare/` (Worker + D1,
  `PROTOCOLLO.md`, `README.md`). Lettura pubblica, scrittura solo dall'app Android
  (repo privato `HC_Fondi_risultati-app-android`, telefoni attivati con codice + impronta),
  registro di ogni operazione. Pagine: `SERVIZIO` in `js/aggiornamento.js` (vuoto =
  risultati.json). Archivio orario: `archivia_risultati.py` + `.github/workflows/archivia-risultati.yml`.
  In linea: https://hcf-risultati.hcfondi.workers.dev (pagine di prova `prova*.html` da
  `genera_prova.py`). Amministrazione: pannello online https://hcf-admin.hcfondi.workers.dev
  (Worker `src/admin-worker.js` + `wrangler-admin.toml`, dietro Cloudflare Access, stessa pagina
  `pannello/`), riserva locale `pannello_admin.py`, terminale `gestione_risultati.py`. Documentazione tecnica con grafici Mermaid: `docs/ARCHITETTURA.md`
  (aggiornarla insieme al codice).
- Stile: `css/base.css` + un tema `css/tema-*.css` (attivo: `tema-rossoblu`), `css/mobile.css`,
  `css/sincronizza.css`. Nessuno stile dentro le pagine HTML.

## Comandi
```bash
python3 converti_excel.py          # Documenti/*.xlsx -> calendario.json (+ genera_ics.py; serve openpyxl)
python3 genera_ics.py              # dopo OGNI modifica a calendario.json o risultati.json
python3 verifica_figh.py           # menu: scarica / confronta online / offline / carica risultati
python3 aggiorna_id.py             # id mancanti, righe DA_INIZIARE nuove in risultati.json
python3 aggiorna_versione.py X.Y.Z # dopo modifiche a css/ o js/: "?v=" nelle pagine e nei temi
python3 -m unittest test_sincronizza test_verifica_figh test_id test_pagine
python3 -m http.server 8000        # prova in locale (http://localhost:8000)
python3 pannello_admin.py          # pannello di amministrazione (browser, solo 127.0.0.1)
python3 gestione_risultati.py ...  # servizio risultati: utenti, codici, revoche, registro, importa
python3 archivia_risultati.py      # servizio -> risultati.json + .ics (RISULTATI_API)
(cd cloudflare && node test/prova_locale.mjs)   # con "wrangler dev --local" avviato
(cd cloudflare && node test/prova_access.mjs)   # pannello online, senza rete
```
Solo libreria standard di Python (3.9), tranne `sincronizza_google.py` (`requirements.txt`) e
`converti_excel.py` (`openpyxl`, oggi non installato nel Python di sistema).

## Regole
- **Mai committare**: le email degli amministratori (`ADMIN_EMAILS` è un segreto del Worker),
  `cloudflare/.dev.vars`, `cloudflare/.wrangler/`, il token amministratore
  (`~/.config/hcf-risultati/config.json`), la cartella `Documenti/` (Excel, backup, PDF FIGH, registro), `STATO_LAVORI.md`,
  `TestCalendario1.jpeg`, `mockup/`, i file `*-FIGH.json`, chiavi/token Google. Non stampare mai segreti.
- Mai pubblicare iframe personalizzati o ID di calendari Google privati: solo gli ID
  `…@import.calendar.google.com` pubblici già in `js/calendari-google.js`.
- Commit, tag e push solo quando l'utente lo chiede. Tag annotati `vX.Y.Z`; per spostare
  un tag: `git tag -d` + `git push origin --delete` + nuovo tag + push, poi verificare con
  `git ls-remote --tags origin`. L'utente modifica a volte file direttamente su GitHub:
  fare `git pull --rebase` prima di lavorare.
- Non modificare `calendario.json`/`risultati.json` senza richiesta esplicita: le
  differenze con la FIGH vanno segnalate, non corrette d'ufficio.
- Pagine: niente parole come "abbonati"/"iscriviti" (sembrano a pagamento): si usa
  "Sincronizza". Verificare le modifiche grafiche anche a 360/390/430 px (versione cellulare).
- Dopo modifiche a `calendario.json`/`risultati.json`: rigenerare i `.ics` e pubblicarli insieme.
- Dopo modifiche a file in `css/` o `js/`: `python3 aggiorna_versione.py X.Y.Z` (stesso numero del
  tag) prima del commit, altrimenti i browser possono usare per 10 minuti il file vecchio con la
  pagina nuova. I JSON non c'entrano (sono letti senza cache).
