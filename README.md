# HC Fondi Campionati 26-27

Tabellone web della stagione 2026/2027 dell'**HC Fondi**: Serie B, U18 F, U16 F, U16 M,
U14 F, U14 M, gare interne ed eventi (Selezione Talenti, finali), dal 03/11/2026 al 30/06/2027.

Indirizzo: **<https://sharkencode80.github.io/HC_Fondi_26_27/>**

Il sito ha due versioni e sceglie da solo quella adatta al dispositivo:

| Pagina | Per | Indirizzo |
|---|---|---|
| `index.html` | computer e tablet: tabellone giornate × orari | `…/HC_Fondi_26_27/` |
| `mobile.html` | cellulare: agenda per giornata + dettagli al tocco | `…/HC_Fondi_26_27/mobile.html` |

---

## Indice

1. [Pubblicare su GitHub Pages](#1-pubblicare-su-github-pages)
2. [Aggiornare il sito](#2-aggiornare-il-sito)
3. [Guida per l'utente](#3-guida-per-lutente)
4. [Funzionamento tecnico](#4-funzionamento-tecnico)
5. [Architettura dei risultati in tempo reale](docs/ARCHITETTURA.md) (documento tecnico con grafici)

---

## 1. Pubblicare su GitHub Pages

GitHub Pages pubblica gratis i file di un repository come sito web. Il sito non ha bisogno
di un server: bastano le due pagine HTML, le cartelle `css/` e `js/` e i file JSON.
Con il piano gratuito il limite è **un sito per repository**, non una pagina: un sito
può contenere tutte le pagine che servono.

### File da pubblicare

| File | Necessario | Note |
|---|:-:|---|
| `index.html` | ✅ | versione completa (tabellone) |
| `mobile.html` | ✅ | versione cellulare |
| `css/` (tutta la cartella) | ✅ | stile, temi e layout mobile |
| `js/` (tutta la cartella) | ✅ | scelta automatica della versione, guida "?", calendari Google |
| `sincronizza.html`, `calendario*.ics`, `calendari.json` | ✅ | pagina **Sincronizza il calendario** e i calendari |
| `calendario.json` | ✅ | il calendario |
| `risultati.json` | ✅ | i punteggi (anche vuoto) |
| `README.md`, `.gitignore` | consigliato | queste istruzioni e l'elenco dei file da escludere |
| `converti_excel.py` | consigliato | serve per rigenerare il calendario |
| `Documenti/` (Excel, backup, PDF FIGH) | ❌ | esclusa da `.gitignore`: l'Excel e i PDF FIGH contengono dati personali (recapiti, telefoni) |
| `~$Calendario_…xlsx`, `.DS_Store` | ❌ | file temporanei, già esclusi da `.gitignore` |

> GitHub Pages è gratuito solo con i repository **pubblici**: tutti i file caricati
> diventano visibili a chiunque.

### Metodo A — dal sito github.com (senza terminale)

1. Vai su <https://github.com/new>.
   - **Repository name:** `HC_Fondi_26_27`
   - **Public**
   - non aggiungere README, `.gitignore` o licenza (ci sono già nella cartella)
   - **Create repository**
2. Nella pagina del repository vuoto clicca **uploading an existing file**.
3. Trascina nella pagina **`index.html`, `calendario.json`, `risultati.json`, `README.md`,
   `converti_excel.py` e la cartella `css`**. Trascina la cartella intera, così GitHub
   mantiene il percorso `css/…`.
   I file che iniziano con il punto (`.gitignore`) sono nascosti nel Finder: si
   vedono con `Cmd + Shift + .`.
4. In fondo scrivi un messaggio (es. "Prima pubblicazione") e clicca **Commit changes**.
5. Vai in **Settings → Pages**:
   - **Source:** *Deploy from a branch*
   - **Branch:** `main`, cartella `/ (root)` → **Save**
6. Dopo 1-2 minuti il sito è online su
   `https://sharkencode80.github.io/HC_Fondi_26_27/`. L'indirizzo compare anche in cima
   alla pagina *Settings → Pages*.

### Metodo B — dal terminale (git + GitHub CLI)

Da eseguire nella cartella del progetto. L'account GitHub deve essere già collegato
(`gh auth login`).

```bash
cd ~/IdeaProjects/HC_Fondi_26_27

git init -b main
git add index.html mobile.html css js calendario.json risultati.json converti_excel.py README.md .gitignore
git commit -m "Prima pubblicazione HC Fondi Campionati 26-27"

# crea il repository pubblico su GitHub e carica i file
gh repo create HC_Fondi_26_27 --public --source=. --push

# attiva GitHub Pages sul branch main (cartella principale)
gh api -X POST repos/SharkenCode80/HC_Fondi_26_27/pages \
  -f "source[branch]=main" -f "source[path]=/"
```

Controllo dello stato della pubblicazione:

```bash
gh api repos/SharkenCode80/HC_Fondi_26_27/pages --jq '.status, .html_url'
```

Lo stato passa da `building` a `built` in un paio di minuti.

### Se qualcosa non va

| Problema | Causa probabile | Soluzione |
|---|---|---|
| Errore 404 | Pages non ancora attivo o ancora in costruzione | controlla *Settings → Pages*, attendi 2 minuti |
| Pagina senza grafica | manca la cartella `css/` o i file sono finiti fuori dalla cartella | nel repository deve esistere `css/tema-….css` |
| "Impossibile caricare calendario.json" | file mancante o nome diverso | `calendario.json` deve stare accanto a `index.html` |
| Modifiche non visibili | cache del browser | ricarica forzata (`Cmd + Shift + R`) o attendi 1-2 minuti |

---

## 2. Aggiornare il sito

```mermaid
flowchart LR
    X["Excel<br/>Documenti/Calendario_HC_Fondi_….xlsx"] -->|python3 converti_excel.py| J["calendario.json"]
    F["sito FIGH"] -.->|python3 verifica_figh.py| R
    R["risultati.json<br/>(punteggi)"] --> G
    J --> G["Upload su GitHub<br/>(web o git push)"]
    C["css/tema-….css"] --> G
    G -->|1-2 minuti| S["Sito GitHub Pages"]
```

### Calendario (dall'Excel)

1. Modifica e **salva** l'Excel, che sta nella cartella **`Documenti/`** del progetto (non va nel
   repository). Prima di modifiche grosse conviene farne una copia con `_backup` nel nome:
   i backup sono ignorati dallo script.
2. Rigenera il JSON:
   ```bash
   cd ~/IdeaProjects/HC_Fondi_26_27
   pip3 install openpyxl          # solo la prima volta
   python3 converti_excel.py      # usa l'ultimo .xlsx di Documenti/ (per nome), esclusi i *_backup*
   # oppure: python3 converti_excel.py "Documenti/nome file.xlsx"
   ```
   Lo script stampa quante voci ha letto e segnala con `[attenzione]` i giorni della
   settimana sbagliati e le celle con categoria non riconosciuta.
3. Pubblica il nuovo `calendario.json`:
   - **web:** nel repository *Add file → Upload files*, trascina `calendario.json` → *Commit*;
   - **terminale:**
     ```bash
     git add calendario.json && git commit -m "Aggiorna calendario" && git push
     ```

### Risultati

Aggiungi i punteggi in `risultati.json`. Ogni voce indica solo l'**id** della partita
(campo `id` in `calendario.json`), i gol e lo stato: i dati della partita stanno solo
in `calendario.json`.

```json
{
  "updated": "19/11/2026 20:00",
  "source": "inserimento manuale",
  "results": [
    { "id": "20261103-1800-u16f-hcf-pdo", "hs": 28, "as": 20, "status": "FINE" },
    { "id": "20261120-1530-u16f-fla-hcf", "hs": 0, "as": 0, "status": "DA_INIZIARE" }
  ]
}
```

- **`id`**: data con anno (`AAAAMMGG`), ora (`HHMM`), categoria e sigle delle squadre
  (casa, poi ospite), es. `20261120-1530-u16f-fla-hcf` = 20/11/2026 ore 15.30, U16 F,
  Flavioni – HC Fondi. Si copia da `calendario.json`.
- **`hs` / `as`**: gol della squadra di casa e di quella ospite, nello stesso ordine
  della partita in `calendario.json`.

**`risultati.json` contiene già una riga per ogni partita** (gli eventi senza avversario,
come Selezione, Misano U14 e finali, no), in ordine di data, con `0`-`0` e stato
`DA_INIZIARE`. Per inserire un risultato si cerca la riga con la data della partita e si
cambiano solo gol e stato, ad esempio:

```json
{ "id": "20261128-1200-u16f-gae-hcf", "hs": 12, "as": 15, "status": "1T" },
```

#### Inserire un risultato dal sito github.com (anche dal telefono)

1. Apri <https://github.com/SharkenCode80/HC_Fondi_26_27/blob/main/risultati.json> e
   tocca la **matita** (*Edit this file*).
2. Cerca la riga con la data della partita (l'id comincia con `AAAAMMGG-HHMM`, es.
   `20261128-1200-…` = 28/11 ore 12.00) e cambia **solo** `hs`, `as` e `status`
   (`1T`, `INTERVALLO`, `2T`, `PARZIALE` durante la partita, `FINE` alla fine).
   Le virgole a fine riga e le virgolette vanno lasciate come sono.
3. **Commit changes**. Dopo circa 1-2 minuti il risultato compare sul sito, anche a chi ha
   già la pagina aperta (si aggiorna da sola).
4. I calendari sincronizzati (`.ics`) non si aggiornano da soli con le modifiche fatte sul
   web: quando conviene (di solito a fine partita o a fine giornata) dal computer
   `git pull`, `python3 genera_ics.py`, commit e push dei `.ics`.

Le righe nuove le aggiungono da sole `converti_excel.py` e `aggiorna_id.py`, quando nel
calendario compaiono partite nuove (e tolgono le righe `DA_INIZIARE` di partite che non
esistono più).

Le sigle sono nella tabella `"sigle"` di `calendario.json` (nome squadra → sigla; maiuscole
e spazi nel nome non contano). Sono quelle FIGH (`acronimo`), corrette dove la FIGH ne usa una
generica o la stessa per più squadre (es. Flavioni `FLA`, Benevento `BEN`, Cassino Gaeta
Blu/Nero `GAEB`/`GAEN`, HC Fondi U18F/U16F nelle gare interne `HCF18`/`HCF16`). Una squadra
senza sigla entra nell'id con il nome intero e gli script la segnalano.

L'id viene scritto una volta sola e poi **non cambia più**, anche se si modifica la partita:
se una partita viene spostata, l'id resta quello vecchio (il risultato si aggancia lo stesso).
`converti_excel.py` riassegna gli id dall'Excel: una partita spostata nell'Excel prende un id
nuovo e lo script segnala i risultati con un id che non esiste più.

Per una partita aggiunta a mano in `calendario.json` basta lasciarla senza `id`:

```bash
python3 aggiorna_id.py       # id mancanti, righe DA_INIZIARE nuove, conversione del formato precedente
python3 genera_ics.py
```

Le voci nel formato precedente (`date`, `cat`, `home`, `away` al posto di `id`, come nel
Festival della Pallamano) vengono ancora lette da pagine e script; `aggiorna_id.py` le
converte nel formato con `id`.

`status` indica a che punto è la partita:

| `status` | Sul sito | Vinta / Persa / Pareggio |
|---|---|---|
| `FINE` (o assente) | risultato finale | sì |
| `PARZIALE` | Parziale | no |
| `1T` (anche `I Tempo`) | I Tempo | no |
| `INTERVALLO` | Intervallo | no |
| `2T` (anche `II Tempo`) | II Tempo | no |
| `DA_INIZIARE` (anche `Da iniziare`) | nessun risultato | no |

L'esito (e il vincitore in grassetto nel tabellone) si calcola solo sul risultato finale;
con gli stati parziali si vede il punteggio con l'indicazione dello stato; con
`DA_INIZIARE` la partita appare come se non avesse risultato (utile per preparare la riga
in anticipo). Maiuscole e spazi
non contano. Nei calendari `.ics` la descrizione riporta, ad esempio, "(parziale, I Tempo)".

I risultati già pubblicati sul sito FIGH si possono caricare in automatico con
`python3 verifica_figh.py` → **4 · Carica risultati** (vedi sotto).

### Servizio risultati (Cloudflare) — in prova

I risultati in tempo reale passano da un servizio Cloudflare
(<https://hcf-risultati.hcfondi.workers.dev/v1/risultati>): l'app dei segnapunti li scrive, le
pagine li leggono, una GitHub Action li archivia in `risultati.json`. Dettagli tecnici, grafici e
sicurezza in **[docs/ARCHITETTURA.md](docs/ARCHITETTURA.md)**; formato delle richieste in
[cloudflare/PROTOCOLLO.md](cloudflare/PROTOCOLLO.md); messa in linea in
[cloudflare/README.md](cloudflare/README.md).

```mermaid
flowchart LR
    APP["📱 App segnapunti<br/>(codice + impronta)"] -- "scrive (firmato)" --> CF["☁️ Cloudflare<br/>Worker + D1 + registro"]
    CF -- "legge (pubblico)" --> PAG["🌐 Pagine su GitHub Pages"]
    CF -- "ogni ora, a partita finita" --> ARC["📁 risultati.json + .ics"]
    ARC --> PAG
    ADM["🔐 Pannello online<br/>(Cloudflare Access)"] -- "amministra" --> CF
```

- **Lettura** pubblica, senza credenziali: le pagine non contengono segreti.
- **Scrittura** solo dall'app Android (repository privato `HC_Fondi_risultati-app-android`):
  ogni telefono si attiva una volta con un **codice personale monouso**, poi firma le richieste
  con una chiave che si sblocca con l'**impronta**.
- **Registro** di ogni operazione (chi, quando, da quale telefono, valore prima e dopo), anche
  di quelle rifiutate: non si può modificare né cancellare. Nell'app, scheda **Registro**
  (ultime modifiche); completo nel pannello.
- **Pagina di prova**: `prova.html` / `prova-mobile.html` (fascia gialla, noindex), generate con
  `python3 genera_prova.py [indirizzo]`: rigenerarle dopo ogni modifica a index.html e
  mobile.html. Le pagine ufficiali leggono ancora `risultati.json`; per passarle al servizio
  basta `SERVIZIO_PREDEFINITO` in `js/aggiornamento.js`.
- **Archivio**: la GitHub Action *Archivia risultati* (ogni ora) copia i risultati in
  `risultati.json` e rigenera i `.ics`, solo a partite finite. Si attiva impostando la
  variabile `RISULTATI_API` del repository: **non durante le prove**, altrimenti i risultati
  di prova finirebbero in `risultati.json`.

#### Pannello di amministrazione

**Online**: <https://hcf-admin.hcfondi.workers.dev> — da qualunque browser, anche dal telefono.
Prima di vedere la pagina si passa dal login di **Cloudflare Access** (email → codice usa e getta,
oppure Google); entrano solo le email autorizzate. Configurazione: [cloudflare/README.md](cloudflare/README.md).

**Riserva sul computer** (stessa pagina, con il token amministratore):

```bash
python3 pannello_admin.py        # si apre nel browser (solo su questo computer)
```

| Cosa vuoi fare | Nel pannello |
|---|---|
| Nuovo segnapunti | scrivi nome e cognome, ruolo **Segnapunti** → **＋ Nuovo utente**, poi **Nuovo codice** sulla sua scheda e comunica il codice (si vede una volta sola). Il segnapunti usa solo l'app: nessun login Cloudflare |
| Nuovo amministratore | come sopra con ruolo **Admin** (per l'app); per la console aggiungi la sua email nella policy di Cloudflare Access e in `ADMIN_EMAILS` |
| Cambiare ruolo | **Rendi admin** / **Rendi segnapunti** sulla scheda |
| Vedere cosa ha fatto | **Azioni** sulla scheda: registro di quell'utente, dalla più recente |
| Telefono perso o rubato | **Telefono perso**: revoca tutti i suoi telefoni, annulla i codici non usati e crea un codice nuovo |
| Escludere un solo telefono | **Revoca** accanto al telefono |
| Sospendere una persona | **Disattiva** (poi **Riattiva**) |
| Sistemare un punteggio sbagliato | **Correggi un risultato**: scegli la partita, gol e stato → *Salva correzione* (registrata con il tuo nome) |
| Controllare che vada tutto bene | **Avvisi**: telefoni con richieste rifiutate, tentativi di accesso, conflitti, errori |
| Vedere o salvare il registro | **Registro** in fondo (chiuso, toccalo per aprirlo) → **⬇ Scarica tutto (CSV)** (si apre con Excel) |

Il pannello online non usa il token: riconosce l'amministratore dal login di Cloudflare Access
e nel registro scrive la sua email. Il token amministratore (solo per il pannello locale e gli
script) sta in `~/.config/hcf-risultati/config.json` (permessi 600) e non arriva mai al browser. Le stesse operazioni si fanno da terminale con
`python3 gestione_risultati.py utenti | nuovo-utente | codice [--ore N] | disattiva | riattiva |
revoca | registro | esporta-registro | importa | risultati`.

### Controllo con il sito FIGH (`verifica_figh.py`)

Confronta `calendario.json` e `risultati.json` con le partite pubblicate dalla FIGH
(campionati territoriali, [Area 7](https://www.federhandball.it/campionati-territoriali/area-7/))
e, solo se lo confermi, carica i risultati in `risultati.json`. Nessuna libreria esterna.

```bash
python3 verifica_figh.py              # menu
python3 verifica_figh.py online       # oppure direttamente: scarica | online | offline | carica
```

| Opzione | Cosa fa | Modifica file? |
|---|---|---|
| **1 · Scarica dati da FIGH** | salva `calendario-FIGH.json` (partite di HC Fondi) e `risultati-FIGH.json` (partite giocate) | solo questi due (esclusi da git) |
| **2 · Confronta online** | confronta con il sito e mostra le differenze | no |
| **3 · Confronta offline** | come la 2, ma con i file scaricati dall'opzione 1 | no |
| **4 · Carica risultati** | dal sito o da `risultati-FIGH.json`: elenca risultati nuovi (`+`), diversi (`~`) e non caricabili (`!`), poi chiede conferma | `risultati.json`, solo rispondendo **s** |

Cosa controlla, per ogni partita di HC Fondi: che ci sia da entrambe le parti, categoria
(Serie B / U18 F / U16 F / U16 M / U14 F / U14 M / gara interna), ora, squadra di casa, avversario,
impianto e risultato (indicando se sul sito è già ufficiale). Selezione Talenti e finali non
sono sul sito FIGH Area 7 e non vengono controllati.

**U14 F e U14 M (concentramenti):** le squadre del girone (tre per la U14 F, quattro per la
U14 M, girone Lazio) giocano nello stesso impianto e la FIGH può mettere HC Fondi in casa anche
in una gara giocata a Gaeta, Salerno, Pontinia o Roma. In `calendario.json` le squadre
sono nell'ordine della FIGH; `gir` (Casa/Trasferta) dice solo dove si gioca. Per questo
`verifica_figh.py` confronta la squadra di casa (`home`), non `gir`, e il punteggio segue
lo stesso ordine. Per `online`/`offline` il codice di uscita è
0 se tutto coincide, 1 se ci sono differenze, 2 se i dati FIGH non si possono leggere.

Dopo aver caricato i risultati: **rilancia `python3 genera_ics.py`** e pubblica
`risultati.json` e i `.ics`.

Dove sono i dati sul sito: ogni pagina di girone (Serie B, Under 16 M, Under 18-16 F)
contiene tutte le partite in un blocco JSON `const calendario = {...}`; il punteggio è
in `team1-setwin`/`team2-setwin`. HC Fondi si riconosce dal codice società FIGH **`0031`**
(i nomi cambiano: "BANCAPOPOLARE DI FONDI", "HC BANCAPOPOLARE DI FONDI U16F"…). Se la FIGH
cambia gli indirizzi dei gironi (es. nuova stagione), vanno aggiornati in `GIRONI`.
Test: `python3 -m unittest test_verifica_figh test_id` (pagine FIGH finte, nessun accesso alla rete).
Tutti i test del progetto: `python3 -m unittest test_sincronizza test_verifica_figh test_id test_pagine`.

### Calendari da sincronizzare (.ics)

`genera_ics.py` crea, da `calendario.json` e `risultati.json`, i calendari a cui ci si
può abbonare dal telefono (si aggiornano da soli quando cambia il file sul sito):

| File | Contenuto |
|---|---|
| `calendario.ics` | tutte le partite ed eventi |
| `calendario-<categoria>.ics` | una categoria (`serieb`, `u18f`, `u16f`, `u16m`, `u14`, `sel`); le gare interne sono sia in U18 F sia in U16 F |
| `calendari.json` | elenco dei calendari, letto da `sincronizza.html` |

```bash
python3 genera_ics.py      # nessuna libreria esterna
```

`converti_excel.py` lo lancia già da solo alla fine. **Se modifichi `calendario.json` o
`risultati.json` a mano (anche da GitHub), rilancia `genera_ics.py` e pubblica anche i
`.ics`**, altrimenti i calendari di chi li sincronizza restano indietro.

`index.html` e `mobile.html` hanno il pulsante **📅 Sincronizza** (e il **?** azzurro con
una piccola guida, testo in `js/sincronizza-aiuto.js`), che porta a `sincronizza.html`.
Le versioni precedenti, senza il pulsante, restano come `index-old.html` e
`mobile-old.html` (raggiungibili solo con link diretto, con `noindex`).

### Calendario Google condiviso

Per ogni calendario di `calendari.json` (tutte + una per categoria) c'è un calendario
Google pubblico, aggiunto su Google *Da URL* con l'indirizzo del sito
(`https://sharkencode80.github.io/HC_Fondi_26_27/calendario-<chiave>.ics`; **non**
quello `github.com/…/blob/…`, che è una pagina HTML e dà un calendario vuoto).
Gli ID sono in `js/calendari-google.js` (vuoto = nessun calendario Google).

- `calendario-google.html` (**per ora nascosta**: i link in `index.html`
  e `mobile.html` sono commentati): mostra il calendario scelto e il pulsante **Aggiungi a
  Google Calendar**; `calendario-google.html?cal=serieb` apre direttamente la Serie B.
- `sincronizza.html`, scegliendo Google: **Aggiungi** accanto a ogni calendario
  (`calendar.google.com/calendar/render?cid=<ID>`): con un ID di calendario Google
  funziona anche dall'app Android.

Ci sono due modi di tenere aggiornato quel calendario:

| | Calendario aggiunto "Da URL" (attuale) | Calendario proprio + `sincronizza_google.py` |
|---|---|---|
| ID | `…@import.calendar.google.com` | `…@group.calendar.google.com` |
| Aggiornamento | da solo, da `calendario.ics`, ma Google può impiegare **fino a 24 ore** | **subito**, quando lanci lo script |
| Cosa fare | niente | lanciare lo script dopo ogni modifica |

Un calendario aggiunto "Da URL" è in **sola lettura**: lo script non può scriverci.
Per usare lo script serve un calendario creato con *Altri calendari → + → Crea nuovo
calendario*.

#### Sincronizzare con lo script

```bash
python3 -m pip install -r requirements.txt     # solo la prima volta
python3 sincronizza_google.py --dry-run        # riepilogo, nessuna modifica
python3 sincronizza_google.py                  # riepilogo + conferma + applica
python3 sincronizza_google.py --yes            # senza conferma
python3 sincronizza_google.py --reconfigure    # rifà le domande iniziali
python3 -m unittest test_sincronizza -v        # test (non servono le librerie Google)
```

Lo script legge `calendario.json` e `risultati.json` (non i `.ics`, quindi non serve
rigenerarli prima) e confronta gli eventi per UID (gli stessi di `calendario.ics`):
crea i nuovi, aggiorna quelli cambiati, elimina quelli tolti dal JSON. Tocca **solo**
gli eventi che ha creato lui (marcatore `source=calendario-sync` nelle proprietà
private dell'evento): quelli aggiunti a mano nel calendario restano come sono. Un evento
cancellato a mano su Google viene ripristinato al lancio successivo. `genera_ics.py`
non lancia lo script: alla fine stampa solo il comando da usare.

#### Configurazione iniziale (una volta)

1. **Progetto Google Cloud**: <https://console.cloud.google.com/> → selettore dei
   progetti in alto → **Nuovo progetto** (es. "HC Fondi calendario") → **Crea**.
2. **Calendar API**: nel progetto, *API e servizi → Libreria* → cerca
   **Google Calendar API** → **Abilita**.
3. Scegli **uno** dei due metodi di accesso:
   - **Account di servizio** (consigliato: nessun browser, non scade):
     *IAM e amministrazione → Account di servizio → Crea account di servizio* (nome a
     piacere, nessun ruolo) → apri l'account → scheda **Chiavi → Aggiungi chiave →
     Crea nuova chiave → JSON**. Si scarica un file: spostalo in
     `~/.config/calendario-sync/` (**mai** nella cartella del repository). Annota
     l'email dell'account (`…@….iam.gserviceaccount.com`).
   - **Account Google (OAuth)**: *API e servizi → Schermata consenso OAuth* → tipo
     **Esterno**, compila nome app ed email, in **Utenti di test** aggiungi il tuo
     indirizzo Gmail. Poi *Credenziali → Crea credenziali → ID client OAuth → Tipo:
     App desktop* → **Scarica JSON** (`client_secret_….json`) e spostalo in
     `~/.config/calendario-sync/`. Finché l'app è in stato **"Testing"**
     l'autorizzazione dura **7 giorni**: poi lo script riapre da solo il browser per
     rinnovarla (per evitarlo: *Pubblica app*).
4. **Calendario**: in Google Calendar (da computer) *Altri calendari → + → Crea nuovo
   calendario* (es. "HC Fondi · Tutte le partite"). Nelle sue impostazioni:
   - *Autorizzazioni di accesso agli eventi* → **Rendi disponibile pubblicamente**
     (serve per `calendario-google.html` e il pulsante "Aggiungi");
   - solo con l'account di servizio: *Condividi con persone e gruppi specifici →
     Aggiungi persone* → l'email dell'account di servizio con il permesso
     **Apportare modifiche agli eventi**;
   - *Integra calendario* → copia l'**ID calendario** (`…@group.calendar.google.com`).
5. **Primo avvio**: `python3 sincronizza_google.py --dry-run`. Lo script chiede il
   metodo (1 = account di servizio, 2 = OAuth), il percorso del file JSON e l'ID del
   calendario (va bene anche il link pubblico o il codice `<iframe>`), e salva le
   risposte in `~/.config/calendario-sync/config.json` (lì anche il `token.json` di
   OAuth). Dai lanci successivi non chiede più nulla. Se il riepilogo è giusto,
   lancia senza `--dry-run`.
6. Metti il nuovo ID in `js/calendari-google.js` (chiave `tutte`).

Se lo script dice che il calendario **non è accessibile**: con l'account di servizio
manca la condivisione del punto 4 (lo script stampa l'email da usare); con OAuth hai
autorizzato un account che non può modificare quel calendario.

### Cambiare tema

Il tema si imposta nella riga `<link … id="tema">`, **in entrambe le pagine**
(riga 16 di `index.html` e di `mobile.html`). Mettere lo stesso tema in tutte e due:

```html
<link rel="stylesheet" href="css/tema-rossoblu.css" id="tema">
```

In `mobile.html`, subito dopo, resta sempre `<link rel="stylesheet" href="css/mobile.css">`.

| Tema | File |
|---|---|
| Rossoblù (colori HC Fondi) — **attivo** | `css/tema-rossoblu.css` |
| Classico (come il Festival) | `css/tema-classico.css` |
| Scuro | `css/tema-scuro.css` |
| Arancio | `css/tema-arancio.css` |
| Minimal (anche per la stampa) | `css/tema-minimal.css` |
| Compatto (smartphone) | `css/tema-compatto.css` |

---

## 3. Guida per l'utente

### Come si legge il tabellone

- **Colonne:** le giornate con almeno una partita o un evento (giorno della settimana e data).
- **Righe:** gli orari di inizio. La prima riga, **Evento**, contiene le voci senza orario
  (Selezione dei Talenti, Misano Under 14, finali).
- **Card:** in ogni card trovi:
  - la categoria (etichetta colorata);
  - **CASA** o **TRASFERTA**;
  - le due squadre, con HC Fondi evidenziato;
  - l'impianto;
  - il punteggio, se è già disponibile, con i gol di HC Fondi in rosso e in grassetto
    (durante la partita anche lo stato: Parziale, I Tempo, Intervallo, II Tempo).
- **Partite in casa:** sono evidenziate con lo sfondo colorato.
- **Giornata in evidenza:** quella di oggi (**OGGI**) o la prossima in calendario
  (**PROSSIMA**) ha il bordo giallo. Le partite in corso in questo momento hanno il badge
  **in corso**.
- **Clic su una partita** (o Tab + Invio da tastiera): si apre una finestra con data
  completa, squadre, punteggio, orario con fine indicativa e impianto, più due pulsanti:
  **Mappa** (Google Maps) e **Aggiungi al calendario** (file `.ics` della sola partita).
  Si chiude con la ×, cliccando fuori o con Esc. È lo stesso pannello della versione
  cellulare (`js/dettagli.js`).

### Filtri

| Pulsante | Cosa fa |
|---|---|
| **Serie B, U18 F, U16 F, …** | mostra/nasconde una categoria (spento = trasparente) |
| **Tutta la stagione / Novembre 26 / …** | mostra un solo mese o l'intera stagione. All'apertura è selezionato il mese della prossima giornata |
| **📋 Mister** | attiva la modalità Mister (sotto). **Ora nascosto**: vedi la nota sotto |

Righe e colonne rimaste vuote dopo i filtri vengono nascoste in automatico.

### Modalità Mister

> Al momento il pulsante è **nascosto** dalla regola `.chip.mister-btn{display:none}` in
> `css/base.css`. Per riattivarlo basta cancellare quella riga: il resto è tutto al suo posto.

È pensata per chi segue più squadre nello stesso giorno. Per ogni partita calcola l'ora
di fine (inizio + durata stimata della categoria). Se tra due gare dello stesso giorno
non c'è abbastanza **margine**, le segna in rosso con **⚠ possibile accavallamento**.

- Le durate (in minuti) e il margine si possono cambiare nel pannello che compare in alto.
- I valori scelti restano salvati nel browser di quel dispositivo.
- Valori iniziali: Serie B, U18 F e gare interne 70′; U16 60′; U14 F e U14 M 50′;
  margine 30′, che comprende gli spostamenti.

### Versione cellulare (`mobile.html`)

- **Lista per giornata** che scorre in verticale. Ogni card mostra orario, categoria,
  Casa/Trasferta, avversario e città; se c'è il punteggio, anche il risultato (gol di
  HC Fondi in rosso) con **Vinta / Persa / Pareggio**, o lo stato durante la partita.
- **Filtri** in alto, che scorrono in orizzontale: mese (o "Tutto") e categorie.
- Le giornate passate sono attenuate; la prossima ha il badge **Prossima** (o **Oggi**) e
  la pagina si apre già posizionata lì. Il pulsante **↓ Prossima** in basso a destra ci
  riporta in qualsiasi momento.
- **Toccando una partita** si apre un pannello con data completa, squadre, punteggio,
  orario con fine indicativa e impianto, più due pulsanti: **Mappa** (Google Maps) e
  **Aggiungi al calendario** (scarica un file `.ics`).

### Quale versione si apre

Si apre la versione cellulare sugli schermi larghi **fino a 700 px** (telefoni in
verticale), quella completa altrimenti. I pulsanti **📱 Versione cellulare** e
**🖥 Versione completa** permettono di cambiare a mano: la scelta vale finché la scheda
resta aperta.

### Risultati aggiornati da soli

Non serve ricaricare la pagina: i risultati nuovi compaiono da soli, senza perdere filtri,
posizione o il pannello aperto.
- **Durante una partita** (dall'inizio fino a 20 minuti dopo la fine indicativa): controllo
  ogni minuto.
- **Negli altri momenti**: ogni 10 minuti, e all'inizio della partita successiva.
- **Tornando sulla pagina** (telefono sbloccato, app o scheda riaperta): controllo subito.
- **Pagina in secondo piano**: nessun controllo, per non consumare batteria.

Dopo aver salvato `risultati.json` su GitHub il risultato compare in circa 1-2 minuti
(dettagli tecnici in *Come lavora la pagina*).

---

## 4. Funzionamento tecnico

Il servizio dei risultati in tempo reale (Cloudflare, app, archivio, pannello, sicurezza) è
descritto con grafici in **[docs/ARCHITETTURA.md](docs/ARCHITETTURA.md)**.

### Struttura

```
HC_Fondi_26_27/
├── index.html            versione completa: HTML + JavaScript, nessuno stile interno
├── mobile.html           versione cellulare (agenda + pannello dettagli)
├── sincronizza.html      "Sincronizza il calendario" (calendari .ics e Google)
├── calendario-google.html calendario Google incorporato (per ora nascosta)
├── index-old.html        versione precedente, senza "Sincronizza" (noindex)
├── mobile-old.html       versione cellulare precedente (noindex)
├── prova.html, prova-mobile.html  pagine di prova collegate al servizio (da genera_prova.py, noindex)
├── calendario.json       dati del calendario (generato dall'Excel)
├── risultati.json        punteggi (archivio; in tempo reale: servizio Cloudflare)
├── converti_excel.py     Excel → calendario.json (+ lancia genera_ics.py)
├── genera_ics.py         calendario.json → calendario*.ics + calendari.json
├── eventi_comuni.py      UID e contenuto degli eventi, id delle partite, lettura/scrittura risultati
├── aggiorna_id.py        id mancanti in calendario.json + risultati.json nel formato con id
├── test_id.py            test di id, sigle e risultati con id
├── aggiorna_versione.py  numero di versione "?v=" dei file css/ e js/ nelle pagine
├── test_pagine.py        test: stessa versione "?v=" in tutte le pagine e i temi
├── sincronizza_google.py calendario.json → calendario Google condiviso (a mano)
├── test_sincronizza.py   test della sincronizzazione (API Google simulata)
├── verifica_figh.py      controllo con il sito FIGH + caricamento risultati
├── test_verifica_figh.py test del controllo FIGH (pagine finte)
├── requirements.txt      librerie Google (solo per sincronizza_google.py)
├── gestione_risultati.py amministrazione del servizio risultati da terminale
├── pannello_admin.py     pannello di amministrazione locale di riserva (pagina in pannello/)
├── archivia_risultati.py servizio → risultati.json + .ics (GitHub Action oraria)
├── genera_prova.py       prova.html / prova-mobile.html da index.html / mobile.html
├── cloudflare/           servizio risultati: Worker, schema D1, protocollo, prove
├── pannello/             pagina del pannello, online (Worker hcf-admin) e locale
├── docs/ARCHITETTURA.md  documentazione tecnica con grafici
├── .github/workflows/archivia-risultati.yml  archivio orario dei risultati
├── css/
│   ├── base.css          struttura + variabili (colori, font, dimensioni) + pannello dettagli
│   ├── tema-*.css        ogni tema importa base.css e ridefinisce le variabili
│   ├── mobile.css        layout agenda di mobile.html (usa le variabili del tema)
│   └── sincronizza.css   pagine sincronizza.html e calendario-google.html
├── js/
│   ├── vista.js          sceglie index.html o mobile.html in base allo schermo
│   ├── sincronizza-aiuto.js  guida del pulsante "?" accanto a "Sincronizza"
│   ├── dettagli.js       pannello dettagli di una partita (index.html e mobile.html)
│   ├── aggiornamento.js  aggiornamento automatico dei risultati (servizio o risultati.json)
│   └── calendari-google.js   ID dei calendari Google pubblici
├── README.md
└── .gitignore
```

### Dall'Excel al JSON (`converti_excel.py`)

Il foglio contiene 8 blocchi mese da 3 colonne (`GIORNO | G | PARTITA HC FONDI`). Le
giornate con due voci occupano due righe con le celle del giorno unite; in alternativa più
partite possono stare **nella stessa cella, separate da una riga vuota** (così sono inserite
le due gare di ogni concentramento U14 M). Lo script:

1. trova i blocchi mese leggendo le intestazioni (`NOVEMBRE 2026`, …);
2. per ogni riga ricava il giorno, anche dalle celle unite, e controlla il giorno della
   settimana;
3. legge la cella partita, divisa in tre righe:
   `CATEGORIA – HH:MM – CASA|TRASFERTA` / `vs AVVERSARIO` / `Impianto - Città`;
4. con **CASA** mette HC Fondi come `home`, con **TRASFERTA** come `away`. Se la seconda
   riga nomina le due squadre (`HC Fondi vs PDO Handball Salerno 1985`) tiene l'ordine
   scritto: serve per i concentramenti U14 F e U14 M, dove la FIGH può mettere HC Fondi in casa
   anche fuori Fondi (CASA/TRASFERTA resta il luogo: Fondi o fuori);
5. riconosce le gare interne (`U18F/U16F … vs HC Fondi U16F`): la squadra di casa è la
   categoria dell'intestazione che **non** compare nell'avversario (`HC Fondi U18F`);
6. le celle senza orario diventano **eventi** (`"event": true`, `time: ""`);
7. assegna un codice a ogni impianto e scrive `calendario.json`.

La categoria si ricava **dal testo** della cella, non dal colore: nel file i colori non
sono usati in modo uniforme.

| Codice | Etichetta | Riconosciuto da |
|---|---|---|
| `serieb` | Serie B | `SERIE B` |
| `u18f` | U18 F | `U18…`, `Finali U18` |
| `u16f` | U16 F | `U16F`, `Finali U16` |
| `u16m` | U16 M | `U16M` |
| `u14` | U14 F | `UNDER 14`, `U14` (es. `U14F – 10:00 – TRASFERTA`) |
| `u14m` | U14 M | `U14M`, `U14 M` (es. `U14M – 09:00 – TRASFERTA`) |
| `interna` | Gara interna | intestazione con `/` (es. `U18F/U16F`) |
| `sel` | Selezione Talenti | `Selezione dei Talenti` e testi non riconosciuti |

### Formato di `calendario.json`

È il formato del Festival della Pallamano, con in più `sigle` e `id` (vedi sotto):

```json
{
  "event": { "title": "HC Fondi Campionati 26-27", "eyebrow": "…", "subtitle": "…",
             "source": "nome file Excel", "updated": "31/10/2026 09:54" },
  "fondiTeam": "HC Fondi",
  "year": 2026, "start": "03/11/2026", "end": "30/06/2027",
  "days": ["03/11", "05/11", "…"],
  "dow":  { "03/11": "MAR", "…": "…" },
  "categories": { "serieb": "Serie B", "u18f": "U18 F", "…": "…" },
  "venues": { "fondi-palasport-fondi": "Fondi Palasport - Fondi", "…": "…" },
  "sigle":  { "HC Fondi": "HCF", "PDO Handball Salerno U16F": "PDO", "…": "…" },
  "mister": { "buffer": 30, "durate": { "serieb": { "tempo": 30, "pausa": 10 }, "…": {} } },
  "matches": [
    { "id": "20261103-1800-u16f-hcf-pdo",
      "date": "03/11", "time": "18.00", "cat": "u16f", "gir": "Casa",
      "home": "HC Fondi", "away": "PDO Handball Salerno U16F",
      "venue": "fondi-palasport-fondi", "year": 2026 },
    { "id": "20261129-sel-selezione-dei-talenti",
      "date": "29/11", "time": "", "cat": "sel", "gir": "Evento",
      "home": "Selezione dei Talenti", "away": "", "venue": "", "event": true, "year": 2026 }
  ]
}
```

Rispetto al Festival ci sono queste differenze:
- `gir` contiene *Casa*, *Trasferta* o *Evento* invece del girone;
- `year` per ogni partita, perché la stagione è a cavallo di due anni;
- `event` per le voci senza orario;
- `id` per ogni voce e la tabella `sigle`, usati da `risultati.json` (vedi *Risultati*).

`converti_excel.py` riscrive `calendario.json` dall'Excel ma **conserva** dal file attuale
quello che nell'Excel non c'è: la tabella `sigle` e `mister` (durate e margine), che si
cambiano a mano. I valori in `DURATE` dello script servono solo se `calendario.json` non
esiste o per una categoria nuova.

### Come lavora la pagina

```mermaid
sequenceDiagram
    participant B as Browser
    participant P as index.html (JS)
    participant C as calendario.json
    participant R as risultati.json
    participant L as localStorage
    B->>P: apre la pagina (+ css/tema-*.css → base.css)
    P->>C: fetch (no-cache)
    C-->>P: categorie, impianti, giornate, partite, durate
    P->>L: durate e margine Mister salvati
    P->>R: fetch (facoltativo)
    R-->>P: punteggi → indice data|categoria|casa|ospite
    P->>P: costruisce la griglia giornate × orari
    P->>P: evidenzia OGGI / PROSSIMA, seleziona il mese, scorre fino alla giornata
```

- **Aggiornamento automatico (`js/aggiornamento.js`):** la pagina non si ricarica più
  da sola; riscarica `risultati.json` e, se è cambiato, ridisegna solo le partite
  (filtri, scorrimento e pannello aperto restano). Durante una partita (dall'inizio alla
  fine indicativa + 20 minuti) controlla **ogni minuto**, altrimenti ogni 10 minuti e
  all'inizio della partita successiva; con la pagina non visibile (app in secondo piano,
  schermo spento) non controlla, e appena torna visibile (o viene ripristinata tornando
  indietro da un'altra pagina) controlla subito i risultati, se l'ultimo controllo è di
  almeno 30 secondi prima. `calendario.json` si controlla fuori dalle partite e comunque
  se sono passati almeno 10 minuti dall'ultimo controllo: se è cambiato, o se è cambiato
  il giorno, la pagina si ricarica. I file si scaricano con `?t=…` per avere sempre l'ultima versione pubblicata.
  Dopo aver salvato `risultati.json` su GitHub, il risultato compare in circa 1-2 minuti
  (il tempo di pubblicazione di GitHub Pages più il controllo successivo).
- **Filtri:** le card, le righe e le colonne vengono nascoste aggiungendo la classe
  `hidden`. Il JavaScript non scrive stili, tutto l'aspetto è nei CSS.
- **Accavallamenti (Mister):** due gare A e B dello stesso giorno sono in conflitto se
  `A.inizio < B.fine + margine` **e** `B.inizio < A.fine + margine`, con
  `fine = inizio + (2 × tempo + pausa)`.
- **Temi:** `base.css` definisce tutte le variabili in `:root` (es. `--bg`, `--head-bg`,
  `--fondi`, `--serieb`, `--font-display`). Ogni `tema-*.css` fa
  `@import url("base.css")` e ridefinisce solo le variabili o le regole che cambia.
  Per creare un tema nuovo, copia un tema esistente e modificane i valori.
- **Nuova categoria:** oltre a riconoscerla in `converti_excel.py` (funzione `cat_code`),
  aggiungi in `base.css` la variabile `--codice`/`--codice-t` e le regole `.dot.codice` e
  `.m.codice`.
- **Scelta della versione (`js/vista.js`):** caricato nel `<head>` di entrambe le pagine.
  Se la larghezza dello schermo è al massimo `SOGLIA` (700 px) vuole `mobile.html`,
  altrimenti `index.html`; se la pagina aperta è l'altra, fa `location.replace`. I link
  tra le versioni aggiungono `?v=mobile` / `?v=full`, salvato in `sessionStorage` e
  prioritario sulla scelta automatica; `?v=auto` lo annulla.
- **Credito:** la scritta in alto a destra viene inserita da uno script in fondo a
  `index.html`. Il testo è codificato in Base64 e lo script lo ripristina se qualcuno lo
  rimuove. L'aspetto è definito dalla regola `#credit` in `css/base.css`.

### Versione dei file CSS e JavaScript (`?v=`)

Le pagine collegano i file di `css/` e `js/` con un numero di versione, per esempio
`js/dettagli.js?v=2.4.2` (e i temi importano `base.css?v=2.4.2`). GitHub Pages fa tenere i file
in cache per 10 minuti: senza il numero, subito dopo un aggiornamento un telefono può usare la
pagina nuova con un file `.js` vecchio, e la pagina va in errore.

**Quando si modifica un file in `css/` o `js/`**, prima del commit:

```bash
python3 aggiorna_versione.py 2.4.3     # stesso numero del tag che si sta per creare
python3 -m unittest test_pagine        # controlla che il numero sia uguale ovunque
```

Non serve per `calendario.json` e `risultati.json`: le pagine li leggono sempre senza cache,
quindi si possono aggiornare anche dal sito github.com come prima.

### Provare in locale

Aperta con doppio clic (`file://`), la pagina non può leggere i JSON. Serve un piccolo
server:

```bash
cd ~/IdeaProjects/HC_Fondi_26_27
python3 -m http.server 8000
# poi apri http://localhost:8000
```
