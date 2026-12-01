/* ==========================================================================
   Contatore delle visite (servizio Cloudflare, POST /v1/visita).
   --------------------------------------------------------------------------
   All'apertura della pagina manda UNA richiesta con il solo nome della pagina.
   Niente cookie, niente salvato sul telefono, nessun dato personale: il servizio
   conta le aperture e i dispositivi diversi del giorno.
   Non contano: ricarica della pagina, ritorno con "indietro", aggiornamenti
   automatici dei risultati.
   Indirizzo del servizio: attributo data-servizio del tag <script> (pagine di prova),
   altrimenti SERVIZIO_PREDEFINITO (vuoto = contatore spento; acceso dal 01/12/2026).
   ========================================================================== */
(function(){
  var SERVIZIO_PREDEFINITO = "https://hcf-risultati.hcfondi.workers.dev";
  var tag = document.currentScript;
  var servizio = ((tag && tag.getAttribute("data-servizio")) || SERVIZIO_PREDEFINITO).replace(/\/+$/, "");
  if(!servizio || !navigator.sendBeacon) return;
  try{
    var nav = performance.getEntriesByType && performance.getEntriesByType("navigation")[0];
    if(nav && (nav.type === "reload" || nav.type === "back_forward")) return;
  }catch(e){}
  var pagina = (location.pathname.split("/").pop() || "index.html").replace(/\.html?$/, "") || "index";
  // text/plain: nessuna richiesta preliminare (CORS) e nessuna attesa per la pagina
  function invia(){
    try{
      navigator.sendBeacon(servizio + "/v1/visita", new Blob([JSON.stringify({ p: pagina })], { type: "text/plain" }));
    }catch(e){}
  }
  // dopo il caricamento: se vista.js passa subito all'altra versione (computer/telefono) conta solo quella
  if(document.readyState === "complete") invia();
  else window.addEventListener("load", invia);
})();
