#!/usr/bin/env python3
"""Amministrazione del servizio risultati HC Fondi (Cloudflare Worker, vedi cloudflare/).

Uso:
  python3 gestione_risultati.py utenti                      utenti e telefoni
  python3 gestione_risultati.py nuovo-utente "Mario Rossi"  nuovo segnapunti (--admin: amministratore)
  python3 gestione_risultati.py ruolo ID segnapunti|admin   cambia il ruolo
  python3 gestione_risultati.py codice ID [--ore 48]        codice di attivazione (monouso)
  python3 gestione_risultati.py disattiva ID | riattiva ID  utente escluso / riammesso
  python3 gestione_risultati.py revoca d_XXXX               telefono escluso per sempre
  python3 gestione_risultati.py registro [--ultime 50]      ultime operazioni
  python3 gestione_risultati.py esporta-registro [FILE]     copia locale del registro (solo righe nuove)
  python3 gestione_risultati.py importa [risultati.json]    carica i risultati nel servizio
  python3 gestione_risultati.py risultati                   risultati pubblicati dal servizio

Configurazione (mai nel repository):
  ~/.config/hcf-risultati/config.json  {"api": "https://hcf-risultati.<account>.workers.dev",
                                        "admin_token": "..."}   (permessi 600)
  oppure le variabili d'ambiente HCF_API e HCF_ADMIN_TOKEN.
Il token non viene mai stampato.
"""
import argparse
import json
import os
import stat
import sys
import urllib.error
import urllib.request
from datetime import datetime
from zoneinfo import ZoneInfo

HERE = os.path.dirname(os.path.abspath(__file__))
CONFIG = os.path.expanduser("~/.config/hcf-risultati/config.json")
REGISTRO_LOCALE = os.path.join(HERE, "Documenti", "registro-risultati.jsonl")


def configurazione():
    cfg = {}
    if os.path.exists(CONFIG):
        if os.stat(CONFIG).st_mode & (stat.S_IRWXG | stat.S_IRWXO):
            print(f"Attenzione: {CONFIG} è leggibile da altri utenti (chmod 600 {CONFIG})", file=sys.stderr)
        with open(CONFIG, encoding="utf-8") as f:
            cfg = json.load(f)
    api = os.environ.get("HCF_API") or cfg.get("api", "")
    token = os.environ.get("HCF_ADMIN_TOKEN") or cfg.get("admin_token", "")
    if not api:
        sys.exit(f"Indirizzo del servizio mancante: impostalo in {CONFIG} (\"api\") o in HCF_API.")
    return api.rstrip("/"), token


def chiama(metodo, percorso, dati=None, admin=True):
    api, token = configurazione()
    if admin and not token:
        sys.exit(f"Token amministratore mancante: impostalo in {CONFIG} (\"admin_token\") o in HCF_ADMIN_TOKEN.")
    corpo = None if dati is None else json.dumps(dati).encode("utf-8")
    req = urllib.request.Request(api + percorso, data=corpo, method=metodo)
    req.add_header("User-Agent", "HCFondi-gestione-risultati")
    if corpo is not None:
        req.add_header("Content-Type", "application/json; charset=utf-8")
    if admin:
        req.add_header("Authorization", "Bearer " + token)
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        try:
            msg = json.loads(e.read().decode("utf-8")).get("messaggio", "")
        except ValueError:
            msg = ""
        sys.exit(f"Errore {e.code}: {msg or e.reason}")
    except urllib.error.URLError as e:
        sys.exit(f"Servizio non raggiungibile: {e.reason}")


def cmd_utenti(a):
    for u in chiama("GET", "/v1/admin/utenti")["utenti"]:
        stato = "attivo" if u["attivo"] else "DISATTIVATO"
        print(f'{u["id"]:>3}  {u["nome"]}  ({u["ruolo"]}, {stato}, creato {u["creato_il"][:10]})')
        for d in u["dispositivi"]:
            rev = f'  REVOCATO {ora_italiana(d["revocato_il"])[:16]}' if d["revocato_il"] else ""
            print(f'       {d["id"]}  {d["nome"] or "-"}  attivato {ora_italiana(d["creato_il"])[:16]}  '
                  f'ultimo uso {ora_italiana(d["ultimo_uso"])[:16]}{rev}')


def cmd_nuovo_utente(a):
    r = chiama("POST", "/v1/admin/utenti", {"nome": a.nome, "ruolo": "admin" if a.admin else "segnapunti"})
    print(f'Utente {r["id"]}: {r["nome"]} ({r["ruolo"]}). Ora crea il codice: '
          f'python3 gestione_risultati.py codice {r["id"]}')


def cmd_codice(a):
    r = chiama("POST", f"/v1/admin/utenti/{a.id}/codice", {"ore": a.ore})
    print(f'Codice per {r["utente"]}:  {r["codice"]}')
    print(f'Valido fino al {ora_italiana(r["scade_il"])[:16]}, una sola volta. '
          "Comunicalo a voce o in un messaggio privato: non viene più mostrato.")


def cmd_attivo(a, azione):
    r = chiama("POST", f"/v1/admin/utenti/{a.id}/{azione}", {})
    print(f'{r["nome"]}: {"attivo" if r["attivo"] else "disattivato"}')


def cmd_ruolo(a):
    r = chiama("POST", f"/v1/admin/utenti/{a.id}/ruolo", {"ruolo": a.ruolo})
    print(f'{r["nome"]}: {r["ruolo"]}')


def cmd_revoca(a):
    r = chiama("POST", f"/v1/admin/dispositivi/{a.id}/revoca", {})
    print(f'Telefono {r["id"]} revocato ({r["revocato_il"][:16]}).')


def ora_italiana(iso):
    """'2026-11-30T13:18:15.123Z' -> '30/11/2026 14:18:15' (Europe/Rome)."""
    if not iso:
        return "-"
    d = datetime.fromisoformat(iso.replace("Z", "+00:00"))
    return d.astimezone(ZoneInfo("Europe/Rome")).strftime("%d/%m/%Y %H:%M:%S")


def stampa_riga(r):
    chi = r["utente_nome"] or "-"
    disp = f' [{r["dispositivo_id"]}]' if r["dispositivo_id"] else ""
    dettagli = " ".join(x for x in (
        r["partita"] or "",
        f'{r["prima"] or "-"} -> {r["dopo"] or "-"}' if r["prima"] or r["dopo"] else "",
        r["dettaglio"] or "") if x)
    print(f'{r["id"]:>6}  {ora_italiana(r["quando"])}  {r["azione"]:<18} {r["esito"]:<9} {chi}{disp}  {dettagli}')


def tutte_le_righe(dopo=0):
    righe = []
    while True:
        blocco = chiama("GET", f"/v1/admin/registro?dopo={dopo}&limite=1000")["righe"]
        righe += blocco
        if len(blocco) < 1000:
            return righe
        dopo = blocco[-1]["id"]


def cmd_registro(a):
    righe = tutte_le_righe()
    for r in righe[-a.ultime:]:
        stampa_riga(r)


def cmd_esporta(a):
    nome = a.file or REGISTRO_LOCALE
    ultimo = 0
    if os.path.exists(nome):
        with open(nome, encoding="utf-8") as f:
            for riga in f:
                if riga.strip():
                    ultimo = max(ultimo, json.loads(riga)["id"])
    nuove = tutte_le_righe(ultimo)
    os.makedirs(os.path.dirname(os.path.abspath(nome)), exist_ok=True)
    with open(nome, "a", encoding="utf-8") as f:
        for r in nuove:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    print(f"{len(nuove)} righe nuove aggiunte a {nome}")


def cmd_importa(a):
    with open(a.file, encoding="utf-8") as f:
        ris = json.load(f)
    voci = [r for r in ris.get("results", []) if r.get("id")]
    r = chiama("POST", "/v1/admin/importa", {"results": voci, "updated": ris.get("updated", "")})
    print(f'Importate {r["importate"]}, invariate {r["invariate"]}, scartate {len(r["scartate"])}')
    for s in r["scartate"]:
        print(f'  scartata {s["id"]}: {s["motivo"]}')


def cmd_risultati(a):
    r = chiama("GET", "/v1/risultati", admin=False)
    print(f'Aggiornati: {r.get("updated", "")}')
    for x in r["results"]:
        if x["status"] != "DA_INIZIARE":
            print(f'  {x["id"]:<34} {x["hs"]:>3}-{x["as"]:<3} {x["status"]:<11} v{x["v"]}')


def main():
    p = argparse.ArgumentParser(description="Amministrazione del servizio risultati HC Fondi")
    s = p.add_subparsers(dest="cmd", required=True)
    s.add_parser("utenti").set_defaults(f=cmd_utenti)
    x = s.add_parser("nuovo-utente"); x.add_argument("nome"); x.add_argument("--admin", action="store_true")
    x.set_defaults(f=cmd_nuovo_utente)
    x = s.add_parser("codice"); x.add_argument("id", type=int); x.add_argument("--ore", type=int, default=48)
    x.set_defaults(f=cmd_codice)
    x = s.add_parser("disattiva"); x.add_argument("id", type=int); x.set_defaults(f=lambda a: cmd_attivo(a, "disattiva"))
    x = s.add_parser("riattiva"); x.add_argument("id", type=int); x.set_defaults(f=lambda a: cmd_attivo(a, "riattiva"))
    x = s.add_parser("revoca"); x.add_argument("id"); x.set_defaults(f=cmd_revoca)
    x = s.add_parser("ruolo"); x.add_argument("id", type=int); x.add_argument("ruolo", choices=["segnapunti", "admin"])
    x.set_defaults(f=cmd_ruolo)
    x = s.add_parser("registro"); x.add_argument("--ultime", type=int, default=50); x.set_defaults(f=cmd_registro)
    x = s.add_parser("esporta-registro"); x.add_argument("file", nargs="?"); x.set_defaults(f=cmd_esporta)
    x = s.add_parser("importa"); x.add_argument("file", nargs="?", default=os.path.join(HERE, "risultati.json"))
    x.set_defaults(f=cmd_importa)
    s.add_parser("risultati").set_defaults(f=cmd_risultati)
    a = p.parse_args()
    a.f(a)


if __name__ == "__main__":
    main()
