-- Servizio risultati HC Fondi: schema del database D1 (SQLite).
-- Applicare con:  npx wrangler d1 execute hcf-risultati --remote --file=schema.sql
-- (in locale: --local). Le istruzioni sono idempotenti.

CREATE TABLE IF NOT EXISTS utenti (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  nome       TEXT NOT NULL UNIQUE,
  ruolo      TEXT NOT NULL DEFAULT 'segnapunti',   -- segnapunti | admin
  attivo     INTEGER NOT NULL DEFAULT 1,
  creato_il  TEXT NOT NULL
);

-- codici di attivazione: si conserva solo lo SHA-256 del codice
CREATE TABLE IF NOT EXISTS codici (
  hash            TEXT PRIMARY KEY,
  utente_id       INTEGER NOT NULL REFERENCES utenti(id),
  creato_il       TEXT NOT NULL,
  scade_il        TEXT NOT NULL,
  usato_il        TEXT,
  dispositivo_id  TEXT
);

CREATE TABLE IF NOT EXISTS dispositivi (
  id            TEXT PRIMARY KEY,
  utente_id     INTEGER NOT NULL REFERENCES utenti(id),
  chiave        TEXT NOT NULL,              -- chiave pubblica SPKI DER, Base64
  nome          TEXT NOT NULL DEFAULT '',
  creato_il     TEXT NOT NULL,
  ultimo_uso    TEXT,
  ultimo_tempo  INTEGER NOT NULL DEFAULT 0, -- ultimo X-HCF-Tempo accettato (anti-ripetizione)
  revocato_il   TEXT
);

CREATE TABLE IF NOT EXISTS risultati (
  id              TEXT PRIMARY KEY,         -- id della partita in calendario.json
  gol_casa        INTEGER NOT NULL DEFAULT 0,   -- "hs" nel JSON
  gol_ospiti      INTEGER NOT NULL DEFAULT 0,   -- "as" nel JSON
  status          TEXT NOT NULL DEFAULT 'DA_INIZIARE',
  v               INTEGER NOT NULL DEFAULT 0,
  aggiornato_il   TEXT,
  utente_id       INTEGER,
  dispositivo_id  TEXT,
  richiesta       TEXT                      -- id dell'ultima richiesta che l'ha modificata
);

CREATE TABLE IF NOT EXISTS meta (
  chiave  TEXT PRIMARY KEY,
  valore  TEXT NOT NULL
);

-- registro di tutte le operazioni: si può solo aggiungere
CREATE TABLE IF NOT EXISTS registro (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  quando          TEXT NOT NULL,
  richiesta       TEXT NOT NULL,
  utente_id       INTEGER,
  utente_nome     TEXT,
  dispositivo_id  TEXT,
  azione          TEXT NOT NULL,
  partita         TEXT,
  prima           TEXT,
  dopo            TEXT,
  esito           TEXT NOT NULL,
  dettaglio       TEXT,
  ip              TEXT,
  agente          TEXT
);
CREATE INDEX IF NOT EXISTS registro_ip ON registro(ip, quando);

CREATE TRIGGER IF NOT EXISTS registro_niente_cancellazioni
BEFORE DELETE ON registro
BEGIN SELECT RAISE(ABORT, 'il registro non si può cancellare'); END;

-- unica modifica ammessa: togliere l'IP (dopo 90 giorni, operazione pianificata del Worker)
CREATE TRIGGER IF NOT EXISTS registro_niente_modifiche
BEFORE UPDATE ON registro
WHEN NOT (NEW.ip IS NULL
          AND NEW.id IS OLD.id AND NEW.quando IS OLD.quando AND NEW.richiesta IS OLD.richiesta
          AND NEW.utente_id IS OLD.utente_id AND NEW.utente_nome IS OLD.utente_nome
          AND NEW.dispositivo_id IS OLD.dispositivo_id AND NEW.azione IS OLD.azione
          AND NEW.partita IS OLD.partita AND NEW.prima IS OLD.prima AND NEW.dopo IS OLD.dopo
          AND NEW.esito IS OLD.esito AND NEW.dettaglio IS OLD.dettaglio AND NEW.agente IS OLD.agente)
BEGIN SELECT RAISE(ABORT, 'il registro non si può modificare'); END;
