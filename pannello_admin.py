#!/usr/bin/env python3
"""Pannello di amministrazione del servizio risultati, solo sul proprio computer.

  python3 pannello_admin.py            # apre il browser su http://127.0.0.1:8765/
  python3 pannello_admin.py --porta 9000 --no-browser

Cosa fa: utenti e telefoni, azioni di ogni utente (registro), nuovo utente, nuovo codice
(annulla quelli vecchi non usati), "telefono perso" (revoca tutti i telefoni dell'utente e
crea un codice nuovo), revoca di un singolo telefono, disattiva / riattiva, avvisi,
correzione di un risultato, registro completo in CSV. È la stessa pagina del pannello
online (Worker hcf-admin dietro Cloudflare Access): questo è il modo di riserva.

Sicurezza:
- ascolta solo su 127.0.0.1 (non raggiungibile da altri computer);
- il token amministratore resta in questo processo (letto da ~/.config/hcf-risultati/
  config.json come gestione_risultati.py) e non arriva mai al browser;
- il browser deve presentare una chiave di sessione casuale, diversa a ogni avvio, che
  il pannello passa nell'indirizzo aperto (#chiave=...);
- controllo di Host e Origin (niente pagine esterne che usano il pannello) e solo le
  operazioni di amministrazione previste.
Pagina: cartella pannello/ (index.html, pannello.css, pannello.js).
"""
import argparse
import hmac
import json
import os
import re
import secrets
import sys
import urllib.error
import urllib.request
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from gestione_risultati import configurazione

HERE = os.path.dirname(os.path.abspath(__file__))
CARTELLA = os.path.join(HERE, "pannello")
FILE = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/pannello.css": ("pannello.css", "text/css; charset=utf-8"),
    "/pannello.js": ("pannello.js", "text/javascript; charset=utf-8"),
}
# operazioni inoltrate al servizio: (metodo, percorso senza query)
CONSENTITE = [
    ("GET", re.compile(r"^/v1/admin/utenti$")),
    ("POST", re.compile(r"^/v1/admin/utenti$")),
    ("POST", re.compile(r"^/v1/admin/utenti/\d+/(codice|disattiva|riattiva|ruolo)$")),
    ("POST", re.compile(r"^/v1/admin/dispositivi/d_[A-Z0-9]{8,32}/revoca$")),
    ("GET", re.compile(r"^/v1/admin/registro$")),
    ("GET", re.compile(r"^/v1/admin/avvisi$")),
    ("POST", re.compile(r"^/v1/admin/risultati/[0-9]{8}-[0-9]{4}-[A-Za-z0-9-]+$")),
    ("GET", re.compile(r"^/v1/risultati$")),
]
QUERY_AMMESSE = {
    "/v1/admin/registro": re.compile(r"^(?:(?:utente|limite|dopo|ultime)=\d+&?)*$"),
    "/v1/admin/avvisi": re.compile(r"^(?:ore=\d+)?$"),
}


class Pannello(BaseHTTPRequestHandler):
    server_version = "PannelloHCF"
    chiave = ""
    porta = 0
    api = ""
    token = ""

    def log_message(self, fmt, *args):            # niente log di ogni richiesta
        pass

    def rispondi(self, stato, corpo, tipo="application/json; charset=utf-8"):
        dati = corpo if isinstance(corpo, bytes) else json.dumps(corpo, ensure_ascii=False).encode("utf-8")
        self.send_response(stato)
        self.send_header("Content-Type", tipo)
        self.send_header("Content-Length", str(len(dati)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy",
                         "default-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'")
        self.end_headers()
        self.wfile.write(dati)

    def host_valido(self):
        consentiti = {f"127.0.0.1:{self.porta}", f"localhost:{self.porta}"}
        if self.headers.get("Host", "") not in consentiti:
            return False
        origine = self.headers.get("Origin")
        return origine is None or origine in {"http://" + h for h in consentiti}

    def do_GET(self):
        self.gestisci("GET")

    def do_POST(self):
        self.gestisci("POST")

    def gestisci(self, metodo):
        if not self.host_valido():
            return self.rispondi(403, {"messaggio": "Richiesta non ammessa."})
        percorso, _, query = self.path.partition("?")
        if metodo == "GET" and percorso in FILE:
            nome, tipo = FILE[percorso]
            with open(os.path.join(CARTELLA, nome), "rb") as f:
                return self.rispondi(200, f.read(), tipo)
        if metodo == "GET" and percorso == "/calendario.json":
            with open(os.path.join(HERE, "calendario.json"), "rb") as f:
                return self.rispondi(200, f.read())
        if not percorso.startswith("/api/"):
            return self.rispondi(404, {"messaggio": "Non trovato."})
        if not hmac.compare_digest(self.headers.get("X-Pannello", ""), self.chiave):
            return self.rispondi(401, {"messaggio": "Chiave di sessione mancante: riapri il pannello dal terminale."})
        remoto = percorso[len("/api"):]
        if not any(m == metodo and r.match(remoto) for m, r in CONSENTITE):
            return self.rispondi(403, {"messaggio": "Operazione non prevista dal pannello."})
        if query and not (remoto in QUERY_AMMESSE and QUERY_AMMESSE[remoto].match(query)):
            return self.rispondi(400, {"messaggio": "Parametri non ammessi."})
        corpo = None
        if metodo == "POST":
            n = int(self.headers.get("Content-Length") or 0)
            if n > 4096:
                return self.rispondi(413, {"messaggio": "Richiesta troppo grande."})
            corpo = self.rfile.read(n) if n else b"{}"
            try:
                json.loads(corpo)
            except ValueError:
                return self.rispondi(400, {"messaggio": "JSON non valido."})
        self.inoltra(metodo, remoto + ("?" + query if query else ""), corpo)

    def inoltra(self, metodo, percorso, corpo):
        req = urllib.request.Request(self.api + percorso, data=corpo, method=metodo)
        req.add_header("User-Agent", "HCFondi-pannello-admin")
        req.add_header("Authorization", "Bearer " + self.token)
        if corpo is not None:
            req.add_header("Content-Type", "application/json; charset=utf-8")
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return self.rispondi(r.status, r.read())
        except urllib.error.HTTPError as e:
            return self.rispondi(e.code, e.read())
        except urllib.error.URLError as e:
            return self.rispondi(502, {"messaggio": f"Servizio non raggiungibile: {e.reason}"})


def main():
    p = argparse.ArgumentParser(description="Pannello di amministrazione del servizio risultati")
    p.add_argument("--porta", type=int, default=8765)
    p.add_argument("--no-browser", action="store_true")
    a = p.parse_args()
    api, token = configurazione()
    if not token:
        sys.exit("Token amministratore mancante (~/.config/hcf-risultati/config.json).")
    Pannello.chiave = secrets.token_urlsafe(24)
    Pannello.porta = a.porta
    Pannello.api = api
    Pannello.token = token
    server = ThreadingHTTPServer(("127.0.0.1", a.porta), Pannello)
    indirizzo = f"http://127.0.0.1:{a.porta}/#chiave={Pannello.chiave}"
    print(f"Pannello attivo per {api}")
    print(f"Apri: {indirizzo}")
    print("Ctrl+C per chiudere.", flush=True)
    if not a.no_browser:
        webbrowser.open(indirizzo)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nPannello chiuso.")


if __name__ == "__main__":
    main()
