#!/usr/bin/env python3
"""Archivio dei risultati: dal servizio Cloudflare a risultati.json (+ file .ics).

Lo usa la GitHub Action .github/workflows/archivia-risultati.yml (ogni ora), ma si può
lanciare anche dal computer:  python3 archivia_risultati.py [--forza]

- Indirizzo del servizio: variabile d'ambiente RISULTATI_API (es.
  https://hcf-risultati.<account>.workers.dev); vuota = non fa niente.
- Se una partita è in corso (PARZIALE, 1T, INTERVALLO, 2T) non scrive niente: si archivia
  a partita finita, così c'è un solo commit per partita (--forza per scrivere comunque).
- risultati.json mantiene ordine e formato (eventi_comuni.testo_risultati); cambia solo se
  cambia almeno un risultato. In quel caso rigenera i .ics con genera_ics.py.
- Con GITHUB_OUTPUT scrive "cambiato=true|false" per la Action.
"""
import json
import os
import sys
import urllib.request

from eventi_comuni import HERE, testo_risultati, scrivi

IN_CORSO = {"PARZIALE", "1T", "INTERVALLO", "2T"}
CAMPI = ("hs", "as", "status")


def esito(cambiato):
    out = os.environ.get("GITHUB_OUTPUT")
    if out:
        with open(out, "a", encoding="utf-8") as f:
            f.write(f"cambiato={'true' if cambiato else 'false'}\n")


def scarica(api):
    req = urllib.request.Request(api.rstrip("/") + "/v1/risultati",
                                 headers={"User-Agent": "HCFondi-archivio-risultati"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read().decode("utf-8"))


def unisci(locale, servizio):
    """(nuovo dizionario per risultati.json, numero di partite cambiate)."""
    remoti = {r["id"]: r for r in servizio.get("results", []) if r.get("id")}
    righe, visti, cambiate = [], set(), 0
    for r in locale.get("results", []):
        rid = r.get("id")
        if rid in remoti:
            visti.add(rid)
            nuovo = dict(r)
            for k in CAMPI:
                nuovo[k] = remoti[rid][k]
            if any(r.get(k) != nuovo[k] for k in CAMPI):
                cambiate += 1
            righe.append(nuovo)
        else:
            righe.append(r)
    for rid in sorted(set(remoti) - visti):          # partite nuove (id con la data in testa)
        righe.append({"id": rid, **{k: remoti[rid][k] for k in CAMPI}})
        cambiate += 1
    nuovo = {k: v for k, v in locale.items() if k != "results"}
    if cambiate:
        nuovo["updated"] = servizio.get("updated") or nuovo.get("updated", "")
    nuovo["results"] = righe
    return nuovo, cambiate


def main():
    forza = "--forza" in sys.argv
    api = os.environ.get("RISULTATI_API", "").strip()
    if not api:
        print("RISULTATI_API non impostata: niente da archiviare.")
        esito(False)
        return
    servizio = scarica(api)
    in_corso = [r["id"] for r in servizio.get("results", []) if r.get("status") in IN_CORSO]
    if in_corso and not forza:
        print("Partite in corso, si archivia più tardi:", ", ".join(in_corso))
        esito(False)
        return
    with open(os.path.join(HERE, "risultati.json"), encoding="utf-8") as f:
        locale = json.load(f)
    nuovo, cambiate = unisci(locale, servizio)
    if not cambiate:
        print("risultati.json già aggiornato.")
        esito(False)
        return
    scrivi("risultati.json", testo_risultati(nuovo))
    import genera_ics
    genera_ics.main()
    print(f"risultati.json aggiornato ({cambiate} partite) e .ics rigenerati.")
    esito(True)


if __name__ == "__main__":
    main()
