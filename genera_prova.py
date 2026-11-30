#!/usr/bin/env python3
"""Pagine di prova del servizio risultati: prova.html e prova-mobile.html.

Copie di index.html e mobile.html che leggono i risultati dal servizio Cloudflare
(attributo data-servizio su js/aggiornamento.js), con fascia "PAGINA DI PROVA",
noindex e scelta completa/cellulare tra le due pagine di prova.
Rigenerarle dopo ogni modifica a index.html / mobile.html (e dopo aggiorna_versione.py):

  python3 genera_prova.py https://hcf-risultati.<account>.workers.dev
  python3 genera_prova.py            # riusa l'indirizzo già scritto in prova.html
"""
import os
import re
import sys

from eventi_comuni import HERE, scrivi

COPPIE = (("index.html", "prova.html"), ("mobile.html", "prova-mobile.html"))
AVVISO = ('<p class="avviso-prova">🧪 PAGINA DI PROVA — risultati dal servizio Cloudflare, '
          'non ufficiali. Sito ufficiale: <a href="index.html">tabellone</a></p>')


def servizio_attuale():
    try:
        with open(os.path.join(HERE, "prova.html"), encoding="utf-8") as f:
            m = re.search(r'data-servizio="([^"]*)"', f.read())
            return m.group(1) if m else ""
    except FileNotFoundError:
        return ""


def converti(testo, servizio):
    def sost(vecchio, nuovo, conta=1):
        nonlocal testo
        n = testo.count(vecchio)
        if n != conta:
            sys.exit(f"genera_prova: atteso {conta}x {vecchio!r}, trovato {n}x")
        testo = testo.replace(vecchio, nuovo)
    sost('<meta charset="UTF-8">', '<meta charset="UTF-8">\n<meta name="robots" content="noindex">')
    testo, n = re.subn(r'<script src="js/vista\.js\?v=([^"]+)"></script>',
                       r'<script src="js/vista.js?v=\1" data-full="prova.html" data-mobile="prova-mobile.html"></script>',
                       testo)
    testo, m = re.subn(r'<script src="js/aggiornamento\.js\?v=([^"]+)"></script>',
                       rf'<script src="js/aggiornamento.js?v=\1" data-servizio="{servizio}"></script>', testo)
    if n != 1 or m != 1:
        sys.exit("genera_prova: tag di vista.js o aggiornamento.js non trovati")
    testo = testo.replace('href="mobile.html?v=mobile"', 'href="prova-mobile.html?v=mobile"')
    testo = testo.replace('href="index.html?v=full"', 'href="prova.html?v=full"')
    testo, k = re.subn(r"(<body[^>]*>)", lambda x: x.group(1) + "\n" + AVVISO, testo, count=1)
    if k != 1:
        sys.exit("genera_prova: <body> non trovato")
    return testo


def main():
    servizio = (sys.argv[1] if len(sys.argv) > 1 else servizio_attuale()).rstrip("/")
    if not re.match(r"^https://[\w.-]+$", servizio) and not servizio.startswith("http://localhost"):
        sys.exit("Uso: python3 genera_prova.py https://hcf-risultati.<account>.workers.dev")
    for sorgente, dest in COPPIE:
        with open(os.path.join(HERE, sorgente), encoding="utf-8") as f:
            scrivi(dest, converti(f.read(), servizio))
        print(f"{dest} <- {sorgente} (servizio {servizio})")


if __name__ == "__main__":
    main()
