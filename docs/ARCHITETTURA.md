# Architettura tecnica — risultati in tempo reale

Documentazione tecnica del sistema dei risultati di HC Fondi Campionati 26-27 (aggiornata al
30/11/2026). Per l'uso quotidiano vedi il [README](../README.md); per i dettagli delle richieste
il [protocollo](../cloudflare/PROTOCOLLO.md).

**Indice**
1. [Panoramica](#1-panoramica)
2. [Componenti](#2-componenti)
3. [Dati (database D1)](#3-dati-database-d1)
4. [Attivazione di un telefono](#4-attivazione-di-un-telefono)
5. [Modifica di un risultato](#5-modifica-di-un-risultato)
6. [Lettura dalle pagine web](#6-lettura-dalle-pagine-web)
7. [Archivio su GitHub](#7-archivio-su-github)
8. [Amministrazione](#8-amministrazione)
9. [Sicurezza](#9-sicurezza)
10. [Limiti, costi e prove](#10-limiti-costi-e-prove)
11. [File e comandi](#11-file-e-comandi)

---

## 1. Panoramica

Il sito resta **statico su GitHub Pages** (pagine, `calendario.json`, file `.ics`: i link che
la gente usa non cambiano). I **risultati** vivono su un piccolo servizio **Cloudflare**
(Worker + database D1): lettura pubblica, scrittura solo dai telefoni dei segnapunti.

```mermaid
flowchart LR
    subgraph Telefono["📱 Telefono del segnapunti"]
        APP["App Risultati HCF<br/>(Android)"]
        KS[("Keystore<br/>chiave privata")]
        APP -. "firma dopo<br/>l'impronta" .- KS
    end

    subgraph CF["☁️ Cloudflare (piano gratuito)"]
        W["Worker<br/>hcf-risultati"]
        DB[("D1<br/>risultati · utenti<br/>telefoni · registro")]
        W <--> DB
    end

    subgraph GH["🐙 GitHub"]
        PAGES["GitHub Pages<br/>index · mobile · prova<br/>calendario.json · .ics"]
        ACT["Action oraria<br/>archivia_risultati.py"]
        REPO[("repository<br/>risultati.json · .ics")]
        ACT -- "commit a partita finita" --> REPO
        REPO -- "pubblicazione" --> PAGES
    end

    subgraph ADM["🔐 Amministrazione"]
        ACC{{"Cloudflare Access<br/>(login email / Google)"}}
        WA["Worker hcf-admin<br/>pannello online"]
        ACC --> WA
        PAN["pannello_admin.py<br/>(127.0.0.1, riserva)"]
        CLI["gestione_risultati.py"]
    end

    PUB(["👥 Pubblico<br/>(browser)"])

    APP -- "PUT firmata<br/>/v1/risultati/{id}" --> W
    APP -- "GET /v1/risultati" --> W
    APP -- "GET calendario.json" --> PAGES
    PUB -- "pagine" --> PAGES
    PUB -- "GET /v1/risultati<br/>(ogni 15 s in partita)" --> W
    PUB -. "se il servizio non risponde:<br/>risultati.json" .-> PAGES
    W -- "elenco partite valide" --> PAGES
    ACT -- "GET /v1/risultati" --> W
    WA <-- "stesso database" --> DB
    PAN -- "token admin" --> W
    CLI -- "token admin" --> W
```

**Principi**
- Nessun segreto nelle pagine né nel repository (pubblico): la lettura non richiede credenziali.
- La scrittura è legata a **un telefono fisico** (chiave non esportabile) e a **una persona**.
- **Ogni operazione è registrata**, anche quelle rifiutate, in un registro che non si può
  modificare né cancellare.
- Se Cloudflare non risponde il sito continua a funzionare con `risultati.json`.

### Ruoli

```mermaid
flowchart LR
    V(["👥 Visitatore"]) -- "nessuna autenticazione" --> S["🌐 Sito su GitHub Pages<br/>(sola lettura)"]
    SP(["📱 Segnapunti"]) -- "codice personale una volta,<br/>poi impronta" --> APP["App Risultati HCF<br/>(inserisce i risultati)"]
    AD(["🔐 Admin"]) -- "codice + impronta<br/>(facoltativo)" --> APP
    AD -- "login Cloudflare Access<br/>(email autorizzata)" --> CON["Console di amministrazione<br/>hcf-admin"]
    SP -. "nessun accesso" .-x CON
```

| Ruolo | Cosa può fare | Come si autentica |
|---|---|---|
| **Visitatore** | guarda il sito (risultati, calendari, Sincronizza) | nessuna autenticazione |
| **Segnapunti** | inserisce e corregge i risultati dall'app; vede le ultime modifiche (scheda Registro dell'app) | codice personale una volta, poi impronta; **nessun login Cloudflare** |
| **Admin** | tutto quello che fa un segnapunti (se attiva anche lui l'app) + la **console**: utenti, codici, telefoni, ruoli, correzioni, avvisi, registro completo | app: come i segnapunti · console: login Cloudflare Access con email autorizzata |

Il ruolo scritto nel database (`utenti.ruolo`: `segnapunti` | `admin`) serve a sapere chi è chi;
l'**accesso alla console** dipende invece dall'email, autorizzata in due punti: la policy di
Cloudflare Access e `ADMIN_EMAILS` del Worker `hcf-admin`. Nuovo admin = utente con ruolo Admin
(se usa l'app) + la sua email nella policy di Access e in `ADMIN_EMAILS`.

## 2. Componenti

| Componente | Dove | Ruolo |
|---|---|---|
| Pagine `index.html`, `mobile.html` | GitHub Pages | sito ufficiale; leggono il servizio se `SERVIZIO_PREDEFINITO` è impostato, altrimenti `risultati.json` |
| Pagine `prova.html`, `prova-mobile.html` | GitHub Pages | copie di prova (generate da `genera_prova.py`) collegate al servizio |
| `js/aggiornamento.js` | GitHub Pages | aggiornamento automatico: 15 s durante le partite (con servizio), 10 min altrimenti; ripiego su `risultati.json` |
| Worker `hcf-risultati` | Cloudflare | `cloudflare/src/index.js`: API, firma, registro |
| Database D1 `hcf-risultati` | Cloudflare (EEUR) | tabelle del § 3 |
| App «Risultati HCF» | telefoni Android ≥ 9 | repository privato `HC_Fondi_risultati-app-android`: Partite, Registro, Impostazioni; Segnapunti aprendo una partita |
| `archivia_risultati.py` + Action | GitHub | copia oraria dal servizio a `risultati.json` + `.ics` |
| Worker `hcf-admin` + `pannello/` | Cloudflare, dietro Access | **pannello online**: `cloudflare/src/admin-worker.js`, stessa logica di amministrazione e stesso database |
| `pannello_admin.py` + `pannello/` | computer | stesso pannello in locale (riserva), con il token |
| `gestione_risultati.py` | computer | amministrazione da terminale, esportazione del registro |

### Indirizzi del servizio

| Richiesta | Chi | Autenticazione |
|---|---|---|
| `GET /v1/risultati`, `GET /v1/stato` | tutti | nessuna |
| `POST /v1/attiva` | app (una volta) | codice personale + firma con la chiave nuova |
| `GET /v1/io`, `GET /v1/registro`, `PUT /v1/risultati/{id}` | app | firma del telefono |
| `/v1/admin/...` | pannello locale, script | `Authorization: Bearer ADMIN_TOKEN` |
| `hcf-admin…/api/v1/admin/...` | pannello online | Cloudflare Access (JWT verificato dal Worker) + elenco `ADMIN_EMAILS` |

## 3. Dati (database D1)

```mermaid
erDiagram
    UTENTI ||--o{ CODICI : "riceve"
    UTENTI ||--o{ DISPOSITIVI : "attiva"
    UTENTI ||--o{ REGISTRO : "interessato da"
    DISPOSITIVI ||--o{ REGISTRO : "esegue"
    DISPOSITIVI ||--o{ RISULTATI : "ultima modifica"
    UTENTI {
        int id PK
        text nome UK
        text ruolo "segnapunti | admin"
        int attivo "1 | 0"
        text creato_il
    }
    CODICI {
        text hash PK "SHA-256 del codice"
        int utente_id FK
        text scade_il
        text usato_il "anche annullamento"
        text dispositivo_id "o ANNULLATO"
    }
    DISPOSITIVI {
        text id PK "d_..."
        int utente_id FK
        text chiave "pubblica EC P-256"
        text nome "modello"
        int ultimo_tempo "anti-ripetizione"
        text ultimo_uso
        text revocato_il
    }
    RISULTATI {
        text id PK "id partita"
        int gol_casa "hs"
        int gol_ospiti "as"
        text status
        int v "versione"
        text aggiornato_il
        int utente_id
        text dispositivo_id
    }
    REGISTRO {
        int id PK
        text quando "UTC"
        text utente_nome "chi ha agito"
        int utente_id "utente interessato"
        text dispositivo_id
        text azione
        text partita
        text prima "JSON"
        text dopo "JSON"
        text esito
        text ip "tolto dopo 90 giorni"
    }
    META {
        text chiave PK "istantanea | calendario_ids"
        text valore
    }
```

- **`risultati`**: una riga per partita; `v` aumenta a ogni modifica (controllo dei conflitti).
- **`meta.istantanea`**: la risposta pubblica già pronta, ricostruita nella stessa transazione di
  ogni modifica: una lettura pubblica costa **una** riga.
- **`registro`**: trigger SQL impediscono `DELETE` e `UPDATE` (unica eccezione: azzerare `ip`).
  Esiti: `OK`, `INVARIATO`, `CONFLITTO`, `NEGATO`, `ERRORE`.

Stati di una partita (gli stessi del sito):

```mermaid
stateDiagram-v2
    [*] --> DA_INIZIARE
    DA_INIZIARE --> 1T : primo «+» o «1° tempo»
    1T --> INTERVALLO
    INTERVALLO --> 2T
    2T --> FINE
    1T --> PARZIALE
    2T --> PARZIALE
    PARZIALE --> FINE
    FINE --> [*]
    note right of FINE : solo FINE dà vinta / persa / pareggio
```

## 4. Attivazione di un telefono

L'amministratore crea l'utente e un **codice personale monouso** (scade in 48 ore). Sul server
resta solo lo SHA-256 del codice; un nuovo codice **annulla** quelli non ancora usati.

```mermaid
sequenceDiagram
    autonumber
    actor A as Amministratore
    participant P as Pannello / script
    participant W as Worker
    participant D as D1
    actor S as Segnapunti
    participant App as App
    participant K as Keystore

    A->>P: Nuovo utente, Nuovo codice
    P->>W: POST /v1/admin/utenti/{id}/codice
    W->>D: annulla codici precedenti, salva SHA-256 del nuovo
    W-->>P: codice (mostrato una sola volta)
    A-->>S: codice a voce / messaggio privato
    S->>App: Impostazioni, Codice personale, Attiva
    App->>K: genera coppia EC P-256<br/>(uso solo dopo impronta, 60 min)
    App->>K: firma "HCF-1 POST /v1/attiva - tempo sha256(corpo)"
    App->>W: POST /v1/attiva {codice, chiave pubblica, modello} + firma
    W->>W: firma valida con la chiave inviata?
    W->>D: codice esiste, non usato, non scaduto, utente attivo?
    W->>D: segna codice usato + crea dispositivo (stessa transazione)
    W->>D: registro ATTIVAZIONE OK
    W-->>App: 201 {dispositivo, utente}
```

## 5. Modifica di un risultato

Ogni richiesta di scrittura è **firmata** dalla chiave del telefono sul testo:

```
HCF-1
PUT
/v1/risultati/20261128-1200-u16f-gae-hcf
d_XXXXXXXXXXXXXXXX
1764512345678                 ← ora del telefono in ms
<SHA-256 del corpo {"hs":5,"as":3,"status":"1T","v":12}>
```

```mermaid
sequenceDiagram
    autonumber
    actor S as Segnapunti
    participant App as App
    participant K as Keystore
    participant W as Worker
    participant D as D1

    S->>App: tocca «+»
    App->>App: coda locale (0,7 s: più tocchi = un invio)
    alt impronta scaduta (oltre 60 min)
        App->>S: BiometricPrompt
        S-->>App: impronta
    end
    App->>K: firma testo canonico
    App->>W: PUT /v1/risultati/{id} {hs, as, status, v} + X-HCF-*
    W->>D: telefono, utente, chiave pubblica
    W->>W: firma, orologio ±5 min, tempo > ultimo, non revocato
    alt firma o telefono non validi
        W->>D: registro NEGATO
        W-->>App: 401 / 403
    else versione v diversa da quella sul server
        W->>D: registro CONFLITTO (prima, dopo)
        W-->>App: 409 + valore attuale
        App->>S: «Un altro segnapunti ha modificato la partita»
    else tutto valido
        W->>D: UPDATE risultati (v+1) + registro OK + istantanea<br/>(una sola transazione)
        W-->>App: 200 {hs, as, status, v+1}
    end
```

- **Senza rete** la coda resta salvata nel telefono e riparte da sola.
- **Conflitti**: la modifica in coda di quella partita viene scartata (non sovrascrive il gol
  inserito da un altro); se il valore sul server è già quello inviato non è un conflitto.
- **Partita valida**: l'`id` deve essere in `calendario.json` (letto da GitHub Pages ogni 10
  minuti; se non raggiungibile, l'ultimo elenco salvato in `meta`).

## 6. Lettura dalle pagine web

```mermaid
flowchart TD
    A["Pagina aperta<br/>(o controllo periodico)"] --> B{"SERVIZIO impostato?<br/>(data-servizio o<br/>SERVIZIO_PREDEFINITO)"}
    B -- no --> F["risultati.json<br/>da GitHub Pages"]
    B -- sì --> C["GET /v1/risultati<br/>(attesa max 6 s)"]
    C --> D{"risposta valida<br/>con partite?"}
    D -- sì --> E["mostra i risultati"]
    D -- "no / errore / tempo scaduto" --> F
    F --> E
    E --> G{"partita in corso?<br/>(inizio → fine + 20 min)"}
    G -- sì --> H["nuovo controllo tra 15 s<br/>(60 s senza servizio)"]
    G -- no --> I["nuovo controllo tra 10 min<br/>o all'inizio della prossima"]
```

Il Worker tiene la risposta in memoria per 3 secondi e la legge da `meta.istantanea`: anche
centinaia di telefoni collegati costano poche letture del database.

## 7. Archivio su GitHub

`risultati.json` resta l'archivio ufficiale (serve ai `.ics`, a `verifica_figh.py` e come riserva
delle pagine). Lo aggiorna la GitHub Action **Archivia risultati** ogni ora (al minuto 23), solo se
la variabile del repository `RISULTATI_API` è impostata.

```mermaid
flowchart TD
    T["⏰ ogni ora<br/>(o avvio a mano)"] --> V{"RISULTATI_API<br/>impostata?"}
    V -- no --> X["niente"]
    V -- sì --> L["GET /v1/risultati"]
    L --> C{"partite in corso?<br/>1T · INTERVALLO · 2T · PARZIALE"}
    C -- sì --> X2["si riprova all'ora dopo"]
    C -- no --> M{"qualche risultato<br/>diverso da risultati.json?"}
    M -- no --> X3["niente"]
    M -- sì --> S["scrive risultati.json<br/>(stesso formato e ordine)"]
    S --> G["genera_ics.py → .ics"]
    G --> P["un commit<br/>«Risultati archiviati dal servizio [archivio]»"]
    P --> PG["GitHub Pages ripubblica"]
```

Le correzioni fatte direttamente su `risultati.json` (a mano o con `verifica_figh.py`) vanno
ricaricate nel servizio con `python3 gestione_risultati.py importa`.

## 8. Amministrazione

### Pannello online (`https://hcf-admin.hcfondi.workers.dev`)

Un secondo Worker, `hcf-admin`, serve la pagina del pannello e le operazioni di
amministrazione sullo **stesso database**. È separato dal servizio pubblico perché Cloudflare
Access protegge un indirizzo `workers.dev` per intero, mentre `GET /v1/risultati` deve restare
libero.

**Come riconosce l'amministratore**

```mermaid
sequenceDiagram
    autonumber
    actor A as Amministratore (browser)
    participant CA as Cloudflare Access
    participant E as Email / Google
    participant W as Worker hcf-admin
    participant D as D1

    A->>CA: apre hcf-admin.hcfondi.workers.dev
    CA-->>A: pagina di login di Cloudflare (non del Worker)
    A->>CA: email
    CA->>E: codice usa e getta (o login Google)
    E-->>A: codice
    A->>CA: codice
    CA->>CA: email nella policy dell'applicazione?
    CA-->>A: cookie CF_Authorization (JWT firmato da Cloudflare, con l'email)
    A->>W: richiesta + Cf-Access-Jwt-Assertion (aggiunto da Access)
    W->>W: firma RS256 con le chiavi pubbliche del team,<br/>iss = team, aud = applicazione, scadenza
    W->>W: email in ADMIN_EMAILS (segreto del Worker)?
    alt tutto valido
        W->>D: operazione, registrata con l'email come autore
        W-->>A: pagina / dati
    else qualcosa non va
        W->>D: registro ADMIN_ACCESSO NEGATO
        W-->>A: 403 Accesso negato
    end
```

- **Due controlli indipendenti**: Access blocca chi non è nella policy *prima* del Worker; il
  Worker verifica comunque il JWT e l'elenco `ADMIN_EMAILS`. Una policy configurata male, o
  qualcuno che raggiungesse il Worker senza passare da Access, non basta per entrare.
- **Fallisce chiuso**: senza `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` o `ADMIN_EMAILS` il Worker
  rifiuta tutto.
- **Nessun segreto nel browser**: il pannello online non usa il token amministratore; il JWT di
  Access dura quanto la sessione impostata in Access (di norma 24 ore) e vale solo per questa
  applicazione.
- **Richieste da altri siti (CSRF)**: le API vogliono l'intestazione `X-Pannello: online` e, per le
  modifiche, `Origin` uguale al pannello.
- **Uscita**: pulsante *Esci* (`/cdn-cgi/access/logout`).

### Cosa si può fare

- **Avvisi** (ultime 24 ore, 7 o 30 giorni): telefoni con ≥ 3 richieste rifiutate, indirizzi con
  ≥ 5 tentativi rifiutati senza telefono, accessi di amministrazione rifiutati, errori interni,
  conflitti tra segnapunti, modifiche con dati non validi.
- **Utenti**: ruolo (Segnapunti / Admin, scelto alla creazione e modificabile), telefoni (modello,
  attivazione, ultimo uso, revoca) e codici in attesa; in alto chi può aprire la console;
  **Nuovo utente**, **Nuovo codice** (annulla i precedenti non usati), **Revoca** di un telefono,
  **Disattiva / Riattiva**, **Telefono perso**.
- **Azioni** di un utente: registro filtrato (sue operazioni e quelle dell'amministratore su di
  lui), con partita leggibile e valore prima → dopo.
- **Correggi un risultato**: stesse regole dei telefoni (partita in calendario, stati ammessi,
  versione: se nel frattempo è cambiato → conflitto); registrato come `ADMIN_RISULTATO` con l'email.
- **Registro** (in fondo, chiuso: si carica solo quando lo si apre) e **Scarica tutto (CSV)**:
  l'intero registro in un file (separatore `;`, si apre con Excel).

```mermaid
flowchart LR
    P["📵 Telefono perso"] --> R["Pannello: «Telefono perso»<br/>sulla scheda dell'utente"]
    R --> R1["tutti i telefoni<br/>dell'utente revocati"]
    R --> R2["codici non usati<br/>annullati"]
    R --> R3["nuovo codice<br/>(mostrato una volta)"]
    R3 --> N["nuovo telefono:<br/>Attiva con il codice"]
    R1 --> Z["il vecchio telefono riceve 403<br/>e torna «non attivato»"]
```

### Riserva sul computer

- `python3 pannello_admin.py`: la **stessa pagina** servita da un server locale su `127.0.0.1`,
  che aggiunge il token amministratore (`~/.config/hcf-risultati/config.json`); il browser usa
  una chiave di sessione casuale diversa a ogni avvio; sono inoltrate solo le operazioni previste.
- `gestione_risultati.py`: `utenti`, `nuovo-utente`, `codice`, `disattiva`, `riattiva`, `revoca`,
  `registro`, `esporta-registro` (copia incrementale in `Documenti/registro-risultati.jsonl`,
  fuori da git), `importa`, `risultati`.

## 9. Sicurezza

| Segreto | Dove sta | Note |
|---|---|---|
| Codice personale | solo SHA-256 nel D1 | monouso, scade (48 h), annullato da un codice nuovo; ~80 bit casuali |
| Chiave privata del telefono | Android Keystore | non esportabile; usabile solo entro 60 min da un'impronta forte; invalidata se cambiano le impronte registrate |
| Chiave pubblica del telefono | D1 | serve solo a verificare |
| `ADMIN_TOKEN` | segreto del Worker + `~/.config/hcf-risultati/config.json` (600) | solo per script e pannello locale; mai nel repository, mai nel browser |
| Login del pannello online | Cloudflare Access (cookie `CF_Authorization`, JWT firmato da Cloudflare) | email nella policy di Access **e** in `ADMIN_EMAILS` (segreto del Worker `hcf-admin`) |

Difese del servizio:
- firma ECDSA P-256 / SHA-256 su metodo, percorso, telefono, ora e contenuto (contenuto alterato
  → firma non valida);
- orologio entro ±5 minuti e tempo strettamente crescente per telefono (richieste ripetute
  rifiutate);
- telefono revocato o utente disattivato → 403 immediato; telefono sconosciuto → 401
  `sconosciuto` (l'app torna «non attivata»);
- più di 20 attivazioni con codice sbagliato o accessi amministratore rifiutati dallo stesso IP in
  15 minuti → 429. Le richieste firmate dei telefoni non sono limitate per IP (non si possono
  indovinare, e al palazzetto molti telefoni condividono lo stesso IP); oltre 300 rifiuti da un IP
  in 15 minuti i rifiuti smettono di essere registrati, per non riempire il registro;
- dati controllati: partita in calendario, gol 0–199, stati ammessi;
- registro non modificabile (trigger), modifica e registro nella stessa transazione.

Limiti noti:
- chi controlla l'account Cloudflare può agire sul database: per questo si esporta il registro
  sul computer (`esporta-registro`);
- su Android 9–10 la validità della chiave non distingue impronta e PIN di sblocco (l'app chiede
  comunque l'impronta);
- l'indirizzo IP è un dato personale: viene tolto dal registro dopo 90 giorni (operazione
  pianificata ogni notte).

## 10. Limiti, costi e prove

Piano gratuito (verificato il 30/11/2026): Workers 100.000 richieste/giorno; D1 5 milioni di
righe lette e 100.000 scritte al giorno (oltre, errori fino a mezzanotte UTC). Stima: 100
telefoni che seguono due partite di un'ora con controllo ogni 15 s ≈ 48.000 richieste.

Prove automatiche:
- `cloudflare/test/prova_locale.mjs` (37 controlli, in locale e sul servizio vero): firma, codice
  monouso e annullato, telefono sconosciuto / revocato / perso, richieste ripetute, corpo
  alterato, orologio, conflitti, dati non validi, correzioni dell'amministratore, avvisi, registro
  per utente e completezza del registro;
- `cloudflare/test/prova_access.mjs` (19 controlli, senza rete): verifica del login di Access
  (firma, team, applicazione, scadenza, email autorizzata, algoritmo, chiave sconosciuta, token
  manomesso), configurazione mancante, protezione CSRF, autore nel registro. Prove del sito: `python3 -m unittest test_sincronizza test_verifica_figh test_id test_pagine`.

## 11. File e comandi

```
cloudflare/
  src/index.js          Worker del servizio (hcf-risultati)
  src/admin-worker.js   Worker del pannello online (hcf-admin, dietro Cloudflare Access)
  wrangler-admin.toml   configurazione del pannello online
  schema.sql            tabelle e trigger D1
  wrangler.toml         configurazione (database, calendario, operazione notturna)
  PROTOCOLLO.md         formato delle richieste
  README.md             messa in linea e prove
  test/prova_locale.mjs prova completa del servizio
  test/prova_access.mjs prova del login di Access e del pannello online
gestione_risultati.py   amministrazione da terminale
pannello_admin.py       pannello locale di riserva (pagina in pannello/, la stessa del pannello online)
archivia_risultati.py   servizio → risultati.json + .ics (Action .github/workflows/archivia-risultati.yml)
genera_prova.py         prova.html / prova-mobile.html
js/aggiornamento.js     lettura dei risultati nelle pagine
```

```bash
python3 pannello_admin.py                       # pannello di amministrazione
python3 gestione_risultati.py registro          # ultime operazioni
python3 gestione_risultati.py esporta-registro  # copia del registro sul computer
python3 genera_prova.py                         # rigenera le pagine di prova
(cd cloudflare && npx wrangler@4.169.1 deploy)  # pubblica il servizio
(cd cloudflare && npx wrangler@4.169.1 deploy -c wrangler-admin.toml)  # pubblica il pannello online
```
