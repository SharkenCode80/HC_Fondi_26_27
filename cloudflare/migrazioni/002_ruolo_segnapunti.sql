-- 30/11/2026: annulla la 001 su richiesta dell'utente: il ruolo resta "segnapunti" (ruoli: segnapunti, admin).
-- Applicata una volta con: npx wrangler@4.169.1 d1 execute hcf-risultati --remote --file=migrazioni/002_ruolo_segnapunti.sql
INSERT INTO registro (quando, richiesta, utente_nome, azione, esito, dettaglio)
SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 'migrazione-002', 'admin', 'MIGRAZIONE', 'OK',
       'ruolo socio -> segnapunti: ' || COUNT(*) || ' utenti'
FROM utenti WHERE ruolo = 'socio';
UPDATE utenti SET ruolo = 'segnapunti' WHERE ruolo = 'socio';
