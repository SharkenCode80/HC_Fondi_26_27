/* ==========================================================================
   Pannello di amministrazione del servizio risultati. Due modi, stessa pagina:
   - ONLINE (Worker hcf-admin su Cloudflare): l'utente è già passato dal login
     di Cloudflare Access; le API (/api/...) si chiamano con "X-Pannello: online".
   - LOCALE (python3 pannello_admin.py su 127.0.0.1): le API passano dal server
     locale, che aggiunge il token; qui c'è solo la chiave di sessione ricevuta
     nell'indirizzo (#chiave=...), diversa a ogni avvio.
   In nessuno dei due casi la pagina contiene segreti.
   ========================================================================== */
(function(){
  "use strict";

  var ONLINE = !/^(127\.0\.0\.1|localhost)$/.test(location.hostname);
  var CHIAVE = (location.hash.match(/chiave=([\w-]+)/) || [])[1] || "";
  try{
    if(CHIAVE) sessionStorage.setItem("pannello_chiave", CHIAVE);
    else CHIAVE = sessionStorage.getItem("pannello_chiave") || "";
  }catch(e){}
  if(location.hash) history.replaceState(null, "", location.pathname);   // la chiave non resta nella barra

  var STATI = { DA_INIZIARE:"Da iniziare", "1T":"I Tempo", INTERVALLO:"Intervallo", "2T":"II Tempo",
                PARZIALE:"Parziale", FINE:"Finale" };
  var AZIONI = {
    ATTIVAZIONE:"Attivazione telefono", RISULTATO:"Risultato", IO:"Verifica telefono",
    REGISTRO:"Lettura registro (app)", IMPORT:"Importazione", ADMIN:"Accesso amministratore",
    ADMIN_ELENCO:"Elenco utenti", ADMIN_NUOVO_UTENTE:"Nuovo utente", ADMIN_CODICE:"Nuovo codice",
    ADMIN_DISATTIVA:"Utente disattivato", ADMIN_RIATTIVA:"Utente riattivato", ADMIN_REVOCA:"Telefono revocato",
    ADMIN_REGISTRO:"Lettura registro (admin)", INTERNO:"Errore del servizio",
    ADMIN_RISULTATO:"Correzione risultato", ADMIN_AVVISI:"Lettura avvisi", ADMIN_ACCESSO:"Accesso al pannello online"
  };
  var LETTURE = { IO:1, REGISTRO:1, ADMIN_ELENCO:1, ADMIN_REGISTRO:1, ADMIN_AVVISI:1 };

  var $ = function(id){ return document.getElementById(id); };
  var utenti = [], telefoni = {}, partite = {}, categorie = {}, sigle = {};

  // ---------------------------------------------------------------- utilità
  function el(tag, attr, figli){
    var e = document.createElement(tag);
    if(attr) Object.keys(attr).forEach(function(k){
      if(k === "class") e.className = attr[k];
      else if(k === "text") e.textContent = attr[k];
      else if(k.slice(0, 2) === "on") e.addEventListener(k.slice(2), attr[k]);
      else e.setAttribute(k, attr[k]);
    });
    (figli || []).forEach(function(f){ if(f != null) e.appendChild(typeof f === "string" ? document.createTextNode(f) : f); });
    return e;
  }
  function ora(iso){
    if(!iso) return "–";
    return new Date(iso).toLocaleString("it-IT", { timeZone:"Europe/Rome", day:"2-digit", month:"2-digit",
      year:"numeric", hour:"2-digit", minute:"2-digit", second:"2-digit" });
  }
  function avviso(testo, ok){
    var a = $("avviso");
    a.textContent = testo; a.hidden = !testo; a.className = "avviso" + (ok ? " ok" : "");
    if(ok) setTimeout(function(){ if(a.textContent === testo) a.hidden = true; }, 6000);
  }
  function api(metodo, percorso, corpo){
    return fetch("/api" + percorso, {
      method: metodo, cache: "no-store",
      headers: { "X-Pannello": ONLINE ? "online" : CHIAVE, "Content-Type": "application/json" },
      body: corpo === undefined ? undefined : JSON.stringify(corpo)
    }).then(function(r){
      return r.json().catch(function(){ return {}; }).then(function(j){
        if(!r.ok) throw new Error(j.messaggio || ("Errore " + r.status));
        return j;
      });
    });
  }
  function punteggio(x){
    if(!x) return "–";
    return x.hs + "-" + x.as + " " + (STATI[x.status] || x.status || "");
  }
  function partita(id){
    var m = partite[id];
    if(!m) return id;
    return (categorie[m.cat] || m.cat) + " · " + (sigle[m.home] || m.home) + "–" + (sigle[m.away] || m.away) +
           " · " + m.date + (m.time ? " " + m.time : "");
  }
  function leggi(t){ try{ return t ? JSON.parse(t) : null; }catch(e){ return null; } }

  // note leggibili per le operazioni senza partita (attivazioni, codici, utenti)
  var VOCI = { nome_dispositivo:"telefono", scade_il:"scade il", codici_annullati:"codici annullati",
               dispositivi_revocati:"telefoni revocati", ruolo:"ruolo", attivo:"attivo", nome:"nome" };
  function descrivi(o){
    if(!o || typeof o !== "object") return "";
    return Object.keys(o).filter(function(k){ return VOCI[k]; }).map(function(k){
      var v = o[k];
      if(k === "scade_il") v = ora(v);
      if(k === "attivo") v = v ? "sì" : "no";
      return VOCI[k] + ": " + v;
    }).join(" · ");
  }

  // ---------------------------------------------------------------- utenti
  function disegnaUtenti(){
    var box = $("utenti");
    box.textContent = "";
    var spenti = $("mostra-spenti").checked;
    var visibili = utenti.filter(function(u){ return spenti || u.attivo; });
    if(!visibili.length){ box.appendChild(el("p", { class:"vuoto", text:"Nessun utente attivo: creane uno qui sopra." })); return; }
    visibili.forEach(function(u){
      var attivi = u.dispositivi.filter(function(d){ return !d.revocato_il; });
      var lista = el("ul", { class:"telefoni" }, u.dispositivi.length ? u.dispositivi.slice().reverse().map(function(d){
        return el("li", { class: d.revocato_il ? "revocato" : "" }, [
          el("span", null, [d.nome || d.id, el("small", { text:
            (d.revocato_il ? "revocato il " + ora(d.revocato_il) : "attivato il " + ora(d.creato_il) +
             " · ultimo uso " + ora(d.ultimo_uso)) })]),
          d.revocato_il ? null : el("button", { type:"button", class:"btn piccolo pericolo", text:"Revoca",
            onclick: function(){ revocaTelefono(u, d); } })
        ]);
      }) : [el("li", { class:"vuoto", text:"Nessun telefono attivato" })]);
      var attesa = (u.codici_in_attesa || []).map(function(k){
        return el("span", { class:"etichetta attesa", text:"codice valido fino al " + ora(k.scade_il) });
      });
      box.appendChild(el("article", { class:"utente" + (u.attivo ? "" : " spento") }, [
        el("div", { class:"utente-testa" }, [
          el("span", { class:"utente-nome", text:u.nome }),
          el("span", { class:"etichetta " + (u.attivo ? "attivo" : "spento"), text: u.attivo ? "attivo" : "disattivato" })
        ]),
        el("div", { class:"in-linea" }, [el("span", { class:"etichetta" + (u.ruolo === "admin" ? " admin" : ""),
          text: u.ruolo === "admin" ? "Admin" : "Segnapunti" })].concat(attesa)),
        lista,
        el("div", { class:"azioni-utente" }, [
          el("button", { type:"button", class:"btn piccolo", text:"Azioni", onclick: function(){
            $("filtro-utente").value = String(u.id);
            if($("registro-box").open) caricaRegistro(); else $("registro-box").open = true;   // "toggle" carica
            $("registro-box").scrollIntoView({ behavior:"smooth" }); } }),
          el("button", { type:"button", class:"btn piccolo", text:"Nuovo codice", onclick: function(){ nuovoCodice(u, false); } }),
          attivi.length ? el("button", { type:"button", class:"btn piccolo pericolo", text:"Telefono perso",
            onclick: function(){ nuovoCodice(u, true); } }) : null,
          el("button", { type:"button", class:"btn piccolo", text: u.ruolo === "admin" ? "Rendi segnapunti" : "Rendi admin",
            onclick: function(){ cambiaRuolo(u); } }),
          el("button", { type:"button", class:"btn piccolo" + (u.attivo ? " pericolo" : ""),
            text: u.attivo ? "Disattiva" : "Riattiva", onclick: function(){ cambiaStato(u); } })
        ])
      ]));
    });
  }

  function aggiornaFiltro(){
    var sel = $("filtro-utente"), prima = sel.value;
    sel.textContent = "";
    sel.appendChild(el("option", { value:"", text:"Tutti" }));
    utenti.forEach(function(u){ sel.appendChild(el("option", { value:String(u.id), text:u.nome })); });
    sel.value = prima;
  }

  function caricaUtenti(){
    return api("GET", "/v1/admin/utenti").then(function(j){
      utenti = j.utenti; telefoni = {};
      utenti.forEach(function(u){ u.dispositivi.forEach(function(d){ telefoni[d.id] = d.nome || d.id; }); });
      disegnaUtenti(); aggiornaFiltro();
    });
  }

  // ---------------------------------------------------------------- azioni
  function mostraCodice(r, perso){
    $("codice-utente").textContent = r.utente;
    $("codice-testo").textContent = r.codice;
    var note = ["Valido una sola volta, fino al " + ora(r.scade_il) + "."];
    if(r.codici_annullati) note.push("Annullati " + r.codici_annullati + " codici precedenti non usati.");
    if(perso) note.push("Telefoni revocati: " + r.dispositivi_revocati + ".");
    $("codice-nota").textContent = note.join(" ");
    $("dialogo-codice").showModal();
  }

  function nuovoCodice(u, perso){
    var domanda = perso
      ? "Telefono perso di " + u.nome + ":\n- tutti i suoi telefoni vengono revocati subito;\n" +
        "- i codici non ancora usati vengono annullati;\n- viene creato un codice nuovo.\nProcedere?"
      : "Nuovo codice per " + u.nome + "?\nI codici precedenti non ancora usati vengono annullati " +
        "(i telefoni già attivati restano attivi).";
    if(!confirm(domanda)) return;
    api("POST", "/v1/admin/utenti/" + u.id + "/codice", { ore:48, revoca_dispositivi: !!perso })
      .then(function(r){ mostraCodice(r, perso); return ricarica(); })
      .catch(function(e){ avviso(e.message); });
  }

  function revocaTelefono(u, d){
    if(!confirm("Revocare il telefono «" + (d.nome || d.id) + "» di " + u.nome + "?\n" +
                "Non potrà più inviare risultati; per riattivarlo serve un codice nuovo.")) return;
    api("POST", "/v1/admin/dispositivi/" + d.id + "/revoca", {})
      .then(function(){ avviso("Telefono revocato.", true); return ricarica(); })
      .catch(function(e){ avviso(e.message); });
  }

  function cambiaRuolo(u){
    var nuovo = u.ruolo === "admin" ? "segnapunti" : "admin";
    var nota = nuovo === "admin"
      ? "\n(Per aprire la console serve anche la sua email tra quelle autorizzate in Cloudflare Access.)" : "";
    if(!confirm("Cambiare il ruolo di " + u.nome + " in «" + (nuovo === "admin" ? "Admin" : "Segnapunti") + "»?" + nota)) return;
    api("POST", "/v1/admin/utenti/" + u.id + "/ruolo", { ruolo: nuovo })
      .then(function(){ avviso(u.nome + ": ruolo aggiornato.", true); return ricarica(); })
      .catch(function(e){ avviso(e.message); });
  }

  function cambiaStato(u){
    var azione = u.attivo ? "disattiva" : "riattiva";
    if(!confirm((u.attivo ? "Disattivare " : "Riattivare ") + u.nome + "?" +
                (u.attivo ? "\nTutti i suoi telefoni smettono subito di funzionare." : ""))) return;
    api("POST", "/v1/admin/utenti/" + u.id + "/" + azione, {})
      .then(function(){ avviso(u.nome + (u.attivo ? " disattivato." : " riattivato."), true); return ricarica(); })
      .catch(function(e){ avviso(e.message); });
  }

  // ---------------------------------------------------------------- registro
  function caricaRegistro(){
    if(!$("registro-box").open) return Promise.resolve();
    var u = $("filtro-utente").value, n = $("filtro-righe").value;
    var q = u ? "?utente=" + u + "&limite=" + n : "?ultime=1&limite=" + n;
    return api("GET", "/v1/admin/registro" + q).then(function(j){
      var nascondi = $("nascondi-letture").checked;
      var righe = j.righe.filter(function(r){ return !(nascondi && LETTURE[r.azione]); });
      var corpo = $("registro");
      corpo.textContent = "";
      if(!righe.length){ corpo.appendChild(el("tr", null, [el("td", { colspan:"7", class:"vuoto", text:"Nessuna riga." })])); return; }
      righe.forEach(function(r){
        var prima = leggi(r.prima), dopo = leggi(r.dopo), dettaglio = [];
        if(r.partita) dettaglio.push(el("div", { text: partita(r.partita) }));
        if(r.partita && (prima || dopo)) dettaglio.push(el("div", { class:"cambio", text: punteggio(prima) + " → " + punteggio(dopo) }));
        else if(descrivi(dopo)) dettaglio.push(el("div", { class:"dettaglio", text: descrivi(dopo) }));
        if(r.dettaglio) dettaglio.push(el("div", { class:"dettaglio", text: r.dettaglio }));
        corpo.appendChild(el("tr", null, [
          el("td", { class:"ora", text: ora(r.quando) }),
          el("td", { text: r.utente_nome || "–" }),
          el("td", { text: r.dispositivo_id ? (telefoni[r.dispositivo_id] || r.dispositivo_id) : "–" }),
          el("td", { text: AZIONI[r.azione] || r.azione }),
          el("td", null, dettaglio),
          el("td", null, [el("span", { class:"esito " + r.esito, text: r.esito })]),
          el("td", { class:"dettaglio", text: r.ip || "–" })
        ]));
      });
    });
  }

  // ---------------------------------------------------------------- avvisi
  function caricaAvvisi(){
    return api("GET", "/v1/admin/avvisi?ore=" + $("avvisi-ore").value).then(function(j){
      var box = $("avvisi");
      box.textContent = "";
      if(!j.avvisi.length){ box.appendChild(el("li", { class:"nessuno", text:"Nessun avviso nel periodo." })); return; }
      j.avvisi.forEach(function(a){
        box.appendChild(el("li", { class: a.livello }, [a.testo, a.ultimo ? el("small", { text:"ultimo: " + ora(a.ultimo) }) : null]));
      });
    });
  }

  // ---------------------------------------------------------------- correzione di un risultato
  var risultati = {};
  function caricaRisultati(){
    return api("GET", "/v1/risultati").then(function(j){
      risultati = {};
      (j.results || []).forEach(function(r){ risultati[r.id] = r; });
      var sel = $("corr-partita"), prima = sel.value;
      sel.textContent = "";
      sel.appendChild(el("option", { value:"", text:"— scegli —" }));
      Object.keys(partite).sort().forEach(function(id){
        var r = risultati[id];
        sel.appendChild(el("option", { value:id, text: partita(id) + (r && r.status !== "DA_INIZIARE" ? "  ·  " + punteggio(r) : "") }));
      });
      sel.value = prima;
      mostraAttuale();
    });
  }
  function mostraAttuale(){
    var id = $("corr-partita").value, r = risultati[id] || { hs:0, as:0, status:"DA_INIZIARE", v:0 };
    if(!id){ $("corr-attuale").textContent = "La correzione viene registrata con il tuo nome e il valore precedente."; return; }
    $("corr-hs").value = r.hs; $("corr-as").value = r.as; $("corr-stato").value = r.status;
    $("corr-attuale").textContent = "Valore attuale: " + punteggio(r) + " (versione " + r.v + ").";
  }
  function salvaCorrezione(ev){
    ev.preventDefault();
    var id = $("corr-partita").value;
    if(!id) return;
    var r = risultati[id] || { v:0 };
    var nuovo = { hs: Number($("corr-hs").value), as: Number($("corr-as").value), status: $("corr-stato").value, v: r.v };
    if(!confirm("Correggere " + partita(id) + "\n" + punteggio(r) + "  →  " + punteggio(nuovo) + " ?")) return;
    api("POST", "/v1/admin/risultati/" + encodeURIComponent(id), nuovo)
      .then(function(x){ avviso("Risultato corretto: " + punteggio(x) + ".", true); return caricaRisultati().then(caricaRegistro); })
      .catch(function(e){ avviso(e.message); caricaRisultati(); });
  }

  // ---------------------------------------------------------------- registro completo in CSV
  function csv(v){
    var t = v == null ? "" : String(v);
    return /[";\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
  }
  function scaricaRegistro(){
    var righe = [], pulsante = $("scarica");
    pulsante.disabled = true; pulsante.textContent = "Scarico…";
    function pagina(dopo){
      return api("GET", "/v1/admin/registro?dopo=" + dopo + "&limite=1000").then(function(j){
        righe = righe.concat(j.righe);
        return j.righe.length === 1000 ? pagina(j.righe[j.righe.length - 1].id) : righe;
      });
    }
    pagina(0).then(function(tutte){
      var testa = ["id", "quando (ora italiana)", "chi", "utente_id", "telefono", "azione", "partita", "prima", "dopo", "esito", "dettaglio", "ip"];
      var testo = [testa.join(";")].concat(tutte.map(function(r){
        return [r.id, ora(r.quando), r.utente_nome, r.utente_id, r.dispositivo_id ? (telefoni[r.dispositivo_id] || r.dispositivo_id) : "",
                AZIONI[r.azione] || r.azione, r.partita ? partita(r.partita) : "", r.prima, r.dopo, r.esito, r.dettaglio, r.ip]
          .map(csv).join(";");
      })).join("\r\n");
      var a = el("a", { href: URL.createObjectURL(new Blob(["\ufeff" + testo], { type:"text/csv;charset=utf-8" })),
                        download: "registro-risultati-" + new Date().toISOString().slice(0, 10) + ".csv" });
      document.body.appendChild(a); a.click(); a.remove();
      avviso(tutte.length + " righe scaricate.", true);
    }).catch(function(e){ avviso(e.message); })
      .then(function(){ pulsante.disabled = false; pulsante.textContent = "⬇ Scarica tutto (CSV)"; });
  }

  function ricarica(){
    return caricaUtenti().then(caricaRegistro).then(caricaAvvisi).then(caricaRisultati)
      .catch(function(e){ avviso(e.message); });
  }

  // ---------------------------------------------------------------- avvio
  document.addEventListener("DOMContentLoaded", function(){
    if(!ONLINE && !CHIAVE){ avviso("Apri il pannello dal terminale con: python3 pannello_admin.py"); return; }
    if(ONLINE){
      api("GET", "/io").then(function(j){
        $("chi").textContent = j.email; $("chi").hidden = false; $("esci").hidden = false;
        $("console-chi").textContent = "Accesso alla console: " + (j.amministratori || []).join(", ") + ".";
      }).catch(function(e){ avviso(e.message); });
    }
    $("avvisi-ore").addEventListener("change", function(){ caricaAvvisi().catch(function(e){ avviso(e.message); }); });
    $("corr-partita").addEventListener("change", mostraAttuale);
    $("correzione").addEventListener("submit", salvaCorrezione);
    $("scarica").addEventListener("click", scaricaRegistro);
    $("aggiorna").addEventListener("click", ricarica);
    $("filtro-utente").addEventListener("change", caricaRegistro);
    $("filtro-righe").addEventListener("change", caricaRegistro);
    $("nascondi-letture").addEventListener("change", caricaRegistro);
    $("mostra-spenti").addEventListener("change", disegnaUtenti);
    $("registro-box").addEventListener("toggle", function(){
      if($("registro-box").open) caricaRegistro().catch(function(e){ avviso(e.message); });
    });
    $("chiudi-codice").addEventListener("click", function(){ $("dialogo-codice").close(); $("codice-testo").textContent = ""; });
    $("copia-codice").addEventListener("click", function(){
      navigator.clipboard.writeText($("codice-testo").textContent).then(function(){ avviso("Codice copiato.", true); });
    });
    $("nuovo-utente").addEventListener("submit", function(ev){
      ev.preventDefault();
      var nome = $("nome-utente").value.trim();
      if(!nome) return;
      api("POST", "/v1/admin/utenti", { nome: nome, ruolo: $("ruolo-utente").value })
        .then(function(u){
          $("nome-utente").value = "";
          avviso("Utente «" + u.nome + "» creato: ora premi «Nuovo codice» sulla sua scheda.", true);
          return ricarica();
        })
        .catch(function(e){ avviso(e.message); });
    });
    fetch("/calendario.json").then(function(r){ return r.json(); }).then(function(cal){
      (cal.matches || []).forEach(function(m){ if(m.id) partite[m.id] = m; });
      categorie = cal.categories || {}; sigle = cal.sigle || {};
    }).catch(function(){}).then(ricarica);
  });
})();
