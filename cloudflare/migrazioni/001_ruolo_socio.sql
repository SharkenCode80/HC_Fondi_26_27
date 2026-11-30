-- 30/11/2026: il ruolo "segnapunti" diventa "socio" (ruoli: socio, admin).
-- Applicata una volta con: npx wrangler@4.169.1 d1 execute hcf-risultati --remote --file=migrazioni/001_ruolo_socio.sql
INSERT INTO registro (quando, richiesta, utente_nome, azione, esito, dettaglio)
SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 'migrazione-001', 'admin', 'MIGRAZIONE', 'OK',
       'ruolo segnapunti -> socio: ' || COUNT(*) || ' utenti'
FROM utenti WHERE ruolo = 'segnapunti';
UPDATE utenti SET ruolo = 'socio' WHERE ruolo = 'segnapunti';
