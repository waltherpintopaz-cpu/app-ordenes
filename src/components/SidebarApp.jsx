import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";
// Leaflet se carga dinamicamente (no en el import estatico del modulo) --
// agregarlo como import normal corrio el orden de evaluacion de chunks del
// bundle y disparaba "can't access lexical declaration before
// initialization" al cargar CUALQUIER pantalla, no solo donde se usa el
// mapa. Cargado perezoso, solo cuando el mapa realmente se va a crear,
// evita por completo ese problema de orden de inicializacion.
let _leafletCargado = null;
async function cargarLeaflet() {
  if (_leafletCargado) return _leafletCargado;
  const [{ default: L }] = await Promise.all([
    import("leaflet"),
    import("leaflet/dist/leaflet.css"),
  ]);
  _leafletCargado = L;
  return L;
}
import { supabase } from "../supabaseClient";
import { esInstalacion as esInstalacionConWifi, linkWifi } from "../services/mensajesCliente";
import logoAmericanet from "../assets/americanet-logo-new-trimmed.png";
import { CreditCard, Trash2, XCircle, RefreshCw, Zap, MapPin, Send, FileText, Rocket, Wifi, Gift, MessageSquare, Tv, ClipboardList, ListChecks, ChevronRight, CheckCircle2, AlertTriangle, Lock, Ban } from "lucide-react";
import { generarContratoPdf, empresaInfoContrato } from "../utils/contratoPdf.js";
import { subirContratoPdf, enviarContratoWhatsapp } from "../utils/contratoEnvio.js";
import { normalizarEtiquetaNodo, NODOS_CONFIG_DEFAULT, cargarNodosConfig, nodosActivosOrdenados, mwNodoMapDesdeConfig, nodoUsuarioRulesDesdeConfig, nodoPasswordRulesDesdeConfig, vlanPorNodoDesdeConfig, nodosMkwAutoDesdeConfig, esDimNodoDesdeConfig, empresaPorNodoDesdeConfig } from "../utils/nodos.js";
import { buscarZonaCobertura } from "../utils/cobertura.js";
import CoberturaMapaModal from "./CoberturaMapaModal.jsx";
import StreetViewThumb from "./StreetViewThumb.jsx";
import PromoPicker from "./PromoPicker.jsx";
import MensajeRapidoPicker from "./MensajeRapidoPicker.jsx";

// ─── Captura temprana de postMessage ─────────────────────────────────────────
// Chatwoot puede enviar el "appContext" apenas el iframe termina de cargar,
// antes de que React monte el componente y enganche su propio listener
// (esta carrera es más notoria en Chrome que en Firefox). Para no perder ese
// primer mensaje, escuchamos "message" desde el instante en que este módulo
// se ejecuta — mucho antes de que exista cualquier componente React — y
// guardamos todo lo que llegue en una cola. El componente, al montar, procesa
// esa cola completa antes de seguir escuchando en vivo.
const __earlyMessageQueue = [];
if (typeof window !== "undefined") {
  window.addEventListener("message", (e) => { __earlyMessageQueue.push(e); });
}

// ─── Constantes ───────────────────────────────────────────────────────────────
const CW_BASE    = "https://chat.americanet.club";
const CW_TOKEN   = "Wm9K5UiCrfJPcgFJrWgxftYv";
// La key de OpenAI ya no vive en el navegador -- el analisis de imagenes
// pasa por el proxy del backend (diagnosticoServicioServer.mjs), que la
// agrega server-side.
const MP_LOGO_URL = "https://vgwbqbzpjlbkmxtfghdm.supabase.co/storage/v1/object/public/logo%20image/Captura%20de%20pantalla%202026-06-26%20145210.png";
const MP_TOKEN   = "mNTO0Z5ynAIsPx7LWBzFX90N";
const MP_DOMAIN  = "1777119384974866697";
// mikrowisp_clientes.nodo (router ID) → número secuencial de nodo para username IPTV
const MP_NODO_SUFFIX = { 1:1, 2:2, 3:3, 5:4, 11:6 };
// Xtream propio (179.43.96.253) — linea fuente dedicada por cliente en vez del
// usuario "ernesto" fijo compartido. Se llama via proxy (server/xtreamProxyServer.mjs
// en EasyPanel), nunca directo desde el navegador: evita mixed-content (panel en
// HTTPS -> Xtream en HTTP) y evita exponer la API key de Xtream en el bundle JS.
const XTREAM_PROXY_URL = String(import.meta.env.VITE_XTREAM_PROXY_URL || "").trim().replace(/\/+$/, "");
const XTREAM_INTERNAL_TOKEN = String(import.meta.env.VITE_XTREAM_INTERNAL_TOKEN || "").trim();
const XTREAM_BOUQUETS_TODOS = [1, 2, 3, 4, 5, 6, 7];
// Token compartido para las rutas protegidas de diagnosticoServicioServer.mjs
// (RUTAS_PROTEGIDAS_INTERNAS: /activar, /suspender, etc). Nombre distinto a
// XTREAM_INTERNAL_TOKEN porque son dos secretos independientes de dos
// servicios distintos -- usar el de Xtream aca enviaba un header vacio
// (VITE_XTREAM_INTERNAL_TOKEN nunca se configuro) y el backend rechazaba la
// llamada sin avisar en los flujos "best-effort" (solo se notó en
// "Corregir ahora" de morosos, que si muestra el error al usuario).
const DIAGNOSTICO_INTERNAL_TOKEN_FE = String(import.meta.env.VITE_DIAGNOSTICO_INTERNAL_TOKEN || "").trim();
// Planes IPTV — cada uno es superset del anterior. 1=TV_BASICO 2=TV_PREMIUN
// 3=PELICULAS 4=SERIES 5=TV_DIGITAL 6=Privado 7=Free.
const PLANES_IPTV = {
  Free: [7],
  Standard: [1, 3, 7],
  Premium: [1, 2, 3, 4, 7],
};
const PLANES_IPTV_NOMBRES = Object.keys(PLANES_IPTV);

/** Crea una linea Xtream dedicada para un cliente (fuente que consumira MaxPlayer). */
async function crearLineaXtreamPropia(usernameBase, maxConnections, expHoras = null, bouquets = XTREAM_BOUQUETS_TODOS) {
  if (!XTREAM_PROXY_URL) throw new Error("Falta configurar VITE_XTREAM_PROXY_URL");
  const rXUser = `src_${usernameBase}`;
  const rXPass = Math.random().toString(36).slice(2, 12);
  const rRes = await fetch(`${XTREAM_PROXY_URL}/api/xtream/create-user`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-App-Token": XTREAM_INTERNAL_TOKEN },
    body: JSON.stringify({
      username: rXUser,
      password: rXPass,
      max_connections: maxConnections,
      ...(expHoras ? { never: false, exp_hours: expHoras } : { never: true }),
      bouquets,
    }),
  });
  const rData = await rRes.json().catch(() => ({}));
  if (!rRes.ok || !rData?.success) {
    throw new Error(rData?.error || `Error Xtream ${rRes.status}`);
  }
  return { xtream_user_id: rData.user_id, xtream_username: rData.username, xtream_password: rData.password };
}

/** Elimina la linea Xtream dedicada de un cliente. No bloquea si falla (limpieza best-effort). */
async function eliminarLineaXtreamPropia(xtreamUserId) {
  if (!xtreamUserId || !XTREAM_PROXY_URL) return;
  try {
    await fetch(`${XTREAM_PROXY_URL}/api/xtream/manage-user`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-App-Token": XTREAM_INTERNAL_TOKEN },
      body: JSON.stringify({ action: "delete", user_id: xtreamUserId }),
    });
  } catch (_) { /* limpieza best-effort */ }
}

/** upsert con reintento si faltan columnas nuevas en Supabase (xtream_user_id, xtream_username, max_connections) */
async function upsertIptvClienteConFallback(payload) {
  let rRow = { ...payload };
  for (let i = 0; i < 5; i += 1) {
    const rRes = await supabase.from("iptv_clientes").upsert(rRow, { onConflict: "dni" });
    if (!rRes.error) return;
    const rMsg = String(rRes.error.message || "");
    const rMatch = rMsg.match(/column ['"]?([a-z_]+)['"]? .*does not exist/i);
    if (rMatch && Object.prototype.hasOwnProperty.call(rRow, rMatch[1])) {
      const rNext = { ...rRow };
      delete rNext[rMatch[1]];
      rRow = rNext;
      continue;
    }
    throw rRes.error;
  }
}
const DIAGNO_BASE = import.meta.env.PROD ? "https://amnet-diagno.0lthka.easypanel.host" : "";
// Antes n8n.americanet.space/webhook/sidebar-proxy -- migrado a nuestro
// propio backend (mismo contrato {nodo,accion,payload,token}) para evitar el
// salto extra de red y la contencion con otros workflows (bot de pagos) que
// corren en esa misma instancia de n8n compartida.
const PROXY_URL = `${DIAGNO_BASE}/api/mikrowisp-proxy`;
// Los tokens de Mikrowisp ya no viven en el navegador -- el backend
// (diagnosticoServicioServer.mjs) inyecta su propio token server-side para
// /api/mikrowisp/* y /api/mikrowisp-nod04/*, sea cual sea el body recibido.
// Sin timeout, un fetch que Mikrowisp/n8n nunca cierra deja el boton
// "Guardando.../Activando..." colgado para siempre (confirmado en vivo: asi
// paso con "Activar servicio" y "Actualizar tambien en Mikrowisp"). El
// AbortController fuerza un error claro a los 25s en vez de una espera
// infinita, para que el catch() de cada boton pueda reactivarlo y avisar.
const MKW_TIMEOUT_MS = 25000;
async function fetchConTimeout(url, opts, ms = MKW_TIMEOUT_MS) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } catch (e) {
    if (e?.name === "AbortError") throw new Error("Tiempo de espera agotado (Mikrowisp no respondió). Intenta de nuevo.");
    throw e;
  } finally {
    clearTimeout(timer);
  }
}
async function mkwDirect(esDim, endpoint, body) {
  const base = DIAGNO_BASE || "";
  const url = esDim ? `${base}/api/mikrowisp-nod04/${endpoint}` : `${base}/api/mikrowisp/${endpoint}`;
  const res = await fetchConTimeout(url, { method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify({ ...body }) });
  const json = await res.json().catch(()=>({}));
  return json;
}
const ESTADOS_IGNORAR = ["pagado","PAGADO","paid","anulado","ANULADO","cancelled","canceled"];
// ─── Tokens por agente ───────────────────────────────────────────────────────
const AGENTES = {
  americanet: [
    { nombre: "Milagros Luna",  token: "WXJWQ21KODUvcllodTFPWW1rVVpOUT09" },
    { nombre: "Walter Pinto",   token: "SEppOWVXR1JRTkdnRm1Zd2t6UzM4QT09" },
    { nombre: "Sofia Rosales",  token: "LzNXSERnUHBMMS91b0NzUGFTVkFkZz09" },
  ],
  dimfiber: [
    { nombre: "Milagros Luna",  token: "SE8xNXBlNzBvR2NFTFlQVWl0Y0psZz09" },
    { nombre: "admin",          token: "YjQ4cmZEZHQyNnBNQ2Z5d0R4R1NnUT09" },
    { nombre: "Cynthia",        token: "a0dyNThoVUVpVkowVmMzdGtZdWErQT09" },
    { nombre: "Rosa",           token: "VlJPODIycXg2R0t2VXVBUk5kQzByZz09" },
  ],
};
// nod06 usa los mismos agentes que americanet
AGENTES.nod06 = AGENTES.americanet;

function getToken(empresa, nombre) {
  const lista = AGENTES[empresa] || AGENTES.americanet;
  return lista.find(a => a.nombre.toLowerCase() === (nombre||"").toLowerCase())?.token || null;
}

const PASARELAS = {
  americanet: ["Depósito bancario","Transferencia Bancaria","Efectivo Oficina/Sucursal","Walter Pinto","Americanet"],
  dimfiber:   ["Pagos DIM","Transferencia Bancaria","Aplicaciones bancarias","Efectivo Oficina/Sucursal","Americanet"],
  nod06:      ["Depósito bancario","Transferencia Bancaria","Efectivo Oficina/Sucursal","Walter Pinto","Americanet"],
};

const DIM_NODOS = new Set(["nod_04","nod_05","nod_06"]);
// Mismos routers de Mikrowisp que el backend ya trata como DIM (ver
// MKW_PROXY_NODOS_DIM en diagnosticoServicioServer.mjs) -- numero crudo de
// router, no la etiqueta "Nod_0X". Antes solo se reconocian 2 casos sueltos
// (nodoNum===5 y el router que resuelva "Nod_06"), lo que hacia que un
// cliente del nodo 11 se mostrara como Americanet aunque el backend ya lo
// consultaba contra el Mikrowisp de DIM.
const NODOS_DIM_RAW = new Set([4, 5, 11]);
// Algunos clientes (sincronizados desde Mikrowisp) guardan el nodo como el
// numero crudo de router ("5") en vez de la etiqueta "Nod_04" — normalizar
// antes de comparar.
const empresaPorNodo = (n) => DIM_NODOS.has(String(normalizarEtiquetaNodo(n) || "").trim().toLowerCase()) ? "DIM" : "Americanet";
const OLT_SSH_API = String(import.meta.env.VITE_OLT_SSH_API || "").trim().replace(/\/$/, "");
const HUAWEI_OLT_SNMP_API = String(import.meta.env.VITE_HUAWEI_OLT_SNMP_API || "").trim().replace(/\/$/, "");
// Nod_01/02/03 son Huawei/SmartOLT (fijo, especifico de Americanet). Cualquier
// otro nodo con SN ONU -- incluidos nombres propios de tenants nuevos como
// "Nodo_05" -- se asume VSOL/SSH si ese servidor esta configurado, sin
// necesidad de listar cada nombre de nodo a mano por tenant.
const NODOS_HUAWEI = new Set(["Nod_01", "Nod_02", "Nod_03"]);
const esNodoOltSsh = (nodo) => !!OLT_SSH_API && !NODOS_HUAWEI.has(String(nodo || ""));

const RANGOS_SENAL_HISTORIAL_SB = [
  { key: "dia", label: "Diario", horas: 24 },
  { key: "semana", label: "Semanal", horas: 24 * 7 },
  { key: "mes", label: "Mensual", horas: 24 * 30 },
  { key: "anio", label: "Anual", horas: 24 * 365 },
];

// ── Grafico de señal RX (igual patron que App.jsx GraficoSenalHistorial) ──
function RangoTabsSB({ rango, setRango }) {
  return (
    <div style={{ display: "flex", gap: 4 }}>
      {RANGOS_SENAL_HISTORIAL_SB.map(r => (
        <button key={r.key} onClick={() => setRango(r.key)} style={{
          padding: "3px 8px", fontSize: 10, fontWeight: 700, borderRadius: 6, cursor: "pointer",
          border: rango === r.key ? "1.5px solid #16a34a" : "1.5px solid #e2e8f0",
          background: rango === r.key ? "#dcfce7" : "#fff", color: rango === r.key ? "#166534" : "#6b7280",
        }}>{r.label}</button>
      ))}
    </div>
  );
}

function fmtFechaSB(t, rango) {
  const d = new Date(t);
  if (rango === "dia") return d.toLocaleTimeString("es-PE", { hour: "2-digit", minute: "2-digit" });
  if (rango === "semana" || rango === "mes") return d.toLocaleDateString("es-PE", { day: "2-digit", month: "2-digit" });
  return d.toLocaleDateString("es-PE", { month: "short", year: "2-digit" });
}

function GraficoSenalHistorialSB({ sn }) {
  const [rango, setRango] = useState("dia");
  const [filas, setFilas] = useState([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!sn) return;
    let cancelado = false;
    setLoading(true);
    const cfg = RANGOS_SENAL_HISTORIAL_SB.find(r => r.key === rango) || RANGOS_SENAL_HISTORIAL_SB[0];
    const desde = new Date(Date.now() - cfg.horas * 3600 * 1000).toISOString();
    supabase.from("senal_onu_historial").select("rx_dbm,medido_en")
      .eq("sn_onu", sn).gte("medido_en", desde).order("medido_en", { ascending: true })
      .then(({ data }) => { if (!cancelado) { setFilas(data || []); setLoading(false); } });
    return () => { cancelado = true; };
  }, [sn, rango]);

  const puntos = useMemo(() => filas.filter(f => f.rx_dbm != null).map(f => ({ t: new Date(f.medido_en).getTime(), rx: Number(f.rx_dbm) })), [filas]);
  const W = 320, H = 160, PAD_L = 38, PAD_R = 10, PAD_T = 10, PAD_B = 22;
  const chart = useMemo(() => {
    if (puntos.length < 2) return null;
    const rxVals = puntos.map(p => p.rx);
    let min = Math.min(...rxVals), max = Math.max(...rxVals);
    if (min === max) { min -= 1; max += 1; }
    const margen = (max - min) * 0.15 || 1;
    min -= margen; max += margen;
    const tMin = puntos[0].t, tMax = puntos[puntos.length - 1].t;
    const x = (t) => PAD_L + ((t - tMin) / (tMax - tMin || 1)) * (W - PAD_L - PAD_R);
    const y = (rx) => PAD_T + (1 - (rx - min) / (max - min)) * (H - PAD_T - PAD_B);
    const d = puntos.map((p, i) => `${i === 0 ? "M" : "L"}${x(p.t).toFixed(1)},${y(p.rx).toFixed(1)}`).join(" ");
    const ticksY = [min, min + (max - min) / 2, max].map(v => ({ v, y: y(v) }));
    const ticksX = Array.from({ length: 4 }, (_, i) => { const t = tMin + ((tMax - tMin) * i) / 3; return { t, x: x(t) }; });
    return { d, ticksY, ticksX, ultimo: puntos[puntos.length - 1], max: Math.max(...rxVals) };
  }, [puntos]);

  return (
    <div style={{ background: "#fff", border: "1px solid #e2e8f0", borderRadius: 10, padding: "10px 12px", marginTop: 8, boxShadow: "0 1px 2px rgba(0,0,0,.04)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6, gap: 6, flexWrap: "wrap" }}>
        <span style={{ fontSize: 10.5, fontWeight: 800, color: "#374151", textTransform: "uppercase", letterSpacing: "0.04em" }}>📈 Historial de señal (Rx)</span>
        <RangoTabsSB rango={rango} setRango={setRango} />
      </div>
      {loading && <div style={{ fontSize: 11, color: "#6b7280", padding: "14px 0" }}>Cargando historial…</div>}
      {!loading && !chart && <div style={{ fontSize: 11, color: "#6b7280", padding: "14px 0" }}>Todavía no hay suficiente historial guardado para este período.</div>}
      {!loading && chart && (
        <>
          <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} style={{ display: "block" }}>
            <defs>
              <linearGradient id={`gradSenalSB-${sn}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#f97316" stopOpacity="0.22" />
                <stop offset="100%" stopColor="#f97316" stopOpacity="0" />
              </linearGradient>
            </defs>
            {chart.ticksY.map((t, i) => (
              <g key={i}>
                <line x1={PAD_L} x2={W - PAD_R} y1={t.y} y2={t.y} stroke="#e5e7eb" strokeWidth="1" />
                <text x={PAD_L - 5} y={t.y + 3} textAnchor="end" fontSize="9" fill="#9ca3af">{t.v.toFixed(1)}</text>
              </g>
            ))}
            {chart.ticksX.map((t, i) => (
              <text key={i} x={t.x} y={H - 6} textAnchor="middle" fontSize="9" fill="#9ca3af">{fmtFechaSB(t.t, rango)}</text>
            ))}
            <path d={`${chart.d} L${(W - PAD_R).toFixed(1)},${(H - PAD_B).toFixed(1)} L${PAD_L},${(H - PAD_B).toFixed(1)} Z`} fill={`url(#gradSenalSB-${sn})`} stroke="none" />
            <path d={chart.d} fill="none" stroke="#f97316" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <div style={{ display: "flex", gap: 14, fontSize: 10.5, color: "#6b7280", marginTop: 2 }}>
            <span><span style={{ display: "inline-block", width: 7, height: 7, background: "#f97316", borderRadius: 2, marginRight: 4 }} />Rx ONU</span>
            <span>Actual: <strong style={{ color: "#374151" }}>{chart.ultimo.rx.toFixed(2)} dBm</strong></span>
            <span>Máximo: <strong style={{ color: "#374151" }}>{chart.max.toFixed(2)} dBm</strong></span>
          </div>
        </>
      )}
    </div>
  );
}

// ── Grafico de trafico Up/Down (igual patron que App.jsx GraficoTrafico) ──
function GraficoTraficoSB({ sn }) {
  const [rango, setRango] = useState("dia");
  const [filas, setFilas] = useState([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!sn) return;
    let cancelado = false;
    setLoading(true);
    const cfg = RANGOS_SENAL_HISTORIAL_SB.find(r => r.key === rango) || RANGOS_SENAL_HISTORIAL_SB[0];
    const desde = new Date(Date.now() - cfg.horas * 3600 * 1000).toISOString();
    supabase.from("trafico_onu_historial").select("up_bps,down_bps,medido_en")
      .eq("sn_onu", sn).gte("medido_en", desde).order("medido_en", { ascending: true })
      .then(({ data }) => { if (!cancelado) { setFilas(data || []); setLoading(false); } });
    return () => { cancelado = true; };
  }, [sn, rango]);

  const puntos = useMemo(() => filas
    .filter(f => f.up_bps != null || f.down_bps != null)
    .map(f => ({ t: new Date(f.medido_en).getTime(), up: f.up_bps != null ? f.up_bps / 1e6 : null, down: f.down_bps != null ? f.down_bps / 1e6 : null })), [filas]);
  const W = 320, H = 160, PAD_L = 38, PAD_R = 10, PAD_T = 10, PAD_B = 22;
  const chart = useMemo(() => {
    if (puntos.length < 2) return null;
    const todos = puntos.flatMap(p => [p.up, p.down]).filter(v => v != null);
    let max = (todos.length ? Math.max(...todos) : 0.1) * 1.15 || 0.1;
    const tMin = puntos[0].t, tMax = puntos[puntos.length - 1].t;
    const x = (t) => PAD_L + ((t - tMin) / (tMax - tMin || 1)) * (W - PAD_L - PAD_R);
    const y = (v) => PAD_T + (1 - v / max) * (H - PAD_T - PAD_B);
    const lineaDe = (campo) => {
      const pts = puntos.filter(p => p[campo] != null);
      if (pts.length < 2) return "";
      return pts.map((p, i) => `${i === 0 ? "M" : "L"}${x(p.t).toFixed(1)},${y(p[campo]).toFixed(1)}`).join(" ");
    };
    const ticksY = [0, max / 2, max].map(v => ({ v, y: y(v) }));
    const ticksX = Array.from({ length: 4 }, (_, i) => { const t = tMin + ((tMax - tMin) * i) / 3; return { t, x: x(t) }; });
    const ultUp = [...puntos].reverse().find(p => p.up != null)?.up ?? null;
    const ultDown = [...puntos].reverse().find(p => p.down != null)?.down ?? null;
    return { dUp: lineaDe("up"), dDown: lineaDe("down"), ticksY, ticksX, ultUp, ultDown, maxDown: Math.max(...puntos.map(p => p.down || 0)) };
  }, [puntos]);

  return (
    <div style={{ background: "#fff", border: "1px solid #e2e8f0", borderRadius: 10, padding: "10px 12px", marginTop: 8, boxShadow: "0 1px 2px rgba(0,0,0,.04)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6, gap: 6, flexWrap: "wrap" }}>
        <span style={{ fontSize: 10.5, fontWeight: 800, color: "#374151", textTransform: "uppercase", letterSpacing: "0.04em" }}>📶 Tráfico (Upload/Download)</span>
        <RangoTabsSB rango={rango} setRango={setRango} />
      </div>
      {loading && <div style={{ fontSize: 11, color: "#6b7280", padding: "14px 0" }}>Cargando tráfico…</div>}
      {!loading && !chart && <div style={{ fontSize: 11, color: "#6b7280", padding: "14px 0" }}>Todavía no hay suficiente historial de tráfico guardado (se mide cada 15 min).</div>}
      {!loading && chart && (
        <>
          <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} style={{ display: "block" }}>
            {chart.ticksY.map((t, i) => (
              <g key={i}>
                <line x1={PAD_L} x2={W - PAD_R} y1={t.y} y2={t.y} stroke="#e5e7eb" strokeWidth="1" />
                <text x={PAD_L - 5} y={t.y + 3} textAnchor="end" fontSize="9" fill="#9ca3af">{t.v.toFixed(1)}</text>
              </g>
            ))}
            {chart.ticksX.map((t, i) => (
              <text key={i} x={t.x} y={H - 6} textAnchor="middle" fontSize="9" fill="#9ca3af">{fmtFechaSB(t.t, rango)}</text>
            ))}
            <path d={chart.dDown} fill="none" stroke="#3b82f6" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            <path d={chart.dUp} fill="none" stroke="#f97316" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <div style={{ display: "flex", gap: 14, fontSize: 10.5, color: "#6b7280", marginTop: 2, flexWrap: "wrap" }}>
            <span><span style={{ display: "inline-block", width: 7, height: 7, background: "#f97316", borderRadius: 2, marginRight: 4 }} />Upload: <strong style={{ color: "#374151" }}>{chart.ultUp != null ? `${chart.ultUp.toFixed(2)} Mbps` : "—"}</strong></span>
            <span><span style={{ display: "inline-block", width: 7, height: 7, background: "#3b82f6", borderRadius: 2, marginRight: 4 }} />Download: <strong style={{ color: "#374151" }}>{chart.ultDown != null ? `${chart.ultDown.toFixed(2)} Mbps` : "—"}</strong></span>
          </div>
        </>
      )}
    </div>
  );
}

// ── Ficha completa de ONU Huawei (directo del equipo, igual que App.jsx) ──
// ── Resumen de consumo por periodo (igual patron que App.jsx) ──
function ResumenConsumoSB({ sn }) {
  const [filas, setFilas] = useState([]);
  useEffect(() => {
    if (!sn) return;
    let cancelado = false;
    const desde = new Date(Date.now() - 366 * 24 * 3600 * 1000).toISOString();
    supabase.from("trafico_onu_historial").select("up_bps,down_bps,medido_en")
      .eq("sn_onu", sn).gte("medido_en", desde).order("medido_en", { ascending: true })
      .then(({ data }) => { if (!cancelado) setFilas(data || []); });
    return () => { cancelado = true; };
  }, [sn]);

  const resumen = useMemo(() => {
    if (filas.length < 2) return null;
    const inicioDia = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x.getTime(); };
    const ahora = new Date();
    const hoy0 = inicioDia(ahora);
    const ayer0 = hoy0 - 86400000;
    const diaSemana = (new Date(hoy0).getDay() + 6) % 7;
    const semana0 = hoy0 - diaSemana * 86400000;
    const mes0 = new Date(ahora.getFullYear(), ahora.getMonth(), 1).getTime();
    const mesPasado0 = new Date(ahora.getFullYear(), ahora.getMonth() - 1, 1).getTime();
    const anio0 = new Date(ahora.getFullYear(), 0, 1).getTime();
    const buckets = {
      hoy: { desde: hoy0, hasta: Infinity, down: 0, up: 0 },
      ayer: { desde: ayer0, hasta: hoy0, down: 0, up: 0 },
      semana: { desde: semana0, hasta: Infinity, down: 0, up: 0 },
      mes: { desde: mes0, hasta: Infinity, down: 0, up: 0 },
      mesPasado: { desde: mesPasado0, hasta: mes0, down: 0, up: 0 },
      anio: { desde: anio0, hasta: Infinity, down: 0, up: 0 },
    };
    for (let i = 1; i < filas.length; i++) {
      const prev = filas[i - 1], cur = filas[i];
      const gapSeg = Math.min((new Date(cur.medido_en) - new Date(prev.medido_en)) / 1000, 1800);
      if (gapSeg <= 0) continue;
      const bytesDown = cur.down_bps != null ? (cur.down_bps * gapSeg) / 8 : 0;
      const bytesUp = cur.up_bps != null ? (cur.up_bps * gapSeg) / 8 : 0;
      const tCur = new Date(cur.medido_en).getTime();
      for (const b of Object.values(buckets)) if (tCur > b.desde && tCur <= b.hasta) { b.down += bytesDown; b.up += bytesUp; }
    }
    return buckets;
  }, [filas]);

  const fmtBytes = (b) => {
    if (!b || b <= 0) return "—";
    const gb = b / 1e9;
    return gb >= 1 ? `${gb.toFixed(2)} GB` : `${(b / 1e6).toFixed(2)} MB`;
  };

  if (!resumen) return null;
  return (
    <div style={{ background: "#fff", border: "1px solid #e2e8f0", borderRadius: 10, padding: "10px 12px", marginTop: 8, boxShadow: "0 1px 2px rgba(0,0,0,.04)" }}>
      <div style={{ fontSize: 10.5, fontWeight: 800, color: "#374151", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 8 }}>📊 Resumen de consumo</div>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11 }}>
        <thead>
          <tr>
            {["", "Download", "Upload", "Total"].map((h, i) => (
              <th key={i} style={{ textAlign: i === 0 ? "left" : "right", padding: "3px 5px", color: "#9ca3af", fontWeight: 700, fontSize: 9, textTransform: "uppercase" }}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {[["Hoy", resumen.hoy], ["Ayer", resumen.ayer], ["Esta semana", resumen.semana], ["Este mes", resumen.mes], ["Mes pasado", resumen.mesPasado], ["Este año", resumen.anio]].map(([label, b]) => (
            <tr key={label} style={{ borderTop: "1px solid #f3f4f6" }}>
              <td style={{ padding: "4px 5px", color: "#374151" }}>{label}</td>
              <td style={{ padding: "4px 5px", textAlign: "right", color: "#374151" }}>{fmtBytes(b.down)}</td>
              <td style={{ padding: "4px 5px", textAlign: "right", color: "#374151" }}>{fmtBytes(b.up)}</td>
              <td style={{ padding: "4px 5px", textAlign: "right", color: "#374151", fontWeight: 700 }}>{fmtBytes(b.down + b.up)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function FichaOnuHuaweiSB({ sn }) {
  const [ficha, setFicha] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!sn || !HUAWEI_OLT_SNMP_API) return;
    let cancelado = false;
    setLoading(true);
    fetch(`${HUAWEI_OLT_SNMP_API}/onu-info?sn=${encodeURIComponent(sn)}`)
      .then(r => r.json())
      .then(json => {
        if (cancelado) return;
        if (!json.ok) { setError(json.error || "No se pudo obtener la ficha."); setFicha(null); }
        else setFicha(json);
      })
      .catch(e => { if (!cancelado) setError(e.message || "Error de red."); })
      .finally(() => { if (!cancelado) setLoading(false); });
    return () => { cancelado = true; };
  }, [sn]);

  if (!HUAWEI_OLT_SNMP_API) return null;
  const ESTADOS = {
    online:         { label: "Online",     bg: "#dcfce7", fg: "#166534", dot: "#16a34a" },
    power_fail:     { label: "Power Fail — sin luz", bg: "#fef3c7", fg: "#92400e", dot: "#d97706" },
    los:            { label: "Sin señal óptica (LOS)", bg: "#fee2e2", fg: "#991b1b", dot: "#dc2626" },
    admin_disabled: { label: "Deshabilitada a mano", bg: "#f1f5f9", fg: "#475569", dot: "#94a3b8" },
  };
  const e = ficha?.estado ? (ESTADOS[ficha.estado] || null) : null;
  return (
    <div style={{ background: "#fff", border: "1px solid #e2e8f0", borderRadius: 10, padding: "10px 12px", marginTop: 8, boxShadow: "0 1px 2px rgba(0,0,0,.04)" }}>
      <div style={{ fontSize: 10.5, fontWeight: 800, color: "#374151", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 8 }}>🗂️ Ficha de la ONU (directo del equipo)</div>
      {loading && <div style={{ fontSize: 11, color: "#6b7280" }}>Consultando la OLT…</div>}
      {!loading && error && <div style={{ fontSize: 11, color: "#dc2626" }}>{error}</div>}
      {!loading && !error && ficha && (
        <>
          {e && (
            <div style={{ display: "inline-flex", alignItems: "center", gap: 6, marginBottom: 10, padding: "4px 10px", borderRadius: 999, fontSize: 10.5, fontWeight: 700, background: e.bg, color: e.fg }}>
              <span style={{ width: 6, height: 6, borderRadius: "50%", background: e.dot }} />
              {e.label}
            </div>
          )}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
            {[
              ["Board/Puerto", ficha.board != null ? `0/${ficha.board}/${ficha.port}` : null],
              ["Zona", ficha.zona],
              ["Fecha de autorización", ficha.fechaAutorizacion],
              ["Tipo de ONU", ficha.onuType],
              ["Perfil de línea", ficha.perfilLinea],
              ["Modelo", ficha.modelo],
              ["Firmware", ficha.firmware],
            ].filter(([, v]) => v != null && v !== "").map(([label, value]) => (
              <div key={label} style={{ background: "#f8fafc", borderRadius: 8, padding: "7px 9px", border: "1px solid #e2e8f0" }}>
                <div style={{ fontSize: 8.5, color: "#94a3b8", fontWeight: 700, textTransform: "uppercase", marginBottom: 2 }}>{label}</div>
                <div style={{ fontSize: 11.5, color: "#374151", fontWeight: 600, wordBreak: "break-word" }}>{value}</div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
const NODOS_BASE = ["Nod_01","Nod_02","Nod_03","Nod_04","Nod_05","Nod_06","Nod_07"];
// VLAN de OLT Huawei — solo aplica a Nod_01/02/03. Nod_03 usa el nuevo administrador (102).
const VLAN_POR_NODO = { Nod_01: "100", Nod_02: "100", Nod_03: "102" };

const NODO_USUARIO_RULES = {
  NOD_01: { prefix:"user",     start:801, suffix:"@americanet", pad:0 },
  NOD_02: { prefix:"usuario_", start:600, suffix:"",            pad:0 },
  NOD_03: { prefix:"",         start:501, suffix:"@americanet", pad:4 },
  NOD_04: { prefix:"user",     start:467, suffix:"@fiber",      pad:0 },
  NOD_05: { prefix:"",         start:1,   suffix:"@dim",        pad:3 },
  NOD_06: { prefix:"",         start:130, suffix:"@amnet",      pad:0 },
  NOD_07: { prefix:"Acliente", start:208, suffix:"",            pad:0 },
};
const NODO_PASSWORD_RULES = {
  NOD_01:"madrid0021", NOD_02:"speedy2000", NOD_03:"aqp0021",
  NOD_04:"uchumayo0021", NOD_05:"selva0021", NOD_06:"apipa0021",
  // NOD_07 no tiene clave fija — su contraseña es el DNI del cliente.
};
const normalizeNodoKey = (v="") => String(v||"").trim().toUpperCase().replace(/[^A-Z0-9]/g,"_");
function listarUsuariosParaNodo(nodo="", usados=[], cantidad=8, rules=NODO_USUARIO_RULES) {
  const key = normalizeNodoKey(nodo);
  const rule = rules[key];
  if (!rule) return [];
  const prefix=String(rule.prefix||""), suffix=String(rule.suffix||""), base=Number(rule.start||1), pad=Number(rule.pad||0);
  const pattern = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")}(\\d+)${suffix.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")}$`,"i");
  const usadosSet = new Set((usados||[]).map(v=>String(v||"").trim().toLowerCase()));
  const nums = (usados||[]).map(v=>{ const m=String(v||"").match(pattern); return m?Number(m[1]):NaN; }).filter(Number.isFinite);
  const maxUsado = nums.length ? Math.max(...nums) : base-1;
  const resultado=[]; let n=Math.max(base,maxUsado+1);
  while (resultado.length < cantidad) {
    const numText = pad>0 ? String(n).padStart(pad,"0") : String(n);
    const candidate = `${prefix}${numText}${suffix}`;
    resultado.push({ usuario:candidate, ocupado: usadosSet.has(candidate.toLowerCase()) });
    n++; if (n>base+9999) break;
  }
  return resultado;
}
const DNI_API_KEY = "cGVydWRldnMucHJvZHVjdGlvbi5maXRjb2RlcnMuNjllMTNmNDYxYzlhY2M1YmI0MjI2YTcx";

// Acepta DNI (8 digitos) o RUC (11 digitos) — mismo proveedor (PeruDevs), pero
// son dos endpoints distintos con distinta forma de respuesta.
function tipoDocumento(documento) {
  const d = String(documento || "").replace(/\D/g, "");
  if (d.length === 8) return "dni";
  if (d.length === 11) return "ruc";
  return null;
}

/** Busca un DNI o RUC segun su longitud. Devuelve { nombre, direccion } (direccion solo para RUC). */
async function buscarDniORuc(documento) {
  const d = String(documento || "").replace(/\D/g, "");
  const tipo = tipoDocumento(d);
  if (!tipo) throw new Error("Documento invalido: debe tener 8 (DNI) u 11 (RUC) digitos");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const url = tipo === "dni"
      ? `https://api.perudevs.com/api/v1/dni/simple?document=${d}&key=${DNI_API_KEY}`
      : `https://api.perudevs.com/api/v1/ruc?document=${d}&key=${DNI_API_KEY}`;
    const res = await fetch(url, { signal: ctrl.signal });
    const data = await res.json();
    if (!data?.estado) return null;
    if (tipo === "dni") {
      const nombre = data?.resultado?.nombre_completo;
      return nombre ? { tipo, nombre } : null;
    }
    const nombre = data?.resultado?.razon_social;
    const direccion = data?.resultado?.direccion;
    return nombre ? { tipo, nombre, direccion: direccion && direccion.trim() !== "-" ? direccion : "" } : null;
  } finally {
    clearTimeout(timer);
  }
}

// esDim: opcional -- el numero de router "12" es ambiguo entre el Mikrowisp
// de DimFiber (Nod_06) y el de Americanet (Nod_03 migrado), asi que el
// backend solo puede adivinar la instancia correcta a partir del numero
// cuando no se le dice explicitamente. Pasar esDim cuando el llamador ya
// sabe (por el "empresa" ya resuelto) a que instancia pertenece el dato.
async function mkwProxy(nodo, accion, payload, token, esDim) {
  const r = await fetchConTimeout(PROXY_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ nodo, accion, payload, ...(token ? { token } : {}), ...(typeof esDim === "boolean" ? { esDim } : {}) }),
  });
  const json = await r.json();
  return json.data ?? json;
}

// ─── CSS global ───────────────────────────────────────────────────────────────
const getGlobalCSS = (T) => `
  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { font-family: 'Inter', system-ui, -apple-system, sans-serif; -webkit-font-smoothing: antialiased; }
  .sb-panel * { font-family: 'Inter', system-ui, -apple-system, sans-serif !important; }
  .sb-tab-btn { transition: color .15s, border-color .15s; }
  .sb-btn-action { transition: opacity .15s, background .15s, transform .1s; }
  .sb-btn-action:hover:not(:disabled) { opacity: 0.88; }
  .sb-btn-action:active:not(:disabled) { transform: scale(0.97); }
  .sb-btn-ghost { background:transparent; border:none; color:${T.muted}; cursor:pointer; padding:5px; border-radius:6px; display:flex; align-items:center; justify-content:center; transition: background .15s, color .15s; }
  .sb-btn-ghost:hover:not(:disabled) { background:${T.accent}; color:${T.blue}; }
  .sb-action-btn:hover:not(:disabled) { filter: brightness(0.97); box-shadow: 0 2px 8px rgba(15,23,42,0.1); transform: translateY(-1px); }
  .sb-action-btn { transition: filter .15s, box-shadow .15s, transform .15s; }
  .sb-pulse::after { content:''; position:absolute; inset:0; border-radius:50%; background:inherit; animation: sbPing 1.5s ease infinite; }
  .sb-tbl { border-collapse: collapse; width: 100%; }
  .sb-tbl td, .sb-tbl th { padding: 7px 10px; vertical-align: middle; }
  .sb-hora-num::-webkit-outer-spin-button, .sb-hora-num::-webkit-inner-spin-button { -webkit-appearance:none; margin:0; }
  .sb-hora-num[type=number] { -moz-appearance:textfield; }
  .sb-tbl th { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; color: #fff; background: ${T.blue}; border-bottom: none; white-space: nowrap; }
  .sb-panel .sb-fact-th { background: ${T.bg} !important; color: ${T.slate} !important; }
  .sb-tbl td { font-size: 12px; color: ${T.navy}; border-bottom: 1px solid ${T.border}; }
  .sb-tbl tr:last-child td { border-bottom: none; }
  .sb-tbl tr:nth-child(even) td { background: ${T.bg}; }
  .sb-tbl tr:hover td { background: ${T.accent}; }
  .sb-row-form { display: grid; grid-template-columns: 140px 1fr; align-items: center; gap: 0; border-bottom: 1px solid ${T.border}; padding: 9px 0; }
  .sb-row-form:last-child { border-bottom: none; }
  .sb-row-form-label { font-size: 12px; font-weight: 600; color: ${T.slate}; }
  .sb-row-form-val { font-size: 12px; color: ${T.navy}; font-weight: 500; }
  @keyframes sbFadeUp { from{opacity:0;transform:translateY(6px)} to{opacity:1;transform:translateY(0)} }
  @keyframes sbPing   { 0%{transform:scale(1);opacity:.6} 100%{transform:scale(2.2);opacity:0} }
  @keyframes dotPulse { 0%,80%,100%{transform:scale(.55);opacity:.25} 40%{transform:scale(1);opacity:1} }
  @keyframes sbToastBackdropIn  { from{opacity:0} to{opacity:1} }
  @keyframes sbToastBackdropOut { from{opacity:1} to{opacity:0} }
  @keyframes sbToastCardIn  { 0%{opacity:0;transform:scale(.75) translateY(8px)} 60%{opacity:1;transform:scale(1.04) translateY(0)} 100%{opacity:1;transform:scale(1) translateY(0)} }
  @keyframes sbToastCardOut { from{opacity:1;transform:scale(1)} to{opacity:0;transform:scale(.9)} }
  @keyframes sbToastRingIn  { from{transform:scale(.4);opacity:0} to{transform:scale(1);opacity:1} }
  @keyframes sbToastCheckDraw { from{stroke-dashoffset:34} to{stroke-dashoffset:0} }
  @keyframes sbToastXDraw1 { from{stroke-dashoffset:20} to{stroke-dashoffset:0} }
  @keyframes sbToastXDraw2 { from{stroke-dashoffset:20} to{stroke-dashoffset:0} }
  @keyframes sbShimmer { 0%{background-position:-120px 0} 100%{background-position:120px 0} }
  .sb-skel { display:inline-block; border-radius:5px; background:linear-gradient(90deg, ${T.border} 25%, ${T.accent} 50%, ${T.border} 75%); background-size:240px 100%; animation:sbShimmer 1.2s ease-in-out infinite; }
  @keyframes sbTabFade { from{opacity:0;transform:translateY(4px)} to{opacity:1;transform:translateY(0)} }
  .sb-tab-fade { animation:sbTabFade .22s ease both; }
  @keyframes sbSpin { to { transform: rotate(360deg); } }
  .sb-spin { animation: sbSpin .8s linear infinite; }
  @keyframes sbParticle {
    0% { transform: translate(0,0) scale(1); opacity:1; }
    100% { transform: translate(var(--px), var(--py)) scale(0); opacity:0; }
  }
  .sb-particle { position:absolute; top:50%; left:50%; width:5px; height:5px; border-radius:50%;
    animation: sbParticle .55s cubic-bezier(.2,.8,.4,1) both .15s; pointer-events:none; }
  @keyframes sbHeaderGlow {
    0%, 100% { background-position: 0% 50%; }
    50% { background-position: 100% 50%; }
  }
  .sb-header-glow { background-size: 200% 200%; animation: sbHeaderGlow 10s ease-in-out infinite; }
  @keyframes sbBadgePulse {
    0%   { box-shadow: 0 0 0 0 var(--pulse-c); }
    70%  { box-shadow: 0 0 0 6px transparent; }
    100% { box-shadow: 0 0 0 0 transparent; }
  }
  .sb-badge-pulse { animation: sbBadgePulse 1.8s ease-out infinite; }
  @keyframes sbFabPulseRing {
    0%   { box-shadow: 0 4px 14px rgba(0,0,0,0.25), 0 0 0 0 var(--fab-pulse-c, rgba(124,58,237,0.5)); }
    70%  { box-shadow: 0 4px 14px rgba(0,0,0,0.25), 0 0 0 11px transparent; }
    100% { box-shadow: 0 4px 14px rgba(0,0,0,0.25), 0 0 0 0 transparent; }
  }
  .sb-fab-pulse { animation: sbFabPulseRing 2s ease-out infinite; }
  .sb-fab-btn:hover { transform: scale(1.08); }
  .sb-fab-btn:active { transform: scale(0.94); }
  ::-webkit-scrollbar { width: 4px; } ::-webkit-scrollbar-thumb { background: ${T.border}; border-radius: 4px; }
`;

// ─── Design tokens ────────────────────────────────────────────────────────────
// Paleta clara (por defecto) y oscura (pensada para combinar con el tema
// oscuro de Chatwoot: fondos casi negros con un leve tinte azul/morado).
const LIGHT_T = {
  navy:    "#0A0A1A",
  blue:    "#003DA5",
  blueDk:  "#002d80",
  sky:     "#003DA5",
  skyDk:   "#002d80",
  slate:   "#4B5563",
  muted:   "#4B5563",
  border:  "#D9E3F8",
  bg:      "#F0F4FF",
  card:    "#FFFFFF",
  green:   "#00B140",
  greenLt: "#e6f9ee",
  amber:   "#d97706",
  amberLt: "#fffbeb",
  red:     "#DC2626",
  redLt:   "#fee2e2",
  purple:  "#003DA5",
  teal:    "#003DA5",
  accent:  "#E8EFFF",
};

const DARK_T = {
  navy:    "#E5E7EB",
  blue:    "#3B82F6",
  blueDk:  "#2563EB",
  sky:     "#3B82F6",
  skyDk:   "#2563EB",
  slate:   "#9AA0AC",
  muted:   "#9AA0AC",
  border:  "#2E2E38",
  bg:      "#121218",
  card:    "#1C1C24",
  green:   "#22C55E",
  greenLt: "#123A2C",
  amber:   "#F59E0B",
  amberLt: "#3A2E12",
  red:     "#EF4444",
  redLt:   "#3A1620",
  purple:  "#3B82F6",
  teal:    "#3B82F6",
  accent:  "#1D2C48",
};

// Oscurece un color hex un % dado -- usado para el segundo stop de los
// degradados de botones (gris/plano -> relleno con un poco de profundidad,
// sin salirse de la paleta de cada color en vez de agregar uno nuevo).
const shade = (hex, amt = 0.16) => {
  const h = String(hex || "").replace("#", "");
  if (h.length !== 6) return hex;
  const n = parseInt(h, 16);
  const r = Math.max(0, Math.round(((n >> 16) & 255) * (1 - amt)));
  const g = Math.max(0, Math.round(((n >> 8) & 255) * (1 - amt)));
  const b = Math.max(0, Math.round((n & 255) * (1 - amt)));
  return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
};

const getS = (T) => ({
  root:   { fontFamily:"'Inter','Segoe UI',sans-serif", fontSize:13, color:T.navy, background:T.bg, minHeight:"100vh" },
  card:   { background:T.card, borderRadius:10, border:`1px solid ${T.border}66`, boxShadow:"0 1px 2px rgba(0,0,0,0.04), 0 2px 6px rgba(0,0,0,0.05)", marginBottom:8, overflow:"hidden" },
  label:  { fontSize:11, fontWeight:700, color:T.slate, marginBottom:3, display:"block", textTransform:"uppercase", letterSpacing:"0.4px" },
  val:    { fontWeight:600, color:T.navy, fontSize:13, lineHeight:1.4 },
  mono:   { fontFamily:"monospace", fontWeight:700, color:T.navy, fontSize:12 },
  badge:  (c,bg) => ({ background:bg||c, color:"#fff", borderRadius:3, padding:"2px 7px", fontSize:11, fontWeight:700, display:"inline-flex", alignItems:"center", gap:3 }),
  btn:    (c=T.blue) => ({ background:`linear-gradient(135deg, ${c}, ${shade(c)})`, color:"#fff", border:"none", borderRadius:5, padding:"9px 14px", fontWeight:700, fontSize:12, cursor:"pointer", width:"100%", transition:"opacity .15s" }),
  btnSm:  (c=T.blue) => ({ background:c, color:"#fff", border:"none", borderRadius:4, padding:"4px 10px", fontWeight:700, fontSize:11, cursor:"pointer" }),
  btnOut: { background:T.card, border:`1px solid ${T.border}`, borderRadius:4, padding:"4px 10px", fontWeight:600, fontSize:11, cursor:"pointer", color:T.slate },
  input:  { border:`1px solid ${T.border}`, borderRadius:4, padding:"7px 10px", fontSize:13, width:"100%", boxSizing:"border-box", outline:"none", color:T.navy, background:T.card, fontFamily:"inherit" },
  select: { border:`1px solid ${T.border}`, borderRadius:4, padding:"7px 10px", fontSize:13, width:"100%", boxSizing:"border-box", background:T.card, color:T.navy, fontFamily:"inherit" },
  alert:  (ok) => ({ background:ok?T.greenLt:T.redLt, color:ok?T.green:T.red, border:`1px solid ${ok?T.green:T.red}66`, borderRadius:5, padding:"9px 12px", fontSize:12, marginBottom:8, fontWeight:600 }),
  divider:{ borderTop:`1px solid ${T.border}`, margin:"12px 0" },
  statCard: () => ({ background:T.card, border:`1px solid ${T.border}`, borderRadius:5, padding:"8px 10px", display:"flex", flexDirection:"column", gap:2 }),
});

// ─── Botón de acción "profesional": icono en circulo + label + chevron ──────
function ActionBtn({ icon: Icon, label, color, onClick, active, activeLabel, activeColor, disabled, isDark }) {
  const displayLabel = active && activeLabel ? activeLabel : label;
  const displayColor = active && activeColor ? activeColor : color;
  return (
    <button onClick={onClick} disabled={disabled} className="sb-action-btn" style={{
      display:"flex", alignItems:"center", gap:10, width:"100%",
      background: isDark ? `${displayColor}26` : `${displayColor}0d`,
      border:`1px solid ${displayColor}${isDark ? "55" : "30"}`, borderRadius:10,
      padding:"10px 12px", cursor: disabled ? "default" : "pointer", textAlign:"left",
      boxShadow: isDark ? "none" : "0 1px 2px rgba(15,23,42,0.04)", opacity: disabled ? 0.6 : 1,
    }}>
      <span style={{ width:32, height:32, borderRadius:9, background:`${displayColor}${isDark ? "40" : "22"}`,
        display:"flex", alignItems:"center", justifyContent:"center", flexShrink:0 }}>
        <Icon size={17} color={displayColor} strokeWidth={2.3} />
      </span>
      <span style={{ flex:1, fontSize:12.5, fontWeight:700, color: isDark ? "#e5e7eb" : "#1e293b" }}>{displayLabel}</span>
      <ChevronRight size={15} color={isDark ? "#5b6472" : "#cbd5e1"} strokeWidth={2.5} />
    </button>
  );
}

// ─── Splash (loading / sin contacto) ─────────────────────────────────────────
function Splash({ title, subtitle, loading, onRetry }) {
  return (
    <div style={{ position:"fixed", inset:0, display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center",
      background:"#0A2E5F", overflow:"hidden", fontFamily:"'Inter','Segoe UI',sans-serif" }}>
      {/* Burbujas decorativas */}
      <div style={{ position:"absolute", width:220, height:220, borderRadius:"50%", background:"rgba(255,255,255,0.06)", top:-60, left:-70 }} />
      <div style={{ position:"absolute", width:160, height:160, borderRadius:"50%", background:"rgba(255,255,255,0.04)", bottom:40, right:-50 }} />
      <div style={{ position:"absolute", width:90, height:90, borderRadius:"50%", background:"rgba(255,255,255,0.05)", top:80, right:30 }} />

      {/* Logo */}
      <div style={{ position:"relative", zIndex:10, display:"flex", flexDirection:"column", alignItems:"center", gap:0 }}>
        <img src={logoAmericanet} alt="Americanet" style={{ height:90, marginBottom:24, filter:"brightness(0) invert(1)", opacity:0.95 }} />

        <div style={{ background:"rgba(255,255,255,0.15)", borderRadius:20, padding:"4px 16px", marginBottom:6 }}>
          <span style={{ fontWeight:700, fontSize:11, color:"#fff", letterSpacing:0.8 }}>Panel de Agentes</span>
        </div>
        <div style={{ color:"rgba(255,255,255,0.45)", fontSize:10, letterSpacing:3, fontWeight:500, textTransform:"uppercase", marginBottom:36 }}>
          CRM · Chatwoot
        </div>

        {/* Animación de puntos */}
        {loading && (
          <div style={{ display:"flex", gap:8, alignItems:"center" }}>
            {[0,1,2].map(i => (
              <div key={i} style={{ width:8, height:8, borderRadius:"50%", background:"rgba(255,255,255,0.8)",
                animation:`dotPulse 1.4s ease-in-out ${i*0.16}s infinite` }} />
            ))}
          </div>
        )}
        {!loading && (
          <div style={{ display:"flex", flexDirection:"column", alignItems:"center", gap:12 }}>
            <div style={{ color:"rgba(255,255,255,0.4)", fontSize:11, marginTop:4, textAlign:"center" }}>
              Esperando conversación en Chatwoot...
            </div>
            {onRetry && (
              <button
                onClick={onRetry}
                style={{
                  background:"rgba(255,255,255,0.12)", border:"1px solid rgba(255,255,255,0.25)",
                  borderRadius:8, padding:"6px 14px", color:"#fff", fontSize:11, fontWeight:600,
                  cursor:"pointer",
                }}
              >
                🔄 Reintentar conexión
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Persistencia de agente (cookie + localStorage) ──────────────────────────
function getStoredAgente() {
  const c = document.cookie.split(";").find(x => x.trim().startsWith("sb_agente="));
  if (c) return decodeURIComponent(c.split("=")[1].trim());
  return localStorage.getItem("sb_agente") || "";
}
function setStoredAgente(nombre) {
  const exp = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toUTCString();
  document.cookie = `sb_agente=${encodeURIComponent(nombre)};expires=${exp};path=/;SameSite=None;Secure`;
  localStorage.setItem("sb_agente", nombre);
}
function clearStoredAgente() {
  document.cookie = "sb_agente=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/;SameSite=None;Secure";
  localStorage.removeItem("sb_agente");
}

// ─── Cifra que sube desde 0 hasta el valor real al montar -- usado en el
// monto de "Deuda pendiente" para que la cifra clave del banner tenga un
// momento de atencion en vez de aparecer de golpe. Se re-anima solo cuando
// cambia el valor objetivo (cliente nuevo / factura distinta).
function CifraAnimada({ value, prefix = "", decimals = 2 }) {
  const [display, setDisplay] = useState(0);
  useEffect(() => {
    const target = Number(value) || 0;
    const duracionMs = 450;
    const inicio = performance.now();
    let raf;
    const tick = (ahora) => {
      const t = Math.min(1, (ahora - inicio) / duracionMs);
      const eased = 1 - Math.pow(1 - t, 3); // ease-out cubic
      setDisplay(target * eased);
      if (t < 1) raf = requestAnimationFrame(tick);
      else setDisplay(target);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <>{prefix}{display.toFixed(decimals)}</>;
}

// ─── Mini linea de tiempo de pagos -- un punto por cada una de las ultimas
// facturas (viejo -> nuevo, izquierda a derecha) para ver de un vistazo si
// un cliente es moroso recurrente, sin entrar a la pestana de Facturas.
function MiniTimelinePagos({ facturas, T }) {
  const ultimas = [...(facturas || [])]
    .sort((a, b) => new Date(a.emitido || 0) - new Date(b.emitido || 0))
    .slice(-6);
  if (ultimas.length < 2) return null;
  const colorDe = (f) => {
    const estado = String(f.estado || "").toLowerCase();
    if (estado === "anulado") return T.border;
    if (estado === "pagado") {
      const pago = f.fechapago && f.fechapago !== "0000-00-00" ? new Date(f.fechapago) : null;
      const vence = f.vencimiento ? new Date(f.vencimiento) : null;
      return (pago && vence && pago > vence) ? T.amber : T.green;
    }
    if (estado === "vencido") return T.red;
    const vence = f.vencimiento ? new Date(f.vencimiento) : null;
    return (vence && vence < new Date()) ? T.red : T.border;
  };
  return (
    <div style={{ display:"flex", alignItems:"center", gap:4, marginTop:6 }} title="Historial reciente de facturas (gris=sin pagar aun/anulada)">
      <span style={{ fontSize:10, color:T.muted, marginRight:2 }}>Historial</span>
      {ultimas.map((f, i) => (
        <span key={f.id || f.idfactura || i} style={{ width:7, height:7, borderRadius:"50%", background:colorDe(f), flexShrink:0 }} />
      ))}
    </div>
  );
}

// ─── Anillo tipo gauge para la señal optica (dBm) -- antes era solo texto
// plano, un anillo que se llena segun la calidad se lee de un vistazo
// (igual que un indicador de bateria/wifi) en vez de tener que leer el
// numero y pensar si es bueno o malo.
function AnilloSenal({ rx, color, size = 22 }) {
  const pct = Math.min(100, Math.max(0, ((parseFloat(rx) || 0) + 35) / 15 * 100));
  const r = (size - 4) / 2;
  const c = size / 2;
  const circunf = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ flexShrink:0, transform:"rotate(-90deg)" }}>
      <circle cx={c} cy={c} r={r} fill="none" stroke={`${color}26`} strokeWidth="3" />
      <circle cx={c} cy={c} r={r} fill="none" stroke={color} strokeWidth="3" strokeLinecap="round"
        strokeDasharray={circunf} strokeDashoffset={circunf * (1 - pct / 100)}
        style={{ transition:"stroke-dashoffset .5s ease" }} />
    </svg>
  );
}

// ─── Distancia en metros entre dos puntos lat/lng (igual que App.jsx) ──────
function haversineM(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLng = (lng2 - lng1) * Math.PI / 180;
  const a = Math.sin(dLat/2)**2 + Math.cos(lat1*Math.PI/180)*Math.cos(lat2*Math.PI/180)*Math.sin(dLng/2)**2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
}

// ─── Icono de puerto/adaptador optico -- mismo diseño realista (degradados,
// cordon con curva) ya usado en App.jsx "Crear orden". ────────────────────
const PORT_ICON_COLORS = { plate: "#E7EAEF", plateEdge: "#B7BEC9", adapter: "#2F9E46", adapter2: "#3FBF5A", dustcap: "#D7DCE2", cable: "#1B1F26", cableCore: "#454C58", boot: "#454C58" };
function PortIconSB({ ocupado, colorOverride, uid = "p" }) {
  const C = PORT_ICON_COLORS;
  const adapterColor = colorOverride || C.adapter;
  const adapterColor2 = colorOverride || C.adapter2;
  const gPlate = `sgp-${uid}`, gBody = `sgb-${uid}`, gCap = `sgc-${uid}`;
  const defs = (
    <defs>
      <linearGradient id={gPlate} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#F4F6F9" /><stop offset="55%" stopColor={C.plate} /><stop offset="100%" stopColor="#CBD2DC" />
      </linearGradient>
      <linearGradient id={gBody} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor={adapterColor2} /><stop offset="45%" stopColor={adapterColor} /><stop offset="100%" stopColor={adapterColor} stopOpacity={0.82} />
      </linearGradient>
      <linearGradient id={gCap} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#FFFFFF" /><stop offset="100%" stopColor="#D7E0F5" />
      </linearGradient>
    </defs>
  );
  if (!ocupado) {
    return (
      <svg viewBox="0 0 44 52" width="100%" height="100%">
        {defs}
        <rect x={3} y={15} width={38} height={22} rx={6} fill={`url(#${gPlate})`} stroke={C.plateEdge} strokeWidth={1.2} />
        <rect x={8} y={21} width={6} height={10} rx={1.6} fill={C.adapter} opacity={0.38} />
        <rect x={30} y={21} width={6} height={10} rx={1.6} fill={C.adapter} opacity={0.38} />
        <rect x={13} y={18} width={18} height={16} rx={3.5} fill={C.adapter} opacity={0.38} />
        <rect x={16.5} y={22} width={11} height={8} rx={2} fill={C.dustcap} />
        <rect x={3} y={15} width={38} height={6} rx={4} fill="#FFFFFF" opacity={0.3} />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 44 52" width="100%" height="100%">
      {defs}
      <rect x={3} y={15} width={38} height={22} rx={6} fill={`url(#${gPlate})`} stroke={C.plateEdge} strokeWidth={1.2} />
      <path d="M22 38 C21 42, 23 44, 22 50" fill="none" stroke={C.cable} strokeWidth={5.5} strokeLinecap="round" />
      <path d="M22 38 C21 42, 23 44, 22 50" fill="none" stroke={C.cableCore} strokeWidth={1.6} strokeLinecap="round" opacity={0.5} />
      <path d="M20 38 C19.2 42, 20.8 44, 20.2 50" fill="none" stroke="#FFFFFF" strokeWidth={0.8} strokeLinecap="round" opacity={0.18} />
      <rect x={19} y={34} width={6} height={7} rx={1.8} fill={C.boot} />
      <rect x={8} y={21} width={6} height={10} rx={1.6} fill={`url(#${gBody})`} />
      <rect x={30} y={21} width={6} height={10} rx={1.6} fill={`url(#${gBody})`} />
      <rect x={13} y={18} width={18} height={16} rx={3.5} fill={`url(#${gBody})`} />
      <rect x={16.5} y={1} width={11} height={19} rx={3} fill={adapterColor2} />
      <rect x={18.5} y={3.2} width={7} height={2.4} rx={1.1} fill="rgba(255,255,255,0.65)" />
      <rect x={18.5} y={7} width={7} height={1.4} rx={0.7} fill="rgba(0,0,0,0.14)" />
      <rect x={18.5} y={10} width={7} height={1.4} rx={0.7} fill="rgba(0,0,0,0.14)" />
      <rect x={14.5} y={21} width={15} height={9} rx={1.8} fill={`url(#${gCap})`} />
      <rect x={14.5} y={21} width={15} height={3} rx={1.4} fill="#FFFFFF" opacity={0.5} />
      <rect x={13} y={18} width={5} height={16} rx={2} fill="#FFFFFF" opacity={0.14} />
    </svg>
  );
}

// ─── Badge: zona de cobertura para un punto lat/lng ────────────────────────
function BadgeCobertura({ lat, lng }) {
  const [zona, setZona] = useState(undefined); // undefined=cargando, null=fuera, obj=dentro
  useEffect(() => {
    let cancelled = false;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) { setZona(undefined); return; }
    setZona(undefined);
    buscarZonaCobertura(lat, lng).then((z) => { if (!cancelled) setZona(z); });
    return () => { cancelled = true; };
  }, [lat, lng]);

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (zona === undefined) {
    return <span style={{ fontSize:10, fontWeight:600, color:"#94a3b8", whiteSpace:"nowrap" }}>Verificando cobertura...</span>;
  }
  if (zona) {
    return (
      <span style={{ fontSize:10, fontWeight:700, color:"#16a34a", background:"#f0fdf4",
        border:"1px solid #86efac", borderRadius:4, padding:"2px 6px", whiteSpace:"nowrap" }}>
        ✅ En cobertura · {zona.nombre}
      </span>
    );
  }
  return (
    <span style={{ fontSize:10, fontWeight:700, color:"#dc2626", background:"#fef2f2",
      border:"1px solid #fecaca", borderRadius:4, padding:"2px 6px", whiteSpace:"nowrap" }}>
      ⚠ Fuera de cobertura
    </span>
  );
}

// Lista única de agentes para el selector inicial
const TODOS_AGENTES = [
  "Milagros Luna", "Walter Pinto", "Sofia Rosales",
  "Cynthia", "Rosa", "admin",
];

// ─── Splash selección de agente ───────────────────────────────────────────────
function SplashAgente({ onSelect }) {
  const [sel, setSel] = useState("");
  return (
    <div style={{ position:"fixed", inset:0, display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center",
      background:"#0A2E5F", overflow:"hidden",
      fontFamily:"'Inter','Segoe UI',sans-serif", padding:24 }}>
      <div style={{ position:"absolute", width:220, height:220, borderRadius:"50%", background:"rgba(255,255,255,0.06)", top:-60, left:-70 }} />
      <div style={{ position:"absolute", width:160, height:160, borderRadius:"50%", background:"rgba(255,255,255,0.04)", bottom:40, right:-50 }} />

      <div style={{ position:"relative", zIndex:10, width:"100%", maxWidth:320 }}>
        <img src={logoAmericanet} alt="Americanet" style={{ height:60, display:"block", margin:"0 auto 20px", filter:"brightness(0) invert(1)", opacity:0.95 }} />
        <div style={{ background:"rgba(255,255,255,0.12)", borderRadius:16, padding:"24px 20px", backdropFilter:"blur(8px)" }}>
          <div style={{ color:"#fff", fontWeight:800, fontSize:16, textAlign:"center", marginBottom:4 }}>¿Quién eres?</div>
          <div style={{ color:"rgba(255,255,255,0.6)", fontSize:12, textAlign:"center", marginBottom:20 }}>Selecciona tu nombre para continuar</div>
          <div style={{ display:"flex", flexDirection:"column", gap:8, marginBottom:16 }}>
            {TODOS_AGENTES.map(nombre => (
              <button key={nombre} onClick={() => setSel(nombre)}
                style={{ background: sel === nombre ? "#fff" : "rgba(255,255,255,0.12)",
                  color: sel === nombre ? LIGHT_T.navy : "#fff",
                  border: `2px solid ${sel === nombre ? "#fff" : "rgba(255,255,255,0.25)"}`,
                  borderRadius:10, padding:"11px 16px", fontWeight:700, fontSize:13,
                  cursor:"pointer", fontFamily:"inherit", textAlign:"left", transition:"all .15s",
                  display:"flex", alignItems:"center", gap:10 }}>
                <span style={{ width:32, height:32, borderRadius:"50%", background: sel === nombre ? LIGHT_T.blue : "rgba(255,255,255,0.2)",
                  display:"inline-flex", alignItems:"center", justifyContent:"center",
                  fontSize:14, fontWeight:800, color:"#fff", flexShrink:0 }}>
                  {nombre[0]}
                </span>
                {nombre}
                {sel === nombre && <span style={{ marginLeft:"auto", fontSize:16 }}>✓</span>}
              </button>
            ))}
          </div>
          <button onClick={() => sel && onSelect(sel)} disabled={!sel}
            style={{ background: sel ? "#22c55e" : "rgba(255,255,255,0.2)", color:"#fff", border:"none",
              borderRadius:10, padding:"13px 16px", fontWeight:800, fontSize:14, cursor: sel ? "pointer" : "not-allowed",
              width:"100%", fontFamily:"inherit", opacity: sel ? 1 : 0.5, transition:"all .2s" }}>
            Continuar →
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Componente principal ─────────────────────────────────────────────────────
// Salida a internet del cliente segun el core (CCR2216): Balanceo / Dedicado
// Misticom / Movistar, y cambio de linea con un clic (agrega/quita la IP de
// las address-list del core via diagno). Solo Nod_01..Nod_04 salen por ese
// core. El comentario de la entrada en el core guarda quien y cuando.
const CORE_NODOS_FE = new Set(["Nod_01", "Nod_02", "Nod_03", "Nod_04"]);
const CORE_LINEAS_FE = [
  { key: "misticom", label: "Dedicado Misticom", color: "#16a34a" },
  { key: "movistar", label: "Movistar", color: "#0ea5e9" },
  { key: "balanceo", label: "Balanceo", color: "#6366f1" },
];
function SalidaInternetCore({ ip, nodo, agente, clienteNombre, notify, T, S }) {
  const [info, setInfo] = useState(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState("");
  const [abierto, setAbierto] = useState(false);
  const [duracion, setDuracion] = useState("permanente");
  const [guardando, setGuardando] = useState("");

  const consultar = useCallback(async () => {
    if (!ip) return;
    setCargando(true);
    setError("");
    try {
      const res = await fetch(`${DIAGNO_BASE}/api/core/salida?ip=${encodeURIComponent(ip)}&nodo=${encodeURIComponent(nodo || "")}`, {
        headers: { "X-App-Token": DIAGNOSTICO_INTERNAL_TOKEN_FE },
      });
      const json = await res.json().catch(() => ({}));
      if (json?.ok) setInfo(json.salida);
      else { setInfo(null); setError(json?.error || "No se pudo consultar el core."); }
    } catch (e) {
      setInfo(null);
      setError(e.message || "No se pudo consultar el core.");
    } finally {
      setCargando(false);
    }
  }, [ip, nodo]);

  useEffect(() => { setInfo(null); setError(""); setAbierto(false); void consultar(); }, [consultar]);

  // Confirmacion propia (animada, mismo estilo que los avisos del sidebar)
  // en vez de window.confirm del navegador.
  const [confirmar, setConfirmar] = useState(null); // { linea } | null
  const [confirmarSaliendo, setConfirmarSaliendo] = useState(false);
  const cerrarConfirmar = () => {
    setConfirmarSaliendo(true);
    setTimeout(() => { setConfirmar(null); setConfirmarSaliendo(false); }, 180);
  };

  const cambiar = async (linea) => {
    setGuardando(linea);
    try {
      const res = await fetch(`${DIAGNO_BASE}/api/core/salida`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-App-Token": DIAGNOSTICO_INTERNAL_TOKEN_FE },
        body: JSON.stringify({ ip, nodo, linea, duracion, usuario: agente || "", cliente: clienteNombre || "" }),
      });
      const json = await res.json().catch(() => ({}));
      if (json?.actual) setInfo(json.actual);
      if (json?.ok) { notify(`✅ Ahora sale por ${json.actual.label}`); setAbierto(false); }
      else notify("Error: " + (json?.error || "No se pudo cambiar la línea."), false);
    } catch (e) {
      notify("Error: " + e.message, false);
    } finally {
      setGuardando("");
      cerrarConfirmar();
    }
  };

  if (!ip || !CORE_NODOS_FE.has(nodo)) return null;
  const actual = CORE_LINEAS_FE.find((l) => l.key === info?.linea);
  const color = actual?.color || T.muted;
  const m = info?.motivo || {};
  const detalle = m.tipo === "defecto" ? "sin lista (por defecto)"
    : m.tipo === "lista" ? [m.comentario, m.vence ? `vence en ${m.vence}` : "", m.alVencer ? `luego vuelve a ${m.alVencer}` : ""].filter(Boolean).join(" · ") || `lista ${m.lista}`
    : m.tipo === "regla" ? `regla individual #${m.regla}${m.comentario ? ` "${m.comentario}"` : ""} (tiene prioridad)`
    : m.tipo === "regla-global" ? `regla global #${m.regla} activa (todo el tráfico)` : "";

  return (
    <div style={{ gridColumn: "1 / -1" }}>
      <div style={S.label}>Salida a internet</div>
      {cargando && !info ? (
        <div style={{ fontSize: 11, color: T.muted }}>Consultando core…</div>
      ) : error ? (
        <div style={{ fontSize: 11, color: T.red, display: "flex", gap: 6, alignItems: "center" }}>
          {error}
          <button onClick={consultar} style={{ ...S.btnOut, fontSize: 10, padding: "1px 6px" }}>Reintentar</button>
        </div>
      ) : info ? (
        <>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <span style={{ width: 8, height: 8, borderRadius: "50%", background: color, display: "inline-block" }} />
            <span style={{ fontWeight: 700, fontSize: 12, color }}>{info.label}</span>
            <button onClick={() => setAbierto((v) => !v)} style={{ ...S.btnOut, fontSize: 10, padding: "1px 8px", color: T.blue, borderColor: T.border }}>
              {abierto ? "Cerrar" : "Cambiar"}
            </button>
            <button onClick={consultar} title="Volver a consultar el core" disabled={cargando}
              style={{ ...S.btnOut, fontSize: 10, padding: "1px 6px", borderColor: T.border }}>{cargando ? "…" : "↻"}</button>
          </div>
          {detalle && <div style={{ fontSize: 10, color: T.muted, marginTop: 2 }}>{detalle}</div>}
          {abierto && (
            <div style={{ marginTop: 6, padding: 8, border: `1px solid ${T.border}`, borderRadius: 6, display: "grid", gap: 6 }}>
              <div style={{ display: "flex", gap: 4, alignItems: "center", flexWrap: "wrap", fontSize: 11 }}>
                <span style={{ color: T.muted }}>Duración:</span>
                {[["24h", "24 h"], ["7d", "7 días"], ["permanente", "Permanente"]].map(([k, t]) => (
                  <button key={k} onClick={() => setDuracion(k)}
                    style={{ ...S.btnOut, fontSize: 10, padding: "1px 8px", borderColor: duracion === k ? T.blue : T.border, color: duracion === k ? T.blue : T.muted, fontWeight: duracion === k ? 700 : 500 }}>
                    {t}
                  </button>
                ))}
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {CORE_LINEAS_FE.filter((l) => l.key !== info.linea).map((l) => (
                  <button key={l.key} onClick={() => setConfirmar({ linea: l.key })} disabled={!!guardando}
                    style={{ ...S.btnOut, fontSize: 11, padding: "3px 10px", color: l.color, borderColor: l.color, fontWeight: 700 }}>
                    {guardando === l.key ? "Cambiando…" : `Pasar a ${l.label}`}
                  </button>
                ))}
              </div>
              {duracion !== "permanente" && (
                <div style={{ fontSize: 10, color: T.muted }}>Al vencer vuelve sola a su línea actual (en algunos casos a Balanceo). Después del cambio se muestra a cuál vuelve.</div>
              )}
            </div>
          )}
        </>
      ) : null}

      {confirmar && (() => {
        const destino = CORE_LINEAS_FE.find((l) => l.key === confirmar.linea);
        const textoDur = duracion === "24h" ? "Por 24 horas" : duracion === "7d" ? "Por 7 días" : "Permanente";
        const enProceso = guardando === confirmar.linea;
        return (
          <div
            onClick={() => { if (!enProceso) cerrarConfirmar(); }}
            style={{
              position: "fixed", inset: 0, zIndex: 99998, background: "rgba(15,23,42,0.55)",
              display: "flex", alignItems: "center", justifyContent: "center", padding: 16,
              animation: `${confirmarSaliendo ? "sbToastBackdropOut" : "sbToastBackdropIn"} .18s ease forwards`,
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                width: "min(340px, 100%)", background: T.card, borderRadius: 12, padding: "18px 18px 14px",
                boxShadow: "0 20px 50px rgba(0,0,0,0.35)", border: `1px solid ${T.border}`,
                animation: `${confirmarSaliendo ? "sbToastCardOut .18s ease" : "sbToastCardIn .38s cubic-bezier(.2,.9,.3,1.2)"} forwards`,
              }}
            >
              <div style={{ fontWeight: 700, fontSize: 14, color: T.navy, marginBottom: 2 }}>Cambiar salida a internet</div>
              <div style={{ fontSize: 11, color: T.muted, marginBottom: 14 }}>{clienteNombre || ip} · {ip}</div>

              <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 10, marginBottom: 14 }}>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "6px 10px", borderRadius: 8, background: `${color}18`, color, fontWeight: 700, fontSize: 12 }}>
                  <span style={{ width: 8, height: 8, borderRadius: "50%", background: color }} />{info?.label}
                </span>
                <span style={{ fontSize: 18, color: T.muted, animation: "sbFadeUp .5s ease .15s both" }}>→</span>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "6px 10px", borderRadius: 8, background: `${destino.color}18`, color: destino.color, fontWeight: 700, fontSize: 12, animation: "sbFadeUp .45s ease .25s both" }}>
                  <span style={{ width: 8, height: 8, borderRadius: "50%", background: destino.color }} />{destino.label}
                </span>
              </div>

              <div style={{ fontSize: 11, color: T.slate, background: T.accent, borderRadius: 6, padding: "6px 8px", marginBottom: 14 }}>
                <b>{textoDur}</b> · Sus conexiones abiertas se reinician (unos segundos).
              </div>

              <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                <button onClick={cerrarConfirmar} disabled={enProceso}
                  style={{ ...S.btnOut, padding: "6px 14px", fontSize: 12, opacity: enProceso ? 0.5 : 1 }}>
                  Cancelar
                </button>
                <button onClick={() => cambiar(confirmar.linea)} disabled={enProceso}
                  style={{ border: "none", borderRadius: 6, padding: "6px 16px", fontSize: 12, fontWeight: 700, cursor: enProceso ? "default" : "pointer",
                    background: destino.color, color: "#fff", display: "inline-flex", alignItems: "center", gap: 6 }}>
                  {enProceso && <span style={{ width: 11, height: 11, border: "2px solid rgba(255,255,255,.4)", borderTopColor: "#fff", borderRadius: "50%", animation: "sbSpin .7s linear infinite" }} />}
                  {enProceso ? "Cambiando…" : "Sí, cambiar"}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}

// YYYY-MM-DD en hora local (no UTC).
function fechaLocalISO(d) {
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
}

export default function SidebarApp() {
  const [theme, setTheme] = useState(() => { try { return localStorage.getItem("sb_theme") || "light"; } catch { return "light"; } });
  const isDark = theme === "dark";
  const T = isDark ? DARK_T : LIGHT_T;
  const S = getS(T);
  const toggleTheme = () => {
    setTheme((prev) => {
      const next = prev === "dark" ? "light" : "dark";
      try { localStorage.setItem("sb_theme", next); } catch {}
      return next;
    });
  };
  // Configuracion de nodos (patron de usuario, clave fija, ID de router en
  // Mikrowisp, VLAN, DimFiber, automatizacion) cargada desde Supabase
  // (tabla nodos_config) en vez de vivir hardcodeada -- agregar un nodo
  // nuevo ya no requiere tocar este archivo, solo esa tabla.
  const [nodosConfig, setNodosConfig] = useState(NODOS_CONFIG_DEFAULT);
  useEffect(() => { cargarNodosConfig(supabase).then(setNodosConfig); }, []);
  const contactLoadedRef = useRef(false);  // evita que urlParam sobreescriba postMessage
  const dniAutoBuscadoRef = useRef(""); // evita re-disparar la busqueda automatica del mismo DNI
  const [contact, setContact]     = useState(null);  // datos de Chatwoot
  const [convId,  setConvId]      = useState(null);
  const [acctId,  setAcctId]      = useState("1");
  const [cliente, setCliente]     = useState(null);  // datos Supabase/Mikrowisp
  // nodo 12 es ambiguo entre Nod_06 (DimFiber) y Nod_03 migrado (Americanet)
  // en la instancia de Mikrowisp -- usar el "empresa" ya resuelto (via
  // MW_NODO_MAP en cargarDesdeRow) en vez de dejar que el backend adivine
  // por numero en cada llamada a mkwProxy sobre el cliente cargado.
  const esDimCliente = cliente?.empresa === "dimfiber" || cliente?.empresa === "nod06";
  const [recojoInfo, setRecojoInfo] = useState(null); // ultimo recojo de equipo completado del cliente (si existe)
  const [fotoZoomUrl, setFotoZoomUrl] = useState(null); // foto de liquidacion ampliada en pantalla completa
  const [serviciosTelefono, setServiciosTelefono] = useState([]); // [{tipo:"mikrowisp"|"local", row}] cuando el telefono tiene 2+ servicios
  const [detalle, setDetalle]     = useState(null);  // GetClientsDetails
  const [facturas, setFacturas]   = useState([]);
  const [loading, setLoading]     = useState(false);
  const [error,   setError]       = useState(null);
  const [msg,     setMsg]         = useState(null);  // notificación
  const [msgLeaving, setMsgLeaving] = useState(false); // true -> reproduce la animacion de salida
  const [fechaSuspendido, setFechaSuspendido] = useState(null); // ISO -- de clientes.fecha_suspendido, para mostrar "hace N dias"
  const msgTimersRef = useRef([]);
  const [tab,     setTab]         = useState("info"); // info | pago | prorroga
  // Pago manual
  const [formPago, setFormPago]   = useState({ pasarela: "Yape", monto: "", idfactura: "" });
  const [pagando,  setPagando]    = useState(false);
  const [deletingFact, setDeletingFact] = useState(null);
  const [deletingPago, setDeletingPago] = useState(null);
  const [menuAbierto,  setMenuAbierto]  = useState(null); // fid de la fila con menú abierto
  const [activando,    setActivando]    = useState(false);
  const [suspendiendo, setSuspendiendo] = useState(false);
  const [editForm,     setEditForm]     = useState({ nombre:"", movil:"", telefono:"", correo:"", cedula:"", direccion_principal:"" });
  const [guardando,    setGuardando]    = useState(false);
  const [showTitularModal, setShowTitularModal] = useState(false);
  const [titularForm, setTitularForm] = useState({ dni:"", nombre:"", celular:"", correo:"" });
  const [cambiandoTitular, setCambiandoTitular] = useState(false);
  const [buscandoDniTitular, setBuscandoDniTitular] = useState(false);
  const [titularExito, setTitularExito] = useState(null); // { mkwId, nodo, empresa, dni, nombre }
  const [titularSmsEnviado, setTitularSmsEnviado] = useState(false);
  const [enviandoSmsTitular, setEnviandoSmsTitular] = useState(false);
  // Comprobante Vision
  const [imgFile,  setImgFile]    = useState(null);
  const [imgPrev,  setImgPrev]    = useState(null);
  const [analizando, setAnalizando] = useState(false);
  const [analisis, setAnalisis]   = useState(null);
  const fileRef = useRef();
  // Prórroga
  const [prorrForm,   setProrrForm]   = useState({ fecha: "", calMes: "" });
  const [prorrInfo,   setProrrInfo]   = useState(null);
  const [prorrando,   setProrrando]   = useState(false);
  const [prorrActiva, setProrrActiva] = useState(null); // { idfactura, fecha } tras confirmar
  // Crear factura
  const [factForm,  setFactForm]  = useState({ vencimiento: "" });
  const [creando,   setCreando]   = useState(false);
  // Señal y mapa
  const [snOnu,    setSnOnu]    = useState(null);
  const [nodoReal, setNodoReal] = useState(null); // nodo del servidor de diagnóstico (de tabla clientes)
  const [clienteIdReal, setClienteIdReal] = useState(null); // id real en tabla clientes (para editar VLAN)
  const [clienteVlan, setClienteVlan] = useState(null);
  const [guardandoVlan, setGuardandoVlan] = useState(false);
  const [senal,    setSenal]    = useState(null);   // { rx, oltRx, ts }
  const [senalLoad,setSenalLoad]= useState(false);
  // Chequeo en vivo de la lista "morosos" -- para descartar rapido el caso
  // "pago pero Mikrowisp no le quito el bloqueo" cuando un cliente reclama.
  const [morosoInfo, setMorosoInfo] = useState(null); // { enMorosos, entradas } | null = sin revisar/error
  const [morosoCargando, setMorosoCargando] = useState(false);
  const [morosoCorrigiendo, setMorosoCorrigiendo] = useState(false);
  // Buscar SN por MAC (cuando no hay SN guardado, o el guardado ya no lo
  // reconoce la OLT -- ONU cambiada/re-registrada)
  const [snBuscando, setSnBuscando] = useState(false);
  const [snBuscarError, setSnBuscarError] = useState("");
  const [snCandidato, setSnCandidato] = useState(null); // { sn, port, onuId, olt, mac }
  const [snPosibleIncorrecto, setSnPosibleIncorrecto] = useState(false);
  const [showMap,    setShowMap]    = useState(false);
  const [factExpand, setFactExpand] = useState(null);
  const [debugMsgs,  setDebugMsgs] = useState([]);
  const isDebug = window.location.search.includes("debug");
  // Diagnóstico MikroTik
  const [diagLoad,       setDiagLoad]       = useState(false);
  const [diagResult,     setDiagResult]     = useState(null);
  const [diagError,      setDiagError]      = useState(null);
  const [showDiag,       setShowDiag]       = useState(false);
  const [showDiagDetail, setShowDiagDetail] = useState(false);
  const [showSenalDetail,setShowSenalDetail]= useState(false);
  const [autoLoad,       setAutoLoad]       = useState(0);
  // Agente logueado (detectado de Chatwoot o seleccionado manualmente)
  const [agente, setAgente] = useState(() => getStoredAgente());
  // Bloqueo permanente de numero -- formulario inline en vez de
  // window.prompt/confirm (nada confiable dentro del iframe embebido de
  // Chatwoot: funcionó la primera vez y despues dejó de abrir el diálogo,
  // bug real reportado 2026-10-26).
  const [bloqueoAbierto, setBloqueoAbierto] = useState(false);
  const [bloqueoClave,   setBloqueoClave]   = useState("");
  const [bloqueoBusy,    setBloqueoBusy]    = useState(false);
  // Ver/quitar la lista completa de bloqueados -- pedido explicito del
  // usuario, 2026-10-26: queria verla desde este mismo panel (el que
  // llama "sidebar", el que trabaja con Chatwoot), no desde el panel web
  // aparte de app-ordenes.
  const [listaBloqueadosAbierta, setListaBloqueadosAbierta] = useState(false);
  const [listaBloqueados,        setListaBloqueados]        = useState([]);
  const [listaBloqueadosCargando,setListaBloqueadosCargando]= useState(false);
  const [listaBloqueadosClave,   setListaBloqueadosClave]   = useState("");
  const [listaBloqueadosBusyNum, setListaBloqueadosBusyNum] = useState(null);
  async function cargarListaBloqueados() {
    setListaBloqueadosCargando(true);
    try {
      const { data } = await supabase.from("bot_pagos_v3_config").select("numeros_bloqueados").eq("id", 1).maybeSingle();
      setListaBloqueados((data?.numeros_bloqueados || "").split(",").map(s => s.trim()).filter(Boolean));
    } catch (err) { notify("Error al cargar lista: " + (err?.message || err), false); }
    finally { setListaBloqueadosCargando(false); }
  }
  async function quitarDeListaBloqueados(numero) {
    if (listaBloqueadosClave !== "madrid0021") { notify("Clave incorrecta", false); return; }
    setListaBloqueadosBusyNum(numero);
    try {
      const nueva = listaBloqueados.filter(n => n !== numero);
      const { error } = await supabase.from("bot_pagos_v3_config").upsert({ id: 1, numeros_bloqueados: nueva.join(", "), actualizado_en: new Date().toISOString() }, { onConflict: "id" });
      if (error) throw error;
      setListaBloqueados(nueva);
      notify("✅ Número desbloqueado");
    } catch (err) { notify("Error al desbloquear: " + (err?.message || err), false); }
    finally { setListaBloqueadosBusyNum(null); }
  }
  // Búsqueda flexible cuando teléfono no encontrado
  const [dniBusq,      setDniBusq]      = useState("");
  const [dniBuscando,  setDniBuscando]  = useState(false);
  const [dniResultados,setDniResultados]= useState([]); // lista de resultados
  const [dniSel,       setDniSel]       = useState(null); // row seleccionado
  const [agregando,    setAgregando]    = useState(false);
  const [vinculando,   setVinculando]   = useState(false);
  const [modoBusquedaManual, setModoBusquedaManual] = useState(false);
  const [showPromoDirecta, setShowPromoDirecta] = useState(false);
  const [showMensajesRapidos, setShowMensajesRapidos] = useState(false);
  const [mensajesRapidosDisponibles, setMensajesRapidosDisponibles] = useState([]);
  // Crear orden desde sidebar
  const [ordenForm,   setOrdenForm]   = useState({ ordenTipo:"ORDEN DE SERVICIO", tipoActuacion:"Incidencia Internet", fechaActuacion:new Date().toISOString().split("T")[0], hora:"", prioridad:"Normal", tecnico:"", autorOrden:"", descripcion:"", coordenadas:"", ubicacionReferencial:false, nombre:"", dni:"", celular:"", email:"", direccion:"", contacto:"", empresa:"Americanet", nodo:"", vlan:"", velocidad:"", precioPlan:"", usuarioNodo:"", passwordUsuario:"", snOnu:"", cajaNap:"", puertoNap:"", solicitarPago:"SI", montoCobrar:"", idPerfil:"", idRedIpv4:"", ipMikrotik:"", idPlantilla:"", codigoAbonadoExistente:"" });
  // ── Caja NAP / selector de puerto al crear orden (igual que App.jsx) ────
  const [napCajasOrden, setNapCajasOrden] = useState([]); // todas las cajas del nodo elegido
  const [napPickerAbierto, setNapPickerAbierto] = useState(false);
  const [cajaBornesInfoSB, setCajaBornesInfoSB] = useState(null);
  const [cajaBornesLoadingSB, setCajaBornesLoadingSB] = useState(false);
  const [bornePuertoInfoSB, setBornePuertoInfoSB] = useState(null);
  // Mapa chico por defecto (240px) con boton "Ampliar" para agrandarlo sin
  // recrear el mapa -- y la lista de "Cajas cercanas" empieza colapsada: con
  // el mapa ya mostrando las cajas como iconos tocables, la lista repetia la
  // misma info y ocupaba toda la pantalla del celular antes de llegar al
  // mapa en si.
  const [napMapAmpliadoSB, setNapMapAmpliadoSB] = useState(false);
  const [napListaAbiertaSB, setNapListaAbiertaSB] = useState(false);
  const [clienteExistenteSinCajaSB, setClienteExistenteSinCajaSB] = useState(false);
  const cajaNapDesdClienteRefSB = useRef(false);
  const ordenCoordMapRefSB = useRef(null);         // mapa interactivo de "Coordenadas" (Crear orden)
  const ordenCoordMapInstanceRefSB = useRef(null);
  const ordenCoordMapMarkerRefSB = useRef(null);
  const napMapRefSB = useRef(null);          // div contenedor del mapa
  const napMapInstanceRefSB = useRef(null);  // instancia Leaflet
  const napMapClientMarkerRefSB = useRef(null);
  const napMapBoxMarkersRefSB = useRef([]);

  // Cajas del nodo elegido, ordenadas por cercania al cliente
  const napCajasNearbySB = useMemo(() => {
    const [lat, lng] = (ordenForm.coordenadas || "").split(",").map(Number);
    if (!lat || !lng || isNaN(lat) || isNaN(lng)) return [];
    return napCajasOrden
      .filter(c => c.lat && c.lng)
      .map(c => ({ ...c, dist: haversineM(lat, lng, Number(c.lat), Number(c.lng)) }))
      .sort((a, b) => a.dist - b.dist);
  }, [napCajasOrden, ordenForm.coordenadas]);

  // Cargar cajas NAP del nodo elegido
  useEffect(() => {
    if (!ordenForm.nodo) { setNapCajasOrden([]); return; }
    // Paginado: PostgREST corta en 1000 sin error (Nod_01 tiene cientos y AM 1500+ en total).
    (async () => {
      const all = [];
      for (let from = 0; from < 20000; from += 1000) {
        const { data, error } = await supabase.from("nap_cajas").select("codigo,sector,nodo,lat,lng,capacidad,puertos_ocupados")
          .eq("nodo", ordenForm.nodo).order("id").range(from, from + 999);
        if (error) throw error;
        all.push(...(data || []));
        if (!data || data.length < 1000) break;
      }
      setNapCajasOrden(all);
    })().catch(() => setNapCajasOrden([]));
  }, [ordenForm.nodo]);

  // Mapa interactivo (Leaflet) del campo "Coordenadas" en Crear orden --
  // antes era una imagen estatica (iframe embed de OSM, sin zoom ni poder
  // mover el pin); ahora es el mismo tipo de mapa real que usa App.jsx:
  // zoom/pan nativos, marcador arrastrable y clic para mover la ubicacion.
  const [showOrdenMap, setShowOrdenMap] = useState(false);
  useEffect(() => {
    if (!showOrdenMap || !ordenCoordMapRefSB.current) return;
    if (ordenCoordMapInstanceRefSB.current) return;
    const [lat, lng] = (ordenForm.coordenadas || "").split(",").map(Number);
    if (!lat || !lng || isNaN(lat) || isNaN(lng)) return;
    let cancelado = false;
    cargarLeaflet().then((L) => {
      if (cancelado || !ordenCoordMapRefSB.current || ordenCoordMapInstanceRefSB.current) return;
      const map = L.map(ordenCoordMapRefSB.current, { zoomControl:true }).setView([lat, lng], 17);
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom:19, attribution:"© OpenStreetMap" }).addTo(map);
      const icon = L.divIcon({
        html: `<div style="width:22px;height:22px;border-radius:50%;background:${T.blue};border:3px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.4)"></div>`,
        className:"", iconSize:[22,22], iconAnchor:[11,11],
      });
      const marker = L.marker([lat, lng], { icon, draggable:true }).addTo(map);
      marker.on("dragend", (e) => {
        const { lat:nlat, lng:nlng } = e.target.getLatLng();
        setOrdenForm(p => ({ ...p, coordenadas: `${nlat.toFixed(6)}, ${nlng.toFixed(6)}` }));
      });
      map.on("click", (e) => {
        const { lat:nlat, lng:nlng } = e.latlng;
        setOrdenForm(p => ({ ...p, coordenadas: `${nlat.toFixed(6)}, ${nlng.toFixed(6)}` }));
        marker.setLatLng([nlat, nlng]);
      });
      ordenCoordMapInstanceRefSB.current = map;
      ordenCoordMapMarkerRefSB.current = marker;
      setTimeout(() => map.invalidateSize(), 80);
    });
    return () => {
      cancelado = true;
      if (ordenCoordMapInstanceRefSB.current) ordenCoordMapInstanceRefSB.current.remove();
      ordenCoordMapInstanceRefSB.current = null;
      ordenCoordMapMarkerRefSB.current = null;
    };
  }, [showOrdenMap]);

  // Si las coordenadas cambian por otra via (ej. "📍 Chat"), mover el pin
  // sin recrear el mapa entero.
  useEffect(() => {
    const marker = ordenCoordMapMarkerRefSB.current;
    if (!marker) return;
    const [lat, lng] = (ordenForm.coordenadas || "").split(",").map(Number);
    if (!lat || !lng || isNaN(lat) || isNaN(lng)) return;
    marker.setLatLng([lat, lng]);
  }, [ordenForm.coordenadas]);

  // Mapa interactivo (Leaflet) del selector de caja NAP -- se crea/destruye
  // junto con el modal (solo existe mientras se esta eligiendo la caja, no
  // en la vista del splitter). Marcador del cliente arrastrable + clic en
  // el mapa para mover su ubicacion (mismo patron que App.jsx "Crear
  // orden"), y un marcador por cada caja cercana, clicable para elegirla.
  useEffect(() => {
    if (!napPickerAbierto || ordenForm.cajaNap || !napMapRefSB.current) return;
    if (napMapInstanceRefSB.current) return; // ya esta creado
    let cancelado = false;
    cargarLeaflet().then((L) => {
      if (cancelado || !napMapRefSB.current || napMapInstanceRefSB.current) return;
      const [clat, clng] = (ordenForm.coordenadas || "").split(",").map(Number);
      const centro = (clat && clng && !isNaN(clat) && !isNaN(clng)) ? [clat, clng] : [-16.409, -71.537];
      const map = L.map(napMapRefSB.current, { zoomControl:true }).setView(centro, clat ? 16 : 13);
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom:19, attribution:"© OpenStreetMap" }).addTo(map);
      napMapInstanceRefSB.current = map;
      if (clat && clng) {
        const clientIcon = L.divIcon({
          html: `<div style="width:22px;height:22px;border-radius:50%;background:${T.blue};border:3px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.4)"></div>`,
          className:"", iconSize:[22,22], iconAnchor:[11,11],
        });
        const marker = L.marker(centro, { icon:clientIcon, draggable:true }).addTo(map);
        marker.on("dragend", (e) => {
          const { lat, lng } = e.target.getLatLng();
          setOrdenForm(p => ({ ...p, coordenadas: `${lat.toFixed(6)}, ${lng.toFixed(6)}` }));
        });
        map.on("click", (e) => {
          const { lat, lng } = e.latlng;
          setOrdenForm(p => ({ ...p, coordenadas: `${lat.toFixed(6)}, ${lng.toFixed(6)}` }));
          marker.setLatLng([lat, lng]);
        });
        napMapClientMarkerRefSB.current = marker;
      }
      setTimeout(() => map.invalidateSize(), 80);
    });
    return () => {
      cancelado = true;
      if (napMapInstanceRefSB.current) napMapInstanceRefSB.current.remove();
      napMapInstanceRefSB.current = null;
      napMapClientMarkerRefSB.current = null;
      napMapBoxMarkersRefSB.current = [];
    };
  }, [napPickerAbierto, !!ordenForm.cajaNap]);

  // Si el cliente mueve el marcador manualmente, re-centrar el marcador sin
  // recrear el mapa entero (el marcador ya lo actualiza "dragend"/"click"
  // arriba -- esto cubre el caso de que coordenadas cambien por otra via,
  // ej. "📍 Chat").
  useEffect(() => {
    const marker = napMapClientMarkerRefSB.current;
    if (!marker) return;
    const [lat, lng] = (ordenForm.coordenadas || "").split(",").map(Number);
    if (!lat || !lng || isNaN(lat) || isNaN(lng)) return;
    marker.setLatLng([lat, lng]);
  }, [ordenForm.coordenadas]);

  // Marcadores de cajas NAP cercanas -- se redibujan cuando cambia la lista.
  // La creacion del mapa es asincrona (carga de Leaflet diferida), asi que
  // si este efecto corre antes de que el mapa exista, reintenta un toque
  // despues en vez de simplemente no dibujar nada.
  useEffect(() => {
    let cancelado = false;
    let timeoutId;
    cargarLeaflet().then((L) => {
      const tryDraw = () => {
        if (cancelado) return;
        const map = napMapInstanceRefSB.current;
        if (!map) { timeoutId = setTimeout(tryDraw, 120); return; }
        napMapBoxMarkersRefSB.current.forEach(m => m.remove());
        napMapBoxMarkersRefSB.current = [];
        const lista = napCajasNearbySB.length ? napCajasNearbySB : napCajasOrden;
        lista.slice(0, 20).forEach(c => {
          if (!c.lat || !c.lng) return;
          const p = c.capacidad ? Math.round((c.puertos_ocupados || 0) / c.capacidad * 100) : 0;
          const color = p >= 90 ? "#dc2626" : p >= 70 ? "#ea580c" : "#0284c7";
          const uid = String(c.codigo || "").replace(/[^a-z0-9]/gi, "") + "_" + String(c.nodo || "").replace(/[^a-z0-9]/gi, "");
          // Mismo dibujo de caja (SVG, no emoji) que usa el mapa de "Crear
          // orden" en App.jsx -- antes esto era un cuadradito de color con un
          // 📦 adentro, visualmente distinto al resto del sistema.
          const icon = L.divIcon({
            html: `<svg width="22" height="32" viewBox="0 0 22 32" fill="none" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <filter id="ns${uid}" x="-25%" y="-15%" width="150%" height="130%">
      <feDropShadow dx="0" dy="2" stdDeviation="2" flood-color="rgba(0,0,0,0.5)"/>
    </filter>
  </defs>
  <path d="M9 27 L11 31 L13 27Z" fill="#64748b"/>
  <rect x="1" y="1" width="20" height="26" rx="2.5" fill="#cfd8dc" filter="url(#ns${uid})"/>
  <rect x="0" y="6"  width="2" height="5" rx="1" fill="#a8bcc5"/>
  <rect x="0" y="16" width="2" height="5" rx="1" fill="#a8bcc5"/>
  <rect x="20" y="6"  width="2" height="5" rx="1" fill="#a8bcc5"/>
  <rect x="20" y="16" width="2" height="5" rx="1" fill="#a8bcc5"/>
  <rect x="4" y="5"  width="14" height="2" rx="0.8" fill="#a8bcc5"/>
  <rect x="4" y="8"  width="14" height="2" rx="0.8" fill="#a8bcc5"/>
  <rect x="4" y="11" width="14" height="2" rx="0.8" fill="#a8bcc5"/>
  <rect x="4" y="14" width="14" height="2" rx="0.8" fill="#a8bcc5"/>
  <rect x="4" y="17" width="14" height="2" rx="0.8" fill="#a8bcc5"/>
  <circle cx="3.5"  cy="23" r="1.2" fill="${color}"/>
  <circle cx="6.5"  cy="23" r="1.2" fill="${color}"/>
  <circle cx="9.5"  cy="23" r="1.2" fill="${color}"/>
  <circle cx="12.5" cy="23" r="1.2" fill="${color}"/>
  <circle cx="15.5" cy="23" r="1.2" fill="#64748b"/>
  <circle cx="18.5" cy="23" r="1.2" fill="#64748b"/>
  <rect x="1" y="1" width="20" height="26" rx="2.5" fill="none" stroke="#64748b" stroke-width="0.8"/>
</svg>`,
            className:"", iconSize:[22,32], iconAnchor:[11,32],
          });
          const marker = L.marker([c.lat, c.lng], { icon }).addTo(map);
          marker.bindTooltip(`${c.codigo} · ${c.puertos_ocupados||0}/${c.capacidad||8}`, { direction:"top" });
          marker.on("click", () => elegirCajaNapSB(c.codigo));
          napMapBoxMarkersRefSB.current.push(marker);
        });
      };
      tryDraw();
    });
    return () => { cancelado = true; if (timeoutId) clearTimeout(timeoutId); };
  }, [napCajasNearbySB, napCajasOrden, napPickerAbierto]);

  // Leaflet calcula su tamaño por el contenedor en el momento en que se
  // crea -- al cambiar la altura del div (boton "Ampliar mapa") hay que
  // avisarle con invalidateSize() despues de que termine la transicion CSS,
  // sino el mapa queda con un recorte o un area gris sin tiles.
  useEffect(() => {
    if (!napMapInstanceRefSB.current) return;
    const t = setTimeout(() => napMapInstanceRefSB.current?.invalidateSize(), 220);
    return () => clearTimeout(t);
  }, [napMapAmpliadoSB]);

  // Auto-asignar la caja mas cercana -- Nod_02 todavia no tiene todas sus
  // cajas registradas en nap_cajas, asi que auto-asignar ahi puede terminar
  // eligiendo una caja de OTRO nodo por error de datos; se desactiva para
  // Nod_02 hasta que su catalogo este completo (mismo criterio que
  // App.jsx/OrdersScreen.js).
  useEffect(() => {
    if (!ordenForm.coordenadas || ordenForm.cajaNap) return;
    if (cajaNapDesdClienteRefSB.current) return;
    if (ordenForm.nodo === "Nod_02") return;
    if (!napCajasNearbySB.length) return;
    const nearest = napCajasNearbySB[0];
    if (nearest.dist <= 1500) setOrdenForm(p => ({ ...p, cajaNap: nearest.codigo }));
  }, [ordenForm.coordenadas, ordenForm.nodo, napCajasNearbySB]);

  // Bornes/puertos de la caja elegida
  useEffect(() => {
    const codigo = String(ordenForm.cajaNap || "").trim();
    setBornePuertoInfoSB(null);
    if (!codigo) { setCajaBornesInfoSB(null); return; }
    let cancelado = false;
    setCajaBornesLoadingSB(true);
    const nodoActual = String(ordenForm.nodo || "").trim();
    let qCaja = supabase.from("nap_cajas").select("capacidad").ilike("codigo", codigo).limit(1);
    let qCli = supabase.from("clientes").select("id,nombre,dni,puerto_nap,precinto_codigo,estado_servicio,caja_nap,nodo").ilike("caja_nap", codigo);
    if (nodoActual) { qCaja = qCaja.eq("nodo", nodoActual); qCli = qCli.eq("nodo", nodoActual); }
    Promise.all([qCaja.maybeSingle(), qCli]).then(([cajaRes, cliRes]) => {
      if (cancelado) return;
      const codigoNorm = codigo.toLowerCase();
      const lista = (cliRes.data || []).filter(c => String(c.caja_nap || "").trim().toLowerCase() === codigoNorm);
      const porPuerto = {};
      lista.forEach(c => {
        const p = String(c.puerto_nap || "").trim();
        if (!p) return;
        if (!porPuerto[p]) porPuerto[p] = [];
        porPuerto[p].push(c);
      });
      setCajaBornesInfoSB({ capacidad: Number(cajaRes.data?.capacidad) || 8, porPuerto, sinPuerto: lista.filter(c => !String(c.puerto_nap || "").trim()) });
    }).finally(() => { if (!cancelado) setCajaBornesLoadingSB(false); });
    return () => { cancelado = true; };
  }, [ordenForm.cajaNap, ordenForm.nodo]);

  // ── Automatizacion Mikrowisp Nod_04 al crear orden (piloto) ─────────────
  const [mkwPerfilesOrden, setMkwPerfilesOrden] = useState([]);
  const [mkwRedesOrden,    setMkwRedesOrden]    = useState([]);
  const [mkwPlantillasOrden, setMkwPlantillasOrden] = useState([]);
  const [cargandoCatalogoOrden, setCargandoCatalogoOrden] = useState(false);
  const [buscandoIpOrden,  setBuscandoIpOrden]  = useState(false);
  // Si el usuario PPPoE se escribe/selecciona ANTES de que termine de
  // cargar el catalogo de rangos (GetRedesIpv4), buscarIpOrdenNod04 ya
  // encuentra la IP pero compara contra una lista todavia vacia y no
  // matchea ningun rango. Este efecto reintenta el match solo apenas el
  // catalogo termine de llegar, sin que el usuario tenga que cambiar de
  // campo e ir y volver (mismo fix que ya se aplico en App.jsx).
  useEffect(() => {
    if (!ordenForm.ipMikrotik || ordenForm.idRedIpv4 || !mkwRedesOrden.length) return;
    for (const red of mkwRedesOrden) {
      const base = red.red || red.network || "";
      let cidr = "";
      if (base.includes("/")) cidr = base;
      else if (base && red.cidr) cidr = `${base}/${red.cidr}`;
      else cidr = String(red.cidr || "");
      if (cidr && ipEnRedCidr(ordenForm.ipMikrotik, cidr)) {
        setOrdenForm(p => ({ ...p, idRedIpv4: String(red.id) }));
        break;
      }
    }
  }, [mkwRedesOrden, ordenForm.ipMikrotik, ordenForm.idRedIpv4]);
  const [enviandoLinkFormulario, setEnviandoLinkFormulario] = useState(false);
  const [showOrdenNuevo,    setShowOrdenNuevo]    = useState(false);
  const [buscandoDniNew,    setBuscandoDniNew]    = useState(false);
  const [usuariosNodo,      setUsuariosNodo]      = useState([]);
  const [showUsuarioDrop,   setShowUsuarioDrop]   = useState(false);
  const [buscandoCoords,    setBuscandoCoords]    = useState(false);
  const [coordsLista,       setCoordsLista]       = useState([]);
  const [buscandoDatosChat, setBuscandoDatosChat] = useState(false);
  const [modalSelectorServicio, setModalSelectorServicio] = useState(null); // { servicios: [], dni, permitirNuevo }
  // ── IPTV ─────────────────────────────────────────────────────────────────
  const [iptvData,        setIptvData]        = useState(null);
  const [iptvCreando,     setIptvCreando]     = useState(false);
  const [iptvEnviando,    setIptvEnviando]    = useState(false);
  const [iptvCambioPass,  setIptvCambioPass]  = useState(false);
  const [iptvNuevaPass,   setIptvNuevaPass]   = useState("");
  const [iptvPantallas,   setIptvPantallas]   = useState("1");
  const [iptvPlan,        setIptvPlan]        = useState("Premium");
  const [actualizandoPantallas, setActualizandoPantallas] = useState(false);
  const [actualizandoPlan, setActualizandoPlan] = useState(false);
  const [demoNombre,   setDemoNombre]   = useState("");
  const [demoPantallas, setDemoPantallas] = useState("1");
  const [demoHoras,    setDemoHoras]    = useState("24");
  const [creandoDemo,  setCreandoDemo]  = useState(false);
  const [showDemoNoRegistrado, setShowDemoNoRegistrado] = useState(false);
  const [showCoberturaModal, setShowCoberturaModal] = useState(false);
  const [leadsPendientesSidebar, setLeadsPendientesSidebar] = useState([]);
  const [cajasNapSidebar, setCajasNapSidebar] = useState([]);
  const [promocionesActivas, setPromocionesActivas] = useState([]);
  const [creandoOrden, setCreandoOrden] = useState(false);
  const [ordenCreada,  setOrdenCreada]  = useState(null);
  const [ordenIncluirIptv, setOrdenIncluirIptv] = useState(false);
  const [ordenIptvPantallas, setOrdenIptvPantallas] = useState("1");
  const [ordenIptvPlan, setOrdenIptvPlan] = useState("Premium");
  const [agregarTelMkw, setAgregarTelMkw] = useState(true);
  const [tecnicosLista, setTecnicosLista] = useState([]);
  const [autorLista,    setAutorLista]    = useState([]);
  // Editar servicio
  const [perfiles,      setPerfiles]      = useState([]);
  const [loadingPerf,   setLoadingPerf]   = useState(false);
  const [errorPerf,     setErrorPerf]     = useState(false);
  const [svcForm,       setSvcForm]       = useState({ id_perfil:"", precio:"", pppuser:"", ppppass:"", ip:"" });
  const [guardandoSvc,  setGuardandoSvc]  = useState(false);
  const [guardandoCoordMkw, setGuardandoCoordMkw] = useState(false);
  const [ordenesCliente,      setOrdenesCliente]      = useState([]);
  const [liquidacionesCliente,setLiquidacionesCliente] = useState([]);
  const [historialLoad, setHistorialLoad] = useState(false);
  const [showHistorial, setShowHistorial] = useState(false);
  const [liqDetalleAbierto, setLiqDetalleAbierto] = useState(null); // id de la liquidación expandida
  const [contratoLiqId, setContratoLiqId] = useState(null); // liquidacion para la que se genero/subio el contrato
  const [contratoPdfUrl, setContratoPdfUrl] = useState("");
  const [contratoGenerando, setContratoGenerando] = useState(false);
  const [contratoEnviando, setContratoEnviando] = useState(false);
  const [contratoMsg, setContratoMsg] = useState("");
  const [notasCliente,  setNotasCliente]  = useState([]);
  const [showNotas,     setShowNotas]     = useState(false);
  const [notaNueva,     setNotaNueva]     = useState("");
  const [notaGuardando, setNotaGuardando] = useState(false);
  // Para asignar tareas: solo Gestoras y Administrador, nunca tecnicos.
  const [usuariosAsignablesTareas, setUsuariosAsignablesTareas] = useState([]);
  useEffect(() => {
    supabase.from("usuarios").select("nombre").eq("activo", true).in("rol", ["Administrador", "Gestora"]).order("nombre")
      .then(({ data }) => { if (data?.length) setUsuariosAsignablesTareas(data.map(u => u.nombre)); })
      .catch(() => {});
  }, []);
  // Tareas/pendientes del cliente, asignables a un usuario del panel.
  const [tareasCliente,   setTareasCliente]   = useState([]);
  const [showTareas,      setShowTareas]      = useState(false);
  const [tareaNueva,      setTareaNueva]      = useState("");
  const [tareaAsignadoA,  setTareaAsignadoA]  = useState("");
  const [tareaPrioridad,  setTareaPrioridad]  = useState("normal");
  const [tareaGuardando,  setTareaGuardando]  = useState(false);
  // ── Mini-wizard Mikrowisp (sidebar) ──────────────────────────────────────
  const [mwOpen,         setMwOpen]         = useState(false);
  const [mwBusqVal,      setMwBusqVal]      = useState("");
  const [mwBusqDesde,    setMwBusqDesde]    = useState("");
  const [mwBusqHasta,    setMwBusqHasta]    = useState("");
  const [mwBusqLoad,     setMwBusqLoad]     = useState(false);
  const [mwBusqEliminados, setMwBusqEliminados] = useState(false);
  const [mwResultados,   setMwResultados]   = useState([]);
  const [mwCliSupa,     setMwCliSupa]     = useState(null);   // cliente encontrado en Supabase
  const [mwStep,        setMwStep]        = useState(0);      // 0=buscar 1=agregar 2=servicio 3=ok
  const [mwAgregando,   setMwAgregando]   = useState(false);
  const [mwMkwId,       setMwMkwId]       = useState(null);
  const [mwPerfiles,    setMwPerfiles]    = useState([]);
  const [mwRedes,       setMwRedes]       = useState([]);
  const [mwPlantillas,  setMwPlantillas]  = useState([]);
  const [mwPlantillaId, setMwPlantillaId] = useState(2);
  const [mwForm,        setMwForm]        = useState({ id_perfil:"", id_red_ipv4:"", userppp:"", passppp:"", costo:"", fecha_instalacion:"", coordenadas:"", ip:"", routerId:"" });
  const [mwIpLoad,      setMwIpLoad]      = useState(false);
  const [mwWizardLiq,   setMwWizardLiq]   = useState([]);
  const [mwCreandoSvc,  setMwCreandoSvc]  = useState(false);
  const [mwSvcOk,       setMwSvcOk]       = useState(false);
  const [mwMsg,         setMwMsg]         = useState("");
  // Paso 3 — Facturas
  const [mwFactSub,     setMwFactSub]     = useState(1);   // 1=pago inst, 2=prorrateo
  const [mwFactModo,    setMwFactModo]    = useState("normal"); // normal | libre
  const [mwFactMonto,   setMwFactMonto]   = useState("");
  const [mwFactVence,   setMwFactVence]   = useState("");
  const [mwFactPagada,  setMwFactPagada]  = useState(true);
  const [mwFactPasarela,setMwFactPasarela]= useState("Efectivo Oficina/Sucursal");
  const [mwFactDesc,    setMwFactDesc]    = useState("");
  const [mwFactCreando, setMwFactCreando] = useState(false);
  const [mwFactDone,    setMwFactDone]    = useState(false);
  const [mwProrrFecha,  setMwProrrFecha]  = useState("");
  const [mwProrrVence,  setMwProrrVence]  = useState("");
  const [mwProrrPrec,   setMwProrrPrec]   = useState("");
  const [mwProrrMonto,  setMwProrrMonto]  = useState("");
  // Paso 4 — Sync
  const [mwSyncLoad,    setMwSyncLoad]    = useState(false);
  const [mwSyncDone,    setMwSyncDone]    = useState(false);
  const [mwSmsSent,     setMwSmsSent]     = useState(false);

  // ── Escuchar mensaje de Chatwoot ──────────────────────────────────────────
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);

    // ── postMessage: SIEMPRE activo (maneja cambios de conversación) ───────
    function onMsg(e) {
      let d = e.data;
      // Chatwoot a veces envía el payload como JSON string
      if (typeof d === "string") {
        try { d = JSON.parse(d); } catch(_) { return; }
      }
      if (d && typeof d === "object") {
        setDebugMsgs(prev => [...prev.slice(-4), { origin: e.origin, data: JSON.stringify(d).slice(0,200) }]);
      }
      if (!d || typeof d !== "object") return;

      // data puede venir como objeto o como JSON string dentro del objeto
      const payload = (typeof d.data === "string") ? (() => { try { return JSON.parse(d.data); } catch(_) { return {}; } })() : (d.data || {});

      let ct = null, cv = null;
      if (d.event === "appContext" && payload?.contact) {
        ct = payload.contact; cv = payload.conversation;
      } else if (d.event === "appContext" && d.data?.contact) {
        ct = d.data.contact; cv = d.data.conversation;
      } else if (d.contact?.phone_number !== undefined) {
        ct = d.contact; cv = d.conversation;
      } else if (d.message === "appContext" && d.contact) {
        ct = d.contact; cv = d.conversation;
      }

      // Detectar agente logueado en Chatwoot
      const cwAgent = payload?.currentAgent || d.currentAgent || d.data?.currentAgent;
      if (cwAgent?.name) {
        const nombre = cwAgent.name;
        setAgente(nombre);
        setStoredAgente(nombre);
      }

      if (ct) {
        const phone = ct.phone_number || ct.phoneNumber || "";
        const newConvId = String(cv?.id || "");
        contactLoadedRef.current = true;
        setContact(ct);
        setConvId(newConvId || null);
        setAcctId(String(cv?.account_id || "1"));
        if (phone) buscarCliente(phone);
        else {
          setCliente(null); setDetalle(null); setFacturas([]);
          setError("Este contacto no tiene número de teléfono registrado");
        }
      }
    }

    // Procesar primero cualquier mensaje que haya llegado ANTES de montar
    // (la carrera que se pierde en Chrome) y luego seguir escuchando en vivo.
    __earlyMessageQueue.splice(0).forEach(onMsg);
    window.addEventListener("message", onMsg);

    const timers = [];

    // Notificar a Chatwoot que el iframe está listo — reintenta solo, sin
    // necesitar clic, por si el panel de Chatwoot tarda en arrancar (primer
    // chat tras abrir Chatwoot en frío puede demorar más de unos segundos).
    const notifyReady = () => {
      try { window.parent.postMessage({ event: "iFrameLoaded" }, "*"); } catch(e) {}
    };
    notifyReady();
    let intentos = 0;
    const readyInterval = setInterval(() => {
      intentos += 1;
      if (contactLoadedRef.current || intentos >= 40) { clearInterval(readyInterval); return; }
      notifyReady();
    }, 250);
    timers.push(readyInterval);

    // ── URL params: solo carga inicial si no llega postMessage ─────────────
    const urlPhone  = params.get("phone") || params.get("phone_number") || "";
    const urlConvId = params.get("conv_id") || params.get("conversation_id") || "";
    const urlAcctId = params.get("account_id") || "1";

    if (urlPhone) {
      // Esperar 800ms por si llega postMessage primero
      const t = setTimeout(() => {
        if (contactLoadedRef.current) return;
        const rawPhone = urlPhone.replace(/[^\d]/g, "");
        if (rawPhone.length < 7) return; // template sin resolver
        setContact(prev => prev ? prev : { phone_number: urlPhone, name: "" });
        if (urlConvId) setConvId(prev => prev || urlConvId);
        setAcctId(prev => prev !== "1" ? prev : urlAcctId);
        buscarCliente(urlPhone);
      }, 800);
      timers.push(t);
    }

    // Fallback: si después de 1.5s no hay contacto, intentar Chatwoot API con conv_id
    if (urlConvId && !urlConvId.includes("{{")) {
      const acct = urlAcctId.includes("{{") ? "1" : urlAcctId;
      const t2 = setTimeout(async () => {
        if (contactLoadedRef.current) return;
        try {
          const res = await fetch(`${CW_BASE}/api/v1/accounts/${acct}/conversations/${urlConvId}`, {
            headers: { "api_access_token": CW_TOKEN },
          });
          const conv = await res.json();
          const phone = conv?.meta?.sender?.phone_number || "";
          const name  = conv?.meta?.sender?.name || "";
          if (phone) {
            contactLoadedRef.current = true;
            setContact({ phone_number: phone, name });
            setConvId(urlConvId);
            setAcctId(acct);
            buscarCliente(phone);
          }
        } catch(_) {}
      }, 1500);
      timers.push(t2);
    }

    // Demo / desarrollo
    if (process.env.NODE_ENV === "development" || params.has("demo")) {
      setTimeout(() => {
        setContact({ name: "DEMO", phone_number: "+51949529785" });
        buscarCliente("+51949529785");
      }, 600);
    }

    return () => { window.removeEventListener("message", onMsg); timers.forEach(clearTimeout); };
  }, []);

  function notify(text, ok = true) {
    msgTimersRef.current.forEach(clearTimeout);
    msgTimersRef.current = [];
    setMsgLeaving(false);
    setMsg({ text, ok });
    msgTimersRef.current.push(setTimeout(() => setMsgLeaving(true), 2200));
    msgTimersRef.current.push(setTimeout(() => { setMsg(null); setMsgLeaving(false); }, 2500));
  }

  function copiarAlPortapapeles(valor, etiqueta = "Valor") {
    if (!valor) return;
    const texto = String(valor);

    // Respaldo: algunos navegadores (Chrome dentro de iframes de otro sitio,
    // como este embebido en Chatwoot) bloquean la API moderna de portapapeles
    // salvo que el sitio que lo embebe la autorice explícitamente. Firefox no
    // exige ese permiso. Si la API moderna falla, probamos el método clásico.
    const copiarClasico = () => {
      try {
        const ta = document.createElement("textarea");
        ta.value = texto;
        ta.style.position = "fixed";
        ta.style.top = "-1000px";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        const ok = document.execCommand("copy");
        document.body.removeChild(ta);
        if (ok) notify(`${etiqueta} copiado: ${texto}`, true);
        else notify("No se pudo copiar", false);
      } catch (e) {
        notify("No se pudo copiar", false);
      }
    };

    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(texto).then(
        () => notify(`${etiqueta} copiado: ${texto}`, true),
        () => copiarClasico()
      );
    } else {
      copiarClasico();
    }
  }

  function resetEstado() {
    setCliente(null); setServiciosTelefono([]); setDetalle(null); setFacturas([]);
    setAnalisis(null); setImgFile(null); setImgPrev(null);
    setProrrInfo(null); setProrrForm({ fecha: "" });
    setSnOnu(null); setNodoReal(null); setSenal(null);
    setClienteIdReal(null); setClienteVlan(null);
    setShowMap(false); setDiagResult(null); setDiagError(null); setShowDiag(false); setShowDiagDetail(false); setShowSenalDetail(false); setAutoLoad(0);
    setDniResultados([]); setDniSel(null); setDniBusq("");
    setOrdenCreada(null);
    setOrdenesCliente([]); setLiquidacionesCliente([]);
    setRecojoInfo(null);
    setTareasCliente([]);
    setModoBusquedaManual(false);
  }

  // Tareas: a diferencia del historial/notas (que exigen DNI real), un
  // prospecto sin DNI resuelto tambien puede tener tareas, ligadas por
  // conv_id -- por eso va en un efecto aparte en vez de junto a las demas
  // cargas (que solo disparan si hay cedula/dni).
  useEffect(() => {
    const dni = cliente?.cedula || detalle?.cedula || "";
    cargarTareas(dni, convId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cliente?.cedula, detalle?.cedula, convId]);

  function volverABuscar() {
    resetEstado();
    setModoBusquedaManual(true);
  }

  // ── Consultar si a este cliente ya se le recogio el equipo antes ──────────
  async function cargarRecojoInfo(dni) {
    const dniLimpio = String(dni || "").replace(/\D/g, "");
    if (!dniLimpio) { setRecojoInfo(null); return; }
    try {
      const { data } = await supabase
        .from("ordenes_recuperacion_ejecucion")
        .select("orden_codigo,fecha_ejecucion,resultado")
        .eq("dni", dniLimpio)
        .eq("resultado", "Completada")
        .order("fecha_ejecucion", { ascending: false })
        .limit(1)
        .maybeSingle();
      setRecojoInfo(data || null);
    } catch (_) {
      setRecojoInfo(null);
    }
  }

  // ── Cargar datos completos a partir de una row de mikrowisp_clientes ────────
  async function cargarDesdeRow(row) {
    const nodoNum = Number(row.nodo);
    // Nod_05 (router 11) y Nod_06 (router 12) -- ver nodos_config / nodos.js.
    // Antes esto estaba hardcodeado al reves (11="nod06"), lo que hacia que
    // un cliente de Nod_06 (router 12) cayera en el "else" y se mostrara
    // como si fuera de Americanet. Usamos el mapa dinamico MW_NODO_MAP para
    // no volver a hardcodear un numero que ya cambio una vez en produccion.
    let empresa = nodoNum === 5 ? "dimfiber" : (nodoNum === MW_NODO_MAP["Nod_06"] || NODOS_DIM_RAW.has(nodoNum)) ? "nod06" : "americanet";
    // Colision real de numeracion: Nod_03 con VLAN 102 (Americanet) usa el
    // MISMO id de router Mikrowisp (12) que Nod_06 de DIM -- ver
    // mikrowispRouterIdParaCliente() mas abajo, que ya conoce este caso para
    // CREAR ordenes. mikrowisp_clientes no guarda el vlan, asi que aca (al
    // LEER un cliente existente) hacia falta cruzar con clientes.nodo/vlan
    // por cedula para no mostrar un cliente de Americanet como si fuera de
    // DIM (bug real: facturas de Mikrowisp Americanet nunca aparecian
    // porque se consultaban contra el Mikrowisp de DIM).
    if (nodoNum === MW_NODO_MAP["Nod_06"] && row.cedula) {
      try {
        const { data: clReal } = await supabase.from("clientes").select("nodo, vlan").eq("dni", row.cedula).limit(1).maybeSingle();
        if (clReal?.nodo === "Nod_03" && Number(clReal.vlan) === 102) empresa = "americanet";
      } catch { /* si falla el cruce, se mantiene el guess anterior */ }
    }
    const cli = { ...row, empresa };
    setCliente(cli);
    setError(null);
    setFechaSuspendido(null);
    if (row.cedula) {
      supabase.from("clientes").select("fecha_suspendido").eq("dni", row.cedula).limit(1).maybeSingle()
        .then(({ data }) => setFechaSuspendido(data?.fecha_suspendido || null))
        .catch(() => {});
    }

    const id = parseInt(cli.mikrowisp_id, 10);
    const esDimCli = empresa === "dimfiber" || empresa === "nod06";
    const [detRes, invRes] = await Promise.all([
      mkwProxy(nodoNum, "GetClientsDetails", { idcliente: id }, null, esDimCli).catch(() => null),
      mkwProxy(nodoNum, "GetInvoices",       { idcliente: id }, null, esDimCli).catch(() => null),
    ]);

    const clientes = detRes?.clientes || detRes?.datos || [];
    const detCliente = Array.isArray(clientes) ? clientes[0] : clientes;
    const servicio = Array.isArray(detCliente?.servicios) ? detCliente.servicios[0] : null;
    setDetalle({ ...detCliente, _servicio: servicio });
    // Pre-llenar form de edición con datos actuales
    setEditForm({
      nombre:            detCliente?.nombre            || "",
      movil:             detCliente?.movil             || "",
      telefono:          detCliente?.telefono          || "",
      correo:            detCliente?.correo            || "",
      cedula:            detCliente?.cedula            || "",
      direccion_principal: detCliente?.direccion_principal || "",
    });
    // Pre-llenar form de editar servicio con datos actuales
    if (servicio) {
      setSvcForm({
        id_perfil: String(servicio.idperfil || servicio.id_perfil || ""),
        precio:    String(servicio.precio   || servicio.costo     || ""),
        pppuser:   servicio.pppuser || "",
        ppppass:   servicio.ppppass || "",
        ip:        servicio.ip      || "",
      });
    }

    const facts = invRes?.facturas || (Array.isArray(invRes) ? invRes : []);
    setFacturas(facts);

    const pend = facts.find(f => !ESTADOS_IGNORAR.includes(f.estado));
    const pasarelaDefault = (PASARELAS[cli.empresa] || PASARELAS.americanet)[0];
    if (pend) {
      setFormPago(p => ({
        ...p, pasarela: pasarelaDefault,
        idfactura: String(pend.idfactura || pend.id || ""),
        monto: String(parseFloat(pend.total || pend.monto || 0).toFixed(2)),
      }));
    } else {
      setFormPago(p => ({ ...p, pasarela: pasarelaDefault }));
    }

    const pppuser = detRes?.datos?.[0]?.servicios?.[0]?.pppuser || detRes?.clientes?.[0]?.servicios?.[0]?.pppuser || "";
    setClienteIdReal(null); setClienteVlan(null);
    setMorosoInfo(null);
    if (pppuser) {
      const { data: snRows } = await supabase
        .from("clientes").select("id, sn_onu, nodo, vlan").eq("usuario_nodo", pppuser).limit(1);
      if (snRows?.[0]?.sn_onu) setSnOnu(snRows[0].sn_onu);
      if (snRows?.[0]?.nodo)   setNodoReal(snRows[0].nodo);
      if (snRows?.[0]?.id != null) setClienteIdReal(snRows[0].id);
      setClienteVlan(snRows?.[0]?.vlan ?? null);
      if (snRows?.[0]?.nodo) revisarMorosos(snRows[0].nodo, pppuser, servicio?.ip || "", id);
    }

    // Señal de carga completa para auto-consulta
    setAutoLoad(Date.now());

    // Cargar historial de órdenes y liquidaciones del cliente
    if (row.cedula) { cargarHistorialOrdenes(row.cedula); cargarNotas(row.cedula); cargarIPTV(row.cedula); cargarRecojoInfo(row.cedula); }
  }

  async function guardarVlanCliente(nuevoVlan) {
    if (!clienteIdReal) return;
    setGuardandoVlan(true);
    try {
      const valor = nuevoVlan === "" ? null : Number(nuevoVlan);
      const { error } = await supabase.from("clientes").update({ vlan: valor }).eq("id", clienteIdReal);
      if (error) throw error;
      setClienteVlan(valor);
    } catch (e) {
      alert("No se pudo guardar el VLAN: " + e.message);
    } finally {
      setGuardandoVlan(false);
    }
  }

  // ── Cargar cliente que no tiene cuenta en MikroWisp (solo datos internos) ──
  async function cargarDesdeClienteLocal(row) {
    const nodoNum = Number(row.nodo);
    const empresa = row.empresa || (nodoNum === 5 ? "dimfiber" : (nodoNum === MW_NODO_MAP["Nod_06"] || NODOS_DIM_RAW.has(nodoNum)) ? "nod06" : "americanet");
    const cli = {
      mikrowisp_id: null,
      sinMikrowisp: true,
      cedula: row.dni || "",
      nombre: row.nombre || "",
      direccion: row.direccion || "",
      celular: row.celular || "",
      nodo: row.nodo || "",
      velocidad: row.velocidad || "",
      precio_plan: row.precio_plan || "",
      usuario_nodo: row.usuario_nodo || "",
      caja_nap: row.caja_nap || "",
      estado: row.estado_servicio || "",
      coordenadas: row.ubicacion || "",
      empresa,
    };
    setCliente(cli);
    setFechaSuspendido(row.fecha_suspendido || null);
    setNodoReal(row.nodo || null);
    setClienteIdReal(row.id ?? null);
    setClienteVlan(row.vlan ?? null);
    setDetalle(null);
    setFacturas([]);
    setError(null);

    if (row.sn_onu) setSnOnu(row.sn_onu);
    if (row.nodo)   setNodoReal(row.nodo);

    setAutoLoad(Date.now());
    setTab("orden");

    if (row.dni) { cargarHistorialOrdenes(row.dni); cargarNotas(row.dni); cargarIPTV(row.dni); cargarRecojoInfo(row.dni); }
  }

  // ── Buscar cliente por teléfono ───────────────────────────────────────────
  async function buscarCliente(phone) {
    setLoading(true);
    setError(null);
    resetEstado();

    try {
      const raw = phone.replace(/[^\d]/g, "");
      const local = raw.slice(-9);

      if (local.length < 7) {
        setError("Número de teléfono no disponible para este contacto");
        setLoading(false);
        return;
      }

      const variantes = Array.from(new Set([
        "51" + local, local, ...(raw.length >= 11 ? [raw] : []),
      ]));
      const orTelefonos = variantes.map(v => `telefonos.ilike.%${v}%`).join(",");

      const { data } = await supabase
        .from("mikrowisp_clientes")
        .select("mikrowisp_id,cedula,nombre,telefonos,nodo,estado")
        .or(orTelefonos);
      let rows = data || [];

      if (!rows.length) {
        // Fallback: cliente sin cuenta en MikroWisp, buscar en tabla interna
        const orCelular = variantes.map(v => `celular.ilike.%${v}%`).join(",");
        const { data: localData } = await supabase
          .from("clientes")
          .select("id,dni,nombre,direccion,celular,nodo,vlan,velocidad,precio_plan,usuario_nodo,password_usuario,sn_onu,caja_nap,estado_servicio,empresa,ubicacion")
          .or(orCelular);
        const localRows = localData || [];

        if (!localRows.length) { setError("Cliente no encontrado para este número"); setLoading(false); return; }

        if (localRows.length > 1) setServiciosTelefono(localRows.map(row => ({ tipo:"local", row })));
        await cargarDesdeClienteLocal(localRows[0]);
        setLoading(false);
        return;
      }

      if (rows.length > 1) setServiciosTelefono(rows.map(row => ({ tipo:"mikrowisp", row })));
      const row = rows.find(r => r.estado === "ACTIVO") || rows[0];
      await cargarDesdeRow(row);
    } catch(e) {
      setError("Error al cargar datos: " + e.message);
    }
    setLoading(false);
  }

  async function cambiarServicioTelefono(item) {
    setLoading(true);
    const lista = serviciosTelefono;
    resetEstado();
    setServiciosTelefono(lista);
    if (item.tipo === "mikrowisp") await cargarDesdeRow(item.row);
    else await cargarDesdeClienteLocal(item.row);
    setLoading(false);
  }

  // ── Analizar comprobante con Vision ───────────────────────────────────────
  async function analizarImagen(file) {
    setAnalizando(true);
    setAnalisis(null);
    try {
      const b64 = await toBase64(file);
      const res = await fetch(`${DIAGNO_BASE}/api/openai/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "gpt-4o", max_tokens: 400,
          messages: [{ role: "user", content: [
            { type: "text", text: "Analiza esta imagen y responde SOLO con JSON sin markdown. Campos: es_comprobante (boolean), beneficiario (string), banco (string), monto (number), fecha (string DD/MM/YYYY), referencia (string)." },
            { type: "image_url", image_url: { url: b64, detail: "high" } }
          ]}]
        })
      });
      const data = await res.json();
      const raw = data.choices?.[0]?.message?.content || "{}";
      const parsed = JSON.parse(raw.replace(/```json|```/g, "").trim());
      setAnalisis(parsed);
      if (parsed.monto) setFormPago(p => ({ ...p, monto: String(parseFloat(parsed.monto).toFixed(2)) }));
      if (parsed.banco) {
        const b = parsed.banco.toLowerCase();
        const opciones = PASARELAS[cliente?.empresa] || PASARELAS.americanet;
        // Buscar la opción más cercana al banco detectado por IA
        const match = opciones.find(o => o.toLowerCase().split(" ").some(w => b.includes(w) && w.length > 3))
          || (b.includes("deposit") || b.includes("banco") ? opciones.find(o => o.toLowerCase().includes("dep") || o.toLowerCase().includes("banc")) : null)
          || (b.includes("transfer") ? opciones.find(o => o.toLowerCase().includes("transfer")) : null)
          || opciones[0];
        setFormPago(p => ({ ...p, pasarela: match }));
      }
    } catch(e) {
      notify("Error analizando imagen: " + e.message, false);
    }
    setAnalizando(false);
  }

  function toBase64(file) {
    return new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(r.result);
      r.onerror = rej;
      r.readAsDataURL(file);
    });
  }

  function onFileChange(e) {
    onImageFile(e.target.files?.[0]);
  }

  // Cerrar menú de acciones al hacer click fuera
  useEffect(() => {
    if (!menuAbierto) return;
    const close = () => setMenuAbierto(null);
    document.addEventListener("click", close);
    return () => document.removeEventListener("click", close);
  }, [menuAbierto]);

  function onImageFile(file) {
    if (!file) return;
    setImgFile(file);
    setImgPrev(URL.createObjectURL(file));
    analizarImagen(file);
  }

  // Ctrl+V para pegar captura de pantalla
  useEffect(() => {
    function onPaste(e) {
      if (tab !== "pago") return;
      const items = e.clipboardData?.items || [];
      for (const item of items) {
        if (item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) { onImageFile(file); break; }
        }
      }
    }
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [tab]);

  // ── Registrar pago ────────────────────────────────────────────────────────
  async function registrarPago() {
    if (!cliente || !formPago.idfactura || !formPago.monto) {
      return notify("Completa todos los campos", false);
    }
    setPagando(true);
    try {
      const tkn = getToken(cliente.empresa, agente);
      const res = await mkwProxy(Number(cliente.nodo), "PaidInvoice", {
        idcliente: parseInt(cliente.mikrowisp_id, 10),
        idfactura: parseInt(formPago.idfactura, 10),
        pasarela:  formPago.pasarela,
        cantidad:  parseFloat(formPago.monto),
      }, tkn, esDimCliente);
      const estado = (res?.estado || res?.result || res?.status || "").toLowerCase();
      const msgRes = (res?.message || res?.mensaje || "").toLowerCase();
      const esError = estado === "error" || estado === "failed" || msgRes.includes("error") || msgRes.includes("no existe") || msgRes.includes("menor al total");

      if (esError) { notify("Mikrowisp rechazó el pago: " + (res?.message || res?.mensaje || estado), false); setPagando(false); return; }

      notify("✅ Pago registrado correctamente");

      // Respaldo: Mikrowisp marca el pago/servicio OK en su base pero a
      // veces no borra a tiempo la IP de la lista "morosos" en el Mikrotik
      // (su propia sincronizacion falla/demora) -- el cliente queda pagado
      // pero sigue cortado de verdad. Se pide ademas quitar la IP de esa
      // lista directo en el router. Best-effort: si falla, no bloquea la
      // confirmacion de arriba (el pago ya quedo registrado en Mikrowisp).
      try {
        const pppuserPago = detalle?._servicio?.pppuser || cliente.usuario_nodo || "";
        const ipPago = detalle?._servicio?.ip || "";
        if (nodoReal && pppuserPago) {
          fetch(`${DIAGNO_BASE}/api/diagnostico-servicio/activar`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-App-Token": DIAGNOSTICO_INTERNAL_TOKEN_FE },
            body: JSON.stringify({ nodo: nodoReal, userPppoe: pppuserPago, ip: ipPago }),
          }).catch(() => {});
        }
      } catch { /* best-effort */ }

      // Enviar confirmación al cliente vía n8n (igual que prórroga)
      if (contact?.phone_number) {
        const nombreRaw = cliente?.nombre || "";
        const nombreFmt = nombreRaw
          ? (nombreRaw.includes(",")
            ? nombreRaw.split(",").reverse().join(" ").trim()
            : nombreRaw).toLowerCase().replace(/\b\w/g, c => c.toUpperCase())
          : "cliente";
        const montoStr  = Number(formPago.monto).toFixed(2);
        const banco     = formPago.pasarela || "banco";
        const fecha     = analisis?.fecha || new Date().toLocaleDateString("es-PE");
        const ref       = analisis?.referencia ? `\n🔖 Op. ${analisis.referencia}` : "";

        // Obtener URL del PDF de la boleta vía GetInvoice
        let urlPdf = "";
        try {
          const invRes = await mkwProxy(Number(cliente.nodo), "GetInvoice", {
            idfactura: parseInt(formPago.idfactura, 10),
          }, tkn, esDimCliente);
          urlPdf = invRes?.factura?.urlpdf || invRes?.urlpdf || "";
        } catch { /* silencioso */ }

        const pdfLinea = urlPdf ? `\n\n📄 *Boleta:* ${urlPdf}` : "";
        const texto = `*PAGO VALIDADO* ✅\n\nHola ${nombreFmt}, tu pago de *S/ ${montoStr}* (${banco}) del ${fecha} ha sido verificado con éxito.${ref}${pdfLinea}\n\nGracias por tu confianza. 💙\nTu servicio continúa activo.`;
        fetch(PROXY_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            accion: "ChatwootMessage",
            // conv_id: sin esto, el backend buscaba la conversacion SOLO por
            // telefono y podia acertar la bandeja equivocada si el cliente
            // tenia conversaciones en mas de un inbox de Chatwoot -- con
            // conv_id va directo a ESTA conversacion, la que el agente
            // realmente tiene abierta.
            payload: { phone: contact.phone_number, message: texto, account_id: acctId || "1", conv_id: convId || null },
          }),
        }).catch(() => {});
      }

      // Recargar facturas en segundo plano, sin bloquear el botón
      buscarCliente(contact?.phone_number || "");
      setTab("info");
    } catch(e) {
      notify("Error: " + e.message, false);
    }
    setPagando(false);
  }

  // ── Crear factura ─────────────────────────────────────────────────────────
  async function crearFactura() {
    if (!cliente || !factForm.vencimiento) return notify("Selecciona la fecha de vencimiento", false);
    setCreando(true);
    try {
      const tkn = getToken(cliente.empresa, agente);
      const res = await mkwProxy(Number(cliente.nodo), "CreateInvoice", {
        idcliente:  parseInt(cliente.mikrowisp_id, 10),
        vencimiento: factForm.vencimiento,
      }, tkn, esDimCliente);
      const ok = (res?.estado || "").toLowerCase() === "exito";
      if (!ok) { notify("Error: " + (res?.mensaje || res?.message || "Rechazado"), false); setCreando(false); return; }
      notify(`✅ Factura #${res.idfactura} creada correctamente`);
      setFactForm({ vencimiento: "" });
      await buscarCliente(contact?.phone_number || "");
    } catch(e) { notify("Error: " + e.message, false); }
    setCreando(false);
  }

  // ── Actualizar datos del cliente ─────────────────────────────────────────
  async function actualizarCliente() {
    if (!cliente) return;
    setGuardando(true);
    try {
      const tkn = getToken(cliente.empresa, agente);
      // Solo enviar campos que tienen valor
      const datos = {};
      if (editForm.nombre)            datos.nombre            = editForm.nombre.trim();
      if (editForm.movil)             datos.movil             = editForm.movil.trim();
      if (editForm.telefono)          datos.telefono          = editForm.telefono.trim();
      if (editForm.correo)            datos.correo            = editForm.correo.trim();
      if (editForm.cedula)            datos.cedula            = editForm.cedula.trim();
      if (editForm.direccion_principal) datos.direccion_principal = editForm.direccion_principal.trim();
      if (!Object.keys(datos).length) { notify("No hay cambios que guardar", false); setGuardando(false); return; }
      const res = await mkwProxy(Number(cliente.nodo), "UpdateUser", { idcliente: parseInt(cliente.mikrowisp_id, 10), datos }, tkn, esDimCliente);
      const ok  = (res?.estado || "").toLowerCase() === "exito";
      if (!ok) { notify("Error: " + (res?.mensaje || res?.message || JSON.stringify(res)), false); }
      else { notify("✅ Datos actualizados correctamente"); await buscarCliente(contact?.phone_number || ""); setTab("info"); }
    } catch(e) { notify("Error: " + e.message, false); }
    setGuardando(false);
  }

  // ── Buscar en RENIEC/SUNAT el nombre del nuevo titular a partir del DNI o RUC ──
  async function buscarDniTitular() {
    const doc = titularForm.dni.trim();
    const tipo = tipoDocumento(doc);
    if (!tipo) return notify("Ingresa un DNI (8 digitos) o RUC (11 digitos) valido", false);
    setBuscandoDniTitular(true);
    try {
      const hallado = await buscarDniORuc(doc);
      if (hallado?.nombre) {
        setTitularForm(f => ({ ...f, nombre: hallado.nombre }));
        notify(tipo === "dni" ? "✅ Nombre obtenido de RENIEC" : "✅ Razón social obtenida de SUNAT");
      } else {
        notify(tipo === "dni" ? "DNI no encontrado en RENIEC" : "RUC no encontrado en SUNAT", false);
      }
    } catch (e) {
      notify("Error al buscar: " + e.message, false);
    }
    setBuscandoDniTitular(false);
  }

  // ── SMS de bienvenida al nuevo titular (mismo mensaje/accion que ya usa el wizard Mikrowisp) ──
  async function enviarSmsBienvenidaTitular() {
    if (!titularExito) return;
    setEnviandoSmsTitular(true);
    try {
      const tkn = getToken(titularExito.empresa, agente);
      const dni = String(titularExito.dni || "").replace(/\D/g, "");
      const msg = `BIENVENIDA ${String(titularExito.nombre || "").trim()} ${dni} ${dni}`;
      const esDimTitular = titularExito.empresa === "dimfiber" || titularExito.empresa === "nod06";
      const res = await mkwProxy(titularExito.nodo, "NewSMS", { idcliente: parseInt(titularExito.mkwId, 10), mensaje: msg }, tkn, esDimTitular);
      const ok = res?.estado === "exito" || res?.success === true || String(res?.code) === "200" || res?.id;
      if (ok) {
        setTitularSmsEnviado(true);
        notify("✅ SMS de bienvenida enviado");
      } else {
        notify("Respuesta inesperada: " + (res?.mensaje || res?.message || JSON.stringify(res)), false);
      }
    } catch (e) {
      notify("Error al enviar SMS: " + e.message, false);
    }
    setEnviandoSmsTitular(false);
  }

  // ── Cambio de titularidad: mismo servicio/nodo/direccion, cambia el titular ──
  async function cambiarTitularidad() {
    if (!cliente) return;
    const dniNuevo = titularForm.dni.trim();
    const nombreNuevo = titularForm.nombre.trim();
    if (!tipoDocumento(dniNuevo)) return notify("Ingresa un DNI (8 digitos) o RUC (11 digitos) valido", false);
    if (!nombreNuevo) return notify("Ingresa el nombre del nuevo titular", false);

    const dniAnterior = String(cliente.cedula || "");
    const nombreAnterior = String(cliente.nombre || "");
    let iptvExistente = null;
    try {
      const { data } = await supabase.from("iptv_clientes").select("iptv_user_id,iptv_usuario,xtream_user_id").eq("dni", dniAnterior).maybeSingle();
      iptvExistente = data || null;
    } catch (_) { /* si falla la consulta, se sigue sin advertencia de IPTV */ }
    const avisoIptv = iptvExistente?.iptv_user_id ? `\n\n⚠ Este cliente tiene cuenta IPTV (${iptvExistente.iptv_usuario}) — se eliminará, el nuevo titular deberá pedir una nueva si la necesita.` : "";
    const confirmado = window.confirm(
      `¿Confirmar cambio de titularidad?\n\nDe: "${nombreAnterior}" (DNI ${dniAnterior || "-"})\nA: "${nombreNuevo}" (DNI ${dniNuevo})\n\nEsto actualiza el registro real en Mikrowisp. El nodo, dirección y equipo no cambian.${avisoIptv}`
    );
    if (!confirmado) return;

    setCambiandoTitular(true);
    try {

      // 1) Actualizar el titular en Mikrowisp (misma accion que usa "Editar datos del cliente")
      const tkn = getToken(cliente.empresa, agente);
      const datos = { nombre: nombreNuevo, cedula: dniNuevo };
      if (titularForm.celular.trim()) datos.movil = titularForm.celular.trim();
      if (titularForm.correo.trim()) datos.correo = titularForm.correo.trim();
      const res = await mkwProxy(Number(cliente.nodo), "UpdateUser", { idcliente: parseInt(cliente.mikrowisp_id, 10), datos }, tkn, esDimCliente);
      const ok = (res?.estado || "").toLowerCase() === "exito";
      if (!ok) {
        notify("Error actualizando Mikrowisp: " + (res?.mensaje || res?.message || JSON.stringify(res)), false);
        return;
      }

      // 1.b) Actualizar tambien nuestra copia local (mikrowisp_clientes), que es de donde
      // el Sidebar lee al buscar por telefono — si no se actualiza aca, el panel sigue
      // mostrando el titular anterior hasta la proxima sincronizacion masiva manual.
      try {
        const updateLocal = { cedula: dniNuevo, nombre: nombreNuevo, updated_at: new Date().toISOString() };
        if (titularForm.celular.trim()) updateLocal.telefonos = titularForm.celular.trim();
        await supabase.from("mikrowisp_clientes").update(updateLocal).eq("mikrowisp_id", cliente.mikrowisp_id).eq("nodo", Number(cliente.nodo));
      } catch (_) {
        // No critico: el dato real ya quedo correcto en Mikrowisp.
      }

      // 1.c) El titular anterior ya no debe conservar acceso a la cuenta IPTV — se elimina
      // (no se migra), asi no puede seguir usandola en otro lado. Si el nuevo titular pide
      // IPTV despues, se crea una cuenta nueva por el flujo normal.
      try {
        if (iptvExistente?.iptv_user_id) {
          const delRes = await fetch(`https://api.maxplayer.tv/v3/api/public/users/${iptvExistente.iptv_user_id}`, {
            method: "DELETE",
            headers: { "Api-Token": MP_TOKEN },
          });
          if (delRes.ok) {
            await eliminarLineaXtreamPropia(iptvExistente.xtream_user_id);
            await supabase.from("iptv_clientes").delete().eq("dni", dniAnterior);
            if (iptvData?.iptv_user_id === iptvExistente.iptv_user_id) setIptvData(null);
          } else {
            notify("No se pudo eliminar la cuenta IPTV anterior en MaxPlayer, revisala manualmente.", false);
          }
        }
      } catch (_) {
        notify("No se pudo eliminar la cuenta IPTV anterior, revisala manualmente.", false);
      }

      // 2) Dejar historial visible: una orden+liquidacion ya completada con la nota del cambio
      try {
        let codigo = "";
        const { data: codigoData } = await supabase.rpc("generar_codigo_orden");
        if (codigoData) {
          codigo = String(codigoData);
        } else {
          // Ver comentario en crearOrden(): evitar el fallback pseudo-aleatorio
          // de Date.now(), que puede duplicar codigo y pisar otra liquidacion.
          const year = new Date().getFullYear();
          const prefix = "ORD-", suffix = `-${year}`;
          const { data: ultimos } = await supabase
            .from("ordenes").select("codigo")
            .ilike("codigo", `${prefix}%${suffix}`)
            .order("id", { ascending: false }).limit(50);
          let max = 0;
          (ultimos || []).forEach((o) => {
            const code = String(o.codigo || "");
            if (code.startsWith(prefix) && code.endsWith(suffix)) {
              const n = parseInt(code.slice(prefix.length, code.length - suffix.length), 10);
              if (Number.isFinite(n) && n > max) max = n;
            }
          });
          codigo = `${prefix}${String(max + 1).padStart(4, "0")}${suffix}`;
        }
        const nodoEtiqueta = normalizarEtiquetaNodo(cliente.nodo);
        const ordenPayload = {
          empresa: (cliente.empresa === "dimfiber" || cliente.empresa === "nod06") ? "DIM" : "Americanet",
          codigo,
          generar_usuario: "NO",
          orden_tipo: "ORDEN DE SERVICIO",
          tipo_actuacion: "Cambio de Titularidad",
          fecha_actuacion: new Date().toISOString().split("T")[0],
          estado: "Liquidada",
          prioridad: "Normal",
          dni: dniNuevo,
          nombre: nombreNuevo,
          direccion: detalle?.direccion_principal || "",
          celular: titularForm.celular.trim() || (detalle?.movil || ""),
          email: titularForm.correo.trim() || (detalle?.correo || ""),
          velocidad: svc?.perfil || "",
          precio_plan: svc?.costo ? Number(svc.costo) : null,
          nodo: nodoEtiqueta,
          usuario_nodo: svc?.pppuser || "",
          password_usuario: detalle?._servicio?.ppppass || "",
          sn_onu: snOnu || "",
          ubicacion: detalle?._servicio?.coordenadas || "",
          autor_orden: agente,
          tecnico: agente,
          fecha_creacion: new Date().toISOString(),
        };
        const ordenIns = await supabase.from("ordenes").insert([ordenPayload]).select("id").single();
        const notaTitular = `Cambio de titularidad: de "${nombreAnterior}" (DNI ${dniAnterior || "-"}) a "${nombreNuevo}" (DNI ${dniNuevo}).`;
        await supabase.from("liquidaciones").insert([{
          orden_original_id: ordenIns.data?.id || null,
          codigo,
          codigo_orden: codigo,
          dni: dniNuevo,
          nombre: nombreNuevo,
          direccion: ordenPayload.direccion,
          celular: ordenPayload.celular,
          tipo_actuacion: "Cambio de Titularidad",
          nodo: nodoEtiqueta,
          usuario_nodo: ordenPayload.usuario_nodo,
          password_usuario: ordenPayload.password_usuario,
          velocidad: ordenPayload.velocidad,
          precio_plan: ordenPayload.precio_plan,
          ubicacion: ordenPayload.ubicacion,
          autor_orden: agente,
          tecnico: agente,
          tecnico_liquida: agente,
          resultado_final: "Completada",
          observacion_final: notaTitular,
          cobro_realizado: "NO",
          monto_cobrado: 0,
          sn_onu: ordenPayload.sn_onu,
          sn_onu_liquidacion: ordenPayload.sn_onu,
          estado: "Liquidada",
          fecha_liquidacion: new Date().toISOString(),
        }]);
      } catch (_) {
        // El titular ya se actualizo en Mikrowisp; si falla el historial interno no se revierte,
        // solo se avisa para revisarlo manualmente.
        notify("Titular actualizado en Mikrowisp, pero no se pudo guardar el historial interno.", false);
      }

      notify("✅ Titularidad actualizada correctamente");
      setTitularExito({ mkwId: cliente.mikrowisp_id, nodo: Number(cliente.nodo), empresa: cliente.empresa, dni: dniNuevo, nombre: nombreNuevo });
      setTitularSmsEnviado(false);
      setTitularForm({ dni:"", nombre:"", celular:"", correo:"" });
      await buscarCliente(contact?.phone_number || "");
    } catch (e) {
      notify("Error: " + e.message, false);
    } finally {
      setCambiandoTitular(false);
    }
  }

  // ── Cargar perfiles/planes disponibles ───────────────────────────────────
  async function cargarPerfiles(force = false) {
    if ((perfiles.length || loadingPerf) && !force) return;
    setLoadingPerf(true);
    setErrorPerf(false);
    try {
      const tkn = getToken(cliente.empresa, agente);
      const res = await mkwProxy(Number(cliente.nodo), "GetPerfiles", {}, tkn, esDimCliente);
      const lista = res?.datos || res?.perfiles || (Array.isArray(res) ? res : []);
      if (!lista.length) { setErrorPerf(true); }
      else setPerfiles(lista.filter(p => p.estado === "ACTIVADO"));
    } catch { setErrorPerf(true); }
    setLoadingPerf(false);
  }

  // ── Editar servicio (plan, PPPoE, IP) ─────────────────────────────────────
  async function editarServicio() {
    if (!cliente || !svcForm.id_perfil) return notify("Selecciona un plan", false);
    setGuardandoSvc(true);
    try {
      const tkn = getToken(cliente.empresa, agente);
      const svc = detalle?._servicio;
      const payload = {
        id_servicio: svc.id,
        id_router:   Number(svc.nodo),
        id_perfil:   Number(svcForm.id_perfil),
      };
      if (svcForm.precio)         payload.costo   = Number(svcForm.precio);
      if (svcForm.pppuser.trim()) payload.userppp = svcForm.pppuser.trim();
      if (svcForm.ppppass.trim()) payload.passppp = svcForm.ppppass.trim();
      if (svcForm.ip.trim())      payload.ip      = svcForm.ip.trim();
      const res = await mkwProxy(Number(cliente.nodo), "EditService", payload, tkn, esDimCliente);
      const ok = (res?.estado || res?.code || "").toString().toLowerCase() === "exito"
               || (res?.estado || res?.code || "").toString() === "200";
      if (!ok) { notify("Error: " + (res?.mensaje || res?.message || JSON.stringify(res)), false); }
      else {
        notify("✅ Servicio actualizado correctamente");
        await buscarCliente(contact?.phone_number || "");
        setTab("info");
      }
    } catch(e) { notify("Error: " + e.message, false); }
    setGuardandoSvc(false);
  }

  // ── Activar servicio (cliente suspendido/cortado) ─────────────────────────
  async function activarServicio() {
    if (!window.confirm(`¿Activar el servicio de ${cliente.nombre}?\nEl cliente pasará a estado ACTIVO.`)) return;
    setActivando(true);
    try {
      const tkn = getToken(cliente.empresa, agente);
      const res = await mkwProxy(Number(cliente.nodo), "ActiveService", { idcliente: parseInt(cliente.mikrowisp_id, 10) }, tkn, esDimCliente);
      const ok  = (res?.estado || "").toLowerCase() === "exito";
      if (!ok) { notify("Error: " + (res?.mensaje || res?.message || JSON.stringify(res)), false); }
      else {
        // Respaldo: Mikrowisp a veces marca el servicio ACTIVO en su base
        // pero no borra a tiempo la IP de la lista "morosos" en el Mikrotik
        // (su propia sincronizacion falla/demora) -- el cliente queda
        // pagado y "activo" en Mikrowisp pero sigue cortado de verdad. Se
        // llama ademas al endpoint que quita la IP de esa lista directo en
        // el router, sin depender de que Mikrowisp lo haga por su cuenta.
        // Best-effort: si falla, no se bloquea el aviso de exito de arriba.
        try {
          const pppuser = detalle?._servicio?.pppuser || cliente.usuario_nodo || "";
          const ipSvc = detalle?._servicio?.ip || "";
          if (nodoReal && pppuser) {
            await fetch(`${DIAGNO_BASE}/api/diagnostico-servicio/activar`, {
              method: "POST",
              headers: { "Content-Type": "application/json", "X-App-Token": DIAGNOSTICO_INTERNAL_TOKEN_FE },
              body: JSON.stringify({ nodo: nodoReal, userPppoe: pppuser, ip: ipSvc }),
            });
          }
        } catch { /* best-effort, no bloquea el flujo principal */ }
        notify("✅ Servicio activado correctamente"); await buscarCliente(contact?.phone_number || "");
      }
    } catch(e) { notify("Error: " + e.message, false); }
    setActivando(false);
  }

  // ── Chequeo en vivo de la lista "morosos" ──────────────────────────────────
  // Se dispara solo al abrir un cliente (ver cargarDesdeRow). Sirve para
  // descartar en segundos, cuando un cliente reclama que no tiene
  // internet, si el motivo es que quedo bloqueado ahi por un pago que
  // Mikrowisp no termino de sincronizar.
  async function revisarMorosos(nodoTexto, pppuser, ip, mikrowispId) {
    if (!nodoTexto || !pppuser) return;
    setMorosoCargando(true);
    try {
      const params = new URLSearchParams({ nodo: nodoTexto, userPppoe: pppuser });
      if (ip) params.set("ip", ip);
      if (mikrowispId) params.set("mikrowispId", String(mikrowispId));
      const res = await fetch(`${DIAGNO_BASE}/api/diagnostico-servicio/morosos-estado?${params}`);
      const json = await res.json().catch(() => ({}));
      if (json?.ok) setMorosoInfo({ enMorosos: !!json.enMorosos, entradas: json.entradas || [] });
      else setMorosoInfo(null);
    } catch { setMorosoInfo(null); }
    setMorosoCargando(false);
  }

  async function corregirMoroso() {
    if (!nodoReal || !cliente) return;
    setMorosoCorrigiendo(true);
    try {
      const pppuser = detalle?._servicio?.pppuser || cliente.usuario_nodo || "";
      const ip = detalle?._servicio?.ip || "";
      const res = await fetch(`${DIAGNO_BASE}/api/diagnostico-servicio/activar`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-App-Token": DIAGNOSTICO_INTERNAL_TOKEN_FE },
        body: JSON.stringify({ nodo: nodoReal, userPppoe: pppuser, ip, mikrowispId: cliente.mikrowisp_id }),
      });
      const json = await res.json().catch(() => ({}));
      if (json?.ok) {
        notify("✅ " + (json?.result?.message || "IP retirada de la lista de morosos."));
        await revisarMorosos(nodoReal, pppuser, ip, cliente.mikrowisp_id);
      } else {
        notify("Error: " + (json?.error || "No se pudo corregir."), false);
      }
    } catch (e) { notify("Error: " + e.message, false); }
    setMorosoCorrigiendo(false);
  }

  // ── Suspender servicio (cliente activo) ───────────────────────────────────
  async function suspenderServicio() {
    if (!window.confirm(`¿Suspender el servicio de ${cliente.nombre}?\nEl cliente pasará a estado SUSPENDIDO.`)) return;
    setSuspendiendo(true);
    try {
      const tkn = getToken(cliente.empresa, agente);
      const res = await mkwProxy(Number(cliente.nodo), "SuspendService", { idcliente: parseInt(cliente.mikrowisp_id, 10) }, tkn, esDimCliente);
      const ok  = (res?.estado || "").toLowerCase() === "exito";
      if (!ok) { notify("Error: " + (res?.mensaje || res?.message || JSON.stringify(res)), false); }
      else { notify("⚠️ Servicio suspendido"); await buscarCliente(contact?.phone_number || ""); }
    } catch(e) { notify("Error: " + e.message, false); }
    setSuspendiendo(false);
  }

  // ── Eliminar factura / Anular pago ──────────────────────────────────────
  // Confirmacion inline (en vez de window.confirm) -- mismo motivo que ya
  // se aplico en otro lado del sidebar (commit a9c5012, "Sidebar salida a
  // internet: confirmacion animada en vez de window.confirm") y en el
  // Panel de Agentes (boton Bloquear, 2026-10-26): window.confirm no es
  // confiable dentro del iframe embebido de Chatwoot -- puede no abrir el
  // dialogo en absoluto, dejando el boton "sin hacer nada" en silencio
  // (reportado por el usuario: "no me deja anular pago de una
  // facturacion"). confirmarAccion sirve para ambas (factura y pago).
  const [confirmarAccion, setConfirmarAccion] = useState(null); // { tipo: "factura"|"pago", fid } | null

  async function eliminarFactura(fid) {
    setDeletingFact(fid);
    try {
      const tkn = getToken(cliente.empresa, agente);
      const res = await mkwProxy(Number(cliente.nodo), "DeleteInvoice", { idfactura: parseInt(fid, 10) }, tkn, esDimCliente);
      const ok  = (res?.estado || "").toLowerCase() === "exito";
      if (!ok) { notify("Error: " + (res?.mensaje || res?.message || JSON.stringify(res)), false); }
      else { notify("✅ Factura #" + fid + " eliminada"); setFactExpand(null); await buscarCliente(contact?.phone_number || ""); }
    } catch(e) { notify("Error: " + e.message, false); }
    setDeletingFact(null);
  }

  async function eliminarPago(fid) {
    setDeletingPago(fid);
    try {
      const tkn = getToken(cliente.empresa, agente);
      const res = await mkwProxy(Number(cliente.nodo), "DeleteTransaccion", { factura: parseInt(fid, 10) }, tkn, esDimCliente);
      const ok  = (res?.estado || "").toLowerCase() === "exito";
      if (!ok) { notify("Error: " + (res?.mensaje || res?.message || JSON.stringify(res)), false); }
      else { notify("✅ Pago de factura #" + fid + " eliminado"); await buscarCliente(contact?.phone_number || ""); }
    } catch(e) { notify("Error: " + e.message, false); }
    setDeletingPago(null);
  }

  // ── Búsqueda flexible por DNI o nombre ──────────────────────────────────
  // ── MW wizard helpers ─────────────────────────────────────────────────────
  // Todo lo de abajo viene de nodosConfig (Supabase, tabla nodos_config) --
  // se recalcula solo cuando cambia esa config, y hace "shadow" (misma forma
  // y nombre) de las constantes que antes estaban hardcodeadas aca, para no
  // tener que tocar el resto del archivo que ya las usa.
  const NODOS_BASE = useMemo(() => nodosActivosOrdenados(nodosConfig), [nodosConfig]);
  const VLAN_POR_NODO = useMemo(() => vlanPorNodoDesdeConfig(nodosConfig), [nodosConfig]);
  const NODO_USUARIO_RULES = useMemo(() => nodoUsuarioRulesDesdeConfig(nodosConfig), [nodosConfig]);
  const NODO_PASSWORD_RULES = useMemo(() => nodoPasswordRulesDesdeConfig(nodosConfig), [nodosConfig]);
  const empresaPorNodo = (n) => empresaPorNodoDesdeConfig(nodosConfig, normalizarEtiquetaNodo(n));
  const MW_NODO_MAP = useMemo(() => mwNodoMapDesdeConfig(nodosConfig), [nodosConfig]);
  // Nod_03 en migracion: clientes ya pasados a VLAN 102 usan el router MikroWisp nuevo (12).
  const mikrowispRouterIdParaCliente = (nodo, vlan) => {
    const n = String(nodo || "").trim();
    if (n === "Nod_03" && Number(vlan) === 102) return 12;
    return MW_NODO_MAP[n] ?? 1;
  };
  // Crear Servicio (cliente nuevo en Mikrowisp): Nod_03 siempre usa el
  // router nuevo (12, VLAN 102) -- la migracion ya se completo, el router
  // viejo (10) ya no recibe altas nuevas. mikrowispRouterIdParaCliente()
  // se deja igual para no afectar consultas de señal/facturacion de
  // clientes YA existentes que puedan seguir en el router viejo.
  const routerIdParaCrearServicio = (nodo, vlan) => {
    if (String(nodo || "").trim() === "Nod_03") return 12;
    return mikrowispRouterIdParaCliente(nodo, vlan);
  };
  const MW_NODOS_OK  = useMemo(() => nodosActivosOrdenados(nodosConfig).filter((n) => n !== "Nod_02" && n !== "Nod_07"), [nodosConfig]);
  const mwEsDim = (nodo) => esDimNodoDesdeConfig(nodosConfig, nodo);
  // Nodos con automatizacion Mikrowisp al crear orden / liquidar.
  const NODOS_MKW_AUTO = useMemo(() => nodosMkwAutoDesdeConfig(nodosConfig), [nodosConfig]);

  async function mwBuscarEnClientes() {
    const q = mwBusqVal.trim();
    const desde = mwBusqDesde.trim();
    const hasta = mwBusqHasta.trim();
    if (!q && !desde && !hasta) return setMwMsg("Ingresa DNI, nombre o rango de fechas.");
    setMwBusqLoad(true); setMwCliSupa(null); setMwResultados([]); setMwMsg("");
    try {
      let query = supabase.from("clientes")
        .select("id,nombre,dni,celular,email,direccion,nodo,vlan,velocidad,precio_plan,fecha_registro,ubicacion,usuario_nodo,password_usuario,en_mikrowisp")
        .in("nodo", MW_NODOS_OK)
        .order("fecha_registro", { ascending: false })
        .limit(50);
      if (!mwBusqEliminados) query = query.or("en_mikrowisp.is.null,en_mikrowisp.eq.false");
      else query = query.eq("en_mikrowisp", true);
      if (q) {
        const isNum = /^\d+$/.test(q);
        query = isNum ? query.ilike("dni", `%${q}%`) : query.ilike("nombre", `%${q}%`);
      }
      if (desde) query = query.gte("fecha_registro", desde);
      if (hasta) query = query.lte("fecha_registro", hasta + "T23:59:59");
      const { data } = await query;
      if (!data?.length) { setMwMsg("Sin pendientes para los filtros aplicados."); }
      else if (data.length === 1 && q) { mwSeleccionarCliente(data[0]); }
      else { setMwResultados(data); }
    } catch(e) { setMwMsg("Error: " + e.message); }
    setMwBusqLoad(false);
  }

  function mwSeleccionarCliente(c) {
    setMwCliSupa(c);
    setMwResultados([]);
    setMwWizardLiq([]);
    setMwForm({ id_perfil:"", id_red_ipv4:"", userppp: c.usuario_nodo||"", passppp: c.password_usuario||"",
      costo: String(c.precio_plan||""), fecha_instalacion: c.fecha_registro ? String(c.fecha_registro).split("T")[0] : new Date().toISOString().split("T")[0],
      coordenadas: c.ubicacion||"", ip:"", routerId: String(routerIdParaCrearServicio(c.nodo, c.vlan)) });
    setMwStep(1);
    // Cargar liquidaciones del cliente
    const dni = String(c.dni||"").replace(/\D/g,"");
    if (dni) {
      supabase.from("liquidaciones")
        .select("codigo,tipo_actuacion,fecha_liquidacion,tecnico_liquida,monto_cobrado,medio_pago,cobro_realizado")
        .eq("dni", dni).order("fecha_liquidacion", { ascending: false }).limit(5)
        .then(({ data }) => setMwWizardLiq(data || []));
    }
  }

  async function mwAgregarMkw() {
    if (!mwCliSupa) return;
    const dni = String(mwCliSupa.dni||"").replace(/\D/g,"");
    if (!dni) return setMwMsg("El cliente no tiene DNI.");
    setMwAgregando(true); setMwMsg("");
    const extraerId = (r) =>
      r?.datos?.[0]?.id || r?.data?.[0]?.id ||
      r?.idcliente || r?.id_cliente || r?.id ||
      r?.datos?.id || r?.data?.id;
    try {
      const esDim = mwEsDim(mwCliSupa.nodo);
      // Verificar si ya existe (igual que App.jsx: directo al backend diagno)
      const check = await mkwDirect(esDim, "GetClientsDetails", { cedula: dni });
      const existe = extraerId(check);
      if (existe) {
        setMwMkwId(existe);
        await mwCargarPerfiles(mwCliSupa.nodo, existe, mwCliSupa.vlan);
        setMwStep(2);
        return;
      }
      // Crear cliente nuevo
      const add = await mkwDirect(esDim, "NewUser", {
        nombre:               String(mwCliSupa.nombre||"").trim(),
        cedula:               dni,
        correo:               String(mwCliSupa.email||"").trim(),
        telefono:             "",
        movil:                String(mwCliSupa.celular||"").trim(),
        direccion_principal:  String(mwCliSupa.direccion||"").trim(),
        codigo:               dni,
      });
      if (add?.estado === "error") throw new Error(add?.mensaje || "Error Mikrowisp");
      let nuevoId = extraerId(add);
      // Si no devuelve ID, re-buscar (cliente ya existía)
      if (!nuevoId) {
        const retry = await mkwDirect(esDim, "GetClientsDetails", { cedula: dni });
        nuevoId = extraerId(retry);
      }
      if (!nuevoId) throw new Error(add?.mensaje || add?.message || "Sin ID de respuesta");
      const updateDatos = { codigo: dni };
      if (mwCliSupa.direccion) updateDatos.direccion_principal = String(mwCliSupa.direccion).trim();
      if (mwCliSupa.email)     updateDatos.correo              = String(mwCliSupa.email).trim();
      await mkwDirect(esDim, "UpdateUser", { idcliente: nuevoId, datos: updateDatos });
      setMwMkwId(nuevoId);
      if (mwCliSupa.id) supabase.from("clientes").update({ en_mikrowisp: true }).eq("id", mwCliSupa.id).then(()=>{});
      await mwCargarPerfiles(mwCliSupa.nodo, nuevoId, mwCliSupa.vlan);
      setMwStep(2);
    } catch(e) { setMwMsg("Error: " + e.message); }
    setMwAgregando(false);
  }

  async function mwCargarPerfiles(nodo, mkwId, vlan, routerIdOverride) {
    const nodoNum = Number(routerIdOverride) || routerIdParaCrearServicio(nodo, vlan);
    setMwForm(f => ({ ...f, routerId: String(nodoNum) }));
    const esDim = mwEsDim(nodo);
    const n = esDim ? 5 : nodoNum;
    const [pR, rR, plR] = await Promise.all([
      mkwProxy(n, "GetPerfiles", {}),
      mkwProxy(n, "GetRedesIpv4", { id_router: nodoNum }),
      mkwProxy(n, "GetPlantillasFacturacion", {}),
    ]);
    const perfs = (pR?.datos || pR?.perfiles || (Array.isArray(pR)?pR:[])).filter(p=>p.estado==="ACTIVADO");
    const redes = rR?.datos || (Array.isArray(rR)?rR:[]);
    const plants = plR?.plantillas || (Array.isArray(plR)?plR:[]);
    setMwPerfiles(perfs); setMwRedes(redes); setMwPlantillas(plants);
    if (plants.length) setMwPlantillaId(plants[0].id);
    if (redes.length) setMwForm(f=>({...f, id_red_ipv4: String(redes[redes.length-1].id)}));
    setMwMkwId(mkwId);
  }

  async function mwBuscarIpMikrotik() {
    const pppuser = mwForm.userppp;
    if (!pppuser) return;
    const nodo = mwCliSupa?.nodo || "Nod_01";
    setMwIpLoad(true);
    try {
      const res = await fetch(`${DIAGNO_BASE}/api/diagnostico-servicio`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nodo, userPppoe: pppuser, dni: "", cliente: "", soloIp: true }),
      });
      const json = await res.json().catch(() => ({}));
      const ip = json?.mikrotik?.ip || "";
      if (ip) setMwForm(f => ({ ...f, ip }));
      else setMwMsg("No se encontró IP activa en MikroTik para este usuario.");
    } catch { setMwMsg("Error al consultar MikroTik."); }
    setMwIpLoad(false);
  }

  async function mwCrearServicio() {
    if (!mwMkwId || !mwForm.id_perfil || !mwForm.id_red_ipv4) return setMwMsg("Selecciona plan y rango IPv4.");
    setMwCreandoSvc(true); setMwMsg("");
    try {
      const nodo = mwCliSupa?.nodo || "Nod_01";
      const nodoNum = Number(mwForm.routerId) || routerIdParaCrearServicio(nodo, mwCliSupa?.vlan);
      const esDim = mwEsDim(nodo);
      const n = esDim ? 5 : nodoNum;
      const payload = { id_cliente: mwMkwId, id_router: nodoNum, id_perfil: Number(mwForm.id_perfil), id_red_ipv4: Number(mwForm.id_red_ipv4) };
      if (mwForm.userppp)           payload.userppp           = mwForm.userppp;
      if (mwForm.passppp)           payload.passppp           = mwForm.passppp;
      if (mwForm.costo)             payload.costo             = Number(mwForm.costo);
      if (mwForm.ip)                payload.ipv4              = [mwForm.ip];
      if (mwForm.coordenadas)       payload.coordenadas       = mwForm.coordenadas;
      if (mwForm.fecha_instalacion) payload.fecha_instalacion = mwForm.fecha_instalacion;
      const res = await mkwProxy(n, "NewService", payload);
      const ok = res?.estado==="exito" || String(res?.code)==="200" || res?.id;
      if (!ok) throw new Error(res?.mensaje || res?.message || "Error al crear servicio");
      // NewService no guarda coordenadas — usar EditService para actualizarlas
      if (mwForm.coordenadas) {
        try {
          const cliDet = await mkwProxy(n, "GetClientsDetails", { idcliente: mwMkwId });
          const svcObj = cliDet?.datos?.[0]?.servicios?.[0] || cliDet?.data?.[0]?.servicios?.[0];
          if (svcObj?.id) {
            await mkwProxy(n, "EditService", {
              id_servicio: svcObj.id,
              id_router:   nodoNum,
              id_perfil:   Number(mwForm.id_perfil),
              id_red_ipv4: Number(mwForm.id_red_ipv4),
              coordenadas: mwForm.coordenadas,
              ...(mwForm.costo ? { costo: Number(mwForm.costo) } : {}),
            }).catch(()=>{});
          }
        } catch { /* coordenadas no críticas */ }
      }
      // Antes se tragaba el error de esto con .catch(()=>{}): si fallaba, el
      // servicio quedaba creado en Mikrowisp SIN plantilla de facturacion
      // asignada (facturacion incorrecta o nula) y el wizard igual avanzaba
      // a "Servicio creado" como si todo hubiera salido bien.
      let facturacionMsg = "";
      try {
        const factRes = await mkwProxy(n, "ChangeFacturacionConfig", { id_cliente: mwMkwId, id_plantilla: mwPlantillaId || 2 });
        const factOk = factRes?.estado === "exito" || String(factRes?.code) === "200";
        if (!factOk) facturacionMsg = " ⚠ El servicio se creó, pero no se pudo asignar la plantilla de facturación: " + (factRes?.mensaje || factRes?.message || "error desconocido") + ". Configúrala manualmente en Mikrowisp.";
      } catch (e) {
        facturacionMsg = " ⚠ El servicio se creó, pero no se pudo asignar la plantilla de facturación: " + e.message + ". Configúrala manualmente en Mikrowisp.";
      }
      // Nod_03 siempre crea el servicio en el router nuevo (VLAN 102) --
      // guardar vlan=102 de una vez en "clientes", sin esperar a que el
      // cliente se conecte por primera vez. Sin esto, "resolveRouterByNodo"
      // (lo usan suspender/activar) sigue el router viejo hasta que alguien
      // corra un diagnostico en vivo que lo autocorrija.
      if (nodo === "Nod_03" && mwForm.userppp) {
        supabase.from("clientes").update({ vlan: "102" }).eq("usuario_nodo", mwForm.userppp)
          .then(({ error }) => { if (error) console.warn("No se pudo guardar vlan=102 en clientes:", error.message); });
      }
      // Pre-llenar facturas
      const fechaInst = mwForm.fecha_instalacion || new Date().toISOString().split("T")[0];
      setMwFactVence(fechaInst);
      setMwFactMonto(mwForm.costo || String(mwCliSupa?.precio_plan || ""));
      if (facturacionMsg) setMwMsg(facturacionMsg.trim());
      setMwSvcOk(true); setMwStep(3);
    } catch(e) { setMwMsg("Error: " + e.message); }
    setMwCreandoSvc(false);
  }

  async function mwCrearFactura() {
    if (!mwMkwId) return setMwMsg("Sin ID de cliente MW.");
    if (!mwFactMonto || !mwFactVence) return setMwMsg("Ingresa monto y fecha de vencimiento.");
    if (mwFactModo === "libre" && !mwFactDesc) return setMwMsg("Ingresa una descripción para la factura.");
    setMwFactCreando(true); setMwMsg("");
    try {
      const nodo = mwCliSupa?.nodo || "Nod_01";
      const nodoNum = mikrowispRouterIdParaCliente(nodo, mwCliSupa?.vlan);
      const esDim = mwEsDim(nodo);
      const n = esDim ? 5 : nodoNum;
      let idfactura;
      if (mwFactModo === "libre") {
        const d = await mkwProxy(n, "CreateInvoiceLibre", { id_cliente: mwMkwId, fecha_vencimiento: mwFactVence, items: [{ descripcion: mwFactDesc, cantidad: 1, precio: parseFloat(mwFactMonto), impuesto: 18 }] });
        if (!(d?.code === "200" || d?.factura_id)) throw new Error(d?.mensaje || "No se pudo crear la factura");
        idfactura = d?.factura_id;
      } else {
        const d = await mkwProxy(n, "CreateInvoice", { idcliente: mwMkwId, vencimiento: mwFactVence });
        if (!(d?.estado === "exito" || d?.idfactura)) throw new Error(d?.mensaje || "No se pudo crear la factura");
        idfactura = d?.idfactura;
      }
      if (mwFactPagada && idfactura) {
        await mkwProxy(n, "PaidInvoice", { idcliente: mwMkwId, idfactura: parseInt(idfactura, 10), pasarela: mwFactPasarela, cantidad: parseFloat(mwFactMonto) });
      }
      setMwFactDone(true);
      setMwFactSub(2);
      // Pre-llenar prorrateo
      const fechaInst = mwForm.fecha_instalacion || new Date().toISOString().split("T")[0];
      setMwProrrFecha(fechaInst);
      setMwProrrPrec(mwForm.costo || String(mwCliSupa?.precio_plan || ""));
      const instDate = new Date(fechaInst + "T00:00:00");
      let proxVence = new Date(instDate.getFullYear(), instDate.getMonth() + 1, 2);
      if (Math.round((proxVence - instDate) / 86400000) < 10) proxVence = new Date(instDate.getFullYear(), instDate.getMonth() + 2, 2);
      setMwProrrVence(proxVence.toISOString().split("T")[0]);
    } catch(e) { setMwMsg("Error: " + e.message); }
    setMwFactCreando(false);
  }

  async function mwCrearProrrateo() {
    if (!mwMkwId || !mwProrrVence) return setMwMsg("Falta fecha de próximo vencimiento.");
    const montoFinal = parseFloat(mwProrrMonto) || (() => {
      const instDate = new Date((mwProrrFecha || mwForm.fecha_instalacion || new Date().toISOString().split("T")[0]) + "T00:00:00");
      const venceDate = new Date(mwProrrVence + "T00:00:00");
      const prec = parseFloat(mwProrrPrec) || 0;
      if (!prec || venceDate <= instDate) return 0;
      const dias = Math.round((venceDate - instDate) / 86400000);
      const inicio = new Date(venceDate); inicio.setMonth(inicio.getMonth() - 1);
      const periodo = Math.round((venceDate - inicio) / 86400000);
      return periodo > 0 ? Math.round(prec * dias / periodo) : 0;
    })();
    if (!montoFinal) return setMwMsg("No se pudo calcular el monto.");
    setMwFactCreando(true); setMwMsg("");
    try {
      const nodo = mwCliSupa?.nodo || "Nod_01";
      const nodoNum = routerIdParaCrearServicio(nodo, mwCliSupa?.vlan);
      const esDim = mwEsDim(nodo);
      const n = esDim ? 5 : nodoNum;
      const desc = mwCliSupa?.velocidad ? `Prorrateo Plan ${mwCliSupa.velocidad}` : "Prorrateo servicio internet";
      const d = await mkwProxy(n, "CreateInvoiceLibre", { id_cliente: mwMkwId, fecha_vencimiento: mwProrrVence, items: [{ descripcion: desc, cantidad: 1, precio: montoFinal, impuesto: 18 }] });
      if (!(d?.code === "200" || d?.factura_id)) throw new Error(d?.mensaje || "No se pudo crear el prorrateo");
      // Fecha Fija aparte de la plantilla (la API de Mikrowisp reemplaza
      // otros campos si van junto con id_plantilla) -- sin esto Mikrowisp
      // genera sola una factura "normal" para el mismo mes que ya cubre
      // este prorrateo. Tiene que ser el ciclo DESPUES del vencimiento de
      // esta factura (no la misma fecha), porque fecha_fija le dice a
      // Mikrowisp cuando arranca su proximo cobro automatico.
      const siguienteCiclo = new Date(mwProrrVence + "T00:00:00");
      siguienteCiclo.setMonth(siguienteCiclo.getMonth() + 1);
      mkwProxy(n, "ChangeFacturacionConfig", { id_cliente: mwMkwId, fecha_fija: siguienteCiclo.toISOString().split("T")[0] }).catch(()=>{});
      if (mwCliSupa?.id) {
        supabase.from("clientes").update({ prorrateo_factura_id: String(d?.factura_id || ""), prorrateo_vencimiento: mwProrrVence, prorrateo_aviso_enviado: false }).eq("id", mwCliSupa.id)
          .then(({ error }) => { if (error) console.warn("No se pudo guardar seguimiento de prorrateo:", error.message); });
      }
      setMwStep(4);
    } catch(e) { setMwMsg("Error: " + e.message); }
    setMwFactCreando(false);
  }

  async function mwSincronizar() {
    if (!mwMkwId || !mwCliSupa) return;
    setMwSyncLoad(true); setMwMsg("");
    try {
      const nodo = mwCliSupa.nodo || "Nod_01";
      const esDim = mwEsDim(nodo);
      const n = esDim ? 5 : mikrowispRouterIdParaCliente(nodo, mwCliSupa.vlan);
      const dni = String(mwCliSupa.dni || "").replace(/\D/g, "");
      // 1. Empujar datos Supabase → Mikrowisp (igual que App.jsx post-agregar)
      const datosUpdate = { codigo: dni };
      if (mwCliSupa.nombre)    datosUpdate.nombre              = String(mwCliSupa.nombre).trim();
      if (mwCliSupa.direccion) datosUpdate.direccion_principal = String(mwCliSupa.direccion).trim();
      if (mwCliSupa.email)     datosUpdate.correo              = String(mwCliSupa.email).trim();
      await mkwProxy(n, "UpdateUser", { idcliente: mwMkwId, datos: datosUpdate }).catch(()=>{});
      // 2. Jalar datos desde Mikrowisp por cédula (igual que mkwConsultarCedula en App.jsx)
      const resp = await mkwProxy(n, "GetClientsDetails", { cedula: dni });
      const raw = resp?.datos?.[0] ?? resp?.data ?? resp;
      const d = {
        id:       raw?.idcliente ?? raw?.id ?? mwMkwId,
        cedula:   raw?.cedula ?? dni,
        nombre:   raw?.nombre ?? raw?.name ?? "",
        movil:    raw?.movil ?? raw?.telefono ?? "",
        estado:   raw?.estado ?? "",
        servicios: raw?.servicios ?? [],
      };
      if (!d.id) throw new Error("Mikrowisp no devolvió idcliente");
      // 3. Normalizar teléfono Nod_04 (prefijo 51) igual que App.jsx
      const movilRaw = String(d.movil || "").trim();
      const movil = esDim
        ? movilRaw.split(",").map(t => { const s=t.trim(); return s && !s.startsWith("51") ? "51"+s : s; }).filter(Boolean).join(",")
        : movilRaw;
      // 4. Calcular nodo numérico con mismo fallback que App.jsx (usa el mismo
      // mapa MW_NODO_MAP que ya usa el resto del archivo — antes habia una copia
      // separada con Nod_03=3, un valor incorrecto que no corresponde a ningun
      // router real de Mikrowisp).
      const nodoServicio = d.servicios?.[0]?.nodo ?? null;
      const nodoFallback = MW_NODO_MAP[String(nodo).trim()] ?? null;
      const nodoNum = nodoServicio !== null ? Number(nodoServicio) : (nodoFallback !== null ? Number(nodoFallback) : null);
      // 5. DELETE + INSERT (evita conflictos en índices funcionales, igual que App.jsx).
      // Se respalda la fila antes de borrar: si el insert de abajo falla, se
      // reinserta el respaldo en vez de dejar al cliente sin fila en
      // mikrowisp_clientes (desaparece de busquedas por telefono en el
      // sidebar hasta la proxima sincronizacion manual).
      let selQ = supabase.from("mikrowisp_clientes").select("*").eq("mikrowisp_id", d.id);
      selQ = nodoNum !== null ? selQ.eq("nodo", nodoNum) : selQ.is("nodo", null);
      const { data: filaAnterior } = await selQ.maybeSingle();
      let delQ = supabase.from("mikrowisp_clientes").delete().eq("mikrowisp_id", d.id);
      if (nodoNum !== null) delQ = delQ.eq("nodo", nodoNum); else delQ = delQ.is("nodo", null);
      await delQ;
      const row = {
        mikrowisp_id: d.id,
        cedula:       String(d.cedula || "").trim(),
        nombre:       String(d.nombre || "").trim(),
        telefonos:    movil,
        estado:       String(d.estado || "").trim(),
        nodo:         nodoNum,
        updated_at:   new Date().toISOString(),
        agregado_por: String(agente || "").trim() || null,
      };
      const { error } = await supabase.from("mikrowisp_clientes").insert(row);
      if (error) {
        if (filaAnterior) await supabase.from("mikrowisp_clientes").insert(filaAnterior).catch(() => {});
        throw new Error(error.message);
      }
      if (mwCliSupa.id) await supabase.from("clientes").update({ en_mikrowisp: true, mikrowisp_sync_ok: true }).eq("id", mwCliSupa.id);
      setMwSyncDone(true);
    } catch(e) { setMwMsg("Error: " + e.message); }
    setMwSyncLoad(false);
  }

  async function mwEnviarSms() {
    if (!mwMkwId || !mwCliSupa) return;
    try {
      const nodo = mwCliSupa.nodo || "Nod_01";
      const nodoNum = mikrowispRouterIdParaCliente(nodo, mwCliSupa.vlan);
      const esDim = mwEsDim(nodo);
      const n = esDim ? 5 : nodoNum;
      const dni = String(mwCliSupa.dni || "").replace(/\D/g, "");
      const msg = `BIENVENIDA ${String(mwCliSupa.nombre || "").trim()} ${dni} ${dni}`;
      const res = await mkwProxy(n, "NewSMS", { idcliente: mwMkwId, mensaje: msg });
      const ok = res?.estado === "exito" || res?.success === true || String(res?.code) === "200" || res?.id;
      if (ok) {
        setMwSmsSent(true);
        setMwMsg("✓ SMS enviado correctamente");
      } else {
        setMwMsg("⚠ Respuesta inesperada: " + (res?.mensaje || res?.message || JSON.stringify(res)));
      }
    } catch(e) { setMwMsg("Error SMS: " + e.message); }
  }

  function mwReset() {
    setMwOpen(false); setMwBusqVal(""); setMwBusqDesde(""); setMwBusqHasta(""); setMwCliSupa(null); setMwResultados([]); setMwStep(0);
    setMwAgregando(false); setMwMkwId(null); setMwPerfiles([]); setMwRedes([]);
    setMwPlantillas([]); setMwCreandoSvc(false); setMwSvcOk(false); setMwMsg("");
    setMwForm({ id_perfil:"", id_red_ipv4:"", userppp:"", passppp:"", costo:"", fecha_instalacion:"", coordenadas:"" });
    setMwFactSub(1); setMwFactModo("normal"); setMwFactMonto(""); setMwFactVence(""); setMwFactPagada(true);
    setMwFactDesc(""); setMwFactCreando(false); setMwFactDone(false);
    setMwProrrFecha(""); setMwProrrVence(""); setMwProrrPrec(""); setMwProrrMonto("");
    setMwSyncLoad(false); setMwSyncDone(false); setMwSmsSent(false);
  }

  async function buscarPorDni() {
    const q = dniBusq.trim();
    if (q.length < 2) return notify("Ingresa DNI o nombre", false);
    setDniBuscando(true);
    setDniResultados([]);
    setDniSel(null);
    try {
      const isNumeric = /^\d+$/.test(q);

      let qMkw = supabase.from("mikrowisp_clientes").select("mikrowisp_id,cedula,nombre,telefonos,nodo,estado").limit(6);
      let qLocal = supabase.from("clientes")
        .select("id,dni,nombre,celular,direccion,nodo,vlan,velocidad,precio_plan,usuario_nodo,password_usuario,sn_onu,caja_nap,estado_servicio,empresa,ubicacion")
        .limit(6);

      if (isNumeric) {
        qMkw = qMkw.ilike("cedula", `%${q}%`);
        qLocal = qLocal.ilike("dni", `%${q}%`);
      } else {
        // Buscar por cada palabra del nombre (en cualquier orden)
        const palabras = q.split(/\s+/).filter(p => p.length > 1);
        for (const p of palabras) { qMkw = qMkw.ilike("nombre", `%${p}%`); qLocal = qLocal.ilike("nombre", `%${p}%`); }
      }

      const [{ data: mkwData }, { data: localData }] = await Promise.all([qMkw, qLocal]);
      const resultados = [
        ...(mkwData || []).map(r => ({ ...r, _tipo: "mikrowisp" })),
        // No listar como "local" a un prospecto que ya salió en los resultados de Mikrowisp (mismo DNI)
        ...(localData || []).filter(r => !(mkwData || []).some(m => String(m.cedula) === String(r.dni))).map(r => ({ ...r, _tipo: "local" })),
      ];
      if (!resultados.length) notify("No se encontró cliente", false);
      else setDniResultados(resultados);
    } catch(e) { notify("Error: " + e.message, false); }
    setDniBuscando(false);
  }

  async function verInfoCliente(row) {
    setError(null);
    setDniResultados([]);
    setDniSel(null);
    setDniBusq("");
    setLoading(true);
    try { await cargarDesdeRow(row); }
    catch(e) { setError("Error al cargar: " + e.message); }
    setLoading(false);
  }

  // Prospecto que existe en la tabla interna "clientes" pero aun no tiene
  // cuenta en Mikrowisp (ej. orden creada antes de activar el servicio).
  async function verInfoClienteLocal(row) {
    setError(null);
    setDniResultados([]);
    setDniSel(null);
    setDniBusq("");
    setLoading(true);
    try { await cargarDesdeClienteLocal(row); }
    catch(e) { setError("Error al cargar: " + e.message); }
    setLoading(false);
  }

  async function agregarTelefonoLocal(row) {
    if (!contact?.phone_number) return;
    setAgregando(true);
    try {
      const rawPhone = contact.phone_number.replace(/[^\d]/g, "");
      const celActual = row.celular || "";
      if (celActual.includes(rawPhone)) {
        notify("Este número ya está registrado en el cliente", false);
        setAgregando(false); return;
      }
      const nuevoCel = celActual ? `${celActual},${rawPhone}` : rawPhone;
      // Guardia .eq(celular, celActual): si dos agentes agregan un telefono
      // distinto al mismo cliente casi a la vez (lectura-modificacion-
      // escritura sobre el mismo campo), esto evita que el segundo pise
      // silenciosamente el numero que agrego el primero.
      const { data: updRows, error } = await supabase.from("clientes").update({ celular: nuevoCel }).eq("id", row.id).eq("celular", celActual).select("id");
      if (error) throw error;
      if (!updRows?.length) {
        notify("Otro agente ya modificó los teléfonos de este cliente casi al mismo tiempo, recarga e intenta de nuevo.", false);
        setAgregando(false);
        return;
      }
      notify("✅ Número agregado");
      await verInfoClienteLocal({ ...row, celular: nuevoCel });
    } catch(e) { notify("Error al guardar: " + e.message, false); }
    setAgregando(false);
  }

  // Agrega rawPhone al telefonos/movil de una fila de mikrowisp_clientes (cache
  // local) y opcionalmente empuja el mismo numero al campo movil en Mikrowisp.
  async function vincularTelefonoAFila(row, rawPhone, tambienMikrowisp) {
    const telActual = row.telefonos || "";
    if (telActual.includes(rawPhone)) return { nuevoTel: telActual, yaEstaba: true };
    const nuevoTel = telActual && telActual !== "EMPTY" ? `${telActual},${rawPhone}` : rawPhone;
    // Mismo guardado de concurrencia que agregarTelefonoLocal: .eq(telefonos,
    // telActual) evita pisar un numero agregado por otro agente entremedio.
    let updQ = supabase
      .from("mikrowisp_clientes")
      .update({ telefonos: nuevoTel })
      .eq("mikrowisp_id", row.mikrowisp_id)
      .eq("telefonos", telActual);
    if (row.nodo !== null && row.nodo !== undefined) updQ = updQ.eq("nodo", row.nodo);
    else updQ = updQ.is("nodo", null);
    const { data: updRowsTel, error: updErr } = await updQ.select("mikrowisp_id");
    if (updErr) throw updErr;
    if (!updRowsTel?.length) throw new Error("Otro agente ya modificó los teléfonos de este cliente casi al mismo tiempo, recarga e intenta de nuevo.");

    if (tambienMikrowisp && row.mikrowisp_id && row.nodo !== null && row.nodo !== undefined) {
      try {
        const idcliente = parseInt(row.mikrowisp_id, 10);
        const nodoNum = Number(row.nodo);
        // nodo 12 es ambiguo (Nod_06 DIM vs Nod_03 Americanet) -- usar el
        // "empresa" que ya viene en la fila cuando esta disponible (lo pone
        // cargarDesdeRow), en vez de dejar que el backend adivine por numero.
        const esDimRow = row.empresa === "dimfiber" || row.empresa === "nod06" || (row.empresa == null && (nodoNum === 5 || nodoNum === MW_NODO_MAP["Nod_06"] || NODOS_DIM_RAW.has(nodoNum)));
        const det = await mkwProxy(nodoNum, "GetClientsDetails", { idcliente }, null, esDimRow);
        const clientes = det?.clientes || det?.datos || [];
        const detCliente = Array.isArray(clientes) ? clientes[0] : clientes;
        const movilActual = String(detCliente?.movil || "").trim();
        const yaEsta = movilActual.split(",").map(s => s.trim()).includes(rawPhone);
        if (!yaEsta) {
          const nuevoMovil = movilActual ? `${movilActual},${rawPhone}` : rawPhone;
          const res = await mkwProxy(nodoNum, "UpdateUser", { idcliente, datos: { movil: nuevoMovil } }, null, esDimRow);
          const ok = (res?.estado || "").toLowerCase() === "exito" || String(res?.code) === "200";
          if (!ok) throw new Error(res?.mensaje || res?.message || "Mikrowisp rechazó la actualización");
        }
      } catch (e) {
        notify("Número guardado, pero falló en Mikrowisp: " + e.message, false);
      }
    }
    return { nuevoTel, yaEstaba: false };
  }

  async function agregarTelefono() {
    if (!dniSel || !contact?.phone_number) return;
    setAgregando(true);
    try {
      const rawPhone = contact.phone_number.replace(/[^\d]/g, "");
      const { nuevoTel, yaEstaba } = await vincularTelefonoAFila(dniSel, rawPhone, agregarTelMkw);
      if (yaEstaba) { notify("Este número ya está registrado en el cliente", false); setAgregando(false); return; }
      notify("✅ Número agregado");
      await verInfoCliente({ ...dniSel, telefonos: nuevoTel });
    } catch(e) { notify("Error al guardar: " + e.message, false); }
    setAgregando(false);
  }

  // ── Cliente sin cuenta MikroWisp en pantalla, pero su DNI sí está registrado
  //    en Mikrowisp bajo otro número: buscarlo y vincular el número actual ──
  async function vincularConMikrowisp() {
    if (!cliente?.cedula || !contact?.phone_number) return;
    setVinculando(true);
    try {
      const dni = String(cliente.cedula).replace(/\D/g, "");
      const { data: rows } = await supabase
        .from("mikrowisp_clientes")
        .select("mikrowisp_id,cedula,nombre,telefonos,nodo,estado")
        .eq("cedula", dni)
        .limit(1);
      const row = rows?.[0];
      if (!row) { notify("Este DNI no está registrado en Mikrowisp", false); setVinculando(false); return; }

      const rawPhone = contact.phone_number.replace(/[^\d]/g, "");
      const { nuevoTel } = await vincularTelefonoAFila(row, rawPhone, true);
      notify("✅ Cliente vinculado con Mikrowisp");
      await cargarDesdeRow({ ...row, telefonos: nuevoTel });
    } catch(e) { notify("Error al vincular: " + e.message, false); }
    setVinculando(false);
  }

  // ── Diagnóstico MikroTik ──────────────────────────────────────────────────
  async function consultarDiagnostico() {
    if (!cliente) return;
    setDiagLoad(true);
    setDiagError(null);
    setDiagResult(null);
    setShowDiag(true);
    try {
      const nodoNum = Number(cliente.nodo);
      // Usar nodo de tabla clientes (Nod_01, Nod_03...) si está disponible,
      // ya que el ID de Mikrowisp no coincide con la clave del router de diagnóstico
      const nodoStr = nodoReal || `Nod_${String(nodoNum).padStart(2,"0")}`;
      const pppuser = detalle?._servicio?.pppuser || svc?.pppuser || cliente.usuario_nodo || "";
      const res = await fetch(`${DIAGNO_BASE}/api/diagnostico-servicio`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dni:      cliente.cedula || "",
          cliente:  cliente.nombre || "",
          nodo:     nodoStr,
          userPppoe: pppuser,
        }),
      });
      const json = await res.json().catch(()=>({}));
      if (json?.ok !== true) throw new Error(json?.error || "Sin respuesta del servidor de diagnóstico");
      setDiagResult(json);
    } catch(e) {
      setDiagError(e.message);
    }
    setDiagLoad(false);
  }

  function diagColor(estado) {
    const s = (estado||"").toLowerCase();
    if (s === "connected" || s === "conectado") return T.green;
    if (s === "disconnected" || s === "not-found" || s === "no-conectado" || s === "no-encontrado") return T.red;
    return T.amber;
  }

  function fmtUptime(raw) {
    if (!raw) return "—";
    const w = parseInt(raw.match(/(\d+)w/)?.[1] || 0);
    const d = parseInt(raw.match(/(\d+)d/)?.[1] || 0);
    const h = parseInt(raw.match(/(\d+)h/)?.[1] || 0);
    const m = parseInt(raw.match(/(\d+)m/)?.[1] || 0);
    const dias = w * 7 + d;
    const partes = [];
    if (dias > 0) partes.push(`${dias} ${dias === 1 ? "día" : "días"}`);
    if (h > 0)   partes.push(`${h}h`);
    if (m > 0)   partes.push(`${m}m`);
    return partes.length ? partes.join(", ") : "< 1m";
  }

  function fmt12h(fechaStr) {
    if (!fechaStr || fechaStr === "0000-00-00" || fechaStr === "0000-00-00 00:00:00") return "—";
    const d = new Date(fechaStr.replace(" ", "T"));
    if (isNaN(d)) return fechaStr;
    const meses = ["Ene","Feb","Mar","Abr","May","Jun","Jul","Ago","Sep","Oct","Nov","Dic"];
    const mes  = meses[d.getMonth()];
    const dia  = d.getDate();
    let h      = d.getHours();
    const min  = String(d.getMinutes()).padStart(2,"0");
    const ampm = h >= 12 ? "PM" : "AM";
    h = h % 12 || 12;
    return `${mes} ${dia}, ${h}:${min} ${ampm}`;
  }

  // ── Consultar señal ONU ───────────────────────────────────────────────────
  async function consultarSenal() {
    if (!snOnu) return notify("No se encontró SN de ONU para este cliente", false);
    setSenalLoad(true);
    setSnPosibleIncorrecto(false);
    try {
      const esOltSsh = esNodoOltSsh(nodoReal);
      if (esOltSsh) {
        // Nod_04/05/06 — SSH OLT API
        const params = new URLSearchParams({ sn: snOnu });
        if (nodoReal) params.set("nodo", nodoReal);
        const res = await fetch(`${OLT_SSH_API}/signal?${params}`);
        const json = await res.json().catch(() => ({}));
        if (!json.ok) {
          // El SN guardado existe pero la OLT no lo reconoce -- puede estar
          // mal/desactualizado (ONU cambiada, re-registrada, etc.). Ofrecer
          // el mismo "Buscar SN por MAC" que cuando no hay SN en absoluto.
          if (/no encontrad\w* en ninguna OLT/i.test(json.error || "")) setSnPosibleIncorrecto(true);
          throw new Error(json.error || "No se pudo obtener señal OLT.");
        }
        setSenal({
          rx: json.rxPower != null ? String(json.rxPower) : "—",
          oltRx: json.txPower != null ? String(json.txPower) : "—",
          estado: "—",
          ts: new Date().toLocaleTimeString(),
        });
      } else if (HUAWEI_OLT_SNMP_API) {
        // Nod_01/02/03 — servicio SNMP propio (reemplaza el proxy SmartOLT)
        const res = await fetch(`${HUAWEI_OLT_SNMP_API}/signal?sn=${encodeURIComponent(snOnu)}`);
        const json = await res.json().catch(() => ({}));
        if (!json.ok) {
          if (/no se encontr\w* la onu/i.test(json.error || "")) setSnPosibleIncorrecto(true);
          throw new Error(json.error || "No se pudo obtener señal SNMP.");
        }
        let desde = null, desdeTipo = null;
        if (json.estado && json.estado !== "online" && json.estado !== "—") {
          const tipoBuscado = json.estado === "power_fail" ? "power_down"
            : json.estado === "los" ? "los_down" : null;
          if (tipoBuscado) {
            try {
              const rEv = await fetch(`${HUAWEI_OLT_SNMP_API}/onu-eventos?limit=200&sn=${encodeURIComponent(snOnu)}`);
              const jEv = await rEv.json().catch(() => ({}));
              const eventos = Array.isArray(jEv.eventos) ? jEv.eventos : [];
              const match = eventos
                .filter((ev) => ev.sn === snOnu && ev.tipo === tipoBuscado)
                .sort((a, b) => new Date(b.ocurrido_en) - new Date(a.ocurrido_en))[0];
              if (match) { desde = match.ocurrido_en; desdeTipo = match.tipo; }
            } catch { /* no bloquea la lectura de señal si falla el historial */ }
          }
        }
        setSenal({
          rx: json.rxPower != null ? String(json.rxPower) : "—",
          oltRx: json.rxPowerOlt != null ? String(json.rxPowerOlt) : "—",
          estado: json.estado || "—",
          desde, desdeTipo,
          ts: new Date().toLocaleTimeString(),
        });
      } else {
        // Fallback: SmartOLT via proxy (solo si el servicio SNMP no esta configurado)
        const res = await fetch(PROXY_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ accion: "SmartOltSignal", sn: snOnu }),
        });
        const json = await res.json();
        const base = json?.data;
        const fullStatus = base?.full_status_json || base?.response?.full_status_json || base?.response || base;
        const rx    = fullStatus?.["Optical status"]?.["Rx optical power(dBm)"]         || fullStatus?.["Rx optical power(dBm)"]         || "—";
        const oltRx = fullStatus?.["Optical status"]?.["OLT Rx ONT optical power(dBm)"] || fullStatus?.["OLT Rx ONT optical power(dBm)"] || "—";
        const estado = String(base?.response_code || fullStatus?.onu_status || fullStatus?.status || "—");
        setSenal({ rx: String(rx), oltRx: String(oltRx), estado, ts: new Date().toLocaleTimeString() });
      }
    } catch(e) {
      notify("Error consultando señal: " + e.message, false);
    }
    setSenalLoad(false);
  }

  // ── Buscar SN por MAC (igual patron que el panel de Clientes) -- cuando no
  // hay sn_onu guardado pero ya tenemos la MAC (caller-id de MikroTik), busca
  // el SN cruzando esa MAC contra la OLT real: VSOL por SSH (Nod_04/05/06) o
  // Huawei via onu_mac_wan (Nod_01/02/03). Pide confirmar antes de guardar.
  async function buscarSnPorMacSidebar(mac) {
    const macLimpia = String(mac || "").trim();
    if (!macLimpia || !nodoReal) return;
    const esOltSsh = esNodoOltSsh(nodoReal);
    const base = esOltSsh ? OLT_SSH_API : HUAWEI_OLT_SNMP_API;
    if (!base) return;
    setSnBuscando(true);
    setSnBuscarError("");
    setSnCandidato(null);
    try {
      const params = new URLSearchParams({ mac: macLimpia });
      if (esOltSsh) params.set("nodo", nodoReal);
      const res = await fetch(`${base}/resolve-sn?${params}`);
      const json = await res.json().catch(() => ({}));
      if (!json.ok) throw new Error(json.error || `Error HTTP ${res.status}`);
      setSnCandidato({ sn: json.sn, port: json.port, onuId: json.onuId, olt: json.olt, mac: macLimpia });
    } catch (e) {
      setSnBuscarError(String(e?.message || "No se pudo resolver el SN por MAC."));
    } finally {
      setSnBuscando(false);
    }
  }

  async function confirmarSnPorMacSidebar() {
    if (!snCandidato?.sn || !clienteIdReal) return;
    try {
      // Historial del SN anterior -- por si hace falta volver a buscarlo o
      // auditar por que cambio, antes de pisarlo.
      await supabase.from("sn_onu_historial").insert({
        cliente_id: clienteIdReal,
        sn_anterior: snOnu || null,
        sn_nuevo: snCandidato.sn,
        mac: snCandidato.mac || null,
        origen: "buscar_por_mac_sidebar",
      }).then(({ error }) => { if (error) console.warn("No se pudo guardar historial de SN:", error.message); });
      await supabase.from("clientes").update({ sn_onu: snCandidato.sn }).eq("id", clienteIdReal);
      setSnOnu(snCandidato.sn);
      setSnCandidato(null);
      setSnPosibleIncorrecto(false);
      notify("✅ SN guardado correctamente");
    } catch (e) {
      setSnBuscarError(String(e?.message || "No se pudo guardar el SN."));
    }
  }

  function senalColor(dbm) {
    const v = parseFloat(dbm);
    if (isNaN(v)) return "#94a3b8";
    if (v >= -24) return "#16a34a";
    if (v >= -27) return "#f59e0b";
    return "#dc2626";
  }

  function senalLabel(dbm) {
    const v = parseFloat(dbm);
    if (isNaN(v)) return "Sin datos";
    if (v >= -24) return "Excelente";
    if (v >= -27) return "Regular";
    return "Baja";
  }

  // ── Consultar elegibilidad prórroga ──────────────────────────────────────
  async function consultarProrroga() {
    if (!cliente) return;
    setProrrando(true);
    try {
      const factPendiente = facturas.find(f => !ESTADOS_IGNORAR.includes(f.estado));
      if (!factPendiente) { notify("No hay facturas pendientes para dar prórroga", false); setProrrando(false); return; }
      const venc  = new Date(factPendiente.vencimiento + "T00:00:00");
      const corte = new Date(venc); corte.setDate(corte.getDate() + 10);
      const max   = new Date(corte); max.setDate(max.getDate() + 10);
      const suspendido = ["SUSPENDIDO","CORTADO"].includes((detalle?.estado || "").toUpperCase());
      const diasMax = suspendido ? 3 : 10;
      const fechaMaxStr = new Date(corte.getTime() + diasMax * 86400000).toLocaleDateString("es-PE", { day: "2-digit", month: "2-digit", year: "numeric" });
      // Extensión hasta fin del mes actual (o del mes de maxDate si ya pasó este mes)
      const hoy = new Date(); hoy.setHours(0,0,0,0);
      const baseExt = max > hoy ? max : hoy;
      const extDate = new Date(baseExt.getFullYear(), baseExt.getMonth() + 1, 0);
      const extStr  = extDate.toISOString().split("T")[0];
      setProrrInfo({ idfactura: factPendiente.idfactura || factPendiente.id, vencimiento: factPendiente.vencimiento, corte: corte.toISOString(), max: max.toISOString(), diasMax, suspendido, fechaMaxStr, extStr });
    } catch(e) { notify("Error: " + e.message, false); }
    setProrrando(false);
  }

  async function registrarProrroga() {
    if (!cliente || !prorrInfo || !prorrForm.fecha) return notify("Selecciona la fecha de prórroga", false);
    setProrrando(true);
    try {
      const fechaStr = prorrForm.fecha;
      const corte      = new Date(prorrInfo.corte);
      const selected   = new Date(fechaStr + "T00:00:00");
      const diffDias   = Math.round((selected - corte) / 86400000);
      const esExt      = diffDias > prorrInfo.diasMax;
      const extDias    = prorrInfo.extStr
        ? Math.round((new Date(prorrInfo.extStr + "T00:00:00") - corte) / 86400000)
        : prorrInfo.diasMax;
      if (diffDias < 1 || diffDias > extDias) {
        notify(`Fecha fuera del rango permitido (máx. hasta fin de mes)`, false);
        setProrrando(false); return;
      }
      const tkn = getToken(cliente.empresa, agente);
      const res = await mkwProxy(Number(cliente.nodo), "PromesaPago", {
        idcliente:   parseInt(cliente.mikrowisp_id, 10),
        idfactura:   parseInt(prorrInfo.idfactura, 10),
        fechalimite: fechaStr,
        descripcion: `Prórroga ${esExt ? "extendida" : "registrada"} por ${agente || "agente"} vía Chatwoot`,
      }, tkn, esDimCliente);
      const ok = (res?.estado || res?.result || res?.status || "").toLowerCase() !== "error";
      if (!ok) { notify("Mikrowisp rechazó la prórroga: " + (res?.message || res?.mensaje || ""), false); setProrrando(false); return; }
      notify(`✅ Prórroga registrada hasta ${fechaStr}`);
      if (contact?.phone_number) {
        const nombreRaw = cliente?.nombre || "";
        const nombre = nombreRaw.includes(",")
          ? nombreRaw.split(",")[1].trim().split(" ")[0]
          : nombreRaw.split(" ")[0];
        const nombreFmt = nombre ? nombre.charAt(0).toUpperCase() + nombre.slice(1).toLowerCase() : "cliente";
        const fechaFormato = new Date(fechaStr + "T00:00:00").toLocaleDateString("es-PE", { day:"2-digit", month:"2-digit", year:"numeric" });
        const texto = `*PRÓRROGA ACEPTADA* ✅\n\nHola ${nombreFmt}, tu prórroga fue aprobada.\nTu servicio se mantiene activo hasta el ${fechaFormato}. Gracias por tu confianza. 💙`;
        await fetch(PROXY_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            accion: "ChatwootMessage",
            payload: { phone: contact.phone_number, message: texto, account_id: acctId || "1", conv_id: convId || null },
          }),
        }).catch(() => {});
      }
      setProrrInfo(null);
      setProrrForm({ fecha: "", calMes: "" });
      setTab("info");
    } catch(e) { notify("Error: " + e.message, false); }
    setProrrando(false);
  }

  // ── Historial de órdenes y liquidaciones del cliente ─────────────────────
  async function cargarNotas(dni) {
    if (!dni) return;
    const { data } = await supabase.from("notas_clientes")
      .select("id,nota,autor,created_at")
      .eq("dni", String(dni).replace(/\D/g,""))
      .order("created_at", { ascending: false }).limit(20);
    setNotasCliente(data || []);
  }

  async function guardarNota(dni) {
    const dniLimpio = String(dni || "").replace(/\D/g,"");
    if (!notaNueva.trim() || !dniLimpio) return;
    setNotaGuardando(true);
    const { data, error } = await supabase.from("notas_clientes").insert([{
      dni:    dniLimpio,
      nota:   notaNueva.trim(),
      autor:  agente || "—",
    }]).select("id,nota,autor,created_at").single();
    if (!error && data) { setNotasCliente(prev => [data, ...prev]); setNotaNueva(""); }
    setNotaGuardando(false);
  }

  async function eliminarNota(id) {
    await supabase.from("notas_clientes").delete().eq("id", id);
    setNotasCliente(prev => prev.filter(n => n.id !== id));
  }

  // dni puede venir vacio (prospecto aun sin DNI resuelto) -- en ese caso se
  // busca por conv_id en su lugar, para que un contacto no registrado
  // tambien pueda tener tareas ligadas a su conversacion.
  async function cargarTareas(dni, convIdFallback) {
    const dniLimpio = String(dni || "").replace(/\D/g,"");
    let query = supabase.from("tareas_clientes")
      .select("id,descripcion,asignado_a,asignado_por,estado,prioridad,created_at,completado_en");
    if (dniLimpio) query = query.eq("dni", dniLimpio);
    else if (convIdFallback) query = query.eq("conv_id", String(convIdFallback));
    else { setTareasCliente([]); return; }
    const { data } = await query.order("created_at", { ascending: false }).limit(20);
    const ordenado = (data || []).slice().sort((a, b) => {
      if ((a.prioridad === "alta") !== (b.prioridad === "alta")) return a.prioridad === "alta" ? -1 : 1;
      return new Date(b.created_at) - new Date(a.created_at);
    });
    setTareasCliente(ordenado);
  }

  async function guardarTarea(dni, clienteNombre) {
    const dniLimpio = String(dni || "").replace(/\D/g,"");
    if (!tareaNueva.trim() || (!dniLimpio && !convId) || !tareaAsignadoA) return;
    setTareaGuardando(true);
    const { data, error } = await supabase.from("tareas_clientes").insert([{
      dni: dniLimpio || null,
      cliente_nombre: clienteNombre || null,
      conv_id: convId || null,
      account_id: acctId || null,
      descripcion: tareaNueva.trim(),
      asignado_a: tareaAsignadoA,
      asignado_por: agente || "—",
      prioridad: tareaPrioridad,
    }]).select("id,descripcion,asignado_a,asignado_por,estado,prioridad,created_at,completado_en").single();
    if (!error && data) {
      setTareasCliente(prev => [data, ...prev].sort((a, b) => {
        if ((a.prioridad === "alta") !== (b.prioridad === "alta")) return a.prioridad === "alta" ? -1 : 1;
        return new Date(b.created_at) - new Date(a.created_at);
      }));
      setTareaNueva(""); setTareaAsignadoA(""); setTareaPrioridad("normal");
    } else if (error) {
      notify("No se pudo guardar la tarea: " + (error.message || "error desconocido"), false);
    }
    setTareaGuardando(false);
  }

  async function marcarTareaHecha(id) {
    const ahora = new Date().toISOString();
    await supabase.from("tareas_clientes").update({ estado: "hecha", completado_en: ahora }).eq("id", id);
    setTareasCliente(prev => prev.map(t => t.id === id ? { ...t, estado: "hecha", completado_en: ahora } : t));
  }

  async function cargarHistorialOrdenes(cedula) {
    if (!cedula) return;
    setHistorialLoad(true);
    const [ordRes, liqRes] = await Promise.all([
      supabase.from("ordenes")
        .select("id,codigo,tipo_actuacion,estado,fecha_actuacion,tecnico,autor_orden,descripcion,fecha_creacion")
        .eq("dni", cedula).order("fecha_creacion", { ascending: false }).limit(8),
      supabase.from("liquidaciones")
        .select("id,codigo,tipo_actuacion,fecha_liquidacion,tecnico_liquida,resultado_final,monto_cobrado,cobro_realizado,observacion_final,sn_onu,caja_nap,codigo_etiqueta,dni,nombre,direccion,celular,email,velocidad,precio_plan,nodo")
        .eq("dni", cedula).order("fecha_liquidacion", { ascending: false }).limit(8),
    ]);
    if (ordRes.data) setOrdenesCliente(ordRes.data);
    if (liqRes.data) {
      const liqIds = liqRes.data.map((l) => l.id).filter(Boolean);
      const [eqRes, fotoRes] = await Promise.all([
        liqIds.length
          ? supabase.from("liquidacion_equipos").select("liquidacion_id,tipo,marca,modelo,serial,codigo,accion").in("liquidacion_id", liqIds)
          : Promise.resolve({ data: [] }),
        liqIds.length
          ? supabase.from("liquidacion_fotos").select("liquidacion_id,foto_url").in("liquidacion_id", liqIds)
          : Promise.resolve({ data: [] }),
      ]);
      const equiposPorLiq = new Map();
      for (const eq of (eqRes.data || [])) {
        const arr = equiposPorLiq.get(eq.liquidacion_id) || [];
        arr.push(eq);
        equiposPorLiq.set(eq.liquidacion_id, arr);
      }
      const fotosPorLiq = new Map();
      for (const f of (fotoRes.data || [])) {
        const arr = fotosPorLiq.get(f.liquidacion_id) || [];
        if (f.foto_url) arr.push(f.foto_url);
        fotosPorLiq.set(f.liquidacion_id, arr);
      }
      setLiquidacionesCliente(liqRes.data.map((l) => ({ ...l, equipos: equiposPorLiq.get(l.id) || [], fotos: fotosPorLiq.get(l.id) || [] })));
    }
    setHistorialLoad(false);
  }

  const generarYSubirContrato = async (l) => {
    setContratoLiqId(l.id ?? null);
    setContratoPdfUrl("");
    setContratoGenerando(true);
    setContratoMsg("");
    try {
      const empresa = cliente?.empresa === "dimfiber" ? "DIM" : empresaPorNodo(l.nodo);
      const { blob, filename } = generarContratoPdf({
        empresa,
        nombre: l.nombre,
        dni: l.dni,
        direccion: l.direccion,
        email: l.email,
        celular: l.celular,
        velocidad: l.velocidad,
        precioPlan: l.precio_plan,
        codigo: l.codigo,
      });
      const url = await subirContratoPdf(blob, filename);
      setContratoPdfUrl(url);
      setContratoMsg("✓ Contrato generado.");
    } catch (e) {
      setContratoMsg("Error generando el contrato: " + (e?.message || ""));
    } finally {
      setContratoGenerando(false);
    }
  };

  const enviarContratoPorWhatsappHandler = async (l) => {
    if (!contratoPdfUrl) return;
    setContratoEnviando(true);
    setContratoMsg("");
    try {
      const empresa = cliente?.empresa === "dimfiber" ? "DIM" : empresaPorNodo(l.nodo);
      const res = await enviarContratoWhatsapp({
        empresa,
        celular: l.celular,
        urlPdf: contratoPdfUrl,
        filename: `Contrato-${l.dni || ""}.pdf`,
        caption: "📄 Contrato de servicio — " + empresaInfoContrato(empresa).nombreCorto,
      });
      setContratoMsg(res.ok ? "✓ Contrato enviado por WhatsApp." : "No se pudo enviar: " + (res.msg || ""));
    } catch (e) {
      setContratoMsg("Error enviando el contrato: " + (e?.message || ""));
    } finally {
      setContratoEnviando(false);
    }
  };

  // ── Cargar técnicos y usuarios activos desde Supabase ────────────────────
  useEffect(() => {
    supabase.from("usuarios").select("nombre,rol,empresa").eq("activo",true).order("nombre")
      .then(({ data }) => {
        if (data?.length) {
          setTecnicosLista(data.filter(u => u.rol === "Tecnico"));
          setAutorLista(data.filter(u => u.rol === "Gestora" || u.rol === "Administrador"));
        }
      });
  }, []);

  // ── Pre-llenar coordenadas del servicio cuando cambia el cliente ─────────
  // Prioridad: 1) MikroWisp (dato mas "oficial"), 2) tabla interna clientes
  // (por DNI) -- asi no queda vacio si MikroWisp nunca tuvo esa coordenada
  // pero si se capturo en una liquidacion anterior.
  useEffect(() => {
    const coordsMkw = detalle?._servicio?.coordenadas;
    if (coordsMkw) {
      setOrdenForm(p => ({ ...p, coordenadas: coordsMkw }));
      return;
    }
    const dni = cliente?.cedula;
    if (!dni) return;
    let cancelado = false;
    supabase.from("clientes").select("ubicacion").eq("dni", dni).limit(1).maybeSingle()
      .then(({ data }) => {
        if (cancelado) return;
        const coordsLocal = data?.ubicacion;
        if (coordsLocal) setOrdenForm(p => ({ ...p, coordenadas: p.coordenadas || coordsLocal }));
      });
    return () => { cancelado = true; };
  }, [detalle?._servicio?.coordenadas, cliente?.cedula]);

  // ── Guardar en MikroWisp la coordenada cuando ahi esta vacia ─────────────
  // MikroWisp no acepta coordenadas al crear el servicio (NewService) -- solo
  // se puede escribir con EditService, igual que hace editarServicio() para
  // cambiar el plan/PPPoE. Se reusa el mismo endpoint, pasando el id_perfil
  // actual sin cambios para no tocar el plan del cliente.
  async function guardarCoordEnMikrowisp() {
    const svc = detalle?._servicio;
    const coord = (ordenForm.coordenadas || "").trim();
    if (!svc?.id || !coord) return;
    setGuardandoCoordMkw(true);
    try {
      const tkn = getToken(cliente.empresa, agente);
      const payload = {
        id_servicio: svc.id,
        id_router:   Number(svc.nodo),
        id_perfil:   Number(svc.idperfil || svc.id_perfil),
        coordenadas: coord,
      };
      const res = await mkwProxy(Number(cliente.nodo), "EditService", payload, tkn, esDimCliente);
      const ok = (res?.estado || res?.code || "").toString().toLowerCase() === "exito"
               || (res?.estado || res?.code || "").toString() === "200";
      if (!ok) { notify("Error al guardar en MikroWisp: " + (res?.mensaje || res?.message || JSON.stringify(res)), false); }
      else { notify("✅ Coordenada guardada en MikroWisp"); await buscarCliente(contact?.phone_number || ""); }
    } catch (e) { notify("Error: " + e.message, false); }
    setGuardandoCoordMkw(false);
  }

  // ── Auto-consultar señal y diagnóstico cuando todo el cliente esté cargado
  useEffect(() => {
    if (!autoLoad || !cliente) return;
    void consultarDiagnostico();
    if (snOnu) void consultarSenal();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoLoad]);

  // ── WhatsApp al cliente al crear orden ───────────────────────────────────
  async function sendWhatsAppOrden(ordenData = {}) {
    try {
      const numero = String(ordenData.celular || "").trim();
      if (!numero) return;
      const empresa = String(ordenData.empresa || "Americanet").trim();
      let waCfg = {};
      try {
        const { data } = await supabase.from("whatsapp_config").select("*").eq("empresa", empresa).maybeSingle();
        if (data) waCfg = data;
        else {
          const raw = localStorage.getItem("whatsapp_config_local");
          if (raw) waCfg = JSON.parse(raw)?.[empresa] || {};
        }
      } catch {
        const raw = localStorage.getItem("whatsapp_config_local");
        try { if (raw) waCfg = JSON.parse(raw)?.[empresa] || {}; } catch { return; }
      }
      if (!waCfg.habilitado || !waCfg.base_url || !waCfg.api_key || !waCfg.instance_name) return;

      const tipoOrden = String(ordenData.tipo_actuacion || "").toUpperCase();
      let tpl = waCfg.template_instalacion || "";
      if (tipoOrden.includes("INCIDEN")) tpl = waCfg.template_incidencia || "";
      else if (tipoOrden.includes("RECUP") || tipoOrden.includes("RECOJ")) tpl = waCfg.template_recuperacion || "";
      if (!tpl.trim()) return;

      const message = tpl
        .replace(/{nombre}/g, ordenData.nombre || "")
        .replace(/{codigo}/g, ordenData.codigo || "")
        .replace(/{empresa}/g, empresa)
        .replace(/{tecnico}/g, ordenData.tecnico || "")
        .replace(/{fecha}/g, ordenData.fecha_actuacion || "")
        .replace(/{direccion}/g, ordenData.direccion || "")
        .replace(/{resultado}/g, "");

      let phone = numero.replace(/[\s\-\(\)]/g, "");
      if (phone.startsWith("+")) phone = phone.slice(1);
      if (/^9\d{8}$/.test(phone)) phone = "51" + phone;

      const url = `${waCfg.base_url.replace(/\/$/, "")}/message/sendText/${waCfg.instance_name}`;
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 8000);
      try {
        await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json", apikey: waCfg.api_key },
          body: JSON.stringify({ number: phone, text: message }),
          signal: ctrl.signal,
        });
      } finally { clearTimeout(t); }
    } catch { /* silencioso */ }
  }

  // ── WhatsApp al cliente tras crear orden ─────────────────────────────────
  async function sendWhatsAppOrden(payload) {
    const phone = contact?.phone_number;
    if (!phone) return;
    const nombre = String(payload.nombre || "").split(",")[0].split(" ")[0];
    const nombreFmt = nombre ? nombre.charAt(0).toUpperCase() + nombre.slice(1).toLowerCase() : "cliente";
    const fecha = payload.fecha_actuacion ? new Date(payload.fecha_actuacion + "T00:00:00").toLocaleDateString("es-PE",{day:"2-digit",month:"2-digit",year:"numeric"}) : "";
    const esInstalacion = /instal/i.test(payload.tipo_actuacion || "");
    // Instalacion con internet: link para que el cliente elija su WiFi (13-nov).
    let lineaWifi = "";
    if (esInstalacionConWifi(payload.tipo_actuacion) && payload.codigo) {
      try {
        const { data: w } = await supabase.from("ordenes").select("wifi_token").eq("codigo", String(payload.codigo)).order("id", { ascending: false }).limit(1).maybeSingle();
        if (w?.wifi_token) {
          const { data: cfgW } = await supabase.from("whatsapp_config").select("wifi_link_base").eq("empresa", String(payload.empresa || "")).maybeSingle();
          lineaWifi = `\n\n📶 Elige el nombre y la clave de tu WiFi aquí: ${linkWifi(cfgW, w.wifi_token)}`;
        }
      } catch { /* sin link */ }
    }
    const texto = esInstalacion
      ? `📋 *NUEVA ORDEN DE SERVICIO*\n\nHola ${nombreFmt}, se ha generado una orden para la instalación de tu servicio.\n\n*Código:* ${payload.codigo}\n*Tipo:* ${payload.tipo_actuacion}\n*Técnico:* ${payload.tecnico}\n*Fecha:* ${fecha}${lineaWifi}\n\nGracias por confiar en nosotros. 💙`
      : `🔧 *ORDEN DE INCIDENCIA*\n\nHola ${nombreFmt}, hemos registrado una orden de atención para tu servicio.\n\n*Código:* ${payload.codigo}\n*Tipo:* ${payload.tipo_actuacion}\n*Técnico:* ${payload.tecnico}\n*Fecha:* ${fecha}\n\nNos comunicaremos contigo a la brevedad. 💙`;
    await fetch(PROXY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accion: "ChatwootMessage", payload: { phone, message: texto, account_id: acctId || "1", conv_id: convId || null } }),
    }).catch(() => {});
  }

  // ── Mensajes automáticos del sistema, editables desde el panel Promociones ──
  const MENSAJES_SISTEMA_FALLBACK = {
    sin_cobertura: `{saludo} 👋\n\nGracias por tu interés en nuestro servicio. Revisamos tu ubicación y por el momento no contamos con cobertura en tu zona 😔\n\nLa buena noticia es que estamos en pleno proceso de expansión, y guardamos tu ubicación y número para avisarte apenas lleguemos a tu sector. Además, serás de los primeros en recibir promociones especiales de lanzamiento 🎉\n\n¡Gracias por tu paciencia, pronto estaremos más cerca!`,
    cobertura_disponible: `{saludo} 🎉\n\n¡Buenas noticias! Ya tenemos cobertura disponible en tu zona 🚀\n\nComo nos dejaste tus datos, quisimos avisarte antes que nadie. Además tenemos una promoción especial de bienvenida para ti.\n\n¿Te gustaría que te contactemos para coordinar la instalación? 📶`,
  };

  async function obtenerMensajeSistema(clave, nombre) {
    const primerNombre = String(nombre || "").trim().split(" ")[0];
    const saludo = primerNombre ? `¡Hola ${primerNombre}!` : "¡Hola!";
    let plantilla = MENSAJES_SISTEMA_FALLBACK[clave] || "";
    try {
      const { data } = await supabase.from("mensajes_sistema").select("mensaje").eq("clave", clave).maybeSingle();
      if (data?.mensaje) plantilla = data.mensaje;
    } catch { /* usa el fallback */ }
    return plantilla.replace(/\{saludo\}/g, saludo);
  }

  // ── Mensaje + registro de lead cuando la ubicación cae fuera de cobertura ──
  async function enviarMensajeSinCobertura(coordStr) {
    const phone = contact?.phone_number;
    if (!phone) throw new Error("No hay número de contacto en esta conversación");

    const mensaje = await obtenerMensajeSistema("sin_cobertura", contact?.name);

    await fetch(PROXY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accion: "ChatwootMessage", payload: { phone, message: mensaje, account_id: acctId || "1", conv_id: convId || null } }),
    });

    const { error } = await supabase.from("leads_sin_cobertura").insert([{
      telefono: phone.replace(/[^\d]/g, ""),
      nombre: contact?.name?.trim() || null,
      coordenadas: coordStr || null,
      conversation_id: convId || null,
      account_id: acctId || null,
      mensaje_enviado: true,
    }]);
    if (error) throw error;
  }

  // ── Leads sin cobertura pendientes: cargar + notificar desde el sidebar ──
  async function cargarLeadsPendientesSidebar() {
    try {
      const { data } = await supabase
        .from("leads_sin_cobertura")
        .select("id,telefono,nombre,coordenadas,account_id")
        .eq("notificado", false)
        .limit(300);
      setLeadsPendientesSidebar(Array.isArray(data) ? data : []);
    } catch { /* silencioso */ }
  }

  async function cargarCajasNapSidebar() {
    try {
      // nap_cajas ya supera las 1000 filas (~1564) -- Supabase corta ahi sin
      // importar el .limit(2000) pedido, sin ningun error visible (dejaba
      // ~36% de las cajas fuera del mapa). Se pagina de verdad con .range().
      const all = [];
      for (let page = 0; page < 10; page += 1) {
        const from = page * 1000;
        const { data, error } = await supabase
          .from("nap_cajas")
          .select("id,codigo,sector,nodo,lat,lng,capacidad,puertos_ocupados")
          .not("lat", "is", null)
          .not("lng", "is", null)
          .order("id", { ascending: false })
          .range(from, from + 999);
        if (error) break;
        const chunk = data || [];
        all.push(...chunk);
        if (chunk.length < 1000) break;
      }
      setCajasNapSidebar(all);
    } catch { /* silencioso */ }
  }

  async function notificarLeadSidebar(lead) {
    const mensaje = await obtenerMensajeSistema("cobertura_disponible", lead.nombre);
    const res = await fetch(PROXY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accion: "ChatwootMessage", payload: { phone: lead.telefono, message: mensaje, account_id: lead.account_id || acctId || "1" } }),
    });
    if (!res.ok) throw new Error("No se pudo enviar el mensaje");
    const { error } = await supabase.from("leads_sin_cobertura").update({ notificado: true, notificado_en: new Date().toISOString() }).eq("id", lead.id);
    if (error) throw error;
    setLeadsPendientesSidebar(prev => prev.filter(l => l.id !== lead.id));
  }

  // ── Promociones activas: cargar + enviar al cliente actual ──────────────
  async function cargarPromocionesActivas() {
    try {
      const { data } = await supabase
        .from("promociones")
        .select("id,titulo,mensaje,mensajes")
        .eq("activo", true)
        .order("orden", { ascending: true });
      setPromocionesActivas((Array.isArray(data) ? data : []).map(p => ({
        ...p,
        mensajes: Array.isArray(p.mensajes) && p.mensajes.length ? p.mensajes : (p.mensaje ? [p.mensaje] : []),
      })));
    } catch { /* silencioso */ }
  }

  function bloquesDePromo(promo) {
    return Array.isArray(promo.mensajes) && promo.mensajes.length ? promo.mensajes : [promo.mensaje].filter(Boolean);
  }

  async function enviarMensajeChatwootDirecto(phone, texto) {
    // conv_id: misma razon que en la confirmacion de pago -- sin esto, el
    // backend adivinaba la conversacion por telefono y podia mandar el
    // mensaje por una bandeja (inbox) distinta a la que el agente tiene
    // abierta, cuando el cliente tiene historial en mas de un inbox.
    const res = await fetch(PROXY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accion: "ChatwootMessage", payload: { phone, message: texto, account_id: acctId || "1", conv_id: convId || null } }),
    });
    const bodyTxt = await res.text().catch(() => "");
    if (!res.ok) throw new Error(`Webhook respondió ${res.status} — ${bodyTxt.slice(0, 200)}`);
  }

  async function enviarPromocionCliente(promo) {
    const phone = contact?.phone_number;
    if (!phone) throw new Error("No hay número de contacto en esta conversación");
    const bloques = bloquesDePromo(promo);
    if (!bloques.length) throw new Error("Esta promoción no tiene mensajes configurados");
    for (let i = 0; i < bloques.length; i++) {
      try {
        await enviarMensajeChatwootDirecto(phone, bloques[i]);
      } catch (e) {
        throw new Error(`Mensaje ${i + 1}/${bloques.length}: ${e.message}`);
      }
      if (i < bloques.length - 1) await new Promise(r => setTimeout(r, 2500));
    }
  }

  async function enviarBloquePromocion(promo, idx) {
    const phone = contact?.phone_number;
    if (!phone) throw new Error("No hay número de contacto en esta conversación");
    const bloques = bloquesDePromo(promo);
    const texto = bloques[idx];
    if (!texto) throw new Error("Mensaje no encontrado");
    await enviarMensajeChatwootDirecto(phone, texto);
  }

  // ── Mensajes rápidos: personales (solo el dueño los ve) o compartidos ────
  async function cargarMensajesRapidosSidebar() {
    try {
      const cols = "id,titulo,descripcion,mensaje,creado_por,compartido,orden";
      const [{ data: compartidos }, { data: propios }] = await Promise.all([
        supabase.from("mensajes_rapidos").select(cols).eq("compartido", true),
        agente ? supabase.from("mensajes_rapidos").select(cols).eq("creado_por", agente) : Promise.resolve({ data: [] }),
      ]);
      const porId = new Map();
      [...(compartidos || []), ...(propios || [])].forEach((m) => porId.set(m.id, m));
      setMensajesRapidosDisponibles(Array.from(porId.values()).sort((a, b) => (a.orden ?? 0) - (b.orden ?? 0) || a.titulo.localeCompare(b.titulo)));
    } catch { /* silencioso */ }
  }

  async function enviarMensajeRapidoCliente(msg) {
    const phone = contact?.phone_number;
    if (!phone) throw new Error("No hay número de contacto en esta conversación");
    await enviarMensajeChatwootDirecto(phone, msg.mensaje);
  }

  // ── Crear orden desde sidebar ─────────────────────────────────────────────
  // ── Automatizacion Mikrowisp Nod_04 (piloto) ────────────────────────────
  // Reutiliza la misma logica que el wizard manual "mw*" (mkwProxy/mkwDirect),
  // pero disparada automaticamente al crear la orden en vez de requerir que
  // alguien abra el wizard.
  async function cargarCatalogoMikrowispOrdenNod04() {
    setCargandoCatalogoOrden(true);
    try {
      const [pR, rR, plR] = await Promise.all([
        mkwProxy(5, "GetPerfiles", {}),
        mkwProxy(5, "GetRedesIpv4", {}),
        mkwProxy(5, "GetPlantillasFacturacion", {}),
      ]);
      const perfsRaw = pR?.datos || pR?.perfiles || (Array.isArray(pR) ? pR : []);
      // Solo perfiles activos con nombre 100% en MAYUSCULAS (excluye planes
      // viejos en formato mixto como "Plan 100 Mb."), ordenados de menor a
      // mayor velocidad.
      const perfs = perfsRaw
        .filter(p => p.estado === "ACTIVADO" && /^[^a-z]*$/.test(String(p.plan || "")))
        .sort((a, b) => (parseInt(String(a.velocidad||"0"),10)||0) - (parseInt(String(b.velocidad||"0"),10)||0));
      const redes = rR?.datos || (Array.isArray(rR) ? rR : []);
      const plantillas = plR?.plantillas || (Array.isArray(plR) ? plR : []);
      setMkwPerfilesOrden(perfs);
      setMkwRedesOrden(redes);
      setMkwPlantillasOrden(plantillas);
      if (plantillas.length) {
        setOrdenForm(p => ({ ...p, idPlantilla: p.idPlantilla || String(plantillas[0].id) }));
      }
    } catch (_) { /* si falla, el selector queda vacio y no bloquea la orden */ }
    setCargandoCatalogoOrden(false);
  }

  function ipEnRedCidr(ip, cidr) {
    const [base, bitsStr] = String(cidr || "").split("/");
    const bits = Number(bitsStr);
    if (!base || !Number.isFinite(bits)) return false;
    const toInt = (s) => String(s).split(".").reduce((acc, o) => (acc << 8) + (Number(o) || 0), 0) >>> 0;
    const mask = bits <= 0 ? 0 : (0xFFFFFFFF << (32 - bits)) >>> 0;
    try { return (toInt(ip) & mask) === (toInt(base) & mask); } catch { return false; }
  }

  // El backend de diagnostico a veces tarda o responde 500 de forma
  // intermitente (timeout puntual al conectar con el Mikrotik) -- un solo
  // reintento automatico evita que el tecnico tenga que darse cuenta y
  // volver a enfocar el campo a mano.
  async function fetchDiagnosticoServicioConReintento(nodo, pppuser, intentos = 2) {
    for (let i = 0; i < intentos; i++) {
      try {
        const res = await fetch(`${DIAGNO_BASE}/api/diagnostico-servicio`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ nodo, userPppoe: pppuser, dni: "", cliente: "", soloIp: true }),
        });
        if (!res.ok && i < intentos - 1) { await new Promise(r => setTimeout(r, 1200)); continue; }
        return await res.json().catch(() => ({}));
      } catch (e) {
        if (i === intentos - 1) throw e;
        await new Promise(r => setTimeout(r, 1200));
      }
    }
    return {};
  }

  async function buscarIpOrdenNod04(pppuserParam) {
    const pppuser = (pppuserParam || ordenForm.usuarioNodo).trim();
    if (!pppuser) return notify("Ingresa el usuario PPPoE primero", false);
    setBuscandoIpOrden(true);
    try {
      const json = await fetchDiagnosticoServicioConReintento(ordenForm.nodo || "Nod_04", pppuser);
      const ip = json?.mikrotik?.ip || "";
      if (!ip) { notify("No se encontró IP (el servidor puede estar lento — toca 'Reintentar' o vuelve a salir del campo Usuario)", false); setBuscandoIpOrden(false); return; }
      let idRed = "";
      for (const red of mkwRedesOrden) {
        // GetRedesIpv4 devuelve la red base y el prefijo en campos
        // separados ("red":"x.x.x.0", "cidr":"24") -- hay que combinarlos,
        // si no ipEnRedCidr nunca encuentra el "/" y descarta todas las
        // redes sin match.
        const base = red.red || red.network || "";
        let cidr = "";
        if (base.includes("/")) cidr = base;
        else if (base && red.cidr) cidr = `${base}/${red.cidr}`;
        else cidr = String(red.cidr || "");
        if (cidr && ipEnRedCidr(ip, cidr)) { idRed = String(red.id); break; }
      }
      setOrdenForm(p => ({ ...p, ipMikrotik: ip, idRedIpv4: idRed || p.idRedIpv4 }));
      notify(idRed ? `✅ IP encontrada: ${ip}` : `⚠ IP encontrada (${ip}) pero no coincide con ningún rango cargado — asigna el rango a mano`, !!idRed);
    } catch (e) {
      notify("Error al buscar IP: " + e.message, false);
    }
    setBuscandoIpOrden(false);
  }

  async function crearClienteMikrowispNod04(datos) {
    const dni = String(datos.dni || "").replace(/\D/g, "");
    if (!dni) return { ok: false, error: "Sin DNI" };
    const extraerId = (r) =>
      r?.datos?.[0]?.id || r?.data?.[0]?.id ||
      r?.idcliente || r?.id_cliente || r?.id ||
      r?.datos?.id || r?.data?.id;
    try {
      const check = await mkwDirect(true, "GetClientsDetails", { cedula: dni });
      let id = extraerId(check);
      if (!id) {
        const add = await mkwDirect(true, "NewUser", {
          nombre: String(datos.nombre || "").trim(),
          cedula: dni,
          correo: String(datos.email || "").trim(),
          telefono: "",
          movil: String(datos.celular || "").trim(),
          direccion_principal: String(datos.direccion || "").trim(),
          codigo: dni,
        });
        if (add?.estado === "error") throw new Error(add?.mensaje || "Error Mikrowisp");
        id = extraerId(add);
        if (!id) {
          const retry = await mkwDirect(true, "GetClientsDetails", { cedula: dni });
          id = extraerId(retry);
        }
        if (!id) throw new Error(add?.mensaje || add?.message || "Sin ID de respuesta");
        await mkwDirect(true, "UpdateUser", { idcliente: id, datos: { codigo: dni } });
      }
      // Sincronizar a la tabla local mikrowisp_clientes (igual que hace el
      // boton manual "Sincronizar con Mikrowisp") para que el sidebar ya
      // pueda encontrar a este cliente por telefono sin un paso aparte.
      try {
        const estadoExistente = check?.datos?.[0]?.estado || check?.data?.[0]?.estado || "";
        const movilRaw = String(datos.celular || "").trim();
        const movil = movilRaw.split(",").map(t => {
          const s = t.trim();
          return s && !s.startsWith("51") ? "51" + s : s;
        }).filter(Boolean).join(",");
        const routerIdCliente = MW_NODO_MAP[String(datos.nodo || "").trim()] ?? 5;
        const { data: filaAnteriorMkw } = await supabase.from("mikrowisp_clientes").select("*").eq("mikrowisp_id", id).eq("nodo", routerIdCliente).maybeSingle();
        await supabase.from("mikrowisp_clientes").delete().eq("mikrowisp_id", id).eq("nodo", routerIdCliente);
        const insMkw = await supabase.from("mikrowisp_clientes").insert({
          mikrowisp_id: id,
          cedula: dni,
          nombre: String(datos.nombre || "").trim(),
          telefonos: movil,
          estado: estadoExistente || "ACTIVO",
          nodo: routerIdCliente,
          updated_at: new Date().toISOString(),
          agregado_por: "Automatico (orden)",
        });
        if (insMkw.error && filaAnteriorMkw) await supabase.from("mikrowisp_clientes").insert(filaAnteriorMkw).catch(() => {});
      } catch (_) { /* no critico: solo afecta la busqueda por telefono en el sidebar */ }
      return { ok: true, id };
    } catch (e) {
      return { ok: false, error: e?.message || String(e) };
    }
  }

  async function crearOrden() {
    if (!ordenForm.tipoActuacion || !ordenForm.tecnico.trim() || !ordenForm.autorOrden.trim()) return notify("Selecciona tipo, autor y técnico", false);
    if (!cliente && (!ordenForm.nombre.trim() || !ordenForm.dni.trim())) return notify("Ingresa nombre y DNI del cliente nuevo", false);

    // Evitar solicitar de nuevo un recojo de equipo ya pendiente o ya completado para el mismo DNI
    if (ordenForm.tipoActuacion === "Recojo de equipo") {
      const dniLimpioRecojo = String(cliente ? (cliente.cedula || "") : (ordenForm.dni || "")).replace(/\D/g, "");
      if (dniLimpioRecojo) {
        try {
          const { data: pendienteExistente } = await supabase
            .from("ordenes")
            .select("codigo,fecha_actuacion")
            .eq("dni", dniLimpioRecojo)
            .eq("tipo_actuacion", "Recojo de equipo")
            .eq("estado", "Pendiente")
            .order("id", { ascending: false })
            .limit(1)
            .maybeSingle();
          if (pendienteExistente) {
            const seguir = window.confirm(`⚠ Este cliente ya tiene una orden de Recojo de equipo pendiente (${pendienteExistente.codigo}, ${pendienteExistente.fecha_actuacion || "-"}).\n\n¿Crear otra de todas formas?`);
            if (!seguir) return;
          } else {
            const { data: recojoCompletado } = await supabase
              .from("ordenes_recuperacion_ejecucion")
              .select("orden_codigo,fecha_ejecucion,resultado")
              .eq("dni", dniLimpioRecojo)
              .eq("resultado", "Completada")
              .order("fecha_ejecucion", { ascending: false })
              .limit(1)
              .maybeSingle();
            if (recojoCompletado) {
              const fechaTxt = recojoCompletado.fecha_ejecucion ? new Date(recojoCompletado.fecha_ejecucion).toLocaleDateString("es-PE") : "-";
              const seguir = window.confirm(`⚠ A este cliente ya se le recogió el equipo antes (orden ${recojoCompletado.orden_codigo}, ${fechaTxt}).\n\n¿Crear otra solicitud de todas formas?`);
              if (!seguir) return;
            }
          }
        } catch (_) {
          // Si falla la verificación, no bloquear la creación de la orden.
        }
      }
    }

    setCreandoOrden(true);
    let iptvInfoCreada = null; // fuera del try: visible en el catch para poder revertir si la orden no llega a crearse
    try {
      let codigo = "";
      const { data: codigoData } = await supabase.rpc("generar_codigo_orden");
      if (codigoData) {
        codigo = String(codigoData);
      } else {
        // Fallback: correlativo basado en el maximo existente del año, no un
        // numero pseudo-aleatorio (Date.now() se repite cada 10s y, como
        // "codigo" no tiene restriccion unica en la BD, un choque puede pisar
        // la liquidacion de otra orden con el mismo codigo).
        const year = new Date().getFullYear();
        const prefix = "ORD-", suffix = `-${year}`;
        const { data: ultimos } = await supabase
          .from("ordenes").select("codigo")
          .ilike("codigo", `${prefix}%${suffix}`)
          .order("id", { ascending: false }).limit(50);
        let max = 0;
        (ultimos || []).forEach((o) => {
          const code = String(o.codigo || "");
          if (code.startsWith(prefix) && code.endsWith(suffix)) {
            const n = parseInt(code.slice(prefix.length, code.length - suffix.length), 10);
            if (Number.isFinite(n) && n > max) max = n;
          }
        });
        codigo = `${prefix}${String(max + 1).padStart(4, "0")}${suffix}`;
      }

      const esInstalacion = ["Instalacion Internet","Instalacion Internet y Cable","Instalacion TV"].includes(ordenForm.tipoActuacion);
      const esTraslado = ordenForm.tipoActuacion === "Traslado";
      // Un Traslado usa datos nuevos (destino) igual que una instalación, pero no debe
      // generar usuario PPPoE automatico (eso solo aplica a instalaciones reales).
      const usaDatosDelFormulario = esInstalacion || esTraslado;
      const nodoFinal = usaDatosDelFormulario ? (ordenForm.nodo.trim() || (cliente ? String(cliente.nodo) : "")) : (cliente ? String(cliente.nodo) : ordenForm.nodo.trim());
      const direccionFinal = usaDatosDelFormulario ? (ordenForm.direccion.trim() || detalle?.direccion_principal || "") : (cliente ? (detalle?.direccion_principal || "") : ordenForm.direccion.trim());
      // En un Traslado, si el nodo/usuario/password/SN-ONU no cambian (solo cambia la
      // dirección), dejarlos en blanco debe conservar los datos actuales del cliente,
      // no vaciarlos. En una instalación real siempre se exige escribirlos de nuevo.
      const usuarioNodoFinal = esInstalacion ? ordenForm.usuarioNodo.trim() : esTraslado ? (ordenForm.usuarioNodo.trim() || (cliente ? (svc?.pppuser || "") : "")) : (cliente ? (svc?.pppuser || "") : ordenForm.usuarioNodo.trim());
      const passwordUsuarioFinal = esInstalacion ? ordenForm.passwordUsuario.trim() : esTraslado ? (ordenForm.passwordUsuario.trim() || (cliente ? (detalle?._servicio?.ppppass || "") : "")) : (cliente ? (detalle?._servicio?.ppppass || "") : ordenForm.passwordUsuario.trim());
      const snOnuFinal = esInstalacion ? ordenForm.snOnu.trim() : esTraslado ? (ordenForm.snOnu.trim() || (cliente ? (snOnu || "") : "")) : (cliente ? (snOnu || "") : ordenForm.snOnu.trim());
      const empresaOrden = usaDatosDelFormulario && ordenForm.nodo.trim()
        ? empresaPorNodo(ordenForm.nodo)
        : (cliente ? ((cliente.empresa === "dimfiber" || cliente.empresa === "nod06") ? "DIM" : "Americanet") : (ordenForm.nodo ? empresaPorNodo(ordenForm.nodo) : ordenForm.empresa));

      // Crear cuenta IPTV junto con la orden (si se marcó la opción)
      let iptvInfo = null;
      if (ordenIncluirIptv) {
        try {
          const dniOrden  = cliente ? (cliente.cedula || "") : ordenForm.dni.trim();
          const nodoOrden = nodoFinal;
          const nombreOrden = cliente ? (cliente.nombre || "") : ordenForm.nombre.trim();
          const pantallasOrden = Number(ordenIptvPantallas) > 0 ? Number(ordenIptvPantallas) : 1;
          iptvInfo = await generarCuentaIptv(dniOrden, nodoOrden, pantallasOrden, nombreOrden, null, false, ordenIptvPlan);
          iptvInfoCreada = iptvInfo;
          setIptvData({ iptv_usuario: iptvInfo.iptv_usuario, iptv_password: iptvInfo.iptv_password, iptv_user_id: iptvInfo.iptv_user_id, xtream_user_id: iptvInfo.xtream_user_id, max_connections: pantallasOrden, created_at: new Date().toISOString(), creado_por: agente });
        } catch (e) {
          notify("No se pudo crear la cuenta IPTV: " + e.message, false);
        }
      }

      // Generar el codigo de abonado ya en la creacion de la orden -- antes
      // solo se generaba al liquidar, y el tecnico no lo tenia disponible
      // mientras hacia la instalacion (ej. para anotarlo en el precinto del
      // cable). El codigo es por SERVICIO, no por persona -- un cliente con
      // dos direcciones/conexiones (segundo servicio) debe tener dos
      // codigos distintos, por eso NO se busca "algun codigo existente para
      // este DNI" (eso le pondria el codigo del primer servicio, hasta con
      // el prefijo de nodo equivocado, al segundo). Se reusa un codigo
      // existente solo si el tecnico eligio explicitamente "Usar: servicio
      // existente" en el selector de servicios duplicados
      // (ordenForm.codigoAbonadoExistente) -- ahi esta diciendo que es el
      // mismo servicio, no uno nuevo.
      let codigoAbonadoOrden = String(ordenForm.codigoAbonadoExistente || "").trim();
      const dniParaAbonado = cliente ? (cliente.cedula || "") : ordenForm.dni.trim();
      if (!codigoAbonadoOrden && ["Instalacion Internet", "Instalacion Internet y Cable"].includes(ordenForm.tipoActuacion) && nodoFinal && dniParaAbonado) {
        try {
          const { data: codData } = await supabase.rpc("generar_codigo_abonado", { p_nodo: nodoFinal });
          codigoAbonadoOrden = codData || "";
        } catch (_) {
          // No critico: la orden se crea igual sin codigo.
        }
      }

      const payload = {
        empresa:        empresaOrden,
        codigo,
        generar_usuario: esInstalacion ? "SI" : "NO",
        orden_tipo:     ordenForm.ordenTipo || "ORDEN DE SERVICIO",
        tipo_actuacion: ordenForm.tipoActuacion,
        fecha_actuacion: ordenForm.fechaActuacion,
        hora:           ordenForm.hora || null,
        estado:         "Pendiente",
        prioridad:      ordenForm.prioridad || "Normal",
        dni:            cliente ? (cliente.cedula || "") : ordenForm.dni.trim(),
        nombre:         cliente ? (cliente.nombre || "") : ordenForm.nombre.trim(),
        direccion:      direccionFinal,
        celular:        cliente ? (detalle?.movil || (contact?.phone_number||"").replace(/[^\d]/g,"") || "") : ((contact?.phone_number||"").replace(/[^\d]/g,"") || ordenForm.celular.trim()),
        email:          cliente ? (detalle?.correo || "") : ordenForm.email.trim(),
        contacto:       ordenForm.contacto || "",
        velocidad:      ordenForm.velocidad || "",
        precio_plan:    ordenForm.precioPlan ? Number(ordenForm.precioPlan) : null,
        nodo:           nodoFinal,
        vlan:           ordenForm.vlan ? Number(ordenForm.vlan) : (VLAN_POR_NODO[ordenForm.nodo] ? Number(VLAN_POR_NODO[ordenForm.nodo]) : null),
        usuario_nodo:   usuarioNodoFinal,
        password_usuario: passwordUsuarioFinal,
        sn_onu:         snOnuFinal,
        codigo_abonado: codigoAbonadoOrden || null,
        caja_nap:       ordenForm.cajaNap || "",
        puerto_nap:     ordenForm.puertoNap || null,
        ubicacion:      ordenForm.coordenadas || "",
        ubicacion_referencial: !!ordenForm.ubicacionReferencial,
        descripcion:    [
          ordenForm.descripcion || "",
          iptvInfo ? `📺 Cuenta IPTV MaxPlayer — Usuario: ${iptvInfo.iptv_usuario} / Contraseña: ${iptvInfo.iptv_password}` : "",
        ].filter(Boolean).join("\n"),
        solicitar_pago: ordenForm.solicitarPago || "SI",
        monto_cobrar:   ordenForm.solicitarPago === "SI" ? (parseFloat(ordenForm.montoCobrar) || 0) : 0,
        autor_orden:    ordenForm.autorOrden || agente,
        tecnico:        ordenForm.tecnico,
        fecha_creacion: new Date().toISOString(),
      };

      let res = await supabase.from("ordenes").insert([payload]).select("id,codigo").single();
      if (res.error?.code === "23505") {
        const { data: newCod } = await supabase.rpc("generar_codigo_orden");
        if (newCod) { payload.codigo = String(newCod); res = await supabase.from("ordenes").insert([payload]).select("id,codigo").single(); }
      }
      if (res.error) throw res.error;
      iptvInfoCreada = null; // la orden se creo bien, ya no hay nada que revertir

      const codigoFinal = res.data?.codigo || codigo;
      setOrdenCreada({ id: res.data?.id, codigo: codigoFinal });
      setOrdenIncluirIptv(false);
      setOrdenIptvPantallas("1");
      setOrdenForm(p => ({ ...p, ubicacionReferencial: false, codigoAbonadoExistente: "" }));
      notify(`✅ Orden ${codigoFinal} creada`);

      // Automatizacion Mikrowisp Nod_04/05/06: crear el cliente en
      // Mikrowisp en segundo plano, sin bloquear la creacion de la orden.
      // Si falla, la orden queda creada igual y se puede reintentar a mano
      // con el wizard "🚀 Mikrowisp".
      if (NODOS_MKW_AUTO.includes(nodoFinal) && ordenForm.tipoActuacion === "Instalacion Internet" && res.data?.id) {
        const ordenId = res.data.id;
        const idPerfilNum = ordenForm.idPerfil ? Number(ordenForm.idPerfil) : null;
        const idRedNum = ordenForm.idRedIpv4 ? Number(ordenForm.idRedIpv4) : null;
        const idPlantillaNum = ordenForm.idPlantilla ? Number(ordenForm.idPlantilla) : null;
        const ipSugerida = ordenForm.ipMikrotik || null;
        crearClienteMikrowispNod04({ dni: payload.dni, nombre: payload.nombre, email: payload.email, celular: payload.celular, direccion: payload.direccion, nodo: nodoFinal })
          .then((r) => {
            const update = {
              mikrowisp_cliente_creado: !!r.ok,
              mikrowisp_id_perfil: idPerfilNum,
              mikrowisp_id_red_ipv4: idRedNum,
              mikrowisp_id_plantilla: idPlantillaNum,
              mikrowisp_ip_sugerida: ipSugerida,
            };
            if (r.ok) update.mikrowisp_id_cliente = r.id;
            return supabase.from("ordenes").update(update).eq("id", ordenId);
          })
          .catch(() => {});
      }

      // WhatsApp al cliente. Ordenes de nodos DIM: NO se manda aqui -- en ~2
      // min pasan solas al sistema DIM con OTRO numero (numeracion de DIM) y
      // el traspaso (diagno) le manda al cliente este mismo mensaje con el
      // numero de DIM. Mandarlo aqui le daria un codigo que no existe en DIM.
      if (empresaOrden !== "DIM") void sendWhatsAppOrden({ ...payload, codigo: codigoFinal });

      // Notificación push al técnico asignado
      if (ordenForm.tecnico) {
        void supabase.functions.invoke("send-push-notification", {
          body: {
            tecnico_nombre: ordenForm.tecnico,
            title: "Nueva orden asignada",
            body: `${codigoFinal} — ${payload.nombre || "Cliente"}`,
            data: {
              tipo: "nueva_orden",
              orden_codigo: String(codigoFinal),
              orden_id: String(res.data?.id || ""),
            },
          },
        });
      }

      if (convId) {
        const texto = `📋 *ORDEN CREADA*\n\nCódigo: *${codigoFinal}*${empresaOrden === "DIM" ? " (provisional: en ~2 min pasa al sistema DIM con número de DIM y al cliente le llega ese número)" : ""}\nTipo: ${ordenForm.tipoActuacion}\nTécnico: ${ordenForm.tecnico}${payload.descripcion ? `\nDetalle: ${payload.descripcion}` : ""}`;
        await fetch(`${CW_BASE}/api/v1/accounts/${acctId}/conversations/${convId}/messages`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "api_access_token": CW_TOKEN },
          body: JSON.stringify({ content: texto, message_type: "outgoing", private: true }),
        }).catch(() => {});
      }
    } catch(e) {
      notify("Error al crear orden: " + e.message, false);
      // Si la orden no llego a crearse pero la cuenta IPTV ya se habia
      // creado, queda huerfana (facturable en el proveedor, sin ninguna
      // orden/cliente que la referencie) -- se revierte.
      if (iptvInfoCreada) {
        await fetch("https://api.maxplayer.tv/v3/api/public/users/" + iptvInfoCreada.iptv_user_id, { method: "DELETE", headers: { "Api-Token": MP_TOKEN } }).catch(() => {});
        await eliminarLineaXtreamPropia(iptvInfoCreada.xtream_user_id);
        await supabase.from("iptv_clientes").delete().eq("iptv_user_id", iptvInfoCreada.iptv_user_id).catch(() => {});
      }
    }
    setCreandoOrden(false);
  }

  // ── Búsqueda DNI RENIEC para orden nueva ─────────────────────────────────
  function _aplicarClienteAOrdenForm(c) {
    // Cliente que YA existe en el sistema pero sin caja_nap guardada -- se
    // avisa distinto de un cliente nuevo (ver banner mas abajo), porque la
    // sugerencia por cercania que puede llenar el campo despues no es un
    // dato recuperado real, solo una suposicion por GPS.
    setClienteExistenteSinCajaSB(!c.caja_nap);
    // Si el cliente SI trae caja_nap real, marcar el flag que ya usa el
    // efecto de auto-asignar-la-mas-cercana para no pisarla (igual criterio
    // que _aplicarClienteInternoAOrden en App.jsx) -- antes este flujo del
    // sidebar no lo marcaba, puramente por suerte no causaba problema porque
    // el efecto igual revisa "si ya hay cajaNap, no tocar", pero sin el flag
    // no hay forma de distinguir despues "este valor es un dato real del
    // cliente" de "esto lo elegi tocando el mapa", que es lo que necesita el
    // aviso de confirmacion al cambiarla.
    if (c.caja_nap) cajaNapDesdClienteRefSB.current = true;
    setOrdenForm(p=>({ ...p,
      nombre:    c.nombre    || p.nombre,
      direccion: c.direccion || p.direccion,
      celular:   c.celular   || p.celular,
      email:     c.email     || p.email,
      nodo:      c.nodo      || p.nodo,
      usuarioNodo: c.usuario_nodo || p.usuarioNodo,
      cajaNap:   c.caja_nap  || p.cajaNap,
      snOnu:     c.sn_onu    || p.snOnu,
      empresa:   c.nodo ? empresaPorNodo(c.nodo) : p.empresa,
      // El tecnico esta diciendo "es el mismo servicio", no uno nuevo -- se
      // reusa su codigo de abonado en vez de generar uno nuevo al crear la
      // orden (ver crearOrden).
      // Asignacion explicita (no "|| p.codigoAbonadoExistente"): si este
      // servicio no tiene codigo, no debe quedar pegado el de una
      // seleccion anterior.
      codigoAbonadoExistente: c.codigo_abonado || "",
    }));
    notify("✅ Cliente encontrado en base de datos");
  }

  // Cambiar la caja NAP cuando ya habia una real guardada del cliente (no
  // una sugerida por cercania) es mas delicado que elegirla por primera vez
  // -- antes un toque de mas en el mapa o la lista la reemplazaba al
  // instante, sin aviso, pisando el dato real. cajaNapDesdClienteRefSB
  // distingue "esto vino de la ficha del cliente" de "esto lo sugirio el
  // sistema por cercania" (que si puede cambiarse libremente sin preguntar).
  function elegirCajaNapSB(nuevoCodigo) {
    const actual = String(ordenForm.cajaNap || "").trim();
    const nuevo = String(nuevoCodigo || "").trim();
    if (cajaNapDesdClienteRefSB.current && actual && actual.toLowerCase() !== nuevo.toLowerCase()) {
      if (!window.confirm(`Este cliente ya tenía la caja ${actual} guardada. ¿Confirmas cambiarla a ${nuevo}?`)) return;
    }
    cajaNapDesdClienteRefSB.current = true;
    setOrdenForm(p => ({ ...p, cajaNap: nuevo, puertoNap:"" }));
  }

  function usarComoServicioNuevo() {
    const nombreExistente = modalSelectorServicio?.servicios?.[0]?.nombre || "";
    setOrdenForm(p=>({ ...p, nombre: nombreExistente || p.nombre, codigoAbonadoExistente: "" }));
    setModalSelectorServicio(null);
  }

  async function buscarDniNuevo(dniParam) {
    const dni = (dniParam || ordenForm.dni).trim();
    const tipo = tipoDocumento(dni);
    if (!tipo) return notify("Ingresa un DNI (8 dígitos) o RUC (11 dígitos) válido", false);
    setBuscandoDniNew(true);
    try {
      // Buscar TODOS los servicios del documento en Supabase (puede tener varios)
      const { data: srvs } = await supabase.from("clientes")
        .select("nombre,direccion,celular,email,nodo,usuario_nodo,caja_nap,sn_onu,codigo_abonado")
        .eq("dni", dni).order("id",{ascending:false});
      const todosServicios = srvs || [];
      const esInstalacionActual = ["Instalacion Internet","Instalacion Internet y Cable","Instalacion TV"].includes(ordenForm.tipoActuacion);

      if (todosServicios.length > 1 || (todosServicios.length === 1 && esInstalacionActual)) {
        setModalSelectorServicio({ servicios: todosServicios, dni, permitirNuevo: esInstalacionActual });
        setBuscandoDniNew(false);
        return;
      }
      if (todosServicios.length === 1) {
        _aplicarClienteAOrdenForm(todosServicios[0]);
        setBuscandoDniNew(false);
        return;
      }
      // Consultar RENIEC/SUNAT via perudevs
      try {
        const hallado = await buscarDniORuc(dni);
        if (hallado?.nombre) {
          setOrdenForm(p => ({
            ...p,
            nombre: hallado.nombre,
            direccion: (!p.direccion.trim() && hallado.direccion) ? hallado.direccion : p.direccion,
          }));
          notify(tipo === "dni" ? "✅ Nombre obtenido de RENIEC" : "✅ Razón social obtenida de SUNAT");
        } else {
          notify(tipo === "dni" ? "DNI no encontrado en RENIEC" : "RUC no encontrado en SUNAT", false);
        }
      } catch (e) { notify("Error al buscar: " + e.message, false); }
    } catch(e) { notify("Error al buscar documento: " + e.message, false); }
    setBuscandoDniNew(false);
  }

  // ── Cargar usuarios disponibles cuando cambia el nodo ────────────────────
  async function cargarUsuariosNodo(nodo) {
    if (!nodo) { setUsuariosNodo([]); return; }
    // Cargar primero el catalogo de planes/redes para que la busqueda de IP
    // que sigue mas abajo ya pueda detectar el rango correcto.
    if (NODOS_MKW_AUTO.includes(nodo)) await cargarCatalogoMikrowispOrdenNod04();
    try {
      const { data } = await supabase.from("ordenes")
        .select("usuario_nodo,estado")
        .eq("nodo", nodo)
        .not("usuario_nodo","is",null);
      const usados = (data||[])
        .filter(o => !["cancelada","cancelado"].includes((o.estado||"").toLowerCase()) && o.usuario_nodo)
        .map(o => o.usuario_nodo);
      // También de clientes
      const { data: clts } = await supabase.from("clientes").select("usuario_nodo").eq("nodo",nodo);
      const usadosClientes = (clts||[]).map(c=>c.usuario_nodo).filter(Boolean);
      // Usuarios ya usados en el sistema DIM (nodos de DIM) -- Americanet va
      // atrasado y sugeria usuarios que DIM ya asigno; ademas aca no se
      // cuentan las ordenes canceladas, y las pasadas a DIM quedan canceladas
      // en Americanet (2026-11-10).
      let usadosDim = [];
      if (empresaPorNodo(nodo) === "DIM") {
        try {
          const r = await fetch(`${DIAGNO_BASE}/api/dim/usuarios-usados`);
          const j = await r.json();
          if (j?.ok && Array.isArray(j.usuarios)) usadosDim = j.usuarios.filter(u => normalizeNodoKey(u.nodo) === normalizeNodoKey(nodo)).map(u => u.usuario);
        } catch (_) { /* sin DIM: se sugiere solo con datos de Americanet, como antes */ }
      }
      const todosUsados = [...new Set([...usados,...usadosClientes,...usadosDim])];
      const sugeridos = listarUsuariosParaNodo(nodo, todosUsados, 10, NODO_USUARIO_RULES);
      setUsuariosNodo(sugeridos);
      // Nod_07 no usa clave fija — su contraseña es el DNI del cliente.
      const esNod07 = normalizeNodoKey(nodo) === "NOD_07";
      // Auto-completar con el primer usuario disponible para evitar el clic
      // manual — la persona igual puede cambiarlo escribiendo encima.
      const recomendado = sugeridos.find(u => !u.ocupado);
      setOrdenForm(p=>{
        const pwd = esNod07 ? String(p.dni||"").replace(/\D/g,"") : NODO_PASSWORD_RULES[normalizeNodoKey(nodo)];
        return { ...p, empresa: empresaPorNodo(nodo), passwordUsuario: pwd || p.passwordUsuario, usuarioNodo: recomendado ? recomendado.usuario : p.usuarioNodo };
      });
      if (recomendado && NODOS_MKW_AUTO.includes(nodo)) {
        void buscarIpOrdenNod04(recomendado.usuario);
      }
    } catch(e) {}
  }

  // ── Extraer coordenadas del chat (todos los escenarios) ─────────────────
  async function extraerCoordsDeChat() {
    if (!contact?.phone_number) return notify("No hay número de contacto", false);
    setBuscandoCoords(true);
    try {
      const res = await fetch(PROXY_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accion: "GetChatwootMessages",
          payload: { phone: contact.phone_number, account_id: acctId || "1", ...(convId ? { conv_id: convId } : {}) },
        }),
      });
      const data = await res.json();
      if (!data.ok) { notify("No se pudo obtener mensajes: " + (data.error||""), false); setBuscandoCoords(false); return; }

      const messages = (data.messages || []).slice().reverse(); // más recientes primero
      const found = [];
      const seen = new Set();
      const shortLinks = [];

      const addCoord = (lat, lng) => {
        const key = `${parseFloat(lat).toFixed(5)},${parseFloat(lng).toFixed(5)}`;
        if (!seen.has(key)) { seen.add(key); found.push(`${lat}, ${lng}`); }
      };

      for (const msg of messages) {
        // Escenario 1: content_attributes con lat/long
        const ca = msg.content_attributes || {};
        const caLat = ca.lat ?? ca.latitude ?? ca.Lat;
        const caLng = ca.long ?? ca.longitude ?? ca.lng ?? ca.Lng ?? ca.Long;
        if (caLat != null && caLng != null) addCoord(caLat, caLng);

        // Escenario 2: items con botón "Ver en el mapa"
        for (const item of (ca.items || [])) {
          const iLat = item.lat ?? item.latitude;
          const iLng = item.long ?? item.longitude ?? item.lng;
          if (iLat != null && iLng != null) { addCoord(iLat, iLng); continue; }
          const url = String(item.value || item.url || item.link || "");
          const um = url.match(/[?&](?:q|query)=(-?\d+\.?\d+),(-?\d+\.?\d+)/) ||
                     url.match(/@(-?\d+\.?\d+),(-?\d+\.?\d+)/) ||
                     url.match(/(-?\d{1,3}\.\d{4,}),(-?\d{1,3}\.\d{4,})/);
          if (um) addCoord(um[1], um[2]);
        }

        const text = String(msg.content || "");

        // Escenario 3: @lat,lng (Google Maps zoom URL)
        const m1 = text.match(/@(-?\d+\.?\d+),(-?\d+\.?\d+)/);
        if (m1) addCoord(m1[1], m1[2]);

        // Escenario 4: ?q= &q= &query=
        const m2 = text.match(/[?&](?:q|query)=(-?\d+\.?\d+),(-?\d+\.?\d+)/);
        if (m2) addCoord(m2[1], m2[2]);

        // Escenario 5: Latitude:/Longitude: texto
        const mLat = text.match(/Latitude[:\s]+(-?\d+\.?\d+)/i);
        const mLng = text.match(/Longitude[:\s]+(-?\d+\.?\d+)/i);
        if (mLat && mLng) addCoord(mLat[1], mLng[1]);

        // Escenario 6: Google Maps /place/@lat,lng
        const m3 = text.match(/google\.com\/maps.*\/@(-?\d+\.?\d+),(-?\d+\.?\d+)/);
        if (m3) addCoord(m3[1], m3[2]);

        // Escenario 7: OpenStreetMap mlat/mlon
        const m4 = text.match(/mlat=(-?\d+\.?\d+).*mlon=(-?\d+\.?\d+)/);
        if (m4) addCoord(m4[1], m4[2]);

        // Escenario 8: texto plano con coordenadas
        const m5 = text.match(/(-?\d{1,3}\.\d{4,})[,\s]+(-?\d{1,3}\.\d{4,})/);
        if (m5) addCoord(m5[1], m5[2]);

        // Escenario 10: link corto de Google Maps (maps.app.goo.gl) — no trae
        // coordenadas en el texto, hay que resolver la redireccion (mas abajo).
        const mShort = text.match(/(https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps)\/[A-Za-z0-9_-]+)/i);
        if (mShort) shortLinks.push(mShort[1]);

        // Escenario 9: attachments (coordinates_lat/long de Chatwoot)
        for (const att of (msg.attachments || [])) {
          const aLat = att.coordinates_lat ?? att.lat ?? att.latitude;
          const aLng = att.coordinates_long ?? att.long ?? att.longitude ?? att.lng;
          if (aLat != null && aLng != null) addCoord(aLat, aLng);
        }
      }

      // Si no se encontraron coordenadas en texto plano, intentar resolver
      // links cortos de Maps (siguen la redireccion via el proxy propio).
      if (found.length === 0 && shortLinks.length > 0 && XTREAM_PROXY_URL) {
        for (const link of shortLinks) {
          try {
            const rr = await fetch(`${XTREAM_PROXY_URL}/api/resolve-maps-link`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ url: link }),
            });
            const rd = await rr.json().catch(() => ({}));
            if (rd?.ok && rd.lat && rd.lng) { addCoord(rd.lat, rd.lng); break; }
          } catch (_) { /* probar el siguiente link */ }
        }
      }

      if (found.length === 1) {
        setOrdenForm(p => ({ ...p, coordenadas: found[0] }));
        setCoordsLista([]);
        notify(`📍 Coordenadas: ${found[0]}`);
      } else if (found.length > 1) {
        setCoordsLista(found);
        notify(`📍 Se encontraron ${found.length} ubicaciones — seleccioná una`);
      } else {
        notify("No se encontró ubicación en los mensajes recientes", false);
      }
    } catch(e) {
      notify("Error: " + e.message, false);
    }
    setBuscandoCoords(false);
  }

  // ── Extraer datos del cliente del chat con GPT-4o ────────────────────────
  async function extraerDatosDeChat() {
    if (!contact?.phone_number) return notify("No hay número de contacto", false);
    setBuscandoDatosChat(true);
    try {
      const res = await fetch(PROXY_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accion: "GetChatwootMessages",
          payload: { phone: contact.phone_number, account_id: acctId || "1", ...(convId ? { conv_id: convId } : {}) },
        }),
      });
      const data = await res.json();
      if (!data.ok) { notify("No se pudo obtener mensajes del chat", false); setBuscandoDatosChat(false); return; }

      const texto = (data.messages || [])
        .map(m => String(m.content || "").trim())
        .filter(Boolean)
        .join("\n");

      if (!texto) { notify("No hay mensajes del cliente para analizar", false); setBuscandoDatosChat(false); return; }

      // Extracción por regex — sin depender de OpenAI
      const lineas = texto.split(/\n/).map(l => l.trim()).filter(Boolean);

      const dniMatch = texto.match(/\b(\d{8})\b/);
      const dirMatch = lineas.find(l =>
        /\b(mz|mza|lt|lote|av|jr|calle|psje|psj|pj|pje|urb|apto|dpto|dp|casa|block|bl|villa|sector|barrio|coop|asoc|aa\.hh|aahh)\b/i.test(l)
      );

      const extraido = {
        dni:       dniMatch?.[1] || null,
        direccion: dirMatch      || null,
      };

      const campos = [];
      let dniParaBuscar = "";
      setOrdenForm(p => {
        const next = { ...p };
        if (extraido.dni       && !p.dni)       { next.dni       = String(extraido.dni);       campos.push("DNI"); dniParaBuscar = String(extraido.dni); }
        if (extraido.direccion && !p.direccion) { next.direccion = String(extraido.direccion); campos.push("Dirección"); }
        return next;
      });

      if (campos.length) notify(`✅ Extraído del chat: ${campos.join(", ")}`);
      else notify("No se encontraron datos nuevos en el chat", false);
      // Encadenar la busqueda de DNI (Supabase/RENIEC) igual que si se hubiera tecleado.
      if (dniParaBuscar && dniAutoBuscadoRef.current !== dniParaBuscar) {
        dniAutoBuscadoRef.current = dniParaBuscar;
        void buscarDniNuevo(dniParaBuscar);
      }
    } catch(e) {
      notify("Error al extraer datos: " + e.message, false);
    }
    setBuscandoDatosChat(false);
  }

  // ── IPTV MaxPlayer ───────────────────────────────────────────────────────
  async function cargarIPTV(cedula) {
    if (!cedula) return;
    const dni = String(cedula).replace(/\D/g, "");
    const { data } = await supabase.from("iptv_clientes")
      .select("iptv_usuario,iptv_password,iptv_user_id,created_at,creado_por,xtream_user_id,max_connections,plan")
      .eq("dni", dni).maybeSingle();
    setIptvData(data || null);
  }

  /** Crea la cuenta en MaxPlayer + la guarda en iptv_clientes. Devuelve { iptv_usuario, iptv_password, iptv_user_id }. */
  async function generarCuentaIptv(dniRaw, nodoRaw, maxConnections = 1, nombreRaw = "", expHoras = null, esDemo = false, plan = "Premium") {
    const dni = String(dniRaw || "").replace(/\D/g, "");
    if (!dni) throw new Error("Sin DNI para crear usuario IPTV");
    // Antes no se verificaba si el DNI ya tenia cuenta IPTV: un doble clic o
    // un reintento creaba una segunda linea Xtream/MaxPlayer (cobro real
    // duplicado en el proveedor) y el upsert por dni solo pisaba el registro
    // viejo en Supabase, dejando el anterior huerfano sin poder borrarlo.
    if (!esDemo) {
      const existente = await supabase.from("iptv_clientes").select("iptv_usuario,xtream_user_id,iptv_user_id").eq("dni", dni).maybeSingle();
      if (existente?.data?.xtream_user_id || existente?.data?.iptv_user_id) {
        throw new Error(`Este DNI ya tiene una cuenta IPTV (${existente.data.iptv_usuario || dni}). Usa "Cambiar plan"/"Cambiar pantallas" en vez de crear una nueva.`);
      }
    }
    // nodoRaw puede venir como ID numérico de MikroWisp (cliente real, vía MP_NODO_SUFFIX) o como
    // "Nod_01".."Nod_06" (cliente sin MikroWisp / orden nueva) — en ese caso el sufijo es ese número directo.
    const nodoStr = String(nodoRaw || "").trim();
    const matchNod = nodoStr.match(/^Nod_0?(\d+)$/i);
    const nodoNum = matchNod ? parseInt(matchNod[1], 10) : (MP_NODO_SUFFIX[Number(nodoRaw)] ?? 1);
    const iptvUser = `${dni}-${nodoNum}`;
    const iptvPass = dni.slice(0, 3) + dni.slice(3).split("").sort(() => Math.random() - 0.5).join("");
    const pantallas = Number(maxConnections) > 0 ? Number(maxConnections) : 1;
    // Las demos siempre llevan el catalogo completo, sin importar el plan seleccionado.
    const bouquetsPlan = esDemo ? XTREAM_BOUQUETS_TODOS : (PLANES_IPTV[plan] || PLANES_IPTV.Premium);

    // 1) Linea Xtream propia dedicada (reemplaza el "ernesto" fijo compartido por todos los clientes)
    const lineaXtream = await crearLineaXtreamPropia(iptvUser, pantallas, expHoras, bouquetsPlan);

    // 2) Cuenta MaxPlayer usando esa linea propia como fuente
    const res = await fetch("https://api.maxplayer.tv/v3/api/public/users", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Api-Token": MP_TOKEN },
      body: JSON.stringify({ domain_id: MP_DOMAIN, iptv_user: lineaXtream.xtream_username, iptv_pass: lineaXtream.xtream_password, username: iptvUser, password: iptvPass }),
    });
    const data = await res.json();
    if (!res.ok) {
      await eliminarLineaXtreamPropia(lineaXtream.xtream_user_id);
      throw new Error(data?.message || data?.error || `Error ${res.status}`);
    }
    const userId = String(data.user_id || "");
    // Establecer contraseña real vía endpoint correcto
    await fetch("https://api.maxplayer.tv/v3/api/public/users/password", {
      method: "PUT",
      headers: { "Content-Type": "application/json", "Api-Token": MP_TOKEN },
      body: JSON.stringify({ user_id: userId, password: iptvPass }),
    });
    try {
      await upsertIptvClienteConFallback({
        dni, iptv_usuario: iptvUser, iptv_password: iptvPass, iptv_user_id: userId,
        nodo: normalizarEtiquetaNodo(nodoRaw) || null, creado_por: agente || null,
        xtream_user_id: lineaXtream.xtream_user_id, xtream_username: lineaXtream.xtream_username,
        max_connections: pantallas, nombre: String(nombreRaw || "").trim() || null, es_demo: esDemo,
        plan: esDemo ? "Premium" : plan,
        demo_exp_at: (esDemo && expHoras) ? new Date(Date.now() + Number(expHoras) * 3600000).toISOString() : null,
      });
    } catch (e) {
      // Si esto falla, la cuenta ya existe activa (y facturable) en
      // MaxPlayer/Xtream pero quedaria invisible para el panel -- se revierte
      // ambas en vez de dejarla huerfana.
      await fetch("https://api.maxplayer.tv/v3/api/public/users/" + userId, { method: "DELETE", headers: { "Api-Token": MP_TOKEN } }).catch(() => {});
      await eliminarLineaXtreamPropia(lineaXtream.xtream_user_id);
      throw e;
    }
    return { iptv_usuario: iptvUser, iptv_password: iptvPass, iptv_user_id: userId, xtream_user_id: lineaXtream.xtream_user_id };
  }

  async function crearIPTV() {
    if (!cliente) return;
    const pantallas = Number(iptvPantallas) > 0 ? Number(iptvPantallas) : 1;
    setIptvCreando(true);
    try {
      const { iptv_usuario, iptv_password, iptv_user_id, xtream_user_id } = await generarCuentaIptv(cliente.cedula, cliente.nodo, pantallas, cliente.nombre, null, false, iptvPlan);
      const nuevo = { iptv_usuario, iptv_password, iptv_user_id, xtream_user_id, max_connections: pantallas, created_at: new Date().toISOString(), creado_por: agente };
      setIptvData(nuevo);
      notify(`✅ Usuario IPTV creado: ${iptv_usuario} (${pantallas} pantallas)`);
    } catch(e) { notify("Error IPTV: " + e.message, false); }
    setIptvCreando(false);
  }

  async function crearDemoIPTV() {
    if (!demoNombre.trim()) return;
    setCreandoDemo(true);
    // DNI sintetico de 8 digitos (el prospecto no esta registrado como cliente real).
    const dniDemo = String(90000000 + (Date.now() % 9999999)).slice(0, 8);
    try {
      const { iptv_usuario, iptv_password, iptv_user_id, xtream_user_id } = await generarCuentaIptv(
        dniDemo, "Nod_01", Number(demoPantallas), `DEMO - ${demoNombre.trim()}`, Number(demoHoras), true
      );
      const nuevo = { iptv_usuario, iptv_password, iptv_user_id, xtream_user_id, max_connections: Number(demoPantallas), created_at: new Date().toISOString(), creado_por: agente };
      setIptvData(nuevo);
      notify(`✅ Demo creada: ${iptv_usuario} (vence en ${demoHoras}h)`);
      setDemoNombre("");
    } catch(e) { notify("Error demo IPTV: " + e.message, false); }
    setCreandoDemo(false);
  }

  async function cambiarPassIPTV() {
    if (!iptvData) return;
    const dni = String(cliente.cedula || "").replace(/\D/g, "");
    if (!dni) return notify("Sin DNI para sincronizar contraseña", false);
    const userId = iptvData.iptv_user_id || "";
    if (!userId) return notify("Sin user_id guardado, recrear la cuenta IPTV", false);
    const nuevaPass = iptvNuevaPass.trim();
    if (!nuevaPass) return notify("Ingresa una contraseña", false);
    setIptvCreando(true);
    try {
      const res = await fetch("https://api.maxplayer.tv/v3/api/public/users/password", {
        method: "PUT",
        headers: { "Content-Type": "application/json", "Api-Token": MP_TOKEN },
        body: JSON.stringify({ user_id: userId, password: nuevaPass }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.message || data?.error || `Error ${res.status}`);
      await supabase.from("iptv_clientes").update({ iptv_password: nuevaPass }).eq("dni", dni);
      setIptvData(prev => ({ ...prev, iptv_password: nuevaPass }));
      setIptvCambioPass(false);
      setIptvNuevaPass("");
      notify("✅ Contraseña actualizada");
    } catch(e) { notify("Error al cambiar contraseña: " + e.message, false); }
    setIptvCreando(false);
  }

  async function eliminarIPTV() {
    if (!iptvData) return;
    const dni = String(cliente.cedula || "").replace(/\D/g, "");
    const userId = iptvData.iptv_user_id || "";
    if (!userId) return notify("Sin user_id guardado, no se puede eliminar de MaxPlayer", false);
    if (!window.confirm(`¿Eliminar cuenta IPTV de ${iptvData.iptv_usuario}? Esta acción no se puede deshacer.`)) return;
    setIptvCreando(true);
    try {
      const res = await fetch(`https://api.maxplayer.tv/v3/api/public/users/${userId}`, {
        method: "DELETE",
        headers: { "Api-Token": MP_TOKEN },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.message || data?.error || `Error ${res.status}`);
      await eliminarLineaXtreamPropia(iptvData.xtream_user_id);
      await supabase.from("iptv_clientes").delete().eq("dni", dni);
      setIptvData(null);
      notify("✅ Cuenta IPTV eliminada");
    } catch(e) { notify("Error al eliminar: " + e.message, false); }
    setIptvCreando(false);
  }

  async function actualizarPantallasIptv(nuevoValor) {
    if (!iptvData?.xtream_user_id) return notify("Esta cuenta no tiene línea Xtream asociada (creada antes de la actualización).", false);
    const dni = String(cliente?.cedula || "").replace(/\D/g, "");
    setActualizandoPantallas(true);
    try {
      const res = await fetch(`${XTREAM_PROXY_URL}/api/xtream/manage-user`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-App-Token": XTREAM_INTERNAL_TOKEN },
        body: JSON.stringify({ action: "update", user_id: iptvData.xtream_user_id, max_connections: nuevoValor }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) throw new Error(data?.error || `Error ${res.status}`);
      await supabase.from("iptv_clientes").update({ max_connections: nuevoValor }).eq("dni", dni);
      setIptvData((prev) => ({ ...prev, max_connections: nuevoValor }));
      notify(`✅ Pantallas actualizadas a ${nuevoValor}`);
    } catch (e) {
      notify("Error al actualizar pantallas: " + e.message, false);
    }
    setActualizandoPantallas(false);
  }

  async function actualizarPlanIptv(nuevoPlan) {
    if (!iptvData?.xtream_user_id) return notify("Esta cuenta no tiene línea Xtream asociada (creada antes de la actualización).", false);
    const dni = String(cliente?.cedula || "").replace(/\D/g, "");
    setActualizandoPlan(true);
    try {
      const bouquets = PLANES_IPTV[nuevoPlan] || PLANES_IPTV.Premium;
      const res = await fetch(`${XTREAM_PROXY_URL}/api/xtream/manage-user`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-App-Token": XTREAM_INTERNAL_TOKEN },
        body: JSON.stringify({ action: "update", user_id: iptvData.xtream_user_id, bouquets }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) throw new Error(data?.error || `Error ${res.status}`);
      await supabase.from("iptv_clientes").update({ plan: nuevoPlan }).eq("dni", dni);
      setIptvData((prev) => ({ ...prev, plan: nuevoPlan }));
      notify(`✅ Plan actualizado a ${nuevoPlan}`);
    } catch (e) {
      notify("Error al actualizar plan: " + e.message, false);
    }
    setActualizandoPlan(false);
  }

  async function enviarIPTV() {
    if (!iptvData) return notify("No hay credenciales IPTV cargadas para enviar.", false);
    if (!contact?.phone_number) return notify("No hay un número de contacto en este chat para enviar.", false);
    setIptvEnviando(true);
    const nombreRaw = cliente?.nombre || demoNombre || "";
    const nombre = nombreRaw.includes(",")
      ? nombreRaw.split(",")[1].trim().split(" ")[0]
      : nombreRaw.split(" ")[0];
    const nombreFmt = nombre ? nombre.charAt(0).toUpperCase() + nombre.slice(1).toLowerCase() : "cliente";
    const texto = `📺 *CREDENCIALES MAXPLAYER*\n\nHola ${nombreFmt}, aquí están tus datos de acceso a *MaxPlayer*:\n\n*Usuario:* ${iptvData.iptv_usuario}\n*Contraseña:* ${iptvData.iptv_password}\n\nDescarga la app *MaxPlayer* e ingresa con estos datos. 🎬\n\n💡 *Tip:* Para una mejor experiencia conecta tu TV por *cable de red* o a la red *WiFi 5GHz* con buena cobertura.`;
    try {
      const res = await fetch(PROXY_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accion: "ChatwootMessage",
          payload: {
            phone:          contact.phone_number,
            message:        texto,
            account_id:     acctId || "1",
            attachment_url: MP_LOGO_URL,
            conv_id:        convId || null,
          },
        }),
      });
      const bodyTxt = await res.text().catch(() => "");
      if (!res.ok) throw new Error(`Webhook respondió ${res.status}: ${bodyTxt.slice(0, 200)}`);
      notify("✅ Credenciales enviadas al cliente");
    } catch(e) { notify("Error al enviar: " + e.message, false); }
    setIptvEnviando(false);
  }

  // ── Helpers de display ────────────────────────────────────────────────────
  const primerNombre = (n) => {
    if (!n) return "";
    const raw = n.includes(",") ? n.split(",")[1].trim().split(" ")[0] : n.split(" ")[0];
    return raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase();
  };

  const estadoColor = (e) => {
    const s = (e || "").toUpperCase();
    return s === "ACTIVO" ? "#16a34a" : s === "SUSPENDIDO" ? "#dc2626" : s === "CORTADO" ? "#dc2626" : "#64748b";
  };

  const factPend = facturas.filter(f => !ESTADOS_IGNORAR.includes(f.estado));
  const factRecientes = [...facturas].slice(0, 5);
  const estadoServicio = (detalle?.estado || cliente?.estado || "").toUpperCase();
  const suspendido = estadoServicio === "SUSPENDIDO" || estadoServicio === "CORTADO";

  const svc = detalle?._servicio;
  const isOnline = svc?.status_user === "ONLINE";
  const coordsStr = svc?.coordenadas || cliente?.coordenadas || "";

  // ─── Render ───────────────────────────────────────────────────────────────
  return (
    <div style={S.root} className="sb-panel">
      <style>{getGlobalCSS(T)}</style>

      {/* ══ SELECTOR DE CAJA NAP / PUERTO — al crear orden, mismo
          comportamiento y diseño que App.jsx (lista de cajas cercanas +
          splitter de puertos, sin auto-asignar en Nod_02). Va aca, al nivel
          mas alto del render -- mas abajo en el arbol quedaba dentro de
          algun ancestro que rompia position:fixed (confirmado con una
          prueba visual: el mismo bloque mas abajo nunca se veia, aca si). ══ */}
      {napPickerAbierto && (
        <>
          <div onClick={() => setNapPickerAbierto(false)}
            style={{ position:"fixed", inset:0, zIndex:9997, background:"rgba(10,10,26,0.35)",
              animation:"sbToastBackdropIn .2s ease both" }} />
          <div style={{ position:"fixed", top:16, left:16, right:16, bottom:16, margin:"auto",
            width:"calc(100vw - 32px)", maxWidth:480, height:"fit-content", maxHeight:"calc(100vh - 32px)",
            zIndex:9998, display:"flex", flexDirection:"column", background:"#fff", borderRadius:16,
            border:`1px solid ${T.border}`, boxShadow:"0 24px 60px rgba(0,0,0,0.3)", overflow:"hidden",
            animation:"sbToastCardIn .28s cubic-bezier(.34,1.56,.64,1) both" }}>
            <div style={{ display:"flex", alignItems:"flex-start", justifyContent:"space-between", gap:10,
              padding:"16px 18px 12px", borderBottom:`1px solid ${T.border}`, flexShrink:0 }}>
              <div>
                <div style={{ fontSize:15, fontWeight:800, color:"#0f172a" }}>Elegir caja NAP</div>
                <div style={{ fontSize:11, color:"#64748b", marginTop:2 }}>
                  {ordenForm.nodo ? `Nodo ${ordenForm.nodo}` : "Elige el nodo primero"}
                  {ordenForm.cajaNap ? ` · Caja ${ordenForm.cajaNap}` : ""}
                </div>
              </div>
              <button type="button" onClick={() => { setNapPickerAbierto(false); setNapMapAmpliadoSB(false); setNapListaAbiertaSB(false); }}
                style={{ background:"none", border:"none", fontSize:20, cursor:"pointer", color:"#94a3b8", lineHeight:1 }}>✕</button>
            </div>

            <div style={{ overflowY:"auto", padding:"14px 18px 18px" }}>
              {!ordenForm.nodo ? (
                <div style={{ fontSize:12, color:"#94a3b8" }}>Selecciona el nodo del cliente para ver sus cajas NAP.</div>
              ) : !ordenForm.cajaNap ? (
                <>
                  <div style={{ position:"relative" }}>
                    <div ref={napMapRefSB} style={{ height: napMapAmpliadoSB ? 440 : 240, borderRadius:10, overflow:"hidden",
                      marginBottom:10, border:`1px solid ${T.border}`, transition:"height .22s ease" }} />
                    <button type="button" onClick={() => setNapMapAmpliadoSB(v => !v)}
                      style={{ position:"absolute", top:8, right:8, zIndex:400, display:"flex", alignItems:"center", gap:4,
                        background:"rgba(255,255,255,0.95)", border:`1px solid ${T.border}`, borderRadius:8,
                        padding:"5px 9px", fontSize:10.5, fontWeight:700, color:"#334155", cursor:"pointer",
                        boxShadow:"0 2px 6px rgba(15,23,42,0.15)" }}>
                      {napMapAmpliadoSB ? "↙ Reducir mapa" : "↗ Ampliar mapa"}
                    </button>
                  </div>
                  <div style={{ fontSize:10, color:"#94a3b8", marginBottom:10 }}>
                    Arrastra el punto azul (o toca el mapa) para ajustar la ubicación · toca una caja para elegirla
                  </div>
                  {ordenForm.nodo === "Nod_02" && (
                    <div style={{ display:"flex", alignItems:"center", gap:6, background:T.amberLt, color:T.amber,
                      borderRadius:8, padding:"7px 10px", fontSize:11, fontWeight:600, marginBottom:10 }}>
                      <AlertTriangle size={13} /> Nod_02 no tiene todas sus cajas registradas todavía — revisa bien antes de elegir.
                    </div>
                  )}
                  {/* Lista colapsada por defecto -- las cajas ya se eligen
                      directo desde los iconos del mapa de arriba; la lista
                      es solo un respaldo (ej. GPS impreciso) y antes se
                      mostraba siempre entera, empujando el mapa fuera de
                      vista en pantallas chicas. */}
                  <button type="button" onClick={() => setNapListaAbiertaSB(v => !v)}
                    style={{ display:"flex", alignItems:"center", justifyContent:"space-between", width:"100%",
                      background:"none", border:"none", padding:"4px 0", cursor:"pointer" }}>
                    <span style={{ fontSize:11, fontWeight:700, color:"#64748b", textTransform:"uppercase", letterSpacing:"0.05em" }}>
                      {napCajasNearbySB.length ? "Cajas cercanas" : "Cajas de este nodo"}
                      {" "}({(napCajasNearbySB.length ? napCajasNearbySB : napCajasOrden).length})
                    </span>
                    <span style={{ fontSize:11, color:"#94a3b8", transform: napListaAbiertaSB ? "rotate(180deg)" : "none", transition:"transform .15s ease" }}>▾</span>
                  </button>
                  {napListaAbiertaSB && (
                    (napCajasNearbySB.length ? napCajasNearbySB : napCajasOrden).length === 0 ? (
                      <div style={{ fontSize:12, color:"#94a3b8", marginTop:8 }}>Sin cajas NAP registradas para este nodo.</div>
                    ) : (
                      <div style={{ display:"grid", gap:6, marginTop:8 }}>
                        {(napCajasNearbySB.length ? napCajasNearbySB : napCajasOrden).slice(0, 10).map(c => {
                          const p = c.capacidad ? Math.round((c.puertos_ocupados || 0) / c.capacidad * 100) : 0;
                          const color = p >= 90 ? "#dc2626" : p >= 70 ? "#ea580c" : "#16a34a";
                          return (
                            <button key={c.codigo} type="button"
                              onClick={() => elegirCajaNapSB(c.codigo)}
                              style={{ display:"flex", alignItems:"center", justifyContent:"space-between", gap:8,
                                background:"#f8faff", border:`1px solid ${T.border}`, borderRadius:10, padding:"9px 12px",
                                cursor:"pointer", textAlign:"left" }}>
                              <div>
                                <div style={{ fontSize:12.5, fontWeight:700, color:"#0f172a" }}>{c.codigo}</div>
                                <div style={{ fontSize:10.5, color:"#64748b" }}>{c.sector || ""} · {c.nodo}</div>
                              </div>
                              <div style={{ textAlign:"right", flexShrink:0 }}>
                                {c.dist != null && <div style={{ fontSize:10.5, color:"#94a3b8" }}>{c.dist < 1000 ? `${Math.round(c.dist)}m` : `${(c.dist/1000).toFixed(1)}km`}</div>}
                                <div style={{ fontSize:10.5, fontWeight:700, color }}>{c.puertos_ocupados||0}/{c.capacidad||8}</div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )
                  )}
                </>
              ) : cajaBornesLoadingSB ? (
                <div style={{ fontSize:12, color:"#94a3b8" }}>Cargando bornes…</div>
              ) : cajaBornesInfoSB ? (
                <>
                  <button type="button" onClick={() => setOrdenForm(p => ({ ...p, cajaNap:"", puertoNap:"" }))}
                    style={{ background:"none", border:"none", color:T.blue, fontSize:11, fontWeight:700, cursor:"pointer", padding:0, marginBottom:10 }}>
                    ← Elegir otra caja
                  </button>
                  {ordenForm.puertoNap && (
                    <div style={{ display:"flex", alignItems:"center", gap:6, background:"#eff6ff", color:T.blue, borderRadius:8, padding:"5px 10px", fontSize:12, fontWeight:700, marginBottom:12, width:"fit-content" }}>
                      Puerto {ordenForm.puertoNap} asignado
                      <button type="button" onClick={() => setOrdenForm(p => ({ ...p, puertoNap:"" }))} style={{ background:"none", border:"none", color:T.blue, cursor:"pointer", fontWeight:800, padding:0, fontSize:13 }}>✕</button>
                    </div>
                  )}
                  <div style={{ position:"relative", background:"linear-gradient(165deg, #f8faff 0%, #eef3fd 100%)", border:"1px solid #dbe4fb", borderRadius:16, padding:"20px 18px 16px", boxShadow:"0 1px 2px rgba(15,23,42,0.04)" }}>
                    <div style={{ position:"absolute", top:10, left:12, width:7, height:7, borderRadius:"50%", background:"#c7d3ee" }} />
                    <div style={{ position:"absolute", top:10, right:12, width:7, height:7, borderRadius:"50%", background:"#c7d3ee" }} />
                    <div style={{ fontSize:10, fontWeight:800, letterSpacing:"0.12em", color:"#64748b", marginBottom:12 }}>
                      SPLITTER 1:{cajaBornesInfoSB.capacidad}
                    </div>
                    <div style={{ display:"flex", alignItems:"center", gap:6, marginBottom:14, paddingBottom:11, borderBottom:"1px dashed #c7d3ee" }}>
                      <svg width="20" height="14" viewBox="0 0 20 14">
                        <path d="M0 7 H10" stroke="#f59e0b" strokeWidth="2.2" strokeLinecap="round" />
                        <path d="M10 7 L17 2 M10 7 L17 7 M10 7 L17 12" stroke="#94a3b8" strokeWidth="1.3" strokeLinecap="round" fill="none" opacity={0.8} />
                        <circle cx="10" cy="7" r="2" fill="#f59e0b" />
                      </svg>
                      <span style={{ fontSize:10, fontWeight:700, letterSpacing:"0.08em", color:"#64748b" }}>ENTRADA TRONCAL</span>
                    </div>
                    <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fill, minmax(56px, 1fr))", gap:12 }}>
                      {Array.from({ length: cajaBornesInfoSB.capacidad }, (_, i) => String(i + 1)).map((puerto, idx) => {
                        const ocupantes = cajaBornesInfoSB.porPuerto[puerto] || [];
                        const confirmado = ocupantes.some(c => c.precinto_codigo);
                        const suspendido = ocupantes.some(c => String(c.estado_servicio || "").toUpperCase() === "SUSPENDIDO");
                        const libre = ocupantes.length === 0;
                        const sel = ordenForm.puertoNap === puerto;
                        const infoAbierta = bornePuertoInfoSB === puerto;
                        const colorOverride = sel ? "#1d4ed8" : !libre && !confirmado ? "#f59e0b" : undefined;
                        return (
                          <div key={puerto}
                            onClick={() => { if (libre) { setOrdenForm(p => ({ ...p, puertoNap: sel ? "" : puerto })); return; } setBornePuertoInfoSB(infoAbierta ? null : puerto); }}
                            style={{ display:"flex", flexDirection:"column", alignItems:"center", cursor:"pointer" }}>
                            <div style={{ width:48, height:56, position:"relative",
                              filter: sel || infoAbierta ? "drop-shadow(0 0 0 2.5px #1d4ed8)" : "none" }}>
                              <PortIconSB ocupado={!libre} colorOverride={colorOverride} uid={`${ordenForm.cajaNap}-${puerto}-${idx}`} />
                              {suspendido && (
                                <span style={{ position:"absolute", top:-2, right:-2, width:12, height:12, borderRadius:"50%", background:"#dc2626", border:"2.5px solid #eef3fd" }} title="Suspendido" />
                              )}
                            </div>
                            <span style={{ fontSize:12, fontWeight:800, color: sel ? "#1d4ed8" : !libre ? "#1e293b" : "#94a3b8", marginTop:3 }}>{puerto}</span>
                            {!libre && (
                              <span style={{ fontSize:9.5, fontWeight:600, maxWidth:60, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap", color: suspendido ? "#dc2626" : "#64748b" }}>
                                {ocupantes[0].nombre?.split(" ")[0] || "—"}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  {bornePuertoInfoSB && (cajaBornesInfoSB.porPuerto[bornePuertoInfoSB] || []).length > 0 && (() => {
                    const cli = cajaBornesInfoSB.porPuerto[bornePuertoInfoSB][0];
                    const susp = String(cli.estado_servicio || "").toUpperCase() === "SUSPENDIDO";
                    return (
                      <div style={{ marginTop:12, background:"#fff", border:"1px solid #e2e8f0", borderRadius:14, padding:"12px 14px", boxShadow:"0 8px 24px rgba(15,23,42,0.08)" }}>
                        <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", gap:8 }}>
                          <div>
                            <div style={{ fontSize:13, fontWeight:800, color:"#0f172a" }}>{cli.nombre || "—"}</div>
                            <div style={{ fontSize:11, color:"#64748b" }}>Puerto {bornePuertoInfoSB} · DNI {cli.dni || "—"}</div>
                          </div>
                          <button type="button" onClick={() => setBornePuertoInfoSB(null)} style={{ background:"none", border:"none", color:"#94a3b8", cursor:"pointer", fontSize:16 }}>✕</button>
                        </div>
                        <div style={{ display:"flex", flexWrap:"wrap", gap:8, marginTop:10 }}>
                          <span style={{ fontSize:11, fontWeight:700, padding:"3px 9px", borderRadius:7, background: cli.precinto_codigo ? "#dcfce7" : "#fef3c7", color: cli.precinto_codigo ? "#15803d" : "#92400e" }}>
                            🏷️ {cli.precinto_codigo ? `Etiqueta ${cli.precinto_codigo}` : "Sin etiqueta confirmada"}
                          </span>
                          {susp ? (
                            <span style={{ fontSize:11, fontWeight:700, padding:"3px 9px", borderRadius:7, background:"#fee2e2", color:"#dc2626" }}>⛔ Suspendido</span>
                          ) : (
                            <span style={{ fontSize:11, fontWeight:700, padding:"3px 9px", borderRadius:7, background:"#dcfce7", color:"#15803d" }}>✓ {cli.estado_servicio || "ACTIVO"}</span>
                          )}
                        </div>
                      </div>
                    );
                  })()}
                  <div style={{ display:"flex", gap:14, flexWrap:"wrap", marginTop:12, fontSize:11, color:"#64748b" }}>
                    <span style={{ display:"flex", alignItems:"center", gap:4 }}><span style={{ width:9, height:9, borderRadius:3, background:"#16a34a", display:"inline-block" }} />Confirmado</span>
                    <span style={{ display:"flex", alignItems:"center", gap:4 }}><span style={{ width:9, height:9, borderRadius:3, background:"#f59e0b", display:"inline-block" }} />Sin confirmar</span>
                    <span style={{ display:"flex", alignItems:"center", gap:4 }}><span style={{ width:6, height:6, borderRadius:"50%", background:"#dc2626", display:"inline-block" }} />Suspendido</span>
                    <span style={{ display:"flex", alignItems:"center", gap:4 }}><span style={{ width:9, height:9, borderRadius:3, background:"#f1f5f9", border:"1px solid #e2e8f0", display:"inline-block" }} />Libre</span>
                  </div>
                  <button type="button" onClick={() => setNapPickerAbierto(false)}
                    style={{ marginTop:16, width:"100%", padding:"12px 0", background: ordenForm.puertoNap ? T.blue : "#e2e8f0", color: ordenForm.puertoNap ? "#fff" : "#94a3b8", border:"none", borderRadius:12, fontSize:14, fontWeight:800, cursor:"pointer" }}>
                    {ordenForm.puertoNap ? `Usar puerto ${ordenForm.puertoNap}` : "Toca un puerto libre"}
                  </button>
                </>
              ) : (
                <div style={{ fontSize:12, color:"#94a3b8" }}>Sin datos de bornes para esta caja.</div>
              )}
            </div>
          </div>
        </>
      )}

      {/* ── Zoom de foto de liquidacion ── */}
      {fotoZoomUrl && (
        <div style={{ position:"fixed", inset:0, background:"rgba(0,0,0,0.85)", zIndex:99999, display:"flex", alignItems:"center", justifyContent:"center", padding:16 }}
          onClick={() => setFotoZoomUrl(null)}>
          <img src={fotoZoomUrl} alt="Foto ampliada" style={{ maxWidth:"100%", maxHeight:"100%", borderRadius:8, objectFit:"contain" }} />
          <button onClick={() => setFotoZoomUrl(null)}
            style={{ position:"absolute", top:14, right:14, background:"rgba(255,255,255,0.2)", border:"none", color:"#fff", borderRadius:8, width:34, height:34, fontSize:18, cursor:"pointer", fontWeight:700 }}>
            ×
          </button>
        </div>
      )}

      {/* ── Mapa de zona de cobertura ── */}
      {showCoberturaModal && (
        <CoberturaMapaModal
          coordenadas={ordenForm.coordenadas}
          coordsLista={coordsLista}
          buscando={buscandoCoords}
          onClose={() => setShowCoberturaModal(false)}
          onReintentar={() => void extraerCoordsDeChat()}
          onSeleccionarCoord={(c) => { setOrdenForm(p => ({ ...p, coordenadas: c })); setCoordsLista([]); }}
          onEnviarSinCobertura={enviarMensajeSinCobertura}
          leadsPendientes={leadsPendientesSidebar}
          onNotificarLead={notificarLeadSidebar}
          promociones={promocionesActivas}
          onEnviarPromocion={enviarPromocionCliente}
          onEnviarPromocionBloque={enviarBloquePromocion}
          cajasNap={cajasNapSidebar}
        />
      )}

      {/* ── Modal selector de servicio (mismo DNI) ── */}
      {modalSelectorServicio && (
        <div style={{ position:"fixed", inset:0, background:"rgba(15,23,42,0.65)", zIndex:99999, display:"flex", alignItems:"center", justifyContent:"center", padding:14 }}
          onClick={() => setModalSelectorServicio(null)}>
          <div style={{ background: T.card, borderRadius:16, width:"100%", maxWidth:320, maxHeight:"80vh", overflow:"auto", boxShadow:"0 20px 50px rgba(0,0,0,0.3)" }}
            onClick={e => e.stopPropagation()}>
            <div style={{ background:T.blue, padding:"14px 16px", borderRadius:"16px 16px 0 0" }}>
              <div style={{ color:"#fff", fontWeight:800, fontSize:13 }}>Seleccionar servicio</div>
              <div style={{ color:T.border, fontSize:11, marginTop:2 }}>
                DNI {modalSelectorServicio.dni} — {modalSelectorServicio.servicios.length} servicio{modalSelectorServicio.servicios.length===1?"":"s"} encontrado{modalSelectorServicio.servicios.length===1?"":"s"}
              </div>
            </div>
            <div style={{ padding:12, display:"grid", gap:8 }}>
              {modalSelectorServicio.servicios.map((srv, i) => (
                <div key={i} onClick={() => { _aplicarClienteAOrdenForm(srv); setModalSelectorServicio(null); }}
                  style={{ textAlign:"left", padding:"10px 12px", background: T.bg, border:`2px solid ${T.border}`, borderRadius:10, cursor:"pointer" }}>
                  <div style={{ fontWeight:800, fontSize:12, color:T.navy }}>Usar: {srv.nombre || "Sin nombre"}</div>
                  <div style={{ fontSize:11, color:T.muted, marginTop:3, display:"flex", gap:8, flexWrap:"wrap" }}>
                    {srv.nodo && <span>📡 {srv.nodo}</span>}
                    {srv.usuario_nodo && <span>👤 {srv.usuario_nodo}</span>}
                    {srv.caja_nap && <span>📦 {srv.caja_nap}</span>}
                  </div>
                </div>
              ))}
              {modalSelectorServicio.permitirNuevo && (
                <div onClick={usarComoServicioNuevo}
                  style={{ textAlign:"left", padding:"10px 12px", background: T.greenLt || "#f0fdf4", border:"2px dashed #86efac", borderRadius:10, cursor:"pointer" }}>
                  <div style={{ fontWeight:800, fontSize:12, color:"#166534" }}>+ Es un servicio nuevo</div>
                  <div style={{ fontSize:11, color:"#15803d", marginTop:3 }}>Deja el formulario en blanco (solo nombre). Úsalo si es otra dirección/punto.</div>
                </div>
              )}
              <button onClick={() => setModalSelectorServicio(null)}
                style={{ marginTop:2, padding:9, background:"none", border:`1px solid ${T.border}`, borderRadius:8, fontSize:12, color:T.muted, cursor:"pointer" }}>
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Modal Cambio de Titularidad ── */}
      {showTitularModal && (
        <div style={{ position:"fixed", inset:0, background:"rgba(15,23,42,0.65)", zIndex:99999, display:"flex", alignItems:"center", justifyContent:"center", padding:14 }}
          onClick={() => !cambiandoTitular && setShowTitularModal(false)}>
          <div style={{ background: T.card, borderRadius:16, width:"100%", maxWidth:340, boxShadow:"0 20px 50px rgba(0,0,0,0.3)" }}
            onClick={e => e.stopPropagation()}>
            <div style={{ background:T.blue, padding:"14px 16px", borderRadius:"16px 16px 0 0" }}>
              <div style={{ color:"#fff", fontWeight:800, fontSize:13 }}>🔄 Cambio de titularidad</div>
              <div style={{ color:T.border, fontSize:11, marginTop:2 }}>
                {titularExito ? "Titular actualizado correctamente." : "El nodo, dirección y equipo se mantienen igual. Solo cambia el titular."}
              </div>
            </div>
            {!titularExito ? (
              <div style={{ padding:14, display:"grid", gap:10 }}>
                <div>
                  <label style={{ fontSize:11, fontWeight:600, color:T.muted, display:"block", marginBottom:3 }}>DNI o RUC nuevo titular</label>
                  <div style={{ display:"flex", gap:6 }}>
                    <input style={{ ...S.input, fontSize:13, flex:1 }} type="text" maxLength={11} placeholder="DNI (8) o RUC (11)"
                      value={titularForm.dni} onChange={e => setTitularForm(f => ({...f, dni: e.target.value.replace(/\D/g,"")}))} />
                    <button type="button" onClick={buscarDniTitular} disabled={buscandoDniTitular || !tipoDocumento(titularForm.dni)}
                      style={{ ...S.btnSm(T.blue), fontSize:12, whiteSpace:"nowrap", opacity:(buscandoDniTitular || !tipoDocumento(titularForm.dni))?0.5:1 }}>
                      {buscandoDniTitular ? "..." : "🔍 Buscar"}
                    </button>
                  </div>
                </div>
                <div>
                  <label style={{ fontSize:11, fontWeight:600, color:T.muted, display:"block", marginBottom:3 }}>Nombre nuevo titular</label>
                  <input style={{ ...S.input, fontSize:13 }} type="text" placeholder="Ej: RAMIREZ GARCIA, JUAN CARLOS"
                    value={titularForm.nombre} onChange={e => setTitularForm(f => ({...f, nombre: e.target.value}))} />
                </div>
                <div>
                  <label style={{ fontSize:11, fontWeight:600, color:T.muted, display:"block", marginBottom:3 }}>Celular <span style={{fontWeight:400}}>(opcional)</span></label>
                  <input style={{ ...S.input, fontSize:13 }} type="text" placeholder="Ej: 987654321"
                    value={titularForm.celular} onChange={e => setTitularForm(f => ({...f, celular: e.target.value}))} />
                </div>
                <div>
                  <label style={{ fontSize:11, fontWeight:600, color:T.muted, display:"block", marginBottom:3 }}>Correo <span style={{fontWeight:400}}>(opcional)</span></label>
                  <input style={{ ...S.input, fontSize:13 }} type="email" placeholder="Ej: cliente@correo.com"
                    value={titularForm.correo} onChange={e => setTitularForm(f => ({...f, correo: e.target.value}))} />
                </div>
                <div style={{ display:"flex", gap:8, marginTop:4 }}>
                  <button onClick={() => setShowTitularModal(false)} disabled={cambiandoTitular}
                    style={{ flex:1, padding:9, background:"none", border:`1px solid ${T.border}`, borderRadius:8, fontSize:12, color:T.muted, cursor:"pointer" }}>
                    Cancelar
                  </button>
                  <button onClick={cambiarTitularidad} disabled={cambiandoTitular}
                    style={{ flex:1, padding:9, background:T.blue, border:"none", borderRadius:8, fontSize:12, fontWeight:700, color:"#fff", cursor:"pointer", opacity:cambiandoTitular?0.6:1 }}>
                    {cambiandoTitular ? "Guardando..." : "Confirmar cambio"}
                  </button>
                </div>
              </div>
            ) : (
              <div style={{ padding:14, display:"grid", gap:10 }}>
                <div style={{ background:T.greenLt || "#f0fdf4", border:"1px solid #86efac", borderRadius:8, padding:"10px 12px" }}>
                  <div style={{ fontSize:12, fontWeight:700, color:"#166534" }}>✅ {titularExito.nombre}</div>
                  <div style={{ fontSize:11, color:"#15803d", marginTop:2 }}>DNI {titularExito.dni}</div>
                </div>
                <button onClick={enviarSmsBienvenidaTitular} disabled={enviandoSmsTitular || titularSmsEnviado}
                  style={{ padding:9, background: titularSmsEnviado ? "#16a34a" : "#7c3aed", border:"none", borderRadius:8, fontSize:12, fontWeight:700, color:"#fff", cursor:"pointer", opacity:enviandoSmsTitular?0.6:1 }}>
                  {enviandoSmsTitular ? "Enviando..." : titularSmsEnviado ? "✓ SMS enviado" : "💬 Enviar SMS Bienvenida"}
                </button>
                <button onClick={() => { setShowTitularModal(false); setTitularExito(null); }}
                  style={{ padding:9, background:"none", border:`1px solid ${T.border}`, borderRadius:8, fontSize:12, color:T.muted, cursor:"pointer" }}>
                  Cerrar
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Splash selección de agente (obligatorio) ── */}
      {!agente && <SplashAgente onSelect={nombre => {
        setAgente(nombre);
        setStoredAgente(nombre);
      }} />}

      {/* ── Splashes ── */}
      {agente && !contact && <Splash loading={false} onRetry={() => {
        const send = () => { try { window.parent.postMessage({ event: "iFrameLoaded" }, "*"); } catch (e) {} };
        send();
        [700, 1600, 2800, 4200].forEach(ms => setTimeout(() => { if (!contactLoadedRef.current) send(); }, ms));
        setTimeout(() => { if (!contactLoadedRef.current) window.location.reload(); }, 6000);
      }} />}
      {agente && contact && loading && <Splash loading={true} />}

      {/* ── Debug overlay — visible siempre mientras no llega el contacto, para diagnosticar el atasco sin necesitar ?debug en la URL ── */}
      {!contact && (
        <div style={{ position:"fixed", bottom:0, left:0, right:0, background:"rgba(0,0,0,0.85)", color:"#0f0", fontFamily:"monospace", fontSize:10, padding:10, zIndex:9999, maxHeight:200, overflowY:"auto" }}>
          <div style={{ color:"#ff0", marginBottom:4 }}>DEBUG — mensajes recibidos:</div>
          {debugMsgs.length === 0 && <div style={{ color:"#888" }}>Ningún mensaje aún. Esperando postMessage...</div>}
          {debugMsgs.map((m,i) => <div key={i} style={{ marginBottom:3, wordBreak:"break-all" }}><span style={{ color:"#888" }}>[{m.origin}]</span> {m.data}</div>)}
        </div>
      )}

      {/* ── Contenido ── */}
      {(!contact || loading) ? null : (
      <div style={{ padding:"0 0 4px" }}>

      {/* ══ TOPBAR minimalista ══ */}
      <div style={{ display:"flex", alignItems:"center", gap:8, padding:"8px 12px", borderBottom:`1px solid ${T.border}`, background:T.card }}>
        <img src={logoAmericanet} alt="Americanet" style={{ height:16, filter: isDark ? "brightness(0) invert(1) opacity(0.55)" : "brightness(0) saturate(0) brightness(0.35)", opacity:0.5 }} />
        <span style={{ fontSize:11, color:T.muted, fontWeight:600, letterSpacing:"0.2px" }}>Panel de Agentes</span>
        <div style={{ flex:1 }} />
        <button onClick={toggleTheme} title={isDark ? "Modo claro" : "Modo oscuro"}
          style={{ ...S.btnOut, fontSize:12, padding:"3px 8px", lineHeight:1 }}>
          {isDark ? "☀️" : "🌙"}
        </button>
        {convId && (
          <div style={{ display:"flex", alignItems:"center", gap:5 }} title="Pausa/libera el bot de Ventas SOLO en esta conversación -- mismo efecto que un asesor escribiendo o resolviendo el chat, pero sin depender de que ese aviso le llegue bien al bot">
            <button onClick={async () => {
              try {
                const res = await fetch(PROXY_URL, { method:"POST", headers:{ "Content-Type":"application/json" },
                  body: JSON.stringify({ accion:"BotPagosV3EstadoConv", payload:{ conv_id: convId, accion:"pausar" } }) });
                const json = await res.json().catch(() => ({}));
                if (!res.ok || !json.ok) throw new Error(json?.error || "Error");
                notify("⏸ Bot pausado en esta conversación");
              } catch (err) { notify("Error al pausar: " + (err?.message || err), false); }
            }} style={{ ...S.btnOut, fontSize:10, padding:"2px 7px" }}>⏸ Pausar bot</button>
            <button onClick={async () => {
              try {
                const res = await fetch(PROXY_URL, { method:"POST", headers:{ "Content-Type":"application/json" },
                  body: JSON.stringify({ accion:"BotPagosV3EstadoConv", payload:{ conv_id: convId, accion:"liberar" } }) });
                const json = await res.json().catch(() => ({}));
                if (!res.ok || !json.ok) throw new Error(json?.error || "Error");
                notify("▶ Bot liberado en esta conversación");
              } catch (err) { notify("Error al liberar: " + (err?.message || err), false); }
            }} style={{ ...S.btnOut, fontSize:10, padding:"2px 7px" }}>▶ Liberar bot</button>
            {/* A diferencia de Pausar/Liberar (solo esta conversacion, y
                vuelve a activarse si se resuelve o con el tiempo), esto
                bloquea el NUMERO permanentemente en bot_pagos_v3_config
                (numeros_bloqueados) -- el bot no se reactiva solo, ni al
                resolver ni pasadas 24h, hasta que alguien lo quite desde
                el panel "Números bloqueados" del sidebar. Formulario
                inline (no window.prompt/confirm -- esos dialogos nativos
                no son confiables dentro del iframe embebido de Chatwoot,
                bug real: funciono la primera vez y despues dejo de abrir,
                2026-10-26). */}
            <button
              title="Bloquea este número PERMANENTEMENTE para el bot (no solo esta conversación) -- pide clave"
              onClick={() => { setBloqueoClave(""); setBloqueoAbierto(v => !v); }}
              style={{ ...S.btnOut, fontSize:10, padding:"2px 7px", color:"#dc2626", borderColor:"#dc2626" }}
            >🚫 Bloquear</button>
          </div>
        )}
        {bloqueoAbierto && contact?.phone_number && (
          <div style={{ position:"fixed", top:34, right:8, zIndex:10000, background:T.card, border:`1px solid ${T.border}`, borderRadius:8, padding:10, boxShadow:"0 4px 16px rgba(0,0,0,0.25)", display:"flex", flexDirection:"column", gap:6, width:230 }}>
            <div style={{ fontSize:11, color:T.muted }}>Bloquear <b>{contact.phone_number}</b> permanentemente. El bot no le responde más hasta que lo quites desde "Números bloqueados".</div>
            <input
              type="password"
              autoFocus
              value={bloqueoClave}
              onChange={e => setBloqueoClave(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter") document.getElementById("btn-confirmar-bloqueo")?.click(); if (e.key === "Escape") setBloqueoAbierto(false); }}
              placeholder="Clave..."
              style={{ fontSize:12, padding:"5px 8px", borderRadius:6, border:`1px solid ${T.border}`, background:T.bg, color:T.navy }}
            />
            <div style={{ display:"flex", gap:6, justifyContent:"flex-end" }}>
              <button onClick={() => setBloqueoAbierto(false)} style={{ ...S.btnOut, fontSize:11, padding:"3px 9px" }}>Cancelar</button>
              <button
                id="btn-confirmar-bloqueo"
                disabled={bloqueoBusy || !bloqueoClave}
                onClick={async () => {
                  if (bloqueoClave !== "madrid0021") { notify("Clave incorrecta", false); return; }
                  setBloqueoBusy(true);
                  try {
                    const { data } = await supabase.from("bot_pagos_v3_config").select("numeros_bloqueados").eq("id", 1).maybeSingle();
                    const lista = (data?.numeros_bloqueados || "").split(",").map(s => s.trim()).filter(Boolean);
                    // Comparar por los ultimos 9 digitos (mismo criterio que
                    // numeroBloqueado() en server.mjs) -- una comparacion
                    // exacta de string no detectaba que ya estaba bloqueado
                    // si se habia guardado con otro formato (con/sin +51,
                    // espacios), dejaba "agregar" un duplicado sin avisar.
                    const last9 = (s) => String(s || "").replace(/\D/g, "").slice(-9);
                    if (lista.some(n => last9(n) === last9(contact.phone_number))) { notify("Ese número ya estaba bloqueado"); setBloqueoAbierto(false); return; }
                    const { error } = await supabase.from("bot_pagos_v3_config").upsert({ id: 1, numeros_bloqueados: [...lista, contact.phone_number].join(", "), actualizado_en: new Date().toISOString() }, { onConflict: "id" });
                    if (error) throw error;
                    notify("🚫 Número bloqueado permanentemente");
                    setBloqueoAbierto(false);
                  } catch (err) { notify("Error al bloquear: " + (err?.message || err), false); }
                  finally { setBloqueoBusy(false); }
                }}
                style={{ ...S.btnOut, fontSize:11, padding:"3px 9px", background:"#dc2626", color:"#fff", borderColor:"#dc2626", opacity: (bloqueoBusy || !bloqueoClave) ? 0.6 : 1 }}
              >{bloqueoBusy ? "..." : "Confirmar"}</button>
            </div>
          </div>
        )}
        {agente && (
          <div style={{ display:"flex", alignItems:"center", gap:5 }}>
            <span style={{ background:T.accent, color:T.blue, borderRadius:4, padding:"2px 8px", fontSize:11, fontWeight:600, border:`1px solid ${T.border}` }}>
              {agente}
            </span>
            <button onClick={() => { setAgente(""); clearStoredAgente(); }}
              style={{ ...S.btnOut, fontSize:10, padding:"2px 7px" }}>
              Cambiar
            </button>
          </div>
        )}
      </div>

      {/* ── Notificación centrada, animada ── */}
      {msg && (
        <div style={{ position:"fixed", inset:0, zIndex:9999, display:"flex",
          alignItems:"center", justifyContent:"center", pointerEvents:"none" }}>
          <div style={{ position:"absolute", inset:0, background:"rgba(10,10,26,0.28)",
            animation:`${msgLeaving ? "sbToastBackdropOut" : "sbToastBackdropIn"} .25s ease both` }} />
          <div style={{ position:"relative", background:T.card, borderRadius:16, padding:"22px 26px",
            minWidth:190, maxWidth:260, boxShadow:"0 18px 40px rgba(0,0,0,0.28)",
            border:`1px solid ${T.border}`, display:"flex", flexDirection:"column",
            alignItems:"center", gap:10, textAlign:"center",
            animation:`${msgLeaving ? "sbToastCardOut .22s ease both" : "sbToastCardIn .42s cubic-bezier(.34,1.56,.64,1) both"}` }}>
            <div style={{ width:56, height:56, borderRadius:"50%", position:"relative",
              background: msg.ok ? T.greenLt : T.redLt,
              display:"flex", alignItems:"center", justifyContent:"center",
              animation:"sbToastRingIn .35s ease both .05s" }}>
              {msg.ok && !msgLeaving && [0,60,120,180,240,300].map((deg) => {
                const rad = (deg * Math.PI) / 180;
                const dist = 30;
                return (
                  <span key={deg} className="sb-particle"
                    style={{ background:T.green,
                      "--px": `${Math.cos(rad) * dist}px`, "--py": `${Math.sin(rad) * dist}px` }} />
                );
              })}
              {msg.ok ? (
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none">
                  <path d="M5 13l4.5 4.5L19 7" stroke={T.green} strokeWidth="3"
                    strokeLinecap="round" strokeLinejoin="round"
                    strokeDasharray="34" strokeDashoffset="34"
                    style={{ animation:"sbToastCheckDraw .4s ease forwards .18s" }} />
                </svg>
              ) : (
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none">
                  <path d="M6 6l12 12" stroke={T.red} strokeWidth="3" strokeLinecap="round"
                    strokeDasharray="20" strokeDashoffset="20"
                    style={{ animation:"sbToastXDraw1 .25s ease forwards .18s" }} />
                  <path d="M18 6L6 18" stroke={T.red} strokeWidth="3" strokeLinecap="round"
                    strokeDasharray="20" strokeDashoffset="20"
                    style={{ animation:"sbToastXDraw2 .25s ease forwards .35s" }} />
                </svg>
              )}
            </div>
            <div style={{ fontSize:13, fontWeight:700, color:T.navy, lineHeight:1.35 }}>
              {msg.text}
            </div>
          </div>
        </div>
      )}

      {/* ── Error + búsqueda flexible ── */}
      {(error || modoBusquedaManual) && !cliente && (
        <div style={{ margin:"8px", ...S.card, padding:"14px 16px" }}>
          {error ? (
            <>
              <div style={{ fontWeight:700, color:T.red, fontSize:13, marginBottom:3 }}>Cliente no encontrado</div>
              <div style={{ fontSize:11, color:T.muted, marginBottom:12 }}>
                Número <strong>{contact?.phone_number}</strong> no está registrado en Mikrowisp.
              </div>
            </>
          ) : (
            <div style={{ fontWeight:700, color:T.navy, fontSize:13, marginBottom:12 }}>Buscar otro cliente</div>
          )}
          <div style={{ fontWeight:600, fontSize:12, color:T.navy, marginBottom:6 }}>Buscar por DNI o nombre</div>
          <div style={{ display:"flex", gap:6, marginBottom:8 }}>
            <input style={{ ...S.input, flex:1 }} type="text"
              placeholder="DNI o nombre (parcial)" value={dniBusq}
              onChange={e => { setDniBusq(e.target.value); setDniResultados([]); setDniSel(null); }}
              onKeyDown={e => e.key === "Enter" && buscarPorDni()} />
            <button onClick={buscarPorDni} disabled={dniBuscando}
              style={{ ...S.btnSm(T.blue), padding:"8px 14px", opacity:dniBuscando?0.6:1 }}>
              {dniBuscando ? "..." : "Buscar"}
            </button>
          </div>
          {dniResultados.length > 0 && (
            <div style={{ border:`1px solid ${T.border}`, borderRadius:6, overflow:"hidden", marginBottom:8 }}>
              {dniResultados.map((row, idx) => {
                const esLocal = row._tipo === "local";
                const sel = dniSel?._tipo === row._tipo && dniSel?.nodo === row.nodo &&
                  (esLocal ? dniSel?.id === row.id : dniSel?.mikrowisp_id === row.mikrowisp_id);
                return (
                  <div key={`${row._tipo}-${esLocal ? row.id : row.mikrowisp_id}-${row.nodo}`} onClick={() => setDniSel(sel ? null : row)}
                    style={{ background: sel ? T.accent : idx % 2 === 0 ? "#fff" : T.bg,
                      borderBottom: idx < dniResultados.length - 1 ? `1px solid ${T.border}` : "none",
                      padding:"8px 12px", cursor:"pointer",
                      borderLeft: sel ? `3px solid ${T.blue}` : "3px solid transparent" }}>
                    <div style={{ display:"flex", alignItems:"center", gap:6 }}>
                      <span style={{ fontWeight:600, fontSize:12, color:T.navy }}>{row.nombre}</span>
                      {esLocal && (
                        <span style={{ fontSize:9, fontWeight:700, padding:"1px 6px", borderRadius:999, background:"#fef9c3", color:"#854d0e" }}>
                          Sin Mikrowisp
                        </span>
                      )}
                    </div>
                    {esLocal ? (
                      <div style={{ fontSize:11, color:T.muted, marginTop:1 }}>
                        DNI {row.dni} · Nodo {row.nodo || "—"} · <span style={{ color: row.estado_servicio==="ACTIVO"?T.green:T.red }}>{row.estado_servicio || "sin estado"}</span>
                      </div>
                    ) : (
                      <div style={{ fontSize:11, color:T.muted, marginTop:1 }}>
                        DNI {row.cedula} · #{row.mikrowisp_id} · Nodo {row.nodo} · <span style={{ color: row.estado==="ACTIVO"?T.green:T.red }}>{row.estado}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {dniSel && dniSel._tipo === "local" && (
            <div style={{ display:"flex", flexDirection:"column", gap:6 }}>
              <button onClick={() => verInfoClienteLocal(dniSel)} className="sb-btn-action"
                style={{ ...S.btn(T.blue) }}>Ver información del cliente</button>
              {contact?.phone_number && (
                <button onClick={() => agregarTelefonoLocal(dniSel)} disabled={agregando} className="sb-btn-action"
                  style={{ ...S.btn(T.green), opacity:agregando?0.6:1 }}>
                  {agregando ? "Guardando..." : `Agregar ${contact.phone_number} a este cliente`}
                </button>
              )}
            </div>
          )}
          {dniSel && dniSel._tipo !== "local" && (
            <div style={{ display:"flex", flexDirection:"column", gap:6 }}>
              <button onClick={() => verInfoCliente(dniSel)} className="sb-btn-action"
                style={{ ...S.btn(T.blue) }}>Ver información del cliente</button>
              {contact?.phone_number && (
                <>
                  <label style={{ display:"flex", alignItems:"center", gap:6, fontSize:11, color:T.muted, cursor:"pointer" }}>
                    <input type="checkbox" checked={agregarTelMkw} onChange={e=>setAgregarTelMkw(e.target.checked)} />
                    Actualizar también en Mikrowisp
                  </label>
                  <button onClick={agregarTelefono} disabled={agregando} className="sb-btn-action"
                    style={{ ...S.btn(T.green), opacity:agregando?0.6:1 }}>
                    {agregando ? "Guardando..." : `Agregar ${contact.phone_number} a este cliente`}
                  </button>
                </>
              )}
            </div>
          )}

          {/* ── Mini-wizard Mikrowisp ── */}
          <div style={{ marginBottom: mwOpen ? 8 : 0 }}>
            <ActionBtn isDark={isDark} icon={Rocket} color="#1d4ed8" label="Setup Mikrowisp" active={mwOpen} activeLabel="Cerrar Setup Mikrowisp" activeColor="#64748b"
              onClick={() => { setMwOpen(v=>!v); if(!mwOpen) { setMwStep(0); setMwCliSupa(null); setMwMsg(""); } }} />
          </div>

          {mwOpen && (
            <div style={{ border:`1.5px solid #fcd34d`, borderRadius:8, overflow:"hidden", marginBottom:8 }}>
              {/* Header pasos */}
              <div style={{ background:"#fffbeb", padding:"8px 12px", borderBottom:`1px solid #fcd34d`, display:"flex", gap:2 }}>
                {["Buscar","Agregar","Servicio","Facturas","Sync"].map((s,i) => (
                  <div key={i} style={{ flex:1, textAlign:"center", fontSize:9, fontWeight:700,
                    color: mwStep===i?"#d97706": mwStep>i?"#16a34a":"#94a3b8",
                    borderBottom:`2px solid ${mwStep===i?"#d97706":mwStep>i?"#16a34a":"transparent"}`, paddingBottom:4 }}>
                    {mwStep>i?"✓":""}{s}
                  </div>
                ))}
              </div>

              <div style={{ padding:"12px" }}>

                {/* PASO 0 — Buscar */}
                {mwStep===0 && (
                  <div style={{ display:"grid", gap:8 }}>
                    <div style={{ fontSize:11, color:"#92400e" }}>
                      Pendientes MW — Nod_01 · Nod_03 · Nod_04 · sin registrar
                    </div>
                    {/* DNI / nombre */}
                    <input style={{ ...S.input, fontSize:12 }} placeholder="DNI o nombre (opcional)..."
                      value={mwBusqVal} onChange={e=>setMwBusqVal(e.target.value)}
                      onKeyDown={e=>e.key==="Enter" && mwBuscarEnClientes()} />
                    {/* Rango fechas */}
                    <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:6 }}>
                      <div>
                        <label style={{ ...S.label }}>Desde</label>
                        <input type="date" style={{ ...S.input, fontSize:12 }}
                          value={mwBusqDesde} onChange={e=>setMwBusqDesde(e.target.value)} />
                      </div>
                      <div>
                        <label style={{ ...S.label }}>Hasta</label>
                        <input type="date" style={{ ...S.input, fontSize:12 }}
                          value={mwBusqHasta} onChange={e=>setMwBusqHasta(e.target.value)} />
                      </div>
                    </div>
                    <button onClick={() => { setMwBusqEliminados(v=>!v); setMwResultados([]); setMwMsg(""); }}
                      style={{ ...S.btnOut, fontSize:11, color: mwBusqEliminados?"#dc2626":"#92400e", borderColor: mwBusqEliminados?"#fca5a5":"#fcd34d", background: mwBusqEliminados?"#fff5f5":"#fffbeb" }}>
                      {mwBusqEliminados ? "✕ Ocultar eliminados" : "🗑 Ver eliminados de MW"}
                    </button>
                    <button onClick={mwBuscarEnClientes} disabled={mwBusqLoad||(!mwBusqVal.trim()&&!mwBusqDesde&&!mwBusqHasta)}
                      style={{ ...S.btn(mwBusqEliminados?"#dc2626":T.blue), opacity:(mwBusqLoad||(!mwBusqVal.trim()&&!mwBusqDesde&&!mwBusqHasta))?0.5:1 }}>
                      {mwBusqLoad?"Buscando...": mwBusqEliminados?"🔍 Buscar eliminados":"🔍 Buscar pendientes"}
                    </button>
                    {/* Lista resultados */}
                    {mwResultados.length > 0 && (
                      <div style={{ border:`1px solid ${mwBusqEliminados?"#fca5a5":"#fcd34d"}`, borderRadius:6, overflow:"hidden" }}>
                        <div style={{ padding:"6px 10px", background: mwBusqEliminados?"#fff5f5":"#fffbeb", borderBottom:`1px solid ${mwBusqEliminados?"#fca5a5":"#fcd34d"}`, fontSize:10, fontWeight:700, color: mwBusqEliminados?"#dc2626":"#92400e" }}>
                          {mwResultados.length} {mwBusqEliminados?"eliminado":"pendiente"}{mwResultados.length!==1?"s":""} — click para seleccionar
                        </div>
                        {mwResultados.map((c, i) => (
                          <div key={c.id||c.dni} onClick={() => mwSeleccionarCliente(c)}
                            style={{ padding:"8px 10px", cursor:"pointer", background: i%2===0?"#fff":"#fffbeb",
                              borderBottom: i<mwResultados.length-1?`1px solid #fde68a`:"none",
                              display:"flex", justifyContent:"space-between", alignItems:"center" }}>
                            <div>
                              <div style={{ fontWeight:700, fontSize:12, color:"#0f172a" }}>{c.nombre}</div>
                              <div style={{ fontSize:10, color:"#64748b", marginTop:1 }}>
                                DNI {c.dni} · <span style={{ color:T.blue, fontWeight:600 }}>{c.nodo}</span> · {String(c.fecha_registro||"").split("T")[0]}
                              </div>
                            </div>
                            <span style={{ fontSize:10, color:"#d97706", fontWeight:700 }}>Setup →</span>
                          </div>
                        ))}
                      </div>
                    )}
                    {mwMsg && <div style={{ fontSize:11, color:T.red, fontWeight:600 }}>{mwMsg}</div>}
                  </div>
                )}

                {/* PASO 1 — Confirmar cliente y agregar a MW */}
                {mwStep===1 && mwCliSupa && (
                  <div style={{ display:"grid", gap:8 }}>
                    <div style={{ background:"#f0f9ff", border:`1px solid #bae6fd`, borderRadius:6, padding:"10px 12px" }}>
                      <div style={{ fontWeight:800, fontSize:13, color:"#0f172a", marginBottom:4 }}>{mwCliSupa.nombre}</div>
                      <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:"3px 12px", fontSize:11, color:"#475569" }}>
                        <span onClick={() => copiarAlPortapapeles(mwCliSupa.dni, "DNI")} title="Click para copiar DNI" style={{ cursor:"pointer" }}>DNI: <strong>{mwCliSupa.dni}</strong></span>
                        <span>Nodo: <strong>{mwCliSupa.nodo}</strong></span>
                        <span>Plan: <strong>{mwCliSupa.velocidad||"—"}</strong></span>
                        <span>S/: <strong>{mwCliSupa.precio_plan||"—"}</strong></span>
                        {mwCliSupa.celular && <span style={{gridColumn:"1/-1"}}>Tel: <strong>{mwCliSupa.celular}</strong></span>}
                        {mwCliSupa.direccion && <span style={{gridColumn:"1/-1"}}>Dir: <strong>{mwCliSupa.direccion}</strong></span>}
                        {mwCliSupa.email && <span style={{gridColumn:"1/-1"}}>Email: <strong>{mwCliSupa.email}</strong></span>}
                      </div>
                    </div>
                    {!MW_NODOS_OK.includes(String(mwCliSupa.nodo||"")) && (
                      <div style={{ background:"#fef9c3", border:`1px solid #fde047`, borderRadius:6, padding:"8px 10px", fontSize:11, color:"#854d0e", fontWeight:600 }}>
                        ⚠ Nodo {mwCliSupa.nodo} no habilitado para Mikrowisp (solo Nod_01, Nod_03, Nod_04).
                      </div>
                    )}
                    {MW_NODOS_OK.includes(String(mwCliSupa.nodo||"")) && (
                      <button onClick={mwAgregarMkw} disabled={mwAgregando}
                        style={{ ...S.btn("#f59e0b"), opacity:mwAgregando?0.6:1 }}>
                        {mwAgregando?"Agregando...":"➕ Agregar a Mikrowisp"}
                      </button>
                    )}
                    <button onClick={()=>{setMwStep(0);setMwCliSupa(null);setMwMsg("");}}
                      style={{ ...S.btnOut, textAlign:"center" }}>← Volver</button>
                    {mwMsg && <div style={{ fontSize:11, color:T.red, fontWeight:600 }}>{mwMsg}</div>}
                  </div>
                )}

                {/* Panel liquidaciones — visible en pasos 2 y 3 */}
                {(mwStep===2 || mwStep===3) && mwWizardLiq.length > 0 && (
                  <div style={{ background:T.accent, border:"1.5px solid #d8b4fe", borderRadius:10, padding:"10px 14px", marginBottom:4 }}>
                    <div style={{ fontSize:10, fontWeight:800, color:T.blue, textTransform:"uppercase", letterSpacing:"0.06em", marginBottom:8 }}>📋 Liquidaciones del cliente</div>
                    <div style={{ display:"grid", gap:6 }}>
                      {mwWizardLiq.map((l,i) => {
                        const cobrado = l.cobro_realizado===true || l.cobro_realizado==="SI" || l.cobro_realizado===1;
                        return (
                          <div key={i} style={{ background:"#fff", border:`1px solid ${cobrado?"#86efac":"#fde047"}`, borderRadius:8, padding:"8px 10px" }}>
                            <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center" }}>
                              <div style={{ display:"flex", gap:6, alignItems:"center" }}>
                                <span style={{ fontWeight:800, fontSize:12, color:T.blue }}>{l.codigo}</span>
                                <span style={{ fontSize:10, background: cobrado?"#dcfce7":"#fef9c3", color: cobrado?"#15803d":"#854d0e", padding:"1px 6px", borderRadius:99, fontWeight:700 }}>{cobrado?"✓ Cobrado":"Pendiente"}</span>
                              </div>
                              {l.monto_cobrado && <span style={{ fontWeight:800, fontSize:12, color: cobrado?"#16a34a":"#92400e" }}>S/{l.monto_cobrado}</span>}
                            </div>
                            <div style={{ fontSize:11, color:"#64748b", marginTop:3, display:"flex", gap:8, flexWrap:"wrap" }}>
                              {l.tipo_actuacion && <span>{l.tipo_actuacion}</span>}
                              {l.medio_pago && <span>· {l.medio_pago}</span>}
                              {l.tecnico_liquida && <span>· {l.tecnico_liquida}</span>}
                              {l.fecha_liquidacion && <span>· {String(l.fecha_liquidacion).slice(0,10)}</span>}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* PASO 2 — Crear servicio */}
                {mwStep===2 && (
                  <div style={{ display:"grid", gap:8 }}>
                    <div style={{ fontSize:11, fontWeight:700, color:"#16a34a" }}>✓ Cliente en Mikrowisp (ID: {mwMkwId})</div>
                    <div>
                      <label style={{ ...S.label }}>Plan *</label>
                      <select style={S.select} value={mwForm.id_perfil} onChange={e=>{
                        const pid=e.target.value; const pl=mwPerfiles.find(p=>String(p.id)===pid);
                        setMwForm(f=>({...f,id_perfil:pid,costo:pl?String(pl.costo):f.costo}));
                      }}>
                        <option value="">— Seleccionar plan —</option>
                        {mwPerfiles.map(p=><option key={p.id} value={p.id}>{p.plan} — S/{p.costo}</option>)}
                      </select>
                    </div>
                    <div>
                      <label style={{ ...S.label }}>Rango IPv4 *</label>
                      <select style={S.select} value={mwForm.id_red_ipv4} onChange={e=>setMwForm(f=>({...f,id_red_ipv4:e.target.value}))}>
                        <option value="">— Seleccionar rango —</option>
                        {mwRedes.map(r=><option key={r.id} value={r.id}>{r.red} ({r.disponibles??'?'} disp.)</option>)}
                      </select>
                    </div>
                    {mwPlantillas.length > 0 && (
                      <div>
                        <label style={{ ...S.label }}>Plantilla de facturación *</label>
                        <select style={S.select} value={mwPlantillaId} onChange={e=>setMwPlantillaId(Number(e.target.value))}>
                          {mwPlantillas.map(p => {
                            const cfg = p.datos?.config || {};
                            return <option key={p.id} value={p.id}>{p.nombre} — Día pago: {cfg.diapago} · Corte: {cfg.corteautomatico} días · {cfg.tipopago==="0"?"Prepago":"Postpago"}</option>;
                          })}
                        </select>
                      </div>
                    )}
                    <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:6 }}>
                      <div>
                        <label style={{ ...S.label }}>Fecha instalación</label>
                        <input type="date" style={{...S.input,fontSize:12}} value={mwForm.fecha_instalacion} onChange={e=>setMwForm(f=>({...f,fecha_instalacion:e.target.value}))} />
                      </div>
                      <div>
                        <label style={{ ...S.label }}>Costo mensual S/</label>
                        <input type="number" style={{...S.input,fontSize:12}} value={mwForm.costo} onChange={e=>setMwForm(f=>({...f,costo:e.target.value}))} />
                      </div>
                      <div>
                        <label style={{ ...S.label }}>Router MikroWisp (ID)</label>
                        <input style={{...S.input,fontSize:12}} value={mwForm.routerId} onChange={e=>setMwForm(f=>({...f,routerId:e.target.value.replace(/\D/g,"")}))}
                          onBlur={e=>{ if(e.target.value) void mwCargarPerfiles(mwCliSupa?.nodo, mwMkwId, mwCliSupa?.vlan, e.target.value); }}
                          placeholder="10" />
                        <div style={{ fontSize:10, color:T.muted, marginTop:2 }}>Al cambiarlo se recargan planes y rangos IPv4 de ese router</div>
                      </div>
                      <div>
                        <label style={{ ...S.label }}>Usuario PPP</label>
                        <input style={{...S.input,fontSize:12}} value={mwForm.userppp} onChange={e=>setMwForm(f=>({...f,userppp:e.target.value}))} />
                      </div>
                      <div>
                        <label style={{ ...S.label }}>Contraseña PPP</label>
                        <input style={{...S.input,fontSize:12}} value={mwForm.passppp} onChange={e=>setMwForm(f=>({...f,passppp:e.target.value}))} />
                      </div>
                    </div>
                    <div>
                      <label style={{ ...S.label }}>IP asignada <span style={{fontWeight:400,textTransform:"none"}}>(opcional)</span></label>
                      <div style={{ display:"flex", gap:6 }}>
                        <input style={{...S.input,fontSize:12,fontFamily:"monospace",flex:1}} placeholder="192.168.x.x" value={mwForm.ip} onChange={e=>setMwForm(f=>({...f,ip:e.target.value}))} />
                        <button onClick={mwBuscarIpMikrotik} disabled={mwIpLoad||!mwForm.userppp}
                          style={{ padding:"8px 10px", background:mwIpLoad?"#d1fae5":"#f0fdf4", border:"1.5px solid #86efac", borderRadius:8, fontSize:11, fontWeight:700, color:"#15803d", cursor:"pointer", whiteSpace:"nowrap", opacity:(!mwForm.userppp)?0.5:1 }}>
                          {mwIpLoad?"...":"🔍 IP MikroTik"}
                        </button>
                      </div>
                    </div>
                    <div>
                      <label style={{ ...S.label }}>Coordenadas <span style={{fontWeight:400,textTransform:"none"}}>(opcional)</span></label>
                      <input style={{...S.input,fontSize:11,fontFamily:"monospace"}} placeholder="-16.438490, -71.598208" value={mwForm.coordenadas} onChange={e=>setMwForm(f=>({...f,coordenadas:e.target.value}))} />
                    </div>
                    <button onClick={mwCrearServicio} disabled={mwCreandoSvc||!mwForm.id_perfil||!mwForm.id_red_ipv4}
                      style={{ ...S.btn("#16a34a"), opacity:(mwCreandoSvc||!mwForm.id_perfil||!mwForm.id_red_ipv4)?0.5:1 }}>
                      {mwCreandoSvc?"Creando servicio...":"✓ Crear Servicio"}
                    </button>
                    {mwMsg && <div style={{ fontSize:11, color:T.red, fontWeight:600 }}>{mwMsg}</div>}
                  </div>
                )}

                {/* PASO 3 — Facturas */}
                {mwStep===3 && (() => {
                  const c = T.blue, bo = T.border;
                  const empresa = mwEsDim(mwCliSupa?.nodo) ? "dimfiber" : "americanet";
                  const pasarelas = PASARELAS[empresa] || PASARELAS.americanet;
                  // Cálculo prorrateo
                  const instDate = mwProrrFecha ? new Date(mwProrrFecha + "T00:00:00") : null;
                  const venceDate = mwProrrVence ? new Date(mwProrrVence + "T00:00:00") : null;
                  const prec = parseFloat(mwProrrPrec) || 0;
                  let diasSvc = 0, diasPer = 0, montoAuto = "";
                  if (instDate && venceDate && venceDate > instDate) {
                    diasSvc = Math.round((venceDate - instDate) / 86400000);
                    const ini = new Date(venceDate); ini.setMonth(ini.getMonth() - 1);
                    diasPer = Math.round((venceDate - ini) / 86400000);
                    if (prec > 0 && diasPer > 0) montoAuto = String(Math.round(prec * diasSvc / diasPer));
                  }
                  return (
                    <div style={{ display:"grid", gap:8 }}>
                      {/* Sub-tabs */}
                      <div style={{ display:"flex", gap:4 }}>
                        {[{s:1,l:"1️⃣ Pago instalación"},{s:2,l:"2️⃣ Prorrateo"}].map(({s,l})=>(
                          <button key={s} onClick={()=>setMwFactSub(s)}
                            style={{ flex:1, padding:"6px", borderRadius:6, border:"none", fontSize:10, fontWeight:700, cursor:"pointer",
                              background: mwFactSub===s?c:T.accent, color: mwFactSub===s?"#fff":c }}>
                            {mwFactDone && s===1 ? "✓ "+l : l}
                          </button>
                        ))}
                      </div>

                      {/* Sub-paso 1: Pago instalación */}
                      {mwFactSub===1 && (
                        <div style={{ display:"grid", gap:8 }}>
                          <div style={{ display:"flex", gap:4 }}>
                            {[{m:"normal",l:"📄 Normal"},{m:"libre",l:"🎁 Libre/Promo"}].map(({m,l})=>(
                              <button key={m} onClick={()=>setMwFactModo(m)}
                                style={{ flex:1, padding:"5px", borderRadius:5, border:"none", fontSize:10, fontWeight:700, cursor:"pointer",
                                  background: mwFactModo===m?c:T.accent, color: mwFactModo===m?"#fff":c }}>{l}
                              </button>
                            ))}
                          </div>
                          {mwFactModo==="libre" && (
                            <input style={{...S.input,fontSize:12}} placeholder="Ej: Instalación Plan 100Mbps"
                              value={mwFactDesc} onChange={e=>setMwFactDesc(e.target.value)} />
                          )}
                          <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:6 }}>
                            <div>
                              <label style={S.label}>Monto S/ *</label>
                              <input type="number" step="0.01" style={{...S.input,fontSize:12}} placeholder="50.00"
                                value={mwFactMonto} onChange={e=>setMwFactMonto(e.target.value)} />
                            </div>
                            <div>
                              <label style={S.label}>Vencimiento *</label>
                              <input type="date" style={{...S.input,fontSize:12}}
                                value={mwFactVence} onChange={e=>setMwFactVence(e.target.value)} />
                            </div>
                          </div>
                          <label style={{ display:"flex", alignItems:"center", gap:6, cursor:"pointer", fontSize:12, fontWeight:600, color:c }}>
                            <input type="checkbox" checked={mwFactPagada} onChange={e=>setMwFactPagada(e.target.checked)} style={{ width:14, height:14 }} />
                            Registrar como pagada
                          </label>
                          {mwFactPagada && (
                            <select style={{...S.select,fontSize:12}} value={mwFactPasarela} onChange={e=>setMwFactPasarela(e.target.value)}>
                              {pasarelas.map(p=><option key={p}>{p}</option>)}
                            </select>
                          )}
                          <div style={{ display:"flex", gap:6 }}>
                            <button onClick={mwCrearFactura} disabled={mwFactCreando||!mwFactMonto||!mwFactVence||(mwFactModo==="libre"&&!mwFactDesc)}
                              style={{ ...S.btn(c), flex:1, opacity:(mwFactCreando||!mwFactMonto||!mwFactVence)?0.5:1 }}>
                              {mwFactCreando?"Creando...":"✓ Crear y continuar →"}
                            </button>
                            <button onClick={()=>{setMwFactDone(true);setMwFactSub(2);setMwProrrFecha(mwForm.fecha_instalacion);setMwProrrPrec(mwForm.costo||String(mwCliSupa?.precio_plan||""));}}
                              style={{ ...S.btnOut }}>Omitir</button>
                          </div>
                        </div>
                      )}

                      {/* Sub-paso 2: Prorrateo */}
                      {mwFactSub===2 && (
                        <div style={{ display:"grid", gap:8 }}>
                          <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr 1fr", gap:6 }}>
                            <div>
                              <label style={S.label}>F. Instalación</label>
                              <input type="date" style={{...S.input,fontSize:11}} value={mwProrrFecha} onChange={e=>setMwProrrFecha(e.target.value)} />
                            </div>
                            <div>
                              <label style={S.label}>Próx. Vence *</label>
                              <input type="date" style={{...S.input,fontSize:11}} value={mwProrrVence} onChange={e=>setMwProrrVence(e.target.value)} />
                            </div>
                            <div>
                              <label style={S.label}>Precio S/</label>
                              <input type="number" step="0.01" style={{...S.input,fontSize:11}} value={mwProrrPrec} onChange={e=>setMwProrrPrec(e.target.value)} />
                            </div>
                          </div>
                          {montoAuto && (
                            <div style={{ background:T.accent, border:`1px solid ${bo}`, borderRadius:6, padding:"8px 10px", fontSize:11, color:c, fontWeight:700 }}>
                              S/{prec.toFixed(2)} × {diasSvc}d / {diasPer}d = <span style={{ fontSize:14 }}>S/{montoAuto}</span>
                            </div>
                          )}
                          <div>
                            <label style={S.label}>Monto prorrateo S/ <span style={{fontWeight:400,textTransform:"none"}}>(editable)</span></label>
                            <input type="number" step="0.01" style={{...S.input,fontSize:12}} placeholder={montoAuto||"Auto-calculado"}
                              value={mwProrrMonto} onChange={e=>setMwProrrMonto(e.target.value)} />
                          </div>
                          <div style={{ display:"flex", gap:6 }}>
                            <button onClick={mwCrearProrrateo} disabled={mwFactCreando||!mwProrrVence||!(parseFloat(mwProrrMonto||montoAuto)>0)}
                              style={{ ...S.btn(c), flex:1, opacity:(mwFactCreando||!mwProrrVence)?0.5:1 }}>
                              {mwFactCreando?"Creando...":"✓ Crear prorrateo →"}
                            </button>
                            <button onClick={()=>setMwStep(4)} style={{ ...S.btnOut }}>Omitir</button>
                          </div>
                        </div>
                      )}

                      {mwMsg && <div style={{ fontSize:11, color:T.red, fontWeight:600 }}>{mwMsg}</div>}
                    </div>
                  );
                })()}

                {/* PASO 4 — Sync */}
                {mwStep===4 && (
                  <div style={{ display:"grid", gap:10 }}>
                    <div style={{ fontSize:11, color:"#64748b" }}>Sincroniza los datos del cliente entre Supabase y Mikrowisp para que n8n los use.</div>
                    {mwSyncDone ? (
                      <div style={{ background:"#fff7ed", border:"1.5px solid #fdba74", borderRadius:8, padding:"12px", display:"flex", alignItems:"center", gap:10 }}>
                        <span style={{ fontSize:22 }}>✅</span>
                        <div style={{ fontWeight:800, fontSize:12, color:"#c2410c" }}>Sincronizado correctamente</div>
                      </div>
                    ) : (
                      <button onClick={mwSincronizar} disabled={mwSyncLoad}
                        style={{ ...S.btn(T.blue), opacity:mwSyncLoad?0.6:1 }}>
                        {mwSyncLoad?"⏳ Sincronizando...":"📱 Sincronizar con Mikrowisp"}
                      </button>
                    )}
                    <button onClick={mwEnviarSms} disabled={mwSmsSent}
                      style={{ ...S.btn(T.blue), opacity:mwSmsSent?0.6:1 }}>
                      {mwSmsSent?"✓ SMS enviado":"💬 Enviar SMS Bienvenida"}
                    </button>
                    {mwMsg && <div style={{ fontSize:11, color:mwMsg.startsWith("✓")? T.green : T.red, fontWeight:600 }}>{mwMsg}</div>}
                    <button onClick={mwReset}
                      style={{ ...S.btn(mwSyncDone?"#16a34a":"#6b7280") }}>
                      {mwSyncDone?"✅ Finalizar":"Cerrar"}
                    </button>
                  </div>
                )}

              </div>
            </div>
          )}

          {/* ── Ver zona de cobertura ── */}
          <div style={{ marginTop:8 }}>
            <ActionBtn isDark={isDark} icon={Wifi} color="#0284c7" label="Ver cobertura"
              onClick={() => { setShowCoberturaModal(true); void extraerCoordsDeChat(); void cargarLeadsPendientesSidebar(); void cargarPromocionesActivas(); void cargarCajasNapSidebar(); }} />
          </div>

          {/* ── Enviar promoción sin necesidad de ubicación/GPS ── */}
          <div style={{ marginTop:8, marginBottom: showPromoDirecta ? 8 : 0 }}>
            <ActionBtn isDark={isDark} icon={Gift} color="#16a34a" label="Enviar promoción" active={showPromoDirecta} activeLabel="Cerrar promociones" activeColor="#64748b"
              onClick={() => { const abrir=!showPromoDirecta; setShowPromoDirecta(abrir); if (abrir) void cargarPromocionesActivas(); }} />
          </div>
          {showPromoDirecta && (
            <div style={{ marginBottom:8 }}>
              <PromoPicker
                promociones={promocionesActivas}
                onEnviarPromocion={enviarPromocionCliente}
                onEnviarPromocionBloque={enviarBloquePromocion}
              />
            </div>
          )}

          {/* ── Mensajes rápidos (personales o compartidos) ── */}
          <div style={{ marginTop:8, marginBottom: showMensajesRapidos ? 8 : 0 }}>
            <ActionBtn isDark={isDark} icon={MessageSquare} color="#2563eb" label="Mensajes rápidos" active={showMensajesRapidos} activeLabel="Cerrar mensajes rápidos" activeColor="#64748b"
              onClick={() => { const abrir=!showMensajesRapidos; setShowMensajesRapidos(abrir); if (abrir) void cargarMensajesRapidosSidebar(); }} />
          </div>
          {showMensajesRapidos && (
            <div style={{ marginBottom:8 }}>
              <MensajeRapidoPicker
                mensajes={mensajesRapidosDisponibles}
                onEnviar={enviarMensajeRapidoCliente}
              />
            </div>
          )}

          {/* ── Demo IPTV para prospecto no registrado ── */}
          <div style={{ marginTop:8, marginBottom: showDemoNoRegistrado ? 8 : 0 }}>
            <ActionBtn isDark={isDark} icon={Tv} color="#7c3aed" label="Crear demo IPTV" active={showDemoNoRegistrado} activeLabel="Cerrar demo" activeColor="#64748b"
              onClick={() => {
                const abriendo = !showDemoNoRegistrado;
                setShowDemoNoRegistrado(abriendo);
                if (abriendo) { setIptvData(null); setDemoNombre(""); setDemoPantallas("1"); setDemoHoras("24"); }
              }} />
          </div>
          {showDemoNoRegistrado && (
            <div style={{ border:`1px solid ${T.border}`, borderRadius:8, padding:"10px 12px", marginBottom:8 }}>
              {iptvData?.iptv_usuario ? (
                <>
                  <div style={{ fontSize:12, fontWeight:700, color:"#7c3aed", marginBottom:6 }}>✅ Demo creada</div>
                  <div style={{ fontSize:12, color:T.navy, marginBottom:2 }}>Usuario: <b style={{ fontFamily:"monospace" }}>{iptvData.iptv_usuario}</b></div>
                  <div style={{ fontSize:12, color:T.navy, marginBottom:10 }}>Contraseña: <b style={{ fontFamily:"monospace" }}>{iptvData.iptv_password}</b></div>
                  <button onClick={enviarIPTV} disabled={iptvEnviando || !contact?.phone_number}
                    style={{ ...S.btn(iptvEnviando ? "#9ca3af" : T.blue), opacity: iptvEnviando ? 0.6 : 1 }}>
                    {iptvEnviando ? "Enviando..." : "📲 Enviar credenciales al cliente"}
                  </button>
                </>
              ) : (
                <>
                  <div style={{ fontSize:10, color:T.muted, marginBottom:8 }}>Para ofrecer una prueba antes de que se registre como cliente. Vence sola pasadas las horas elegidas.</div>
                  <input
                    type="text"
                    placeholder="Nombre / identificador del prospecto"
                    value={demoNombre}
                    onChange={e => setDemoNombre(e.target.value)}
                    style={{ width:"100%", padding:"6px 8px", borderRadius:5, border:"1px solid #d1d5db", fontSize:13, marginBottom:8, boxSizing:"border-box" }}
                  />
                  <div style={{ display:"flex", gap:8, marginBottom:8 }}>
                    <select value={demoPantallas} onChange={e => setDemoPantallas(e.target.value)}
                      style={{ flex:1, padding:"6px 8px", borderRadius:5, border:"1px solid #d1d5db", fontSize:13 }}>
                      {[1,2,3,4,5].map(n => <option key={n} value={n}>{n} pantalla{n>1?"s":""}</option>)}
                    </select>
                    <select value={demoHoras} onChange={e => setDemoHoras(e.target.value)}
                      style={{ flex:1, padding:"6px 8px", borderRadius:5, border:"1px solid #d1d5db", fontSize:13 }}>
                      {[12,24,48,72].map(h => <option key={h} value={h}>{h} horas</option>)}
                    </select>
                  </div>
                  <button onClick={crearDemoIPTV} disabled={creandoDemo || !demoNombre.trim()}
                    style={{ ...S.btn(creandoDemo ? "#9ca3af" : "#7c3aed"), opacity: (creandoDemo || !demoNombre.trim()) ? 0.6 : 1 }}>
                    {creandoDemo ? "Creando demo..." : "🎬 Crear demo"}
                  </button>
                </>
              )}
            </div>
          )}

          {/* ── Orden nueva para cliente no registrado ── */}
          <div style={{ marginTop:8 }}>
            <ActionBtn isDark={isDark} icon={ClipboardList} color="#1d4ed8" label="Crear orden de instalación" active={showOrdenNuevo} activeLabel="Cancelar" activeColor="#64748b"
              onClick={() => {
                const abriendo = !showOrdenNuevo;
                setShowOrdenNuevo(v=>!v);
                setOrdenCreada(null);
                setClienteExistenteSinCajaSB(false);
                setOrdenForm(p=>({...p, tipoActuacion:"Instalacion Internet", ordenTipo:"ORDEN DE SERVICIO", celular:(contact?.phone_number||"").replace(/[^\d]/g,"") }));
                // Auto-extraer datos del cliente y coordenadas del chat al abrir, para evitar los clics manuales.
                if (abriendo) {
                  dniAutoBuscadoRef.current = "";
                  void extraerDatosDeChat();
                  void extraerCoordsDeChat();
                }
              }} />
          </div>

          {/* ── Mandar el link del formulario web de instalacion de una vez,
              sin esperar a que el bot se lo ofrezca solo (ej. ya esta
              escalado con un humano, o el asesor prefiere mandarlo de
              entrada) -- pedido explicito del usuario, 2026-10-26. */}
          {convId && contact?.phone_number && (
            // Dos versiones del mismo formulario (pedido del usuario,
            // 2026-11-09): Americanet o DIM (agenda.dimperu.pe). Las dos las
            // procesa el bot de Americanet -- solo cambia marca y dominio.
            <div style={{ marginTop:8, display:"flex", gap:6 }}>
              {[
                { marca: "americanet", label: "Formulario Americanet", color: "#F47A20" },
                { marca: "dim", label: "Formulario DIM", color: "#0A2FD6" },
              ].map((op) => (
                <div key={op.marca} style={{ flex:1, minWidth:0 }}>
                  <ActionBtn isDark={isDark} icon={Send} color={op.color} label={enviandoLinkFormulario === op.marca ? "Enviando..." : op.label} disabled={!!enviandoLinkFormulario}
                    onClick={async () => {
                      setEnviandoLinkFormulario(op.marca);
                      try {
                        const res = await fetch(PROXY_URL, { method:"POST", headers:{ "Content-Type":"application/json" },
                          body: JSON.stringify({ accion:"FormularioInstalacionLinkManual", payload:{ conv_id: convId, phone: contact.phone_number, marca: op.marca } }) });
                        const json = await res.json().catch(() => ({}));
                        if (!res.ok || !json.ok) throw new Error(json?.error || json?.data?.error || "Error");
                        notify(`📋 Link del formulario ${op.marca === "dim" ? "DIM" : "Americanet"} enviado por WhatsApp`);
                      } catch (err) { notify("Error al enviar el link: " + (err?.message || err), false); }
                      finally { setEnviandoLinkFormulario(false); }
                    }} />
                </div>
              ))}
            </div>
          )}

          {/* ── Ver/quitar números bloqueados (lista completa) ── */}
          <div style={{ marginTop:8 }}>
            <ActionBtn isDark={isDark} icon={Ban} color="#dc2626" label="Números bloqueados" active={listaBloqueadosAbierta} activeLabel="Cerrar" activeColor="#64748b"
              onClick={() => {
                const abriendo = !listaBloqueadosAbierta;
                setListaBloqueadosAbierta(v => !v);
                setListaBloqueadosClave("");
                if (abriendo) void cargarListaBloqueados();
              }} />
            {listaBloqueadosAbierta && (
              <div style={{ marginTop:6, padding:10, borderRadius:10, border:`1px solid ${T.border}`, background:T.card, display:"flex", flexDirection:"column", gap:8 }}>
                {listaBloqueadosCargando ? (
                  <div style={{ fontSize:12, color:T.muted }}>Cargando...</div>
                ) : listaBloqueados.length === 0 ? (
                  <div style={{ fontSize:12, color:T.muted }}>No hay números bloqueados.</div>
                ) : (
                  <div style={{ display:"flex", flexDirection:"column", gap:5 }}>
                    {listaBloqueados.map(n => (
                      <div key={n} style={{ display:"flex", alignItems:"center", justifyContent:"space-between", padding:"5px 8px", borderRadius:6, background: isDark ? "#dc262633" : "#fef2f2", border:"1px solid #fecaca" }}>
                        <span style={{ fontSize:12, color:"#991b1b", fontWeight:600 }}>{n}</span>
                        <button
                          onClick={() => quitarDeListaBloqueados(n)}
                          disabled={listaBloqueadosBusyNum === n || !listaBloqueadosClave}
                          title={listaBloqueadosClave ? "Quitar bloqueo" : "Escribe la clave abajo primero"}
                          style={{ ...S.btnOut, fontSize:10, padding:"2px 7px", color:"#dc2626", borderColor:"#dc2626", opacity: !listaBloqueadosClave ? 0.5 : 1 }}
                        >{listaBloqueadosBusyNum === n ? "..." : "Quitar"}</button>
                      </div>
                    ))}
                  </div>
                )}
                <input
                  type="password"
                  value={listaBloqueadosClave}
                  onChange={e => setListaBloqueadosClave(e.target.value)}
                  placeholder="Clave para poder quitar..."
                  style={{ fontSize:12, padding:"5px 8px", borderRadius:6, border:`1px solid ${T.border}`, background:T.bg, color:T.navy }}
                />
              </div>
            )}
          </div>

          {showOrdenNuevo && (<>
            {ordenCreada ? (
              <div style={{ background:T.greenLt, border:`1px solid #86efac`, borderLeft:`3px solid ${T.green}`, borderRadius:5, padding:"12px 14px", marginTop:10 }}>
                <div style={{ fontWeight:800, fontSize:13, color:T.green, marginBottom:4 }}>✅ Orden creada: {ordenCreada.codigo}</div>
                <button onClick={() => { setOrdenCreada(null); setShowOrdenNuevo(false); }} style={{ ...S.btnOut, fontSize:11 }}>Cerrar</button>
              </div>
            ) : (() => {
              const LBL = T.blue; const BG = T.accent;
              const fila = (label, content, last=false) => (
                <div style={{ display:"grid", gridTemplateColumns:"90px 1fr", borderBottom:last?"none":`1px solid ${T.border}` }}>
                  <div style={{ padding:"7px 10px", background:BG, borderRight:`1px solid ${T.border}`, fontSize:11, fontWeight:600, color:LBL, display:"flex", alignItems:"center" }}>{label}</div>
                  <div>{content}</div>
                </div>
              );
              const inp = (key, placeholder, type="text") => (
                <input style={{...S.input,border:"none",borderRadius:0,fontSize:12}} type={type} placeholder={placeholder}
                  value={ordenForm[key]} onChange={e=>setOrdenForm(p=>({...p,[key]:e.target.value}))} />
              );
              const sel = (key, opts, onChange) => (
                <select style={{...S.select,border:"none",borderRadius:0,fontSize:12}} value={ordenForm[key]}
                  onChange={onChange || (e=>setOrdenForm(p=>({...p,[key]:e.target.value})))}>
                  {opts.map(o=>Array.isArray(o)?<option key={o[0]} value={o[0]}>{o[1]}</option>:<option key={o}>{o}</option>)}
                </select>
              );
              const horaPicker = () => {
                const h24str=ordenForm.hora||""; const [hhStr,mmStr]=h24str.split(":"); const hh24=parseInt(hhStr||"0",10);
                const cur12=hh24===0?12:hh24>12?hh24-12:hh24; const curAmpm=hh24>=12?"PM":"AM"; const curMm=mmStr||"00";
                const aA=(h)=>{const n=parseInt(h,10);if(isNaN(n))return"AM";if(n>=1&&n<=6)return"PM";if(n===12)return"PM";return"AM";};
                const sH=(h,mm,ampm)=>{let h2=parseInt(h,10);if(isNaN(h2)||h2<1||h2>12)return"";if(ampm==="PM")h2=h2===12?12:h2+12;else h2=h2===12?0:h2;return`${String(h2).padStart(2,"0")}:${String(parseInt(mm||"0",10)).padStart(2,"0")}`;};
                return(<div style={{display:"flex",gap:4,alignItems:"center",padding:"6px 8px"}}>
                  <input type="number" min="1" max="12" style={{...S.input,width:44,textAlign:"center",padding:"4px",fontSize:13,fontWeight:700,border:`1px solid ${T.border}`,borderRadius:4}} value={h24str?cur12:""} placeholder="H" onChange={e=>{setOrdenForm(p=>({...p,hora:sH(e.target.value,curMm,aA(e.target.value))}));}} />
                  <span style={{fontWeight:800,color:T.muted}}>:</span>
                  <input type="number" min="0" max="59" style={{...S.input,width:44,textAlign:"center",padding:"4px",fontSize:13,fontWeight:700,border:`1px solid ${T.border}`,borderRadius:4}} value={h24str?curMm:""} placeholder="MM" onChange={e=>{const mm=String(parseInt(e.target.value||"0",10)).padStart(2,"0");setOrdenForm(p=>({...p,hora:sH(cur12,mm,curAmpm)}));}} />
                  <button type="button" onClick={()=>{const na=curAmpm==="AM"?"PM":"AM";setOrdenForm(p=>({...p,hora:sH(cur12,curMm,na)}));}} style={{padding:"5px 10px",borderRadius:5,border:`2px solid ${curAmpm==="PM"?"#f59e0b":"#3b82f6"}`,background:curAmpm==="PM"?"#fef3c7":"#eff6ff",color:curAmpm==="PM"?"#92400e":"#1e40af",fontWeight:800,fontSize:12,cursor:"pointer",fontFamily:"inherit"}}>{h24str?curAmpm:"AM/PM"}</button>
                  {h24str&&<span style={{fontSize:11,color:T.muted,fontWeight:600}}>{cur12}:{curMm} {curAmpm}</span>}
                </div>);
              };
              const esInst = ["Instalacion Internet","Instalacion Internet y Cable","Instalacion TV"].includes(ordenForm.tipoActuacion);
              const empAutoNodo = ordenForm.nodo ? empresaPorNodo(ordenForm.nodo) : ordenForm.empresa;
              return (
                <div style={{ border:`2px solid ${T.blue}33`, borderRadius:8, overflow:"hidden", marginTop:10 }}>
                  {/* Encabezado */}
                  <div style={{ background:T.blue, padding:"8px 12px", display:"flex", alignItems:"center", gap:8 }}>
                    <span style={{ color:"#fff", fontWeight:800, fontSize:12 }}>📋 PASO 1 · Datos de la orden</span>
                  </div>
                  <div style={{ background:"#fff" }}>
                    {fila("Tipo orden", sel("ordenTipo", ["ORDEN DE SERVICIO","INCIDENCIA","MANTENIMIENTO","RECUPERACION DE EQUIPO"]))}
                    {fila("Actuación", sel("tipoActuacion", ["Instalacion Internet","Instalacion Internet y Cable","Instalacion TV","Incidencia Internet","Mantenimiento","Visita Tecnica","Recojo de equipo"]))}
                    {fila("Fecha", inp("fechaActuacion","",  "date"))}
                    {fila("Hora", horaPicker())}
                    {fila("Prioridad", (
                      <div style={{ display:"flex", gap:5, padding:"5px 8px" }}>
                        {[
                          { v:"Normal",  emoji:"🟢", bg:"#dcfce7", border:"#16a34a", color:"#166534" },
                          { v:"Alta",    emoji:"🟡", bg:"#fef3c7", border:"#f59e0b", color:"#92400e" },
                          { v:"Urgente", emoji:"🔴", bg:"#fee2e2", border:"#dc2626", color:"#991b1b" },
                        ].map(({ v, emoji, bg, border, color }) => {
                          const sel = ordenForm.prioridad === v;
                          return (
                            <button key={v} onClick={() => setOrdenForm(p => ({...p, prioridad:v}))}
                              style={{ padding:"4px 10px", borderRadius:5, fontSize:11, fontWeight:700, cursor:"pointer",
                                border:`2px solid ${sel ? border : "#e5e7eb"}`,
                                background: sel ? bg : "#f9fafb", color: sel ? color : "#6b7280",
                                transition:"all .15s" }}>
                              {emoji} {v}
                            </button>
                          );
                        })}
                      </div>
                    ))}
                    {fila("Cobrar", sel("solicitarPago", ["SI","NO"], e => setOrdenForm(p => ({...p, solicitarPago:e.target.value, montoCobrar: e.target.value==="NO"?"":p.montoCobrar}))))}
                    {ordenForm.solicitarPago === "SI" && fila("Monto S/", inp("montoCobrar", "0.00", "number"))}
                  </div>

                  <div style={{ background:T.blue, padding:"8px 12px", display:"flex", alignItems:"center", justifyContent:"space-between" }}>
                    <span style={{ color:"#fff", fontWeight:800, fontSize:12 }}>👤 PASO 2 · Datos del cliente</span>
                    <button onClick={extraerDatosDeChat} disabled={buscandoDatosChat}
                      style={{ background:"rgba(255,255,255,0.2)", border:"1px solid rgba(255,255,255,0.4)", borderRadius:5,
                        color:"#fff", fontSize:11, fontWeight:700, padding:"3px 10px", cursor:"pointer",
                        opacity: buscandoDatosChat ? 0.6 : 1 }}>
                      {buscandoDatosChat ? "⏳ Analizando..." : "📥 Extraer del chat"}
                    </button>
                  </div>
                  <div style={{ background:"#fff" }}>
                    {fila("DNI/RUC *",
                      <div style={{ display:"flex", alignItems:"center", gap:0 }}>
                        <input style={{...S.input,border:"none",borderRadius:0,fontSize:12,flex:1}} type="text" placeholder="DNI (8) o RUC (11)" maxLength={11}
                          value={ordenForm.dni} onChange={e=>{
                            const dniValue = e.target.value.replace(/\D/g,"");
                            setOrdenForm(p=>({ ...p, dni: dniValue, passwordUsuario: normalizeNodoKey(p.nodo)==="NOD_07" ? dniValue : p.passwordUsuario }));
                            setClienteExistenteSinCajaSB(false);
                            // Auto-buscar apenas se completa un DNI (8) o RUC (11), sin esperar clic/Enter.
                            if ((dniValue.length===8 || dniValue.length===11) && dniAutoBuscadoRef.current !== dniValue) {
                              dniAutoBuscadoRef.current = dniValue;
                              void buscarDniNuevo(dniValue);
                            }
                          }}
                          onKeyDown={e=>e.key==="Enter"&&buscarDniNuevo()} />
                        <button onClick={()=>buscarDniNuevo()} disabled={buscandoDniNew||!tipoDocumento(ordenForm.dni)}
                          style={{...S.btnSm(buscandoDniNew?"#9ca3af":T.blue),borderRadius:0,padding:"0 12px",height:"100%",fontSize:11,flexShrink:0,opacity:!tipoDocumento(ordenForm.dni)?0.5:1}}>
                          {buscandoDniNew?"...":"🔍 Buscar"}
                        </button>
                      </div>
                    )}
                    {fila("Nombre *", inp("nombre","APELLIDOS, Nombres"))}
                    {fila("Celular", inp("celular","987654321"))}
                    {fila("Email", inp("email","correo@ejemplo.com","email"))}
                    {fila("Dirección", inp("direccion","Av. ..."))}
                  </div>

                  <div style={{ background:T.blue, padding:"8px 12px" }}>
                    <span style={{ color:"#fff", fontWeight:800, fontSize:12 }}>🌐 PASO 3 · Servicio</span>
                  </div>
                  <div style={{ background:"#fff" }}>
                    {fila("Nodo",
                      <select style={{...S.select,border:"none",borderRadius:0,fontSize:12}} value={ordenForm.nodo}
                        onChange={e=>{
                          const n=e.target.value;
                          setOrdenForm(p=>({...p,nodo:n,empresa:empresaPorNodo(n),usuarioNodo:"",vlan:VLAN_POR_NODO[n]||"",idPerfil:"",idRedIpv4:"",ipMikrotik:"",idPlantilla:""}));
                          setUsuariosNodo([]);
                          setShowUsuarioDrop(false);
                          if(n) cargarUsuariosNodo(n);
                        }}>
                        <option value="">— Seleccionar —</option>
                        {NODOS_BASE.map(n=><option key={n} value={n}>{n} ({empresaPorNodo(n)})</option>)}
                      </select>
                    )}
                    {!!VLAN_POR_NODO[ordenForm.nodo] && fila("VLAN",
                      <input style={{...S.input,border:"none",borderRadius:0,fontSize:12}} value={ordenForm.vlan}
                        onChange={e=>setOrdenForm(p=>({...p,vlan:e.target.value.replace(/\D/g,"")}))}
                        placeholder="VLAN" />
                    )}
                    {fila("Empresa", <div style={{padding:"8px 10px",fontSize:12,fontWeight:700,color:empAutoNodo==="DIM"?T.blue:T.blue}}>{empAutoNodo || "— selecciona nodo —"}</div>)}
                    {esInst && NODOS_MKW_AUTO.includes(ordenForm.nodo) ? (
                      fila("Plan (Mikrowisp)",
                        <select style={{...S.select,border:"none",borderRadius:0,fontSize:12}} value={ordenForm.idPerfil}
                          onChange={e=>{
                            const idPerfil=e.target.value;
                            const perfil=mkwPerfilesOrden.find(p=>String(p.id)===idPerfil);
                            setOrdenForm(p=>({...p,idPerfil,velocidad:perfil?String(perfil.plan||"").trim():p.velocidad,precioPlan:perfil?String(perfil.costo||""):p.precioPlan}));
                          }}>
                          <option value="">{cargandoCatalogoOrden?"Cargando planes...":"— Seleccionar —"}</option>
                          {mkwPerfilesOrden.map(pf=><option key={pf.id} value={pf.id}>{String(pf.plan||"").trim()} — S/{pf.costo}</option>)}
                        </select>
                      )
                    ) : (
                      esInst && fila("Velocidad", sel("velocidad", [["","Seleccionar"],"100 Mbps","200 Mbps","300 Mbps","400 Mbps","500 Mbps","600 Mbps","800 Mbps","1000 Mbps"]))
                    )}
                    {esInst && NODOS_MKW_AUTO.includes(ordenForm.nodo) && fila("Facturación",
                      <select style={{...S.select,border:"none",borderRadius:0,fontSize:12}} value={ordenForm.idPlantilla}
                        onChange={e=>setOrdenForm(p=>({...p,idPlantilla:e.target.value}))}>
                        <option value="">{cargandoCatalogoOrden?"Cargando...":"— Seleccionar —"}</option>
                        {mkwPlantillasOrden.map(pl=><option key={pl.id} value={pl.id}>{pl.nombre}</option>)}
                      </select>
                    )}
                    {esInst && !NODOS_MKW_AUTO.includes(ordenForm.nodo) && fila("Precio plan", inp("precioPlan","S/ 0.00","number"))}
                    {fila("Usuario nodo",
                      <div style={{display:"flex",alignItems:"center",gap:6}}>
                        <div style={{position:"relative",flex:1}}>
                          <input style={{...S.input,border:"none",borderRadius:0,fontSize:12}} placeholder={NODO_USUARIO_RULES[normalizeNodoKey(ordenForm.nodo)]?`Ej: ${listarUsuariosParaNodo(ordenForm.nodo,[],1,NODO_USUARIO_RULES)[0]?.usuario||""}` : "user730@americanet"}
                            value={ordenForm.usuarioNodo}
                            onChange={e=>setOrdenForm(p=>({...p,usuarioNodo:e.target.value}))}
                            onFocus={()=>setShowUsuarioDrop(true)}
                            onBlur={()=>{ setTimeout(()=>setShowUsuarioDrop(false),150); if(NODOS_MKW_AUTO.includes(ordenForm.nodo)) buscarIpOrdenNod04(); }} />
                          {showUsuarioDrop && usuariosNodo.length>0 && (
                            <div style={{position:"absolute",top:"100%",left:0,right:0,background:"#fff",border:`1px solid ${T.border}`,borderRadius:6,boxShadow:"0 4px 16px rgba(0,0,0,0.12)",zIndex:999,maxHeight:200,overflowY:"auto"}}>
                              {usuariosNodo.map((u,i)=>(
                                <div key={u.usuario} onMouseDown={()=>{setOrdenForm(p=>({...p,usuarioNodo:u.usuario}));setShowUsuarioDrop(false); if(NODOS_MKW_AUTO.includes(ordenForm.nodo)) buscarIpOrdenNod04(u.usuario);}}
                                  style={{padding:"8px 12px",cursor:u.ocupado?"default":"pointer",fontSize:12,display:"flex",justifyContent:"space-between",alignItems:"center",
                                    color:u.ocupado?"#dc2626":i===0?"#1e40af":"#374151",fontWeight:i===0?700:400,
                                    background:i===0&&!u.ocupado?"#eff6ff":"transparent",borderBottom:i<usuariosNodo.length-1?`1px solid ${T.border}`:"none"}}>
                                  <span>{u.usuario}{i===0&&!u.ocupado?" ✓":""}</span>
                                  {u.ocupado&&<span style={{fontSize:10,background:"#fef2f2",color:"#dc2626",borderRadius:4,padding:"1px 6px",fontWeight:700}}>Ocupado</span>}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                        {esInst && NODOS_MKW_AUTO.includes(ordenForm.nodo) && (
                          <span title="IP detectada automaticamente en el Mikrotik — no editable" style={{fontSize:10,fontFamily:"monospace",fontWeight:700,padding:"5px 8px",borderRadius:6,whiteSpace:"nowrap",flexShrink:0,
                            background: buscandoIpOrden?"#eff6ff":ordenForm.ipMikrotik?"#f0fdf4":"#f9fafb",
                            color: buscandoIpOrden?"#1d4ed8":ordenForm.ipMikrotik?"#15803d":"#9ca3af",
                            border:`1px solid ${buscandoIpOrden?"#bfdbfe":ordenForm.ipMikrotik?"#86efac":"#e5e7eb"}`}}>
                            {buscandoIpOrden?"Buscando IP...":ordenForm.ipMikrotik||"Sin IP"}
                          </span>
                        )}
                        {esInst && NODOS_MKW_AUTO.includes(ordenForm.nodo) && !buscandoIpOrden && !ordenForm.ipMikrotik && (
                          <button type="button" title="Reintentar busqueda de IP" onClick={()=>buscarIpOrdenNod04()}
                            style={{fontSize:10,fontWeight:700,padding:"5px 8px",borderRadius:6,border:`1px solid ${T.border}`,background:"#fff",color:T.blue,cursor:"pointer",flexShrink:0}}>
                            ↻ Reintentar
                          </button>
                        )}
                      </div>
                    )}
                    {fila("Contraseña PPP", inp("passwordUsuario", "aqp0021"))}
                    {fila("SN ONU", inp("snOnu","HWTC12345678"))}
                    {clienteExistenteSinCajaSB && (
                      <div style={{ display:"flex", alignItems:"flex-start", gap:6, background:"#fffbeb", color:"#92400e",
                        border:"1px solid #fde68a", borderRadius:6, padding:"6px 9px", fontSize:10.5, fontWeight:600, margin:"4px 10px" }}>
                        <span>⚠</span>
                        <span>
                          Este cliente ya existe en el sistema pero no tenía caja NAP guardada.
                          {ordenForm.cajaNap ? " La caja de abajo es una SUGERENCIA por cercanía (GPS), no un dato recuperado -- verifica antes de guardar." : ""}
                        </span>
                      </div>
                    )}
                    {fila("Caja NAP", (
                      <button type="button" onClick={() => setNapPickerAbierto(true)}
                        style={{ width:"100%", background:"none", border:"none", borderRadius:0, padding:"7px 10px",
                          fontSize:12, color: ordenForm.cajaNap ? T.navy : T.muted, textAlign:"left", cursor:"pointer",
                          display:"flex", alignItems:"center", justifyContent:"space-between", fontFamily:"inherit" }}>
                        <span>{ordenForm.cajaNap || "Elegir caja NAP..."}</span>
                        <span style={{ fontSize:11, color:T.blue, fontWeight:700 }}>
                          {ordenForm.cajaNap ? "Cambiar" : "📍 Elegir"}
                        </span>
                      </button>
                    ))}
                    {fila("Coordenadas",
                      <div style={{display:"flex",flexDirection:"column"}}>
                        <div style={{display:"flex",alignItems:"center"}}>
                          <input style={{...S.input,border:"none",borderRadius:0,fontSize:11,flex:1,fontFamily:"monospace"}} type="text" placeholder="-16.438490, -71.598208"
                            value={ordenForm.coordenadas} onChange={e=>setOrdenForm(p=>({...p,coordenadas:e.target.value}))} />
                          <button onClick={extraerCoordsDeChat} disabled={buscandoCoords}
                            style={{...S.btnSm("#16a34a"),borderRadius:0,padding:"0 8px",height:"100%",fontSize:11,whiteSpace:"nowrap",flexShrink:0,opacity:buscandoCoords?0.6:1}}>
                            {buscandoCoords?"...":"📍 Chat"}
                          </button>
                        </div>
                        {(() => {
                          const [lat,lng]=(ordenForm.coordenadas||"").split(",").map(Number);
                          if(!lat||!lng||isNaN(lat)||isNaN(lng)) return null;
                          const mapUrl=`https://www.openstreetmap.org/export/embed.html?bbox=${lng-0.003},${lat-0.003},${lng+0.003},${lat+0.003}&layer=mapnik&marker=${lat},${lng}`;
                          return(<div style={{position:"relative",marginTop:4}}>
                            <iframe src={mapUrl} title="Ubicación" style={{width:"100%",height:130,border:`1px solid ${T.border}`,borderRadius:4,display:"block"}} loading="lazy" />
                            <div style={{position:"absolute",top:6,left:6}}><BadgeCobertura lat={lat} lng={lng} /></div>
                            <a href={`https://maps.google.com/?q=${lat},${lng}`} target="_blank" rel="noopener noreferrer"
                              style={{position:"absolute",bottom:6,right:8,background:"rgba(0,0,0,0.6)",color:"#fff",fontSize:10,padding:"3px 8px",borderRadius:4,textDecoration:"none",fontWeight:600}}>
                              Google Maps ↗
                            </a>
                          </div>);
                        })()}
                        <StreetViewThumb coordenadas={ordenForm.coordenadas} height={130} style={{ marginTop: 4 }} />
                        <label style={{display:"flex",alignItems:"center",gap:6,marginTop:4,fontSize:10,color:"#92400e",cursor:"pointer"}}>
                          <input type="checkbox" checked={!!ordenForm.ubicacionReferencial} onChange={e=>setOrdenForm(p=>({...p,ubicacionReferencial:e.target.checked}))} />
                          📍 Es una ubicación referencial — falta la exacta
                        </label>
                        {detalle?._servicio?.id && !detalle._servicio.coordenadas && ordenForm.coordenadas && (
                          <button onClick={guardarCoordEnMikrowisp} disabled={guardandoCoordMkw}
                            style={{...S.btnSm("#7c3aed"),marginTop:4,fontSize:10,opacity:guardandoCoordMkw?0.6:1}}>
                            {guardandoCoordMkw?"Guardando...":"📤 MikroWisp no tiene esta ubicación — guardarla ahí"}
                          </button>
                        )}
                        {/* Selector múltiples ubicaciones */}
                        {coordsLista.length > 0 && (
                          <div style={{ marginTop:4, background:"#f0fdf4", border:`1px solid #86efac`, borderRadius:4, padding:"6px 8px" }}>
                            <div style={{ fontSize:10, fontWeight:700, color:"#16a34a", marginBottom:4 }}>📍 {coordsLista.length} ubicaciones — elegí:</div>
                            {coordsLista.map((c,i) => (
                              <div key={i} style={{ display:"flex", alignItems:"center", gap:5, marginBottom:3 }}>
                                <button onClick={()=>{ setOrdenForm(p=>({...p,coordenadas:c})); setCoordsLista([]); }}
                                  style={{...S.btnSm(ordenForm.coordenadas===c?"#16a34a":T.blue),fontSize:10,flex:1,textAlign:"left",padding:"3px 8px",fontFamily:"monospace"}}>
                                  {ordenForm.coordenadas===c?"✓ ":""}{c}
                                </button>
                                <a href={`https://maps.google.com/?q=${c}`} target="_blank" rel="noopener noreferrer" style={{fontSize:10,color:T.blue,fontWeight:600}}>G↗</a>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  <div style={{ background:T.blue, padding:"8px 12px" }}>
                    <span style={{ color:"#fff", fontWeight:800, fontSize:12 }}>👷 PASO 4 · Asignación</span>
                  </div>
                  <div style={{ background:"#fff" }}>
                    {fila("Autor *",
                      <select style={{...S.select,border:"none",borderRadius:0,fontSize:12}} value={ordenForm.autorOrden} onChange={e=>setOrdenForm(p=>({...p,autorOrden:e.target.value}))}>
                        <option value="">— Seleccionar —</option>
                        {autorLista.map(u=><option key={u.nombre} value={u.nombre}>{u.nombre}{u.rol!=="Tecnico"?` (${u.rol})`:""}</option>)}
                      </select>
                    )}
                    {fila("Técnico *",
                      tecnicosLista.length>0
                        ? <select style={{...S.select,border:"none",borderRadius:0,fontSize:12}} value={ordenForm.tecnico} onChange={e=>setOrdenForm(p=>({...p,tecnico:e.target.value}))}>
                            <option value="">— Seleccionar —</option>
                            {tecnicosLista.map(t=><option key={t.nombre} value={t.nombre}>{t.nombre}</option>)}
                          </select>
                        : inp("tecnico","Nombre del técnico")
                    )}
                    {fila("Observación",
                      <textarea style={{...S.input,border:"none",borderRadius:0,fontSize:12,resize:"vertical",minHeight:50}} placeholder="Descripción del trabajo (opcional)" value={ordenForm.descripcion} onChange={e=>setOrdenForm(p=>({...p,descripcion:e.target.value}))} />,
                      true
                    )}
                    {esInst && (
                      <label style={{ display:"flex", alignItems:"center", gap:8, padding:"8px 10px", borderTop:`1px solid ${T.border}`, cursor:"pointer" }}>
                        <input type="checkbox" checked={ordenIncluirIptv} onChange={e=>setOrdenIncluirIptv(e.target.checked)} />
                        <span style={{ fontSize:11, fontWeight:600, color:T.navy }}>📺 Crear cuenta IPTV (MaxPlayer) y adjuntarla a esta orden</span>
                      </label>
                    )}
                    {esInst && ordenIncluirIptv && (
                      <div style={{ display:"flex", alignItems:"center", gap:8, padding:"0 10px 8px 10px" }}>
                        <span style={{ fontSize:11, fontWeight:600, color:T.muted }}>Plan:</span>
                        <select value={ordenIptvPlan} onChange={e=>setOrdenIptvPlan(e.target.value)}
                          style={{ padding:"4px 8px", borderRadius:5, border:"1px solid #d1d5db", fontSize:12 }}>
                          {PLANES_IPTV_NOMBRES.map(p => <option key={p} value={p}>{p}</option>)}
                        </select>
                        <span style={{ fontSize:11, fontWeight:600, color:T.muted }}>Pantallas:</span>
                        <select value={ordenIptvPantallas} onChange={e=>setOrdenIptvPantallas(e.target.value)}
                          style={{ padding:"4px 8px", borderRadius:5, border:"1px solid #d1d5db", fontSize:12 }}>
                          {[1,2,3,4,5].map(n => <option key={n} value={n}>{n}</option>)}
                        </select>
                      </div>
                    )}
                  </div>
                  {/* ── Checklist de progreso ── */}
                  {(() => {
                    const checks = [
                      { label:"DNI/RUC",     ok: !!tipoDocumento(ordenForm.dni) },
                      { label:"Nombre",      ok: !!ordenForm.nombre.trim() },
                      { label:"Dirección",   ok: !!ordenForm.direccion.trim() },
                      { label:"Nodo",        ok: !!ordenForm.nodo },
                      { label:"Usuario nodo",ok: !!ordenForm.usuarioNodo.trim() },
                      { label:"Tipo",        ok: !!ordenForm.tipoActuacion },
                      { label:"Fecha",       ok: !!ordenForm.fechaActuacion },
                      { label:"Hora",        ok: !!ordenForm.hora },
                      { label:"Autor",       ok: !!ordenForm.autorOrden },
                      { label:"Técnico",     ok: !!ordenForm.tecnico.trim() },
                    ];
                    const ok = checks.filter(c=>c.ok).length;
                    const pct = Math.round(ok/checks.length*100);
                    return (
                      <div style={{padding:"10px 12px",background:T.accent,borderTop:`1px solid ${T.blue}33`}}>
                        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:4}}>
                          <span style={{fontSize:11,fontWeight:700,color:T.blue}}>Progreso del formulario</span>
                          <span style={{fontSize:13,fontWeight:800,color:T.blue}}>{pct}%</span>
                        </div>
                        <div style={{background:T.border,borderRadius:4,height:6,overflow:"hidden",marginBottom:8}}>
                          <div style={{width:`${pct}%`,height:"100%",background:T.blue,borderRadius:4,transition:"width .3s"}} />
                        </div>
                        <div style={{display:"flex",flexWrap:"wrap",gap:4,marginBottom:10}}>
                          {checks.map(c=>(
                            <span key={c.label} style={{fontSize:10,padding:"2px 7px",borderRadius:10,fontWeight:600,
                              background:c.ok?"#f0fdf4":"#fef2f2",color:c.ok?"#16a34a":"#dc2626",
                              border:`1px solid ${c.ok?"#86efac":"#fca5a5"}`}}>
                              {c.ok?"✓":"○"} {c.label}
                            </span>
                          ))}
                        </div>
                        <button onClick={crearOrden}
                          disabled={creandoOrden||!ordenForm.tecnico.trim()||!ordenForm.autorOrden.trim()||!ordenForm.nombre.trim()||!ordenForm.dni.trim()||!ordenForm.nodo}
                          style={{...S.btn(T.blue),opacity:(creandoOrden||!ordenForm.tecnico.trim()||!ordenForm.autorOrden.trim()||!ordenForm.nombre.trim()||!ordenForm.dni.trim()||!ordenForm.nodo)?0.55:1}}>
                          {creandoOrden ? "Creando orden..." : `Guardar orden · ${ok}/${checks.length} campos`}
                        </button>
                      </div>
                    );
                  })()}
                </div>
              );
            })()}
          </>)}
        </div>
      )}

      {/* ══ TAREAS DEL CLIENTE — boton flotante, FUERA del bloque "cliente
          encontrado": a diferencia de notas/historial, las tareas si deben
          funcionar para un contacto sin DNI/no registrado (se ligan por
          conv_id en ese caso, ver cargarTareas/guardarTarea). ══ */}
      {(() => {
        const pendientes = tareasCliente.filter(t => t.estado === "pendiente").length;
        const hayUrgente = tareasCliente.some(t => t.estado === "pendiente" && t.prioridad === "alta");
        return (
          <button onClick={() => setShowTareas(v => !v)}
            title="Tareas del cliente"
            className={pendientes > 0 ? "sb-fab-btn sb-fab-pulse" : "sb-fab-btn"}
            style={{ position:"fixed", right:72, bottom:16, zIndex:9998,
              width:50, height:50, borderRadius:"50%", border: hayUrgente ? "2px solid #fecaca" : "none", cursor:"pointer",
              background: hayUrgente
                ? "linear-gradient(135deg, #ef4444, #b91c1c)"
                : `linear-gradient(135deg, #a855f7, ${shade("#7c3aed")})`,
              color:"#fff", boxShadow:"0 4px 14px rgba(0,0,0,0.25)",
              display:"flex", alignItems:"center", justifyContent:"center",
              transition:"transform .15s cubic-bezier(.34,1.56,.64,1)",
              "--fab-pulse-c": hayUrgente ? "rgba(220,38,38,0.55)" : "rgba(168,85,247,0.5)" }}>
            <ListChecks size={21} strokeWidth={2.3} />
            {pendientes > 0 && (
              <span style={{ position:"absolute", top:-3, right:-3, background: hayUrgente ? "#fff" : T.red,
                color: hayUrgente ? "#b91c1c" : "#fff",
                borderRadius:99, minWidth:19, height:19, padding:"0 4px", fontSize:10.5, fontWeight:800,
                display:"flex", alignItems:"center", justifyContent:"center", border:`2px solid ${T.bg}`,
                boxShadow:"0 2px 5px rgba(0,0,0,0.25)" }}>
                {pendientes}
              </span>
            )}
          </button>
        );
      })()}

      {showTareas && (
        <>
          <div onClick={() => setShowTareas(false)}
            style={{ position:"fixed", inset:0, zIndex:9997, background:"rgba(10,10,26,0.25)",
              animation:"sbToastBackdropIn .2s ease both" }} />
          <div style={{ position:"fixed", right:16, bottom:72, zIndex:9998, width:300, maxWidth:"calc(100vw - 32px)",
            maxHeight:"70vh", display:"flex", flexDirection:"column",
            background:T.card, borderRadius:12, border:`1px solid ${T.border}`,
            boxShadow:"0 12px 32px rgba(0,0,0,0.25)", overflow:"hidden",
            animation:"sbToastCardIn .28s cubic-bezier(.34,1.56,.64,1) both" }}>
            <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between",
              padding:"10px 12px", borderBottom:`1px solid ${T.border}`, flexShrink:0 }}>
              <span style={{ fontSize:12, fontWeight:700, color:T.navy, display:"flex", alignItems:"center", gap:6 }}>
                <ListChecks size={14} color="#7c3aed" /> Tareas del cliente
              </span>
              <button onClick={() => setShowTareas(false)} className="sb-btn-ghost" title="Cerrar">
                <XCircle size={16} />
              </button>
            </div>
            <div style={{ padding:"10px 12px", overflowY:"auto" }}>
              {!cliente && !convId && (
                <div style={{ fontSize:11, color:T.amber || "#b45309", background:"#fffbeb", border:"1px solid #fde68a", borderRadius:6, padding:"7px 9px", marginBottom:10 }}>
                  Todavía no se identificó la conversación — espera un segundo e intenta de nuevo.
                </div>
              )}
              {/* Formulario nueva tarea */}
              <div style={{ display:"flex", flexDirection:"column", gap:6, marginBottom:10 }}>
                <textarea
                  placeholder="Ej: Actualizar plan a este cliente..."
                  value={tareaNueva}
                  onChange={e => setTareaNueva(e.target.value)}
                  rows={2}
                  style={{ padding:"7px 9px", border:`1.5px solid ${T.border}`, borderRadius:6, fontSize:12, fontFamily:"inherit", resize:"vertical", outline:"none", background:T.card, color:T.navy }}
                />
                <div style={{ display:"flex", gap:6 }}>
                  <select value={tareaAsignadoA} onChange={e => setTareaAsignadoA(e.target.value)}
                    style={{ flex:1, padding:"6px 8px", border:`1.5px solid ${T.border}`, borderRadius:6, fontSize:12, fontFamily:"inherit", outline:"none", background:T.card, color:T.navy }}>
                    <option value="">Asignar a...</option>
                    {usuariosAsignablesTareas.map(n => <option key={n} value={n}>{n}</option>)}
                  </select>
                  <button type="button" onClick={() => setTareaPrioridad(p => p === "alta" ? "normal" : "alta")}
                    title="Marcar como urgente"
                    style={{ padding:"0 10px", background: tareaPrioridad === "alta" ? "#dc2626" : T.card,
                      border:`1.5px solid ${tareaPrioridad === "alta" ? "#dc2626" : T.border}`,
                      borderRadius:6, fontSize:12, fontWeight:700, cursor:"pointer",
                      color: tareaPrioridad === "alta" ? "#fff" : T.muted, flexShrink:0 }}>
                    🔴
                  </button>
                  <button onClick={() => guardarTarea(cliente?.cedula || detalle?.cedula, cliente?.nombre || detalle?.nombre || contact?.name)}
                    disabled={tareaGuardando || !tareaNueva.trim() || !tareaAsignadoA || (!cliente?.cedula && !detalle?.cedula && !convId)}
                    style={{ padding:"0 12px", background: (tareaNueva.trim() && tareaAsignadoA) ? "#7c3aed" : T.border, color:"#fff", border:"none", borderRadius:6, fontSize:12, fontWeight:700, cursor: (tareaNueva.trim() && tareaAsignadoA) ? "pointer" : "default" }}>
                    {tareaGuardando ? "..." : "✓"}
                  </button>
                </div>
              </div>
              {/* Lista de tareas */}
              {tareasCliente.length === 0 ? (
                <div style={{ fontSize:11, color:T.muted, textAlign:"center", padding:"6px 0" }}>Sin tareas registradas</div>
              ) : (
                <div style={{ display:"grid", gap:6 }}>
                  {tareasCliente.map(t => {
                    const urgente = t.prioridad === "alta" && t.estado !== "hecha";
                    return (
                    <div key={t.id} style={{
                      background: urgente ? "#fef2f2" : T.bg,
                      border:`1px solid ${urgente ? "#fca5a5" : T.border}`,
                      borderLeft: urgente ? "3px solid #dc2626" : `1px solid ${T.border}`,
                      borderRadius:6, padding:"8px 10px", opacity: t.estado === "hecha" ? 0.6 : 1 }}>
                      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", marginBottom:4, gap:6 }}>
                        <div style={{ fontSize:10, color: urgente ? "#dc2626" : "#7c3aed", fontWeight:700 }}>
                          {urgente ? "🔴 URGENTE · " : ""}→ {t.asignado_a} · {t.asignado_por || "—"} · {new Date(t.created_at).toLocaleDateString("es-PE",{day:"2-digit",month:"short"})}
                        </div>
                        {t.estado === "pendiente" ? (
                          <button onClick={() => marcarTareaHecha(t.id)}
                            title="Marcar hecha"
                            style={{ background:"none", border:"none", cursor:"pointer", fontSize:12, color:"#16a34a", padding:"0 2px", lineHeight:1, flexShrink:0 }}>✓</button>
                        ) : (
                          <span style={{ fontSize:10, color:"#16a34a", fontWeight:700, flexShrink:0 }}>✓ Hecha</span>
                        )}
                      </div>
                      <div style={{ fontSize:12, color:T.navy, lineHeight:1.5, whiteSpace:"pre-wrap", textDecoration: t.estado === "hecha" ? "line-through" : "none" }}>{t.descripcion}</div>
                    </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {/* ── Cliente cargado ── */}
      {cliente && !loading && (<>

        {/* ══ HEADER CLIENTE — el acento (borde, badge) cambia de color segun
            estado -- un cliente SUSPENDIDO/CORTADO debe notarse de
            inmediato, no solo en una etiqueta chica igual de discreta que
            el resto del header. ══ */}
        {(() => {
          const _vencida = estadoServicio === "ACTIVO" && factPend.some(f => {
            if (String(f.estado || "").toLowerCase() === "vencido") return true;
            const v = f.vencimiento ? new Date(f.vencimiento) : null;
            return v && v < new Date();
          });
          const _ec = estadoServicio === "ACTIVO" ? (_vencida ? T.amber : T.green) : T.red;
          return (
        <div className="sb-header-glow" style={{ background: suspendido ? `linear-gradient(120deg, ${T.redLt} 0%, ${T.card} 60%, ${T.redLt} 100%)` : `linear-gradient(120deg, ${T.card} 0%, ${T.accent} 50%, ${T.card} 100%)`, borderBottom:`${suspendido ? 3 : 2}px solid ${_ec}`, padding:"14px 14px 12px", position:"relative" }}>
          <div style={{ display:"flex", alignItems:"flex-start", justifyContent:"space-between", gap:8 }}>
            <div style={{ display:"flex", alignItems:"flex-start", gap:10, minWidth:0 }}>
              {(() => {
                const ec = estadoServicio === "ACTIVO" ? T.green : T.red;
                const iniciales = String(cliente.nombre || "?")
                  .split(/[,\s]+/).filter(Boolean).slice(0, 2).map(p => p[0]).join("").toUpperCase() || "?";
                return (
                  <div style={{ width:38, height:38, borderRadius:"50%", flexShrink:0, display:"flex",
                    alignItems:"center", justifyContent:"center",
                    background:`linear-gradient(135deg, ${ec}, ${shade(ec)})`, boxShadow:`0 2px 6px ${ec}55`,
                    color:"#fff", fontWeight:700, fontSize:13 }}>
                    {iniciales}
                  </div>
                );
              })()}
              <div style={{ minWidth:0, borderLeft: _ec !== T.green ? `3px solid ${_ec}` : "none", paddingLeft: _ec !== T.green ? 8 : 0 }}>
              <div style={{ fontWeight:700, fontSize:15, color:T.navy, lineHeight:1.2, wordBreak:"break-word", letterSpacing:"-0.2px" }}>
                {cliente.nombre}
              </div>
              <div style={{ display:"flex", alignItems:"center", gap:8, marginTop:5, flexWrap:"wrap" }}>
                <span style={{ fontSize:12, color:T.muted }}>#{cliente.mikrowisp_id}</span>
                <span className={estadoServicio !== "ACTIVO" ? "sb-badge-pulse" : ""}
                  style={{ background:
                  estadoServicio === "ACTIVO" ? T.greenLt : T.red,
                  color:
                  estadoServicio === "ACTIVO" ? T.green : "#fff",
                  borderRadius:4, padding: estadoServicio === "ACTIVO" ? "2px 8px" : "4px 10px",
                  fontSize: estadoServicio === "ACTIVO" ? 11 : 12, fontWeight:800, display:"inline-flex", alignItems:"center", gap:4,
                  letterSpacing: estadoServicio === "ACTIVO" ? 0 : "0.3px",
                  "--pulse-c": `${T.red}66` }}>
                  {estadoServicio === "SUSPENDIDO" && <Lock size={11} />}
                  {estadoServicio && estadoServicio !== "ACTIVO" && estadoServicio !== "SUSPENDIDO" && <XCircle size={11} />}
                  {estadoServicio || "ACTIVO"}
                  {estadoServicio === "SUSPENDIDO" && fechaSuspendido && (() => {
                    const dias = Math.max(0, Math.floor((Date.now() - new Date(fechaSuspendido).getTime()) / 86400000));
                    return <span style={{ opacity:0.85, fontWeight:600 }}>· hace {dias === 0 ? "hoy" : dias === 1 ? "1 día" : `${dias} días`}</span>;
                  })()}
                </span>
                {_vencida && (
                  <span style={{ background:T.amberLt, color:T.amber, borderRadius:4, padding:"2px 8px",
                    fontSize:11, fontWeight:700, display:"inline-flex", alignItems:"center", gap:4 }}>
                    <AlertTriangle size={11} /> Deuda vencida
                  </span>
                )}
                {svc && (
                  <span style={{ display:"flex", alignItems:"center", gap:4 }}>
                    <span style={{ position:"relative", width:7, height:7, display:"inline-block" }}>
                      <span style={{ position:"absolute", inset:0, borderRadius:"50%", background:isOnline?"#22c55e":T.border }} />
                      {isOnline && <span className="sb-pulse" style={{ position:"absolute", inset:0, borderRadius:"50%", background:"#22c55e" }} />}
                    </span>
                    <span style={{ fontSize:11, color:T.muted }}>{isOnline?"Online":"Offline"}</span>
                  </span>
                )}
              </div>
              <div style={{ display:"flex", gap:12, marginTop:6, flexWrap:"wrap" }}>
                <span style={{ fontSize:11, color:T.muted }}>Nodo <strong style={{ color:T.navy }}>{cliente.nodo}</strong></span>
                <span style={{ fontSize:11, color:T.muted }}>
                  <strong style={{ color:T.navy, textTransform:"capitalize" }}>
                    {cliente.empresa === "dimfiber" ? "DimFiber" : cliente.empresa === "nod06" ? "DIM" : "Americanet"}
                  </strong>
                </span>
                {cliente.cedula && (
                  <span
                    onClick={() => copiarAlPortapapeles(cliente.cedula, "DNI")}
                    title="Click para copiar DNI"
                    style={{ fontSize:11, color:T.muted, cursor:"pointer" }}
                  >DNI <strong style={{ color:T.navy }}>{cliente.cedula}</strong></span>
                )}
                <button
                  onClick={() => { setTitularForm({ dni:"", nombre:"", celular:"", correo:"" }); setTitularExito(null); setTitularSmsEnviado(false); setShowTitularModal(true); }}
                  title="Cambiar el titular de este servicio (mismo nodo/direccion)"
                  style={{ background:"none", border:`1px solid ${T.border}`, borderRadius:4, padding:"2px 7px", cursor:"pointer", color:T.blue, fontSize:11, fontWeight:600 }}
                >
                  🔄 Cambio de titularidad
                </button>
                {String(nodoReal || cliente.nodo || "") === "Nod_03" && clienteIdReal && (
                  <span style={{ display:"flex", alignItems:"center", gap:5, fontSize:11, color:T.muted }}>
                    VLAN
                    <select
                      value={clienteVlan ?? ""}
                      disabled={guardandoVlan}
                      onChange={(e) => guardarVlanCliente(e.target.value)}
                      style={{ background:T.bg, border:`1px solid ${T.border}`, borderRadius:4, color:T.navy, fontSize:11, fontWeight:700, padding:"1px 4px" }}
                    >
                      <option value="">— Sin VLAN —</option>
                      <option value="100">100 (viejo)</option>
                      <option value="102">102 (nuevo)</option>
                    </select>
                  </span>
                )}
              </div>
              <MiniTimelinePagos facturas={facturas} T={T} />
              </div>
            </div>
            <div style={{ display:"flex", gap:6, flexShrink:0 }}>
              <button onClick={volverABuscar}
                style={{ background:T.bg, border:`1px solid ${T.border}`,
                  borderRadius:4, padding:"5px 9px", cursor:"pointer", color:T.navy, fontSize:11, fontWeight:600, display:"flex", alignItems:"center", gap:4 }}
                title="Volver a buscar otro cliente">← Volver</button>
              <button onClick={() => buscarCliente(contact?.phone_number || "")}
                style={{ background:T.bg, border:`1px solid ${T.border}`,
                  borderRadius:4, padding:"5px 9px", cursor:"pointer", color:T.blue, fontSize:13 }}
                title="Recargar"><RefreshCw size={13} /></button>
            </div>
          </div>
        </div>
        ); })()}

        {/* ══ AVISO: TELEFONO CON VARIOS SERVICIOS ══ */}
        {serviciosTelefono.length > 1 && (
          <div style={{ background:"#fef3c7", borderBottom:"1px solid #fde68a", padding:"8px 14px" }}>
            <div style={{ fontSize:11, fontWeight:700, color:"#92400e", marginBottom:6 }}>
              ⚠ Este teléfono tiene {serviciosTelefono.length} servicios registrados
            </div>
            <div style={{ display:"flex", gap:6, flexWrap:"wrap" }}>
              {serviciosTelefono.map((item, i) => {
                const activo = item.tipo === "mikrowisp"
                  ? String(item.row.mikrowisp_id) === String(cliente.mikrowisp_id)
                  : String(item.row.id) === String(clienteIdReal);
                // Si 2+ servicios comparten el mismo nodo, el nodo solo no los distingue —
                // agregar un identificador extra (usuario_nodo o mikrowisp_id) para diferenciarlos.
                const nodosIguales = serviciosTelefono.filter(x => String(x.row.nodo) === String(item.row.nodo)).length > 1;
                const extra = !nodosIguales ? "" :
                  item.tipo === "local"
                    ? (item.row.usuario_nodo ? ` · ${item.row.usuario_nodo}` : ` · #${item.row.id}`)
                    : ` · #${item.row.mikrowisp_id}`;
                return (
                  <button key={i} onClick={() => !activo && cambiarServicioTelefono(item)}
                    style={{ padding:"4px 10px", borderRadius:20, border: activo ? "1.5px solid #92400e" : "1px solid #fbbf24",
                      background: activo ? "#92400e" : "#fff", color: activo ? "#fff" : "#92400e",
                      fontSize:11, fontWeight:700, cursor: activo ? "default" : "pointer" }}>
                    📡 Nodo {item.row.nodo || "—"}{extra}{activo ? " (viendo)" : ""}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* ══ AVISO: CLIENTE SIN MIKROWISP ══ */}
        {cliente.sinMikrowisp && (
          <div style={{ background:"#fffbeb", borderBottom:`1px solid #fde68a`, padding:"8px 14px" }}>
            <span style={{ fontSize:11, fontWeight:700, color:"#92400e" }}>
              ⚠ Cliente sin cuenta MikroWisp — solo datos internos. Sin facturación ni activar/suspender servicio.
            </span>
            {cliente.cedula && contact?.phone_number && (
              <button onClick={vincularConMikrowisp} disabled={vinculando}
                style={{ display:"block", marginTop:6, background:"#92400e", color:"#fff", border:"none",
                  borderRadius:6, padding:"5px 10px", fontSize:11, fontWeight:700, cursor:"pointer", opacity:vinculando?0.6:1 }}>
                {vinculando ? "Buscando..." : "🔗 Buscar por DNI en Mikrowisp y vincular este número"}
              </button>
            )}
          </div>
        )}

        {/* ══ SERVICIO DE INTERNET ══ */}
        {(svc || cliente.sinMikrowisp) && (
          <div style={{ background:T.bg, borderBottom:`1px solid ${T.border}`, padding:"10px 14px" }}>
            <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:8 }}>
              <span style={{ fontSize:11, fontWeight:700, color:T.navy, textTransform:"uppercase", letterSpacing:"0.4px" }}>Servicio de internet</span>
              {coordsStr && (() => {
                const [lat, lng] = coordsStr.split(",").map(Number);
                if (!lat||!lng) return null;
                return (
                  <div style={{ display:"flex", gap:5, alignItems:"center" }}>
                    <BadgeCobertura lat={lat} lng={lng} />
                    <button onClick={() => setShowMap(m => !m)}
                      style={{ ...S.btnOut, fontSize:10, padding:"2px 8px", color:T.blue, borderColor:T.border }}>
                      {showMap ? "Ocultar mapa" : "Ver mapa"}
                    </button>
                    <a href={`https://maps.google.com/?q=${lat},${lng}`} target="_blank" rel="noopener noreferrer"
                      style={{ color:T.blue, fontSize:11, textDecoration:"none", fontWeight:600 }}>G↗</a>
                  </div>
                );
              })()}
            </div>
            <div style={{ display:"grid", gridTemplateColumns:"repeat(2,1fr)", gap:"8px 16px" }}>
              {svc?.perfil  && (
                <div>
                  <div style={S.label}>Plan</div>
                  <div style={{ fontWeight:700, fontSize:12, color:T.blue }}>{svc.perfil}</div>
                </div>
              )}
              {svc?.ip && (
                <div>
                  <div style={S.label}>IP activa</div>
                  <div
                    onClick={() => copiarAlPortapapeles(svc.ip, "IP")}
                    title="Click para copiar IP"
                    style={{ fontFamily:"monospace", fontWeight:700, color:T.navy, fontSize:12, cursor:"pointer" }}
                  >{svc.ip}</div>
                </div>
              )}
              {svc?.ip && (
                <SalidaInternetCore
                  ip={svc.ip}
                  nodo={nodoReal}
                  agente={agente}
                  clienteNombre={cliente?.nombre}
                  notify={notify}
                  T={T}
                  S={S}
                />
              )}
              {(svc?.pppuser || cliente.usuario_nodo) && (
                <div style={{ gridColumn:"1 / -1" }}>
                  <div style={S.label}>PPPoE</div>
                  <div style={{ fontFamily:"monospace", fontWeight:600, color:T.navy, fontSize:11 }}>{svc?.pppuser || cliente.usuario_nodo}</div>
                </div>
              )}
              {svc?.mac && (
                <div>
                  <div style={S.label}>MAC</div>
                  <div style={{ fontFamily:"monospace", fontWeight:600, color:T.navy, fontSize:10 }}>{svc.mac}</div>
                </div>
              )}
            </div>

            {/* Diagnóstico MikroTik */}
            <div style={{ marginTop:10, paddingTop:10, borderTop:`1px solid ${T.border}` }}>
              {/* Fila compacta siempre visible */}
              <div style={{ display:"flex", alignItems:"center", gap:8 }}>
                <span style={{ fontSize:10, fontWeight:700, color:T.muted, flexShrink:0, textTransform:"uppercase", letterSpacing:"0.4px" }}>MikroTik</span>
                {diagLoad && <span className="sb-skel" style={{ width:100, height:11 }} />}
                {!diagLoad && diagError && (
                  <span style={{ fontSize:10, color:T.red, flex:1 }}>Sin respuesta</span>
                )}
                {!diagLoad && diagResult && (() => {
                  const mk = diagResult.mikrotik || {};
                  const c  = diagColor(mk.estado);
                  const isConn = ["connected","conectado"].includes((mk.estado||"").toLowerCase());
                  const resumen = isConn
                    ? `Activo hace: ${fmtUptime(mk.uptime)}`
                    : `Inactivo desde: ${fmt12h(mk.lastLoggedOut)}`;
                  return (
                    <div onClick={() => setShowDiagDetail(v => !v)}
                      style={{ display:"flex", alignItems:"center", gap:6, flex:1, cursor:"pointer" }}>
                      <div style={{ position:"relative", width:7, height:7, flexShrink:0 }}>
                        <div style={{ position:"absolute", inset:0, borderRadius:"50%", background:c }} />
                        <div className="sb-pulse" style={{ position:"absolute", inset:0, borderRadius:"50%", background:c }} />
                      </div>
                      <span style={{ fontWeight:700, fontSize:11, color:c }}>{isConn ? "Conectado" : "Desconectado"}</span>
                      <span style={{ fontSize:10, color:T.muted, flex:1 }}>{resumen}</span>
                      <span style={{ fontSize:10, color:T.muted }}>{showDiagDetail ? "▲" : "▼"}</span>
                    </div>
                  );
                })()}
                <button onClick={consultarDiagnostico} disabled={diagLoad} className="sb-btn-ghost"
                  title="Refrescar diagnóstico" style={{ opacity:diagLoad?0.5:1, flexShrink:0 }}>
                  <RefreshCw size={13} className={diagLoad ? "sb-spin" : ""}/>
                </button>
              </div>

              {/* Detalle expandible */}
              {showDiagDetail && !diagLoad && diagResult && (() => {
                const mk = diagResult.mikrotik || {};
                const c = diagColor(mk.estado);
                const isConn = ["connected","conectado"].includes((mk.estado||"").toLowerCase());
                const nombreFmt = (cliente?.nombre||"")
                  .split(",").reverse().join(" ").trim()
                  .toLowerCase().replace(/\b\w/g, ch => ch.toUpperCase()) || "cliente";
                return (
                  <div style={{ marginTop:8, background: isConn ? T.greenLt : T.redLt, border:`1px solid ${c}40`, borderRadius:5, padding:"10px 12px" }}>
                    <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:"6px 14px" }}>
                      {[
                        ["IP", mk.ip],
                        [isConn ? "Activo hace" : "Inactivo desde", isConn ? fmtUptime(mk.uptime) : fmt12h(mk.lastLoggedOut)],
                        ["Router", mk.router?.nombre],
                        ["Profile", mk.profile],
                        ["Caller-ID", mk.callerId],
                      ].filter(([,v]) => v).map(([lbl, val]) => (
                        <div key={lbl}>
                          <div style={S.label}>{lbl}</div>
                          <div style={{ fontWeight:600, fontSize:11, color:T.navy }}>{val}</div>
                        </div>
                      ))}
                    </div>
                    {mk.disabled && (
                      <div style={{ marginTop:6, background:"#fef3c7", borderRadius:4, padding:"4px 8px", fontSize:11, color:"#92400e", fontWeight:600 }}>
                        Usuario deshabilitado en MikroTik
                      </div>
                    )}
                    {contact?.phone_number && (
                      <button onClick={async () => {
                          const texto = isConn
                            ? `Hola ${nombreFmt}, revisamos tu servicio y está funcionando correctamente ✅\nLleva activo ${fmtUptime(mk.uptime)} sin interrupciones.`
                            : `Hola ${nombreFmt}, revisamos tu servicio y detectamos que no está conectado desde las ${fmt12h(mk.lastLoggedOut)}. Estamos revisando la situación. 🔧`;
                          await fetch(PROXY_URL, {
                            method:"POST", headers:{"Content-Type":"application/json"},
                            body: JSON.stringify({ accion:"ChatwootMessage", payload:{ phone: contact.phone_number, message: texto, account_id: acctId||"1", conv_id: convId||null } }),
                          }).catch(()=>{});
                          notify("✅ Diagnóstico enviado al cliente");
                        }}
                        style={{ display:"flex", alignItems:"center", gap:6, marginTop:10, padding:"7px 12px",
                          border:"none", borderRadius:6, background:T.blue, cursor:"pointer", fontSize:11,
                          fontWeight:600, color:"#fff", fontFamily:"inherit" }}>
                        <Send size={13}/> Enviar al cliente
                      </button>
                    )}
                  </div>
                );
              })()}
            </div>

            {/* Lista "morosos" -- chequeo en vivo, para descartar rapido el
                caso "pago pero Mikrowisp no le quito el bloqueo" cuando el
                cliente reclama que no tiene servicio. */}
            <div style={{ marginTop:10, paddingTop:10, borderTop:`1px solid ${T.border}` }}>
              <div style={{ display:"flex", alignItems:"center", gap:8, flexWrap:"wrap" }}>
                <span style={{ fontSize:10, fontWeight:700, color:T.muted, flexShrink:0, textTransform:"uppercase", letterSpacing:"0.4px" }}>Lista morosos</span>
                {morosoCargando && <span className="sb-skel" style={{ width:100, height:11 }} />}
                {!morosoCargando && morosoInfo == null && (
                  <span style={{ fontSize:10, color:T.muted, flex:1 }}>Sin revisar</span>
                )}
                {!morosoCargando && morosoInfo && !morosoInfo.enMorosos && (
                  <span style={{ display:"flex", alignItems:"center", gap:6, flex:1, fontSize:11, fontWeight:700, color:T.green }}>
                    <CheckCircle2 size={13} /> No está bloqueado
                  </span>
                )}
                {/* Si Mikrowisp todavia lo tiene como SUSPENDIDO, el bloqueo es
                    legitimo (de verdad no pago) -- no se ofrece "Corregir",
                    solo se informa. El boton solo aparece cuando hay un
                    desajuste real: Mikrowisp dice que ya no esta suspendido
                    pero el Mikrotik lo sigue bloqueando. */}
                {!morosoCargando && morosoInfo && morosoInfo.enMorosos && suspendido && (
                  <span style={{ display:"flex", alignItems:"center", gap:6, flex:1, background:T.redLt, borderRadius:5, padding:"5px 8px", fontSize:11, fontWeight:700, color:T.red }}>
                    <Lock size={13} /> Bloqueado (cliente sigue suspendido en Mikrowisp)
                  </span>
                )}
                {!morosoCargando && morosoInfo && morosoInfo.enMorosos && !suspendido && (
                  <>
                    <span style={{ display:"flex", alignItems:"center", gap:6, flex:1, background:T.redLt, borderRadius:5, padding:"5px 8px", fontSize:11, fontWeight:700, color:T.red }}>
                      <AlertTriangle size={13} /> Pagó pero sigue bloqueado
                    </span>
                    <button onClick={corregirMoroso} disabled={morosoCorrigiendo}
                      style={{ padding:"5px 10px", background: morosoCorrigiendo ? T.muted : T.blue, color:"#fff", border:"none", borderRadius:7, fontSize:10.5, fontWeight:700, cursor:"pointer" }}>
                      {morosoCorrigiendo ? "Corrigiendo..." : "Corregir ahora"}
                    </button>
                  </>
                )}
                {!morosoCargando && nodoReal && (() => {
                  const pppuser = detalle?._servicio?.pppuser || cliente?.usuario_nodo || "";
                  return pppuser ? (
                    <button onClick={() => revisarMorosos(nodoReal, pppuser, detalle?._servicio?.ip || "", cliente?.mikrowisp_id)}
                      className="sb-btn-ghost" title="Revisar de nuevo" style={{ flexShrink:0 }}>
                      <RefreshCw size={13}/>
                    </button>
                  ) : null;
                })()}
              </div>
            </div>

            {/* Sin SN, o el SN guardado existe pero la OLT no lo reconoce
                (ONU cambiada/re-registrada) -- ofrecer buscarlo por MAC en
                vez de dejar la Señal sin mostrar nada o con error. */}
            {(!snOnu || snPosibleIncorrecto) && diagResult?.mikrotik?.callerId && (esNodoOltSsh(nodoReal) ? OLT_SSH_API : HUAWEI_OLT_SNMP_API) && (
              <div style={{ marginTop:10, paddingTop:10, borderTop:`1px solid ${T.border}` }}>
                <div style={{ display:"flex", alignItems:"center", gap:8, flexWrap:"wrap" }}>
                  <span style={{ fontSize:10, fontWeight:700, color:T.muted, flexShrink:0, textTransform:"uppercase", letterSpacing:"0.4px" }}>Señal</span>
                  <span style={{ fontSize:10.5, color:T.muted, flex:1 }}>
                    {snOnu ? `SN guardado (${snOnu}) no reconocido por la OLT` : "Sin SN guardado"}
                  </span>
                  <button onClick={() => buscarSnPorMacSidebar(diagResult.mikrotik.callerId)} disabled={snBuscando}
                    style={{ padding:"4px 10px", background: snBuscando ? T.muted : T.blue, color:"#fff", border:"none", borderRadius:7, fontSize:10.5, fontWeight:700, cursor:"pointer" }}>
                    {snBuscando ? "Buscando..." : "🔍 Buscar SN por MAC"}
                  </button>
                </div>
                {snBuscarError && <div style={{ marginTop:6, fontSize:10.5, color:T.red }}>{snBuscarError}</div>}
                {snCandidato && (
                  <div style={{ marginTop:8, background:"#f0fdf4", border:"1px solid #bbf7d0", borderRadius:6, padding:"8px 10px" }}>
                    <div style={{ fontSize:11, color:"#166534", fontWeight:600 }}>
                      SN detectado: <strong>{snCandidato.sn}</strong> — {snCandidato.olt}, puerto {snCandidato.port}, ONU {snCandidato.onuId}
                    </div>
                    <div style={{ marginTop:6, display:"flex", gap:6 }}>
                      <button onClick={confirmarSnPorMacSidebar} style={{ padding:"5px 10px", background:T.green||"#16a34a", color:"#fff", border:"none", borderRadius:6, fontSize:10.5, fontWeight:700, cursor:"pointer" }}>
                        Confirmar y guardar
                      </button>
                      <button onClick={() => setSnCandidato(null)} style={{ padding:"5px 10px", background:"#fff", color:T.muted, border:`1px solid ${T.border}`, borderRadius:6, fontSize:10.5, fontWeight:700, cursor:"pointer" }}>
                        Descartar
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Mapa */}
            {showMap && coordsStr && (() => {
              const [lat, lng] = coordsStr.split(",").map(Number);
              const mapUrl = `https://www.openstreetmap.org/export/embed.html?bbox=${lng-0.003},${lat-0.003},${lng+0.003},${lat+0.003}&layer=mapnik&marker=${lat},${lng}`;
              return <iframe src={mapUrl} title="Ubicación" style={{ width:"100%", height:160, borderRadius:5, border:`1px solid ${T.border}`, marginTop:8 }} loading="lazy" />;
            })()}

            {/* Señal ONU */}
            {snOnu && (
              <div style={{ marginTop:10, paddingTop:10, borderTop:`1px solid ${T.border}` }}>
                {/* Fila compacta */}
                <div style={{ display:"flex", alignItems:"center", gap:8 }}>
                  <span style={{ fontSize:10, fontWeight:700, color:T.muted, flexShrink:0, textTransform:"uppercase", letterSpacing:"0.4px" }}>Señal</span>
                  {senalLoad && <span style={{ fontSize:10, color:T.muted }}>Leyendo...</span>}
                  {!senalLoad && senal && (() => {
                    const c   = senalColor(senal.rx);
                    const lbl = senalLabel(senal.rx);
                    return (
                      <div onClick={() => setShowSenalDetail(v => !v)}
                        style={{ display:"flex", alignItems:"center", gap:6, flex:1, cursor:"pointer" }}>
                        <AnilloSenal rx={senal.rx} color={c} />
                        <span style={{ fontWeight:700, fontSize:12, color:c, fontFamily:"monospace" }}>{senal.rx} dBm</span>
                        <span style={{ fontSize:10, fontWeight:600, color:c }}>{lbl}</span>
                        <span style={{ fontSize:10, color:T.muted, marginLeft:"auto" }}>{showSenalDetail ? "▲" : "▼"}</span>
                      </div>
                    );
                  })()}
                  {!senalLoad && !senal && <span style={{ fontSize:10, color:T.muted }}>—</span>}
                  <button onClick={consultarSenal} disabled={senalLoad} className="sb-btn-ghost"
                    title="Refrescar señal" style={{ opacity:senalLoad?0.5:1, flexShrink:0 }}>
                    <RefreshCw size={13} className={senalLoad ? "sb-spin" : ""}/>
                  </button>
                </div>

                {/* Estado real de la OLT (online/power_fail/los/admin_disabled) */}
                {!senalLoad && senal && senal.estado && senal.estado !== "—" && (() => {
                  const ESTADOS = {
                    online:         { label:"Online", bg:"#dcfce7", fg:"#166534" },
                    power_fail:     { label:"Power Fail (sin luz)", bg:"#fef3c7", fg:"#92400e" },
                    los:            { label:"Loss of Signal", bg:"#fee2e2", fg:"#991b1b" },
                    admin_disabled: { label:"Deshabilitada a mano", bg:"#f1f5f9", fg:"#475569" },
                  };
                  const e = ESTADOS[senal.estado];
                  if (!e) return null;
                  return (
                    <div style={{ display:"inline-flex", flexDirection:"column", gap:2, marginTop:6, padding:"3px 8px", borderRadius:8, fontSize:10, fontWeight:700, background:e.bg, color:e.fg }}>
                      <span>{e.label}</span>
                      {senal.desde && (
                        <span style={{ fontWeight:600, fontSize:9.5, opacity:0.85 }}>
                          Desde: {fmt12h(senal.desde)}
                        </span>
                      )}
                    </div>
                  );
                })()}

                {/* Detalle expandible */}
                {showSenalDetail && senal && (
                  <div style={{ marginTop:8 }}>
                    <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:6 }}>
                      {[["Rx ONU", senal.rx],["Rx OLT", senal.oltRx]].map(([lbl,val]) => {
                        const c = senalColor(val);
                        const pct = Math.min(100, Math.max(0, ((parseFloat(val)||0)+35)/15*100));
                        return (
                          <div key={lbl} style={{ background:"#fff", borderRadius:5, padding:"8px 10px", border:`1px solid ${T.border}` }}>
                            <div style={S.label}>{lbl}</div>
                            <div style={{ fontWeight:700, fontSize:16, color:c, lineHeight:1 }}>{val} <span style={{ fontSize:10 }}>dBm</span></div>
                            <div style={{ background:T.bg, borderRadius:3, height:4, overflow:"hidden", margin:"5px 0 3px" }}>
                              <div style={{ height:"100%", width:`${pct}%`, background:c, borderRadius:3 }} />
                            </div>
                            <div style={{ fontSize:10, fontWeight:600, color:c }}>{senalLabel(val)}</div>
                          </div>
                        );
                      })}
                    </div>
                    <div style={{ fontSize:10, color:T.muted, textAlign:"right", marginTop:4 }}>
                      SN: {snOnu} · {senal.ts}
                    </div>
                    {!esNodoOltSsh(nodoReal) && HUAWEI_OLT_SNMP_API && (
                      <>
                        <GraficoSenalHistorialSB sn={snOnu} />
                        <GraficoTraficoSB sn={snOnu} />
                        <ResumenConsumoSB sn={snOnu} />
                        <FichaOnuHuaweiSB sn={snOnu} />
                      </>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* ══ BOTON SUSPENDER ══ (Activar servicio se movio junto al banner
            de deuda -- la causa de la suspension debe verse antes/junto a
            la accion de reactivar, no en una fila suelta sin contexto) */}
        {!cliente.sinMikrowisp && estadoServicio === "ACTIVO" && (
          <div style={{ padding:"8px 8px 0", display:"flex", justifyContent:"flex-end", gap:6 }}>
            {estadoServicio === "ACTIVO" && (
              <button onClick={suspenderServicio} disabled={suspendiendo} className="sb-btn-action"
                style={{ background:"transparent", color:T.amber, border:`1px solid ${T.amber}66`, borderRadius:5,
                  padding:"8px 16px", fontWeight:700, fontSize:12, cursor:"pointer",
                  display:"flex", alignItems:"center", gap:6, opacity:suspendiendo?0.6:1 }}>
                <Zap size={14} />{suspendiendo ? "Suspendiendo..." : "Suspender servicio"}
              </button>
            )}
          </div>
        )}

        {/* ══ BANNER ORDEN ACTIVA ══ */}
        {(() => {
          const ESTADOS_FINALES = ["liquidada","cancelada","completada","finalizada"];
          const activas = ordenesCliente.filter(o => !ESTADOS_FINALES.includes((o.estado||"").toLowerCase()));
          if (!activas.length) return null;
          const ultima = activas[0];
          return (
            <div style={{ padding:"8px 8px 0" }}>
              <div style={{ background: isDark ? "#132340" : "#eff6ff", borderLeft:`3px solid ${T.blue}`, border:`1px solid ${isDark ? "#28417a" : "#bfdbfe"}`,
                borderRadius:5, padding:"10px 12px", display:"flex", alignItems:"center", justifyContent:"space-between", gap:8 }}>
                <div>
                  <div style={{ fontSize:11, fontWeight:700, color: isDark ? "#8fb4ff" : "#1d4ed8", textTransform:"uppercase", letterSpacing:"0.3px", marginBottom:2 }}>
                    {activas.length === 1 ? "Orden activa" : `${activas.length} órdenes activas`}
                  </div>
                  <div style={{ fontFamily:"monospace", fontWeight:700, fontSize:12, color: isDark ? "#dbe6ff" : "#1e3a8a" }}>{ultima.codigo}</div>
                  <div style={{ fontSize:11, color: isDark ? "#7ea6f0" : "#3b82f6", marginTop:1 }}>
                    {ultima.tipo_actuacion} · {ultima.tecnico || "Sin técnico"} · {(ultima.fecha_actuacion||"").slice(0,10)}
                  </div>
                </div>
                <button onClick={() => setShowHistorial(true)}
                  style={{ background:`linear-gradient(135deg, ${T.blue}, ${shade(T.blue)})`, color:"#fff", border:"none", borderRadius:5,
                    padding:"6px 12px", fontWeight:700, fontSize:11, cursor:"pointer", flexShrink:0 }}>
                  Ver →
                </button>
              </div>
            </div>
          );
        })()}

        {/* ══ BANNER DEUDA ══ */}
        {!cliente.sinMikrowisp && (
        <div style={{ padding:"8px 8px 0" }}>
          {factPend.length > 0 ? (
            <div style={{ background:T.amberLt, borderLeft:`3px solid ${T.amber}`, borderRadius:5,
              border:`1px solid ${T.amber}66`, display:"flex", alignItems:"center", justifyContent:"space-between", padding:"10px 12px" }}>
              <div>
                <div style={{ fontSize:11, fontWeight:700, color:T.amber, textTransform:"uppercase", letterSpacing:"0.3px" }}>Deuda pendiente</div>
                <div style={{ fontWeight:800, fontSize:18, color:isDark ? "#fff" : T.navy, lineHeight:1.2, marginTop:2 }}>
                  S/ <CifraAnimada value={factPend[0]?.total||factPend[0]?.monto||0} />
                </div>
                <div style={{ fontSize:11, color:T.muted, marginTop:1 }}>
                  {factPend.length > 1 ? `${factPend.length} facturas pendientes` : `Vence ${factPend[0]?.vencimiento||"—"}`}
                </div>
              </div>
              <div style={{ display:"flex", flexDirection:"column", gap:6, flexShrink:0 }}>
                <button onClick={() => setTab("pago")} className="sb-btn-action"
                  style={{ background:`linear-gradient(135deg, ${T.green}, ${shade(T.green)})`, color:"#fff", border:"none", borderRadius:5,
                    padding:"9px 16px", fontWeight:700, fontSize:12, cursor:"pointer" }}>
                  PAGAR →
                </button>
                {suspendido && (
                  <button onClick={activarServicio} disabled={activando} className="sb-btn-action"
                    style={{ background:"transparent", color:T.green, border:`1px solid ${T.green}66`, borderRadius:5,
                      padding:"7px 16px", fontWeight:700, fontSize:11.5, cursor:"pointer",
                      display:"flex", alignItems:"center", justifyContent:"center", gap:5, opacity:activando?0.6:1 }}>
                    <Zap size={12} />{activando ? "Activando..." : "Activar igual"}
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div style={{ background:T.greenLt, borderLeft:`3px solid ${T.green}`, borderRadius:5,
              border:`1px solid ${T.green}66`, display:"flex", alignItems:"center", justifyContent:"space-between", gap:10, padding:"9px 12px" }}>
              <div style={{ display:"flex", alignItems:"center", gap:10 }}>
                <div style={{ fontWeight:600, color:T.green, fontSize:12 }}>Sin deuda pendiente</div>
                <span style={{ fontSize:11, color:T.muted }}>· Cliente al dia</span>
              </div>
              {suspendido && (
                <button onClick={activarServicio} disabled={activando} className="sb-btn-action"
                  style={{ background:`linear-gradient(135deg, ${T.green}, ${shade(T.green)})`, color:"#fff", border:"none", borderRadius:5,
                    padding:"8px 16px", fontWeight:700, fontSize:12, cursor:"pointer",
                    display:"flex", alignItems:"center", gap:6, opacity:activando?0.6:1, flexShrink:0 }}>
                  <Zap size={14} />{activando ? "Activando..." : "Activar servicio"}
                </button>
              )}
            </div>
          )}
        </div>
        )}

        {/* ══ BANNER EQUIPO YA RECOGIDO ══ */}
        {recojoInfo && (
          <div style={{ padding:"8px 8px 0" }}>
            <div style={{ background:isDark ? "#1e2b45" : "#eff6ff", borderLeft:`3px solid ${T.blue}`, borderRadius:5,
              border:`1px solid ${T.blue}55`, display:"flex", alignItems:"center", gap:10, padding:"9px 12px" }}>
              <span style={{ fontSize:16 }}>📦</span>
              <div>
                <div style={{ fontWeight:700, color:isDark ? "#7fa1d4" : T.blue, fontSize:12 }}>
                  Equipo ya recogido{recojoInfo.fecha_ejecucion ? ` el ${new Date(recojoInfo.fecha_ejecucion).toLocaleDateString("es-PE")}` : ""}
                </div>
                {recojoInfo.orden_codigo && <span style={{ fontSize:11, color:T.muted }}>Orden {recojoInfo.orden_codigo}</span>}
              </div>
            </div>
          </div>
        )}

        {/* ══ HISTORIAL COLAPSABLE ══ */}
        {(ordenesCliente.length > 0 || liquidacionesCliente.length > 0) && (
          <div style={{ padding:"6px 8px 0" }}>
            <button onClick={() => setShowHistorial(v => !v)}
              style={{ width:"100%", background:showHistorial ? T.accent : T.bg,
                border:`1px solid ${T.border}`, borderRadius:5, padding:"7px 12px",
                display:"flex", alignItems:"center", justifyContent:"space-between",
                cursor:"pointer", fontFamily:"inherit" }}>
              <span style={{ fontSize:11, fontWeight:700, color:T.blue }}>
                Historial de órdenes y liquidaciones
              </span>
              <span style={{ fontSize:12, color:T.muted, fontWeight:700 }}>
                {showHistorial ? "▲ Ocultar" : "▼ Ver"}
              </span>
            </button>

            {showHistorial && (
              <div style={{ ...S.card, padding:"12px 14px", marginTop:6 }}>
                {historialLoad && (
                  <div style={{ display:"flex", flexDirection:"column", gap:6, padding:8 }}>
                    <span className="sb-skel" style={{ width:"85%", height:12 }} />
                    <span className="sb-skel" style={{ width:"60%", height:12 }} />
                    <span className="sb-skel" style={{ width:"72%", height:12 }} />
                  </div>
                )}

                {/* Órdenes */}
                {ordenesCliente.length > 0 && (<>
                  <div style={{ fontSize:10, fontWeight:700, color:T.muted, textTransform:"uppercase", letterSpacing:"0.5px", marginBottom:6 }}>Órdenes</div>
                  <div style={{ display:"flex", flexDirection:"column", gap:5, marginBottom:12 }}>
                    {ordenesCliente.map(o => {
                      const FINALES = ["liquidada","cancelada","completada","finalizada"];
                      const finalizada = FINALES.includes((o.estado||"").toLowerCase());
                      const cancelada  = (o.estado||"").toLowerCase() === "cancelada";
                      const color = finalizada ? "#16a34a" : cancelada ? "#9ca3af" : "#f59e0b";
                      const bg    = finalizada ? "#f0fdf4"  : cancelada ? "#f9fafb"  : "#fffbeb";
                      const border= finalizada ? "#86efac"  : cancelada ? "#e5e7eb"  : "#fde68a";
                      return (
                        <div key={o.id} style={{ background:bg, border:`1px solid ${border}`, borderRadius:5, padding:"8px 10px" }}>
                          <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:3 }}>
                            <span style={{ fontFamily:"monospace", fontWeight:700, fontSize:11, color:T.navy }}>{o.codigo}</span>
                            <span style={{ background:color, color:"#fff", borderRadius:3, padding:"1px 7px", fontSize:10, fontWeight:700 }}>{o.estado||"Pendiente"}</span>
                          </div>
                          <div style={{ fontSize:11, color:T.muted }}>{o.tipo_actuacion} · {o.tecnico||"—"} · {(o.fecha_actuacion||"").slice(0,10)}</div>
                          {o.descripcion && <div style={{ fontSize:10, color:"#64748b", marginTop:2, fontStyle:"italic" }}>{o.descripcion.slice(0,70)}{o.descripcion.length>70?"…":""}</div>}
                        </div>
                      );
                    })}
                  </div>
                </>)}

                {/* Liquidaciones */}
                {liquidacionesCliente.length > 0 && (<>
                  <div style={{ fontSize:10, fontWeight:700, color:T.muted, textTransform:"uppercase", letterSpacing:"0.5px", marginBottom:6 }}>Liquidaciones</div>
                  <div style={{ display:"flex", flexDirection:"column", gap:5 }}>
                    {liquidacionesCliente.map((l, i) => {
                      const abierto = liqDetalleAbierto === (l.id ?? i);
                      const tieneDetalle = Boolean(l.observacion_final || l.sn_onu || l.caja_nap || l.codigo_etiqueta || (l.equipos||[]).length || (l.fotos||[]).length);
                      return (
                      <div key={i} style={{ background:T.greenLt, border:`1px solid #86efac`, borderRadius:5, padding:"8px 10px" }}>
                        <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:3 }}>
                          <span style={{ fontFamily:"monospace", fontWeight:700, fontSize:11, color:T.navy }}>{l.codigo||"—"}</span>
                          {l.monto_cobrado > 0 && <span style={{ fontWeight:700, fontSize:11, color:T.green }}>S/ {Number(l.monto_cobrado).toFixed(2)}</span>}
                        </div>
                        <div style={{ fontSize:11, color:T.muted }}>{l.tipo_actuacion} · {l.tecnico_liquida||"—"} · {String(l.fecha_liquidacion||"").slice(0,10)||"—"}</div>
                        {l.resultado_final && <div style={{ fontSize:10, color:T.green, marginTop:2, fontWeight:600 }}>{l.resultado_final}</div>}
                        {tieneDetalle && (
                          <button onClick={() => setLiqDetalleAbierto(abierto ? null : (l.id ?? i))}
                            style={{ marginTop:6, background:"none", border:"none", padding:0, cursor:"pointer", fontSize:10, fontWeight:700, color:T.blue }}>
                            {abierto ? "▲ Ocultar detalle" : "▼ Ver detalle"}
                          </button>
                        )}
                        {abierto && (
                          <div style={{ marginTop:6, paddingTop:6, borderTop:`1px solid #86efac`, display:"flex", flexDirection:"column", gap:3 }}>
                            {l.sn_onu && <div style={{ fontSize:10, color:T.navy }}><strong>SN ONU:</strong> {l.sn_onu}</div>}
                            {l.caja_nap && <div style={{ fontSize:10, color:T.navy }}><strong>Caja NAP:</strong> {l.caja_nap}</div>}
                            {l.codigo_etiqueta && <div style={{ fontSize:10, color:T.navy }}><strong>Etiqueta:</strong> {l.codigo_etiqueta}</div>}
                            {(l.equipos||[]).length > 0 && (
                              <div style={{ fontSize:10, color:T.navy }}>
                                <strong>Equipos:</strong> {l.equipos.map((eq,ei) => `${eq.tipo}${eq.marca?` ${eq.marca}`:""}${eq.serial?` (${eq.serial})`:""}`).join(", ")}
                              </div>
                            )}
                            {l.observacion_final && <div style={{ fontSize:10, color:T.navy }}><strong>Obs:</strong> {l.observacion_final}</div>}
                            <div style={{ display:"flex", gap:6, alignItems:"center", flexWrap:"wrap", marginTop:2 }}>
                              <button onClick={() => void generarYSubirContrato(l)} disabled={contratoGenerando}
                                style={{ ...S.btnSm(T.blue), fontSize:10, opacity:contratoGenerando?0.6:1, display:"flex", alignItems:"center", gap:4 }}>
                                <FileText size={11} /> {contratoGenerando && contratoLiqId === (l.id ?? i) ? "Generando..." : "Contrato"}
                              </button>
                              {contratoLiqId === (l.id ?? i) && contratoPdfUrl && (<>
                                <a href={contratoPdfUrl} target="_blank" rel="noopener noreferrer"
                                  style={{ ...S.btnSm("#6b7280"), fontSize:10, textDecoration:"none" }}>Ver PDF</a>
                                <button onClick={() => void enviarContratoPorWhatsappHandler(l)} disabled={contratoEnviando}
                                  style={{ ...S.btnSm("#16a34a"), fontSize:10, opacity:contratoEnviando?0.6:1 }}>
                                  {contratoEnviando ? "Enviando..." : "📲 Enviar WhatsApp"}
                                </button>
                              </>)}
                            </div>
                            {contratoLiqId === (l.id ?? i) && contratoMsg && (
                              <div style={{ fontSize:10, fontWeight:600, color: contratoMsg.startsWith("✓") ? "#16a34a" : "#dc2626" }}>{contratoMsg}</div>
                            )}
                            {(l.fotos||[]).length > 0 && (
                              <div>
                                <div style={{ fontSize:10, color:T.navy, marginBottom:4 }}><strong>Fotos ({l.fotos.length}):</strong></div>
                                <div style={{ display:"flex", gap:5, flexWrap:"wrap" }}>
                                  {l.fotos.map((url, fi) => (
                                    <img key={fi} src={url} alt={`Foto ${fi+1}`}
                                      onClick={() => setFotoZoomUrl(url)}
                                      style={{ width:48, height:38, objectFit:"cover", borderRadius:5, border:`1px solid ${T.border}`, cursor:"pointer" }} />
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                      );
                    })}
                  </div>
                </>)}
              </div>
            )}
          </div>
        )}

        {/* ══ TABS ══ */}
        <div style={{ background:T.card, marginTop:8, borderTop:`1px solid ${T.border}`, borderBottom:`1px solid ${T.border}`, display:"flex" }}>
          {[["info","Facturas"],["pago","Pago"],["prorroga","Prorr."],["nueva","Factura"],["editar","Editar"],["orden","Orden"],["iptv","IPTV"]]
            .filter(([t]) => !cliente.sinMikrowisp || !["info","pago","prorroga","nueva","editar"].includes(t))
            .map(([t, label]) => (
            <button key={t} className="sb-tab-btn"
              onClick={() => { setTab(t); if (t === "prorroga" && !prorrInfo) consultarProrroga(); if (t === "orden") setOrdenCreada(null); if (t === "editar") cargarPerfiles(); }}
              style={{ flex:1, border:"none",
                borderBottom: tab === t ? `2px solid ${T.blue}` : "2px solid transparent",
                borderTop:"none", borderLeft:"none", borderRight:`1px solid ${T.border}`,
                background: tab === t ? T.accent : T.card,
                color: tab === t ? T.blue : T.muted,
                fontWeight: tab === t ? 700 : 500, fontSize:10,
                padding:"9px 2px", cursor:"pointer", fontFamily:"inherit" }}>
              {label}
            </button>
          ))}
        </div>

        {/* ══ TAB: FACTURAS ══ */}
        {tab === "info" && (
          <div key="info" className="sb-tab-fade" style={{ margin:"8px", ...S.card }}>
            <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", padding:"10px 14px", borderBottom:`1px solid ${T.border}` }}>
              <span style={{ fontWeight:700, fontSize:13, color:T.navy }}>Facturas</span>
              <span style={{ fontSize:11, color:T.muted }}>{factRecientes.length} registros</span>
            </div>
            {factRecientes.length === 0 ? (
              <div style={{ color:T.muted, fontSize:12, textAlign:"center", padding:24 }}>Sin facturas registradas</div>
            ) : (
              <div style={{ overflowX:"auto" }}>
                <table className="sb-tbl" style={{ width:"100%", borderCollapse:"collapse", tableLayout:"fixed" }}>
                  <colgroup>
                    <col style={{ width:"14%" }} />
                    <col style={{ width:"14%" }} />
                    <col style={{ width:"14%" }} />
                    <col style={{ width:"16%" }} />
                    <col style={{ width:"42%" }} />
                  </colgroup>
                  <thead>
                    <tr>
                      {(() => {
                        const thSt = { textAlign:"left", padding:"7px 6px", fontSize:10, fontWeight:700, textTransform:"uppercase", letterSpacing:"0.4px", borderBottom:`1px solid ${T.border}` };
                        return (
                          <>
                            <th className="sb-fact-th" style={thSt}>#Fac.</th>
                            <th className="sb-fact-th" style={thSt}>Estado</th>
                            <th className="sb-fact-th" style={{ ...thSt, textAlign:"right" }}>Total</th>
                            <th className="sb-fact-th" style={thSt}>Vence</th>
                            <th className="sb-fact-th" style={thSt}>Pago</th>
                          </>
                        );
                      })()}
                    </tr>
                  </thead>
                  <tbody>
                    {factRecientes.map((f) => {
                      const isPag = ["pagado","PAGADO","paid"].includes(f.estado);
                      const isAnu = ["anulado","ANULADO","cancelled","canceled"].includes(f.estado);
                      const fid   = f.idfactura || f.id;
                      const badgeBg = isPag ? T.greenLt : isAnu ? T.bg : T.accent;
                      const badgeColor = isPag ? T.green : isAnu ? T.muted : T.blue;
                      return (
                        <React.Fragment key={fid}>
                          <tr onClick={e => { e.stopPropagation(); setMenuAbierto(menuAbierto === fid ? null : fid); }}
                            style={{ cursor:"pointer", background: menuAbierto === fid ? T.accent : "transparent" }}>
                            <td style={{ fontWeight:600, color:T.blue, fontSize:11, padding:"7px 6px" }}>#{fid}</td>
                            <td style={{ padding:"7px 6px" }}>
                              <span style={{ background:badgeBg, color:badgeColor, borderRadius:3, padding:"2px 6px", fontSize:9, fontWeight:700, display:"inline-block" }}>
                                {isPag ? "PAGADO" : isAnu ? "ANULADO" : "PENDIENTE"}
                              </span>
                            </td>
                            <td style={{ textAlign:"right", fontWeight:700, color:T.navy, fontSize:11, padding:"7px 6px" }}>S/ {Number(f.total||f.monto||0).toFixed(2)}</td>
                            <td style={{ color:T.muted, fontSize:10, padding:"7px 6px" }}>{f.vencimiento||"—"}</td>
                            <td style={{ color:T.muted, fontSize:10, padding:"7px 6px" }}>
                              {(f.fechapago && f.fechapago !== "0000-00-00") ? f.fechapago : "—"}
                              {(f.formapago||f.pasarela||f.forma_pago) && <div style={{ fontSize:9, color:T.muted, marginTop:1 }}>{f.formapago||f.pasarela||f.forma_pago}</div>}
                            </td>
                          </tr>

                          {/* Acciones inline al tocar la fila */}
                          {menuAbierto === fid && (
                            <tr onClick={e=>e.stopPropagation()}>
                              <td colSpan={5} style={{ padding:"0 6px 8px 6px", background:T.accent }}>
                                <div style={{ display:"flex", gap:6, flexWrap:"wrap" }}>
                                  {!isPag && !isAnu && (
                                    <button onClick={() => { setFormPago(p=>({...p,idfactura:String(fid),monto:String(Number(f.total||0).toFixed(2))})); setTab("pago"); setMenuAbierto(null); }}
                                      style={{ display:"flex", alignItems:"center", gap:6, padding:"7px 12px",
                                        border:"none", borderRadius:6, background:T.blue, cursor:"pointer", fontSize:11, fontWeight:600,
                                        color:"#fff", fontFamily:"inherit" }}>
                                      <CreditCard size={13}/> Registrar pago
                                    </button>
                                  )}
                                  {isPag && (
                                    <button onClick={() => setConfirmarAccion({ tipo:"pago", fid })}
                                      disabled={deletingPago===fid}
                                      style={{ display:"flex", alignItems:"center", gap:6, padding:"7px 12px",
                                        border:`1px solid ${T.border}`, borderRadius:6, background:T.card, cursor:"pointer", fontSize:11, fontWeight:600,
                                        color:T.slate, fontFamily:"inherit", opacity:deletingPago===fid?0.5:1 }}>
                                      <XCircle size={13}/> {deletingPago===fid?"Eliminando...":"Anular pago"}
                                    </button>
                                  )}
                                  <button onClick={() => setConfirmarAccion({ tipo:"factura", fid })}
                                    disabled={deletingFact===fid}
                                    style={{ display:"flex", alignItems:"center", gap:6, padding:"7px 12px",
                                      border:"none", borderRadius:6, background:T.red, cursor:"pointer", fontSize:11, fontWeight:600,
                                      color:"#fff", fontFamily:"inherit", opacity:deletingFact===fid?0.5:1 }}>
                                    <Trash2 size={13}/> {deletingFact===fid?"Eliminando...":"Eliminar factura"}
                                  </button>
                                  {confirmarAccion?.fid === fid && (
                                    <div style={{ width:"100%", marginTop:4, padding:"8px 10px", borderRadius:6, border:`1px solid ${T.red}`, background: isDark ? "#dc262633" : "#fef2f2", display:"flex", alignItems:"center", gap:8, flexWrap:"wrap" }}>
                                      <span style={{ fontSize:11, color:T.navy, fontWeight:600 }}>
                                        {confirmarAccion.tipo === "pago" ? `¿Eliminar el pago de la factura #${fid}?` : `¿Eliminar factura #${fid}?`} Esta acción no se puede deshacer.
                                      </span>
                                      <div style={{ display:"flex", gap:6, marginLeft:"auto" }}>
                                        <button onClick={() => setConfirmarAccion(null)} style={{ ...S.btnOut, fontSize:10, padding:"3px 8px" }}>Cancelar</button>
                                        <button
                                          onClick={() => {
                                            const accion = confirmarAccion;
                                            setConfirmarAccion(null);
                                            setMenuAbierto(null);
                                            if (accion.tipo === "pago") eliminarPago(accion.fid); else eliminarFactura(accion.fid);
                                          }}
                                          style={{ fontSize:10, padding:"3px 10px", borderRadius:6, border:"none", background:T.red, color:"#fff", fontWeight:700, cursor:"pointer" }}
                                        >Sí, eliminar</button>
                                      </div>
                                    </div>
                                  )}
                                  {f.urlpdf && (
                                    <a href={f.urlpdf} target="_blank" rel="noopener noreferrer"
                                      style={{ display:"flex", alignItems:"center", gap:6, padding:"7px 12px",
                                        border:`1px solid ${T.border}`, borderRadius:6, background:T.card, cursor:"pointer", fontSize:11, fontWeight:600,
                                        color:T.slate, fontFamily:"inherit", textDecoration:"none" }}>
                                      <FileText size={13}/> Ver PDF
                                    </a>
                                  )}
                                  {f.urlpdf && contact?.phone_number && (
                                    <button onClick={async () => {
                                        setMenuAbierto(null);
                                        const nombreRaw = cliente?.nombre || "";
                                        const nombreFmt = nombreRaw
                                          ? (nombreRaw.includes(",")
                                            ? nombreRaw.split(",").reverse().join(" ").trim()
                                            : nombreRaw).toLowerCase().replace(/\b\w/g, c => c.toUpperCase())
                                          : "cliente";
                                        const texto = `Hola ${nombreFmt}, te compartimos el PDF de tu factura *#${fid}* por *S/ ${Number(f.total||0).toFixed(2)}*:\n\n📄 ${f.urlpdf}\n\nCualquier consulta estamos a tu disposición. 💙`;
                                        await fetch(PROXY_URL, {
                                          method: "POST",
                                          headers: { "Content-Type": "application/json" },
                                          body: JSON.stringify({ accion: "ChatwootMessage", payload: { phone: contact.phone_number, message: texto, account_id: acctId || "1", conv_id: convId || null } }),
                                        }).catch(() => {});
                                        notify("✅ PDF enviado al cliente");
                                      }}
                                      style={{ display:"flex", alignItems:"center", gap:6, padding:"7px 12px",
                                        border:"none", borderRadius:6, background:T.blue, cursor:"pointer", fontSize:11, fontWeight:600,
                                        color:"#fff", fontFamily:"inherit" }}>
                                      <Send size={13}/> Enviar PDF
                                    </button>
                                  )}
                                </div>

                                {/* ── Detalle de factura ── */}
                                <div style={{ marginTop:10, padding:"10px 12px", background:"#f8fafc", borderRadius:6, border:"1px solid #e2e8f0" }}>
                                  <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fit, minmax(80px, 1fr))", gap:"6px 12px", fontSize:10, color:"#475569" }}>
                                    {f.emitido && (
                                      <div>
                                        <div style={{ fontWeight:700, color:"#94a3b8", textTransform:"uppercase", fontSize:9, marginBottom:2 }}>Emitido</div>
                                        <div style={{ fontWeight:600, color:"#0f172a" }}>{f.emitido}</div>
                                      </div>
                                    )}
                                    {f.tipo_factura && (
                                      <div>
                                        <div style={{ fontWeight:700, color:"#94a3b8", textTransform:"uppercase", fontSize:9, marginBottom:2 }}>Tipo</div>
                                        <div style={{ fontWeight:600, color:"#0f172a" }}>{f.tipo_factura}</div>
                                      </div>
                                    )}
                                    {f.subtotal2 && (
                                      <div>
                                        <div style={{ fontWeight:700, color:"#94a3b8", textTransform:"uppercase", fontSize:9, marginBottom:2 }}>Subtotal</div>
                                        <div style={{ fontWeight:600, color:"#0f172a" }}>{f.subtotal2}</div>
                                      </div>
                                    )}
                                    {f.impuesto2 && (
                                      <div>
                                        <div style={{ fontWeight:700, color:"#94a3b8", textTransform:"uppercase", fontSize:9, marginBottom:2 }}>IGV</div>
                                        <div style={{ fontWeight:600, color:"#0f172a" }}>{f.impuesto2}</div>
                                      </div>
                                    )}
                                    {f.cobrado != null && (
                                      <div>
                                        <div style={{ fontWeight:700, color:"#94a3b8", textTransform:"uppercase", fontSize:9, marginBottom:2 }}>Cobrado</div>
                                        <div style={{ fontWeight:600, color: Number(f.cobrado) >= Number(f.total) ? "#16a34a" : Number(f.cobrado) > 0 ? "#d97706" : "#94a3b8" }}>
                                          S/ {Number(f.cobrado).toFixed(2)}
                                        </div>
                                      </div>
                                    )}
                                  </div>

                                  {/* Historial de pagos */}
                                  {Array.isArray(f.operaciones) && f.operaciones.length > 0 && (
                                    <div style={{ marginTop:10 }}>
                                      <div style={{ fontWeight:700, color:"#94a3b8", textTransform:"uppercase", fontSize:9, marginBottom:6 }}>Pagos registrados</div>
                                      {f.operaciones.map((op, i) => (
                                        <div key={i} style={{ display:"flex", justifyContent:"space-between", alignItems:"center",
                                          padding:"5px 8px", background:"#fff", borderRadius:4, border:"1px solid #e2e8f0",
                                          marginBottom: i < f.operaciones.length - 1 ? 4 : 0, fontSize:10 }}>
                                          <div>
                                            <div style={{ fontWeight:600, color:"#0f172a" }}>{op.forma_pago || "—"}</div>
                                            <div style={{ color:"#94a3b8", fontSize:9 }}>
                                              {op.fecha_pago ? op.fecha_pago.slice(0,16).replace("T"," ") : "—"}
                                              {op.transaccion ? ` · Ref: ${op.transaccion}` : ""}
                                            </div>
                                          </div>
                                          <div style={{ fontWeight:700, color:"#16a34a", fontSize:11 }}>S/ {Number(op.cobrado||0).toFixed(2)}</div>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* ══ TAB: PAGO ══ */}
        {tab === "pago" && (
          <div key="pago" className="sb-tab-fade" style={{ margin:"8px", ...S.card, padding:"14px 16px" }}>
            <div style={{ fontWeight:700, fontSize:13, color:T.navy, marginBottom:12 }}>Registrar pago</div>

            {/* Zona comprobante */}
            <div onClick={() => fileRef.current?.click()}
              style={{ border:`1.5px dashed ${T.border}`, borderRadius:5, padding:"14px", textAlign:"center",
                cursor:"pointer", marginBottom:10, background:imgPrev ? T.bg : "#fafafa" }}>
              {analizando
                ? <div style={{ color:T.muted, fontSize:12 }}>Analizando imagen con IA...</div>
                : imgPrev
                  ? <img src={imgPrev} alt="" style={{ maxWidth:"100%", maxHeight:110, borderRadius:4 }} />
                  : <div>
                      <div style={{ color:T.muted, fontWeight:600, fontSize:12 }}>Adjuntar comprobante</div>
                      <div style={{ color:T.muted, fontSize:11, marginTop:2 }}>
                        Clic aqui · o pega con <kbd style={{ background:T.bg, border:`1px solid ${T.border}`, borderRadius:3, padding:"1px 4px", fontFamily:"monospace", fontSize:10 }}>Ctrl+V</kbd>
                      </div>
                    </div>
              }
            </div>
            <input ref={fileRef} type="file" accept="image/*" style={{ display:"none" }} onChange={onFileChange} />

            {analisis && (
              <div style={{ borderRadius:5, padding:"10px 12px", marginBottom:10, fontSize:12,
                background:analisis.es_comprobante ? T.greenLt : T.redLt,
                border:`1px solid ${analisis.es_comprobante ? "#86efac" : "#fca5a5"}` }}>
                {analisis.es_comprobante ? (<>
                  <div style={{ fontWeight:700, color:T.green, marginBottom:6 }}>Comprobante detectado</div>
                  <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:"4px 12px" }}>
                    <div><span style={{ color:T.muted }}>Banco </span><strong>{analisis.banco}</strong></div>
                    <div><span style={{ color:T.muted }}>Monto </span><strong>S/ {analisis.monto}</strong></div>
                    {analisis.fecha && <div><span style={{ color:T.muted }}>Fecha </span>{analisis.fecha}</div>}
                    {analisis.referencia && <div><span style={{ color:T.muted }}>Op. </span>{analisis.referencia}</div>}
                  </div>
                </>) : <div style={{ color:T.red, fontWeight:600 }}>No es un comprobante de pago valido</div>}
              </div>
            )}

            {/* Formulario en filas label+campo */}
            <div style={{ border:`1px solid ${T.border}`, borderRadius:5, overflow:"hidden", marginBottom:12 }}>
              {[
                { label:"Factura", content:(
                  <select style={{ ...S.select, border:"none", borderRadius:0 }}
                    value={formPago.idfactura} onChange={e => setFormPago(p => ({...p, idfactura:e.target.value}))}>
                    <option value="">— Seleccionar —</option>
                    {facturas.filter(f => !ESTADOS_IGNORAR.includes(f.estado)).map(f => (
                      <option key={f.idfactura||f.id} value={f.idfactura||f.id}>
                        #{f.idfactura||f.id} · S/ {Number(f.total||f.monto||0).toFixed(2)} · {f.vencimiento}
                      </option>
                    ))}
                  </select>
                )},
                { label:"Forma de pago", content:(
                  <select style={{ ...S.select, border:"none", borderRadius:0 }}
                    value={formPago.pasarela} onChange={e => setFormPago(p => ({...p, pasarela:e.target.value}))}>
                    {(PASARELAS[cliente?.empresa] || PASARELAS.americanet).map(p => <option key={p}>{p}</option>)}
                  </select>
                )},
                { label:"Monto (S/)", content:(
                  <input style={{ ...S.input, border:"none", borderRadius:0 }}
                    type="number" step="0.01" value={formPago.monto} placeholder="0.00"
                    onChange={e => setFormPago(p => ({...p, monto:e.target.value}))} />
                )},
              ].map(({ label, content }, i, arr) => (
                <div key={label}
                  style={{ display:"grid", gridTemplateColumns:"110px 1fr",
                    borderBottom: i < arr.length - 1 ? `1px solid ${T.border}` : "none" }}>
                  <div style={{ padding:"8px 10px", background:T.bg, borderRight:`1px solid ${T.border}`,
                    fontSize:11, fontWeight:600, color:T.muted, display:"flex", alignItems:"center" }}>
                    {label}
                  </div>
                  <div>{content}</div>
                </div>
              ))}
            </div>

            <button onClick={registrarPago}
              disabled={pagando || !formPago.idfactura || !formPago.monto} className="sb-btn-action"
              style={{ ...S.btn(pagando || !formPago.idfactura || !formPago.monto ? "#9ca3af" : T.green),
                opacity: pagando || !formPago.idfactura || !formPago.monto ? 0.55 : 1, fontSize:13, padding:"11px 14px" }}>
              {pagando ? "Registrando..." : "Confirmar pago"}
            </button>
            {convId && <div style={{ color:T.muted, fontSize:11, textAlign:"center", marginTop:5 }}>Confirmacion automatica al cliente via Chatwoot</div>}
          </div>
        )}

        {/* ══ TAB: PRORROGA ══ */}
        {tab === "prorroga" && (
          <div key="prorroga" className="sb-tab-fade" style={{ margin:"8px", ...S.card, padding:"14px 16px" }}>
            <div style={{ fontWeight:700, fontSize:13, color:T.navy, marginBottom:12 }}>Prorroga de pago</div>
            {prorrando && <div style={{ color:T.muted, fontSize:12, textAlign:"center", padding:16 }}>Verificando elegibilidad...</div>}
            {!prorrando && !prorrInfo && <div style={{ color:T.muted, fontSize:12, textAlign:"center", padding:16 }}>Sin facturas pendientes para prorroga.</div>}
            {prorrInfo && (() => {
              const minDate = new Date(prorrInfo.corte); minDate.setDate(minDate.getDate() + 1);
              const maxDate = new Date(prorrInfo.corte); maxDate.setDate(maxDate.getDate() + prorrInfo.diasMax);
              const hoyDate = new Date(); hoyDate.setHours(0,0,0,0);
              // minStr nunca puede ser antes de hoy (Mikrowisp rechaza fechas pasadas)
              const minStr  = (minDate < hoyDate ? hoyDate : minDate).toISOString().split("T")[0];
              const maxStr  = maxDate.toISOString().split("T")[0];
              const extStr  = prorrInfo.extStr || maxStr;
              const esSelExt = prorrForm.fecha && prorrForm.fecha > maxStr;
              const diasSelec = prorrForm.fecha
                ? Math.round((new Date(prorrForm.fecha+"T00:00:00") - new Date(prorrInfo.corte)) / 86400000)
                : 0;

              // ── Calendario custom ─────────────────────────────────────────
              const calBase  = prorrForm.calMes
                ? new Date(prorrForm.calMes + "-01T00:00:00")
                : new Date(minStr + "T00:00:00");
              const calYear  = calBase.getFullYear();
              const calMonth = calBase.getMonth();
              const primerDia = new Date(calYear, calMonth, 1).getDay();
              const diasEnMes = new Date(calYear, calMonth + 1, 0).getDate();
              const MESES = ["Enero","Febrero","Marzo","Abril","Mayo","Junio","Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"];
              const DIAS_SEMANA = ["Do","Lu","Ma","Mi","Ju","Vi","Sa"];
              const calKey = `${calYear}-${String(calMonth+1).padStart(2,"0")}`;
              const irMes = (delta) => {
                const nd = new Date(calYear, calMonth + delta, 1);
                setProrrForm(p => ({ ...p, calMes: `${nd.getFullYear()}-${String(nd.getMonth()+1).padStart(2,"0")}` }));
              };

              return (<>
                <div style={{ border:`1px solid ${T.border}`, borderRadius:5, overflow:"hidden", marginBottom:12 }}>
                  {[["Factura", `#${prorrInfo.idfactura}`], ["Vencimiento", prorrInfo.vencimiento],
                    ["Días máx.", `${prorrInfo.diasMax} días`], ["Fecha límite", prorrInfo.fechaMaxStr]
                  ].map(([l, v], i, arr) => (
                    <div key={l} style={{ display:"grid", gridTemplateColumns:"110px 1fr",
                      borderBottom: i < arr.length - 1 ? `1px solid ${T.border}` : "none" }}>
                      <div style={{ padding:"7px 10px", background:T.bg, borderRight:`1px solid ${T.border}`,
                        fontSize:11, fontWeight:600, color:T.muted }}>{l}</div>
                      <div style={{ padding:"7px 10px", fontSize:12, fontWeight:600, color:T.navy }}>{v}</div>
                    </div>
                  ))}
                </div>
                {prorrInfo.suspendido && (
                  <div style={{ background:"#fffbeb", border:`1px solid #fde68a`, borderLeft:`3px solid #f59e0b`,
                    borderRadius:5, padding:"6px 10px", fontSize:11, color:"#92400e", fontWeight:600, marginBottom:10 }}>
                    Suspendido — máximo 3 días de prórroga
                  </div>
                )}

                {/* ── Calendario interactivo ── */}
                <div style={{ border:`1px solid ${T.border}`, borderRadius:8, overflow:"hidden", marginBottom:12, userSelect:"none" }}>
                  {/* Cabecera mes */}
                  <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between",
                    background:T.blue, padding:"8px 12px" }}>
                    <button onClick={() => irMes(-1)}
                      style={{ background:"rgba(255,255,255,0.2)", border:"none", borderRadius:4,
                        color:"#fff", fontWeight:700, fontSize:14, cursor:"pointer", padding:"2px 10px", lineHeight:1.4 }}>‹</button>
                    <span style={{ color:"#fff", fontWeight:700, fontSize:13 }}>{MESES[calMonth]} {calYear}</span>
                    <button onClick={() => irMes(1)}
                      style={{ background:"rgba(255,255,255,0.2)", border:"none", borderRadius:4,
                        color:"#fff", fontWeight:700, fontSize:14, cursor:"pointer", padding:"2px 10px", lineHeight:1.4 }}>›</button>
                  </div>
                  {/* Días semana */}
                  <div style={{ display:"grid", gridTemplateColumns:"repeat(7,1fr)", background:T.accent }}>
                    {DIAS_SEMANA.map(d => (
                      <div key={d} style={{ textAlign:"center", padding:"5px 0", fontSize:10, fontWeight:700, color:T.blue }}>{d}</div>
                    ))}
                  </div>
                  {/* Celdas */}
                  <div style={{ display:"grid", gridTemplateColumns:"repeat(7,1fr)", background:"#fff" }}>
                    {Array.from({ length: primerDia }).map((_, i) => <div key={`e${i}`} />)}
                    {Array.from({ length: diasEnMes }, (_, i) => {
                      const dia = i + 1;
                      const fechaStr = `${calYear}-${String(calMonth+1).padStart(2,"0")}-${String(dia).padStart(2,"0")}`;
                      const selec    = fechaStr === prorrForm.fecha;
                      const valida   = fechaStr >= minStr && fechaStr <= maxStr;
                      const esExt    = !valida && fechaStr > maxStr && fechaStr <= extStr;
                      const clickable = valida || esExt;
                      const esDom    = (primerDia + i) % 7 === 0;
                      // Colores: normal=azul, extendida=naranja, seleccionada extendida=ámbar
                      const bgSelec  = esExt || selec && esSelExt ? "#f59e0b" : T.blue;
                      const colorNormal = valida ? (esDom ? "#dc2626" : T.navy) : esExt ? "#92400e" : "#d1d5db";
                      return (
                        <div key={dia}
                          onClick={() => clickable && setProrrForm(p => ({ ...p, fecha: fechaStr }))}
                          style={{
                            textAlign:"center", padding:"7px 0", fontSize:12,
                            fontWeight: selec ? 800 : clickable ? 600 : 400,
                            cursor: clickable ? "pointer" : "default",
                            color: selec ? "#fff" : colorNormal,
                            background: selec ? bgSelec : esExt ? "#fffbeb" : "transparent",
                            borderRadius: selec ? "50%" : esExt ? 4 : 0,
                            margin: selec ? "1px auto" : 0,
                            width: selec ? 28 : "auto",
                            height: selec ? 28 : "auto",
                            display:"flex", alignItems:"center", justifyContent:"center",
                            transition:"background .1s",
                          }}
                          onMouseEnter={e => { if (clickable && !selec) e.currentTarget.style.background = esExt ? "#fde68a" : T.accent; }}
                          onMouseLeave={e => { if (!selec) e.currentTarget.style.background = esExt ? "#fffbeb" : "transparent"; }}>
                          {dia}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Fecha seleccionada */}
                {prorrForm.fecha ? (
                  <div style={{
                    background: esSelExt ? "#fffbeb" : T.accent,
                    border: `1px solid ${esSelExt ? "#fde68a" : T.border}`,
                    borderLeft: `3px solid ${esSelExt ? "#f59e0b" : T.blue}`,
                    borderRadius:5, padding:"8px 12px", marginBottom:12, display:"flex", alignItems:"center", justifyContent:"space-between"
                  }}>
                    <div>
                      <div style={{ fontSize:11, color: esSelExt ? "#92400e" : T.muted, fontWeight:600 }}>
                        {esSelExt ? "⚠️ Prórroga extendida" : "Fecha seleccionada"}
                      </div>
                      <div style={{ fontSize:13, fontWeight:800, color:T.navy }}>
                        {new Date(prorrForm.fecha+"T00:00:00").toLocaleDateString("es-PE",{day:"2-digit",month:"long",year:"numeric"})}
                      </div>
                    </div>
                    <div style={{ fontSize:12, fontWeight:700, color: esSelExt ? "#f59e0b" : T.blue }}>
                      +{diasSelec} día{diasSelec!==1?"s":""}
                    </div>
                  </div>
                ) : (
                  <div style={{ color:T.muted, fontSize:11, textAlign:"center", marginBottom:12 }}>
                    Toca un día resaltado para seleccionar la fecha
                  </div>
                )}

                <button onClick={registrarProrroga} disabled={prorrando || !prorrForm.fecha} className="sb-btn-action"
                  style={{ ...S.btn(prorrando || !prorrForm.fecha ? "#9ca3af" : esSelExt ? "#f59e0b" : T.blue),
                    opacity: prorrando || !prorrForm.fecha ? 0.55 : 1 }}>
                  {prorrando ? "Registrando..." : esSelExt ? "Confirmar prórroga extendida" : "Confirmar prórroga"}
                </button>
                {convId && <div style={{ color:T.muted, fontSize:11, textAlign:"center", marginTop:5 }}>El cliente será notificado automáticamente</div>}
              </>);
            })()}
          </div>
        )}

        {/* ══ TAB: NUEVA FACTURA ══ */}
        {tab === "nueva" && (
          <div key="nueva" className="sb-tab-fade" style={{ margin:"8px", ...S.card, padding:"14px 16px" }}>
            <div style={{ fontWeight:700, fontSize:13, color:T.navy, marginBottom:4 }}>Nueva factura</div>
            <div style={{ color:T.muted, fontSize:11, marginBottom:12 }}>
              Para <strong style={{ color:T.navy }}>{cliente.nombre}</strong> · #{cliente.mikrowisp_id}
            </div>
            <div style={{ border:`1px solid ${T.border}`, borderRadius:5, overflow:"hidden", marginBottom:12 }}>
              {[["Nodo", String(cliente.nodo)], ["Empresa", cliente.empresa === "dimfiber" ? "DimFiber" : cliente.empresa === "nod06" ? "DIM" : "Americanet"]].map(([l, v], i, arr) => (
                <div key={l} style={{ display:"grid", gridTemplateColumns:"110px 1fr",
                  borderBottom: i < arr.length - 1 ? `1px solid ${T.border}` : "none" }}>
                  <div style={{ padding:"6px 10px", background:T.bg, borderRight:`1px solid ${T.border}`, fontSize:11, fontWeight:600, color:T.muted }}>{l}</div>
                  <div style={{ padding:"6px 10px", fontSize:12, color:T.navy, textTransform:"capitalize" }}>{v}</div>
                </div>
              ))}
            </div>
            <div style={{ marginBottom:10 }}>
              <label style={S.label}>Fecha de vencimiento</label>
              <input style={S.input} type="date" value={factForm.vencimiento}
                // Desde el dia 1 del mes en curso (antes: solo desde hoy). La API
                // de Mikrowisp (CreateInvoice) acepta cualquier vencimiento.
                // Fecha LOCAL: toISOString() es UTC y despues de las 7pm en
                // Lima ya daba el dia siguiente.
                min={fechaLocalISO(new Date(new Date().getFullYear(), new Date().getMonth(), 1))}
                onChange={e => setFactForm(p => ({...p, vencimiento:e.target.value}))} />
            </div>
            <div style={{ display:"flex", gap:5, flexWrap:"wrap", marginBottom:14 }}>
              {[
                ["Fin de mes", (() => { const d = new Date(); d.setMonth(d.getMonth()+1,0); return fechaLocalISO(d); })()],
                ["+30 dias",   (() => { const d = new Date(); d.setDate(d.getDate()+30); return fechaLocalISO(d); })()],
                ["+15 dias",   (() => { const d = new Date(); d.setDate(d.getDate()+15); return fechaLocalISO(d); })()],
              ].map(([lbl, val]) => (
                <button key={lbl} onClick={() => setFactForm(p => ({...p, vencimiento:val}))}
                  style={{ background:factForm.vencimiento===val?T.blue:T.bg,
                    color:factForm.vencimiento===val?"#fff":T.slate,
                    border:`1px solid ${factForm.vencimiento===val?T.blue:T.border}`,
                    borderRadius:5, padding:"5px 10px", fontSize:11, fontWeight:600, cursor:"pointer", fontFamily:"inherit" }}>
                  {lbl}
                </button>
              ))}
            </div>
            <button onClick={crearFactura} disabled={creando || !factForm.vencimiento} className="sb-btn-action"
              style={{ ...S.btn(creando || !factForm.vencimiento ? "#9ca3af" : T.blue),
                opacity: creando || !factForm.vencimiento ? 0.55 : 1 }}>
              {creando ? "Creando factura..." : "Crear factura de servicios"}
            </button>
            <div style={{ color:T.muted, fontSize:11, textAlign:"center", marginTop:5 }}>Se registrara en Mikrowisp</div>
          </div>
        )}

        {/* ══ TAB: EDITAR CLIENTE ══ */}
        {tab === "editar" && (<>
          <div key="editar" className="sb-tab-fade" style={{ margin:"8px", ...S.card }}>
            <div style={{ padding:"10px 14px", borderBottom:`1px solid ${T.border}` }}>
              <div style={{ fontWeight:700, fontSize:13, color:T.navy }}>Editar datos del cliente</div>
              <div style={{ color:T.muted, fontSize:11, marginTop:2 }}>Solo modifica los campos que necesites cambiar.</div>
            </div>
            <div>
              {[
                { key:"nombre", label:"Nombre / Titular", type:"text", placeholder:"Ej: RAMIREZ GARCIA, JUAN CARLOS" },
                { key:"movil",  label:"Movil", type:"text", placeholder:"Ej: 987654321, 912345678", hint:"Varios numeros separados por coma" },
                { key:"telefono", label:"Telefono fijo", type:"text", placeholder:"Ej: 014441234" },
                { key:"correo", label:"Correo", type:"email", placeholder:"Ej: cliente@correo.com" },
                { key:"cedula", label:"DNI / Cedula", type:"text", placeholder:"Ej: 12345678" },
                { key:"direccion_principal", label:"Direccion", type:"text", placeholder:"Ej: Av. Los Alamos 123" },
              ].map(({ key, label, type, placeholder, hint }, i, arr) => (
                <div key={key} style={{ display:"grid", gridTemplateColumns:"120px 1fr",
                  borderBottom: i < arr.length - 1 ? `1px solid ${T.border}` : "none" }}>
                  <div style={{ padding:"10px 12px", background:T.bg, borderRight:`1px solid ${T.border}`,
                    display:"flex", flexDirection:"column", justifyContent:"center" }}>
                    <span style={{ fontSize:11, fontWeight:600, color:T.muted }}>{label}</span>
                    {hint && <span style={{ fontSize:10, color:"#94a3b8", marginTop:2 }}>{hint}</span>}
                  </div>
                  <div style={{ padding:"6px 10px" }}>
                    <input style={{ ...S.input, border:"none", padding:"4px 0", background:"transparent",
                      borderBottom:`1px solid ${T.border}`, borderRadius:0 }}
                      type={type} value={editForm[key]} placeholder={placeholder}
                      onChange={e => setEditForm(p => ({...p, [key]:e.target.value}))} />
                  </div>
                </div>
              ))}
            </div>
            <div style={{ padding:"12px 14px" }}>
              <button onClick={actualizarCliente} disabled={guardando} className="sb-btn-action"
                style={{ ...S.btn(guardando ? "#9ca3af" : T.blue), opacity:guardando?0.55:1 }}>
                {guardando ? "Guardando..." : "Guardar cambios"}
              </button>
            </div>
          </div>

          {/* ── Editar servicio ── */}
          {detalle?._servicio && (
            <div style={{ ...S.card, marginTop:8 }}>
              <div style={{ padding:"10px 14px", borderBottom:`1px solid ${T.border}`, display:"flex", alignItems:"center", justifyContent:"space-between" }}>
                <div style={{ fontWeight:700, fontSize:13, color:T.navy }}>Editar servicio</div>
                <div style={{ fontSize:11, color:T.muted }}>Plan actual: <strong>{detalle._servicio.perfil}</strong></div>
              </div>
              <div>
                {/* Plan */}
                <div style={{ display:"grid", gridTemplateColumns:"120px 1fr", borderBottom:`1px solid ${T.border}` }}>
                  <div style={{ padding:"10px 12px", background:T.bg, borderRight:`1px solid ${T.border}`, fontSize:11, fontWeight:600, color:T.muted, display:"flex", alignItems:"center" }}>Plan</div>
                  <div style={{ padding:"6px 10px", display:"flex", alignItems:"center", gap:6 }}>
                    <select style={{ ...S.input, border:"none", padding:"4px 0", background:"transparent", borderBottom:`1px solid ${T.border}`, borderRadius:0, fontSize:12, flex:1 }}
                      value={svcForm.id_perfil}
                      onChange={e => {
                        const pid = e.target.value;
                        const plan = perfiles.find(p => String(p.id) === pid);
                        setSvcForm(f => ({ ...f, id_perfil: pid, precio: plan ? plan.costo : f.precio }));
                      }}>
                      <option value="">— {loadingPerf ? "Cargando..." : errorPerf ? "Error al cargar" : "Seleccionar plan"} —</option>
                      {perfiles.map(p => (
                        <option key={p.id} value={p.id}>{p.plan} — S/ {p.costo}</option>
                      ))}
                    </select>
                    <button onClick={() => cargarPerfiles(true)} title="Recargar planes"
                      style={{ background:"none", border:`1px solid ${T.border}`, borderRadius:5, padding:"3px 7px", cursor:"pointer", fontSize:12, color:T.muted, flexShrink:0 }}>
                      ↺
                    </button>
                  </div>
                </div>
                {/* Precio */}
                <div style={{ display:"grid", gridTemplateColumns:"120px 1fr", borderBottom:`1px solid ${T.border}` }}>
                  <div style={{ padding:"10px 12px", background:T.bg, borderRight:`1px solid ${T.border}`, fontSize:11, fontWeight:600, color:T.muted, display:"flex", alignItems:"center" }}>Precio (S/)</div>
                  <div style={{ padding:"6px 10px" }}>
                    <input style={{ ...S.input, border:"none", padding:"4px 0", background:"transparent", borderBottom:`1px solid ${T.border}`, borderRadius:0 }}
                      type="number" step="0.01" placeholder={detalle._servicio.costo || "0.00"}
                      value={svcForm.precio}
                      onChange={e => setSvcForm(f => ({ ...f, precio: e.target.value }))} />
                  </div>
                </div>
                {/* PPPoE usuario */}
                <div style={{ display:"grid", gridTemplateColumns:"120px 1fr", borderBottom:`1px solid ${T.border}` }}>
                  <div style={{ padding:"10px 12px", background:T.bg, borderRight:`1px solid ${T.border}`, fontSize:11, fontWeight:600, color:T.muted, display:"flex", alignItems:"center" }}>Usuario PPPoE</div>
                  <div style={{ padding:"6px 10px" }}>
                    <input style={{ ...S.input, border:"none", padding:"4px 0", background:"transparent", borderBottom:`1px solid ${T.border}`, borderRadius:0, fontFamily:"monospace", fontSize:11 }}
                      type="text" placeholder={detalle._servicio.pppuser || "user@americanet"}
                      value={svcForm.pppuser}
                      onChange={e => setSvcForm(f => ({ ...f, pppuser: e.target.value }))} />
                  </div>
                </div>
                {/* PPPoE contraseña */}
                <div style={{ display:"grid", gridTemplateColumns:"120px 1fr", borderBottom:`1px solid ${T.border}` }}>
                  <div style={{ padding:"10px 12px", background:T.bg, borderRight:`1px solid ${T.border}`, fontSize:11, fontWeight:600, color:T.muted, display:"flex", alignItems:"center" }}>Contraseña PPPoE</div>
                  <div style={{ padding:"6px 10px" }}>
                    <input style={{ ...S.input, border:"none", padding:"4px 0", background:"transparent", borderBottom:`1px solid ${T.border}`, borderRadius:0, fontFamily:"monospace", fontSize:11 }}
                      type="text" placeholder={detalle._servicio.ppppass || "contraseña"}
                      value={svcForm.ppppass}
                      onChange={e => setSvcForm(f => ({ ...f, ppppass: e.target.value }))} />
                  </div>
                </div>
                {/* IP */}
                <div style={{ display:"grid", gridTemplateColumns:"120px 1fr" }}>
                  <div style={{ padding:"10px 12px", background:T.bg, borderRight:`1px solid ${T.border}`, fontSize:11, fontWeight:600, color:T.muted, display:"flex", alignItems:"center" }}>IP</div>
                  <div style={{ padding:"6px 10px" }}>
                    <input style={{ ...S.input, border:"none", padding:"4px 0", background:"transparent", borderBottom:`1px solid ${T.border}`, borderRadius:0, fontFamily:"monospace", fontSize:11 }}
                      type="text" placeholder={detalle._servicio.ip || "192.168.x.x"}
                      value={svcForm.ip}
                      onChange={e => setSvcForm(f => ({ ...f, ip: e.target.value }))} />
                  </div>
                </div>
              </div>
              <div style={{ padding:"12px 14px" }}>
                <button onClick={editarServicio} disabled={guardandoSvc || !svcForm.id_perfil} className="sb-btn-action"
                  style={{ ...S.btn(guardandoSvc || !svcForm.id_perfil ? "#9ca3af" : T.blue), opacity: guardandoSvc || !svcForm.id_perfil ? 0.55 : 1 }}>
                  {guardandoSvc ? "Guardando..." : "Actualizar servicio"}
                </button>
              </div>
            </div>
          )}
        </>)}

        {/* ══ TAB: CREAR ORDEN ══ */}
        {tab === "orden" && (
          <div key="orden" className="sb-tab-fade" style={{ margin:"8px", ...S.card, padding:"14px 16px" }}>
            <div style={{ fontWeight:700, fontSize:13, color:T.navy, marginBottom:4 }}>Crear orden de servicio</div>
            <div style={{ color:T.muted, fontSize:11, marginBottom:12 }}>
              Para <strong style={{ color:T.navy }}>{cliente.nombre}</strong> · DNI {cliente.cedula || "—"}
            </div>

            {/* Datos pre-llenados del cliente */}
            <div style={{ border:`1px solid ${T.border}`, borderRadius:5, overflow:"hidden", marginBottom:12 }}>
              {[
                ["Empresa",   (cliente.empresa === "dimfiber" || cliente.empresa === "nod06") ? "DIM" : "Americanet"],
                ["Nodo",      String(cliente.nodo)],
                ["Dirección", detalle?.direccion_principal || "—"],
                ["Celular",   detalle?.movil || contact?.phone_number || "—"],
                ...(svc?.pppuser ? [["PPPoE", svc.pppuser]] : []),
              ].map(([l, v], i, arr) => (
                <div key={l} style={{ display:"grid", gridTemplateColumns:"90px 1fr",
                  borderBottom: i < arr.length - 1 ? `1px solid ${T.border}` : "none" }}>
                  <div style={{ padding:"5px 10px", background:T.bg, borderRight:`1px solid ${T.border}`, fontSize:11, fontWeight:600, color:T.muted, display:"flex", alignItems:"center" }}>{l}</div>
                  <div style={{ padding:"5px 10px", fontSize:11, color:T.navy, fontWeight:500, wordBreak:"break-all" }}>{v}</div>
                </div>
              ))}
            </div>

            {/* Si la orden ya fue creada — mostrar resultado */}
            {ordenCreada ? (
              <div style={{ background:T.greenLt, border:`1px solid #86efac`, borderLeft:`3px solid ${T.green}`, borderRadius:5, padding:"14px 16px", marginBottom:12 }}>
                <div style={{ fontWeight:800, fontSize:14, color:T.green, marginBottom:4 }}>Orden creada exitosamente</div>
                <div style={{ fontFamily:"monospace", fontWeight:700, fontSize:15, color:T.navy, marginBottom:6 }}>{ordenCreada.codigo}</div>
                <div style={{ fontSize:11, color:T.muted }}>La orden fue registrada en el sistema y notificada como nota interna en esta conversación.</div>
                <button onClick={() => setOrdenCreada(null)} style={{ ...S.btnOut, marginTop:10, fontSize:11 }}>Crear otra orden</button>
              </div>
            ) : (<>
              {/* Botones rápidos de tipo */}
              <div style={{ display:"flex", gap:6, marginBottom:10, flexWrap:"wrap" }}>
                {[
                  { label:"🔧 Incidencia",    tipo:"Incidencia Internet",         orden:"INCIDENCIA",           cobrar:"NO" },
                  { label:"📡 Instalación",   tipo:"Instalacion Internet",         orden:"ORDEN DE SERVICIO",    cobrar:"SI" },
                  { label:"📺 Cable",         tipo:"Instalacion Internet y Cable", orden:"ORDEN DE SERVICIO",    cobrar:"SI" },
                  { label:"📦 Recuperación",  tipo:"Recojo de equipo",             orden:"RECUPERACION DE EQUIPO", cobrar:"NO" },
                ].map(({ label, tipo, orden:ot, cobrar }) => (
                  <button key={tipo} onClick={() => setOrdenForm(p=>({...p, tipoActuacion:tipo, ordenTipo:ot, solicitarPago:cobrar, montoCobrar: cobrar==="NO" ? "" : p.montoCobrar }))}
                    style={{ ...S.btnSm(ordenForm.tipoActuacion===tipo ? T.blue : "#e5e7eb"),
                      color: ordenForm.tipoActuacion===tipo ? "#fff" : T.slate,
                      borderRadius:20, padding:"5px 12px", fontSize:11, fontFamily:"inherit" }}>
                    {label}
                  </button>
                ))}
              </div>

              {/* Formulario */}
              <div style={{ border:`1px solid ${T.border}`, borderRadius:5, overflow:"hidden", marginBottom:12 }}>
                {/* Tipo de orden */}
                <div style={{ display:"grid", gridTemplateColumns:"100px 1fr", borderBottom:`1px solid ${T.border}` }}>
                  <div style={{ padding:"8px 10px", background:T.bg, borderRight:`1px solid ${T.border}`, fontSize:11, fontWeight:600, color:T.muted, display:"flex", alignItems:"center" }}>Orden</div>
                  <div>
                    <select style={{ ...S.select, border:"none", borderRadius:0, fontSize:12 }}
                      value={ordenForm.ordenTipo} onChange={e => {
                        const ot = e.target.value;
                        const tipoMap = {
                          "ORDEN DE SERVICIO":     "Instalacion Internet",
                          "INCIDENCIA":            "Incidencia Internet",
                          "MANTENIMIENTO":         "Mantenimiento",
                          "RECUPERACION DE EQUIPO":"Recojo de equipo",
                        };
                        setOrdenForm(p=>({...p, ordenTipo:ot, tipoActuacion: tipoMap[ot] || p.tipoActuacion }));
                      }}>
                      <option>ORDEN DE SERVICIO</option>
                      <option>INCIDENCIA</option>
                      <option>MANTENIMIENTO</option>
                      <option>RECUPERACION DE EQUIPO</option>
                    </select>
                  </div>
                </div>
                {/* Tipo de actuación */}
                <div style={{ display:"grid", gridTemplateColumns:"100px 1fr", borderBottom:`1px solid ${T.border}` }}>
                  <div style={{ padding:"8px 10px", background:T.bg, borderRight:`1px solid ${T.border}`, fontSize:11, fontWeight:600, color:T.muted, display:"flex", alignItems:"center" }}>Actuación</div>
                  <div>
                    <select style={{ ...S.select, border:"none", borderRadius:0, fontSize:12 }}
                      value={ordenForm.tipoActuacion} onChange={e => {
                        const ta = e.target.value;
                        const ordenMap = {
                          "Instalacion Internet":         "ORDEN DE SERVICIO",
                          "Instalacion Internet y Cable": "ORDEN DE SERVICIO",
                          "Instalacion TV":               "ORDEN DE SERVICIO",
                          "Incidencia Internet":          "INCIDENCIA",
                          "Mantenimiento":                "MANTENIMIENTO",
                          "Visita Tecnica":               "ORDEN DE SERVICIO",
                          "Traslado":                     "ORDEN DE SERVICIO",
                          "Recojo de equipo":             "RECUPERACION DE EQUIPO",
                        };
                        const cobrarMap = {
                          "Instalacion Internet": "SI", "Instalacion Internet y Cable": "SI", "Instalacion TV": "SI",
                          "Incidencia Internet": "NO", "Mantenimiento": "NO", "Visita Tecnica": "NO", "Traslado": "NO", "Recojo de equipo": "NO",
                        };
                        const cobrar = cobrarMap[ta];
                        setOrdenForm(p => {
                          const next = {...p, tipoActuacion: ta, ordenTipo: ordenMap[ta] || p.ordenTipo, solicitarPago: cobrar ?? p.solicitarPago, montoCobrar: cobrar==="NO" ? "" : p.montoCobrar };
                          // Traslado: precargar los datos actuales del cliente para que el
                          // agente solo tenga que cambiar lo que realmente cambia (ej. solo
                          // la dirección si el nodo y el usuario se mantienen igual).
                          if (ta === "Traslado") {
                            if (!next.nodo && cliente?.nodo) next.nodo = String(cliente.nodo);
                            if (!next.direccion && detalle?.direccion_principal) next.direccion = detalle.direccion_principal;
                            if (!next.usuarioNodo && svc?.pppuser) next.usuarioNodo = svc.pppuser;
                            if (!next.passwordUsuario && detalle?._servicio?.ppppass) next.passwordUsuario = detalle._servicio.ppppass;
                            if (!next.snOnu && snOnu) next.snOnu = snOnu;
                          }
                          return next;
                        });
                      }}>
                      <option>Incidencia Internet</option>
                      <option>Instalacion Internet</option>
                      <option>Instalacion Internet y Cable</option>
                      <option>Instalacion TV</option>
                      <option>Mantenimiento</option>
                      <option>Traslado</option>
                      <option>Visita Tecnica</option>
                      <option>Recojo de equipo</option>
                    </select>
                  </div>
                </div>
                {/* Fecha */}
                <div style={{ display:"grid", gridTemplateColumns:"100px 1fr", borderBottom:`1px solid ${T.border}` }}>
                  <div style={{ padding:"8px 10px", background:T.bg, borderRight:`1px solid ${T.border}`, fontSize:11, fontWeight:600, color:T.muted, display:"flex", alignItems:"center" }}>Fecha</div>
                  <div>
                    <input style={{ ...S.input, border:"none", borderRadius:0, fontSize:12 }} type="date"
                      value={ordenForm.fechaActuacion} onChange={e => setOrdenForm(p => ({...p, fechaActuacion:e.target.value}))} />
                  </div>
                </div>
                {/* Hora — sin spinners, con auto AM/PM */}
                <div style={{ display:"grid", gridTemplateColumns:"100px 1fr", borderBottom:`1px solid ${T.border}` }}>
                  <div style={{ padding:"8px 10px", background:T.bg, borderRight:`1px solid ${T.border}`, fontSize:11, fontWeight:600, color:T.muted, display:"flex", alignItems:"center" }}>Hora</div>
                  <div style={{ padding:"6px 8px" }}>
                    {(() => {
                      const h24str = ordenForm.hora || "";
                      const [hhStr, mmStr] = h24str.split(":");
                      const hh24 = parseInt(hhStr || "0", 10);
                      const cur12 = hh24 === 0 ? 12 : hh24 > 12 ? hh24 - 12 : hh24;
                      const curAmpm = hh24 >= 12 ? "PM" : "AM";
                      const curMm = mmStr || "00";
                      const aA = (h) => { const n=parseInt(h,10); if(isNaN(n)) return "AM"; if(n>=1&&n<=6) return "PM"; if(n===12) return "PM"; return "AM"; };
                      const sH = (h,mm,ampm) => { let h2=parseInt(h,10); if(isNaN(h2)||h2<1||h2>12) return ""; if(ampm==="PM") h2=h2===12?12:h2+12; else h2=h2===12?0:h2; return `${String(h2).padStart(2,"0")}:${String(parseInt(mm||"0",10)).padStart(2,"0")}`; };
                      return (
                        <div style={{ display:"flex", gap:4, alignItems:"center" }}>
                          <input type="number" min="1" max="12" className="sb-hora-num"
                            style={{ ...S.input, width:44, textAlign:"center", padding:"5px 4px", fontSize:14, fontWeight:800 }}
                            value={h24str ? cur12 : ""} placeholder="H"
                            onChange={e => { const ampm=aA(e.target.value); setOrdenForm(p=>({...p,hora:sH(e.target.value,curMm,ampm)})); }}
                            onBlur={e => { const h=parseInt(e.target.value,10); if(!h||h<1||h>12) return; setOrdenForm(p=>({...p,hora:sH(h,curMm,aA(h))})); }} />
                          <span style={{ fontWeight:800, fontSize:16, color:T.muted }}>:</span>
                          <input type="number" min="0" max="59" className="sb-hora-num"
                            style={{ ...S.input, width:44, textAlign:"center", padding:"5px 4px", fontSize:14, fontWeight:800 }}
                            value={h24str ? curMm : ""} placeholder="MM"
                            onChange={e => { const mm=String(parseInt(e.target.value||"0",10)).padStart(2,"0"); setOrdenForm(p=>({...p,hora:sH(cur12,mm,curAmpm)})); }} />
                          <button type="button"
                            onClick={() => { const na=curAmpm==="AM"?"PM":"AM"; setOrdenForm(p=>({...p,hora:sH(cur12,curMm,na)})); }}
                            style={{ padding:"6px 12px", borderRadius:6, border:`2px solid ${curAmpm==="PM"?"#f59e0b":"#3b82f6"}`, background:curAmpm==="PM"?"#fef3c7":"#eff6ff", color:curAmpm==="PM"?"#92400e":"#1e40af", fontWeight:800, fontSize:13, cursor:"pointer", fontFamily:"inherit" }}>
                            {h24str ? curAmpm : "AM/PM"}
                          </button>
                          {h24str && <span style={{ fontSize:12, color:T.muted, fontWeight:700 }}>{cur12}:{curMm} {curAmpm}</span>}
                        </div>
                      );
                    })()}
                  </div>
                </div>
                {/* Prioridad */}
                <div style={{ display:"grid", gridTemplateColumns:"100px 1fr", borderBottom:`1px solid ${T.border}` }}>
                  <div style={{ padding:"8px 10px", background:T.bg, borderRight:`1px solid ${T.border}`, fontSize:11, fontWeight:600, color:T.muted, display:"flex", alignItems:"center" }}>Prioridad</div>
                  <div style={{ display:"flex", gap:5, padding:"5px 8px" }}>
                    {[
                      { v:"Normal",  emoji:"🟢", bg:"#dcfce7", border:"#16a34a", color:"#166534" },
                      { v:"Alta",    emoji:"🟡", bg:"#fef3c7", border:"#f59e0b", color:"#92400e" },
                      { v:"Urgente", emoji:"🔴", bg:"#fee2e2", border:"#dc2626", color:"#991b1b" },
                    ].map(({ v, emoji, bg, border, color }) => {
                      const activo = ordenForm.prioridad === v;
                      return (
                        <button key={v} onClick={() => setOrdenForm(p => ({...p, prioridad:v}))}
                          style={{ padding:"4px 10px", borderRadius:5, fontSize:11, fontWeight:700, cursor:"pointer",
                            border:`2px solid ${activo ? border : "#e5e7eb"}`,
                            background: activo ? bg : "#f9fafb", color: activo ? color : "#6b7280",
                            transition:"all .15s" }}>
                          {emoji} {v}
                        </button>
                      );
                    })}
                  </div>
                </div>
                {/* Solicitar pago */}
                <div style={{ display:"grid", gridTemplateColumns:"100px 1fr", borderBottom:`1px solid ${T.border}` }}>
                  <div style={{ padding:"8px 10px", background:T.bg, borderRight:`1px solid ${T.border}`, fontSize:11, fontWeight:600, color:T.muted, display:"flex", alignItems:"center" }}>Cobrar</div>
                  <div>
                    <select style={{ ...S.select, border:"none", borderRadius:0, fontSize:12 }}
                      value={ordenForm.solicitarPago} onChange={e => setOrdenForm(p => ({...p, solicitarPago:e.target.value, montoCobrar: e.target.value==="NO" ? "" : p.montoCobrar}))}>
                      <option value="SI">SI</option>
                      <option value="NO">NO</option>
                    </select>
                  </div>
                </div>
                {/* Monto a cobrar */}
                {ordenForm.solicitarPago === "SI" && (
                  <div style={{ display:"grid", gridTemplateColumns:"100px 1fr", borderBottom:`1px solid ${T.border}` }}>
                    <div style={{ padding:"8px 10px", background:T.bg, borderRight:`1px solid ${T.border}`, fontSize:11, fontWeight:600, color:T.muted, display:"flex", alignItems:"center" }}>Monto S/</div>
                    <div>
                      <input type="number" step="0.01" placeholder="0.00"
                        style={{ ...S.input, border:"none", borderRadius:0, fontSize:12 }}
                        value={ordenForm.montoCobrar} onChange={e => setOrdenForm(p => ({...p, montoCobrar:e.target.value}))} />
                    </div>
                  </div>
                )}
                {/* Campos solo para instalación (y Traslado, que tambien necesita destino nuevo) */}
                {["Instalacion Internet","Instalacion Internet y Cable","Instalacion TV","Traslado"].includes(ordenForm.tipoActuacion) && (<>
                  {/* Dirección — editable para instalaciones (puede ser un segundo servicio en otro punto) */}
                  <div style={{ display:"grid", gridTemplateColumns:"100px 1fr", borderBottom:`1px solid ${T.border}` }}>
                    <div style={{ padding:"8px 10px", background:T.bg, borderRight:`1px solid ${T.border}`, fontSize:11, fontWeight:600, color:T.muted, display:"flex", alignItems:"center" }}>Dirección</div>
                    <div>
                      <input style={{ ...S.input, border:"none", borderRadius:0, fontSize:12 }} type="text"
                        placeholder={detalle?.direccion_principal || "Dirección de la instalación"}
                        value={ordenForm.direccion}
                        onChange={e => setOrdenForm(p=>({...p, direccion:e.target.value}))} />
                    </div>
                  </div>
                  {/* Nodo — seleccionable para instalaciones */}
                  <div style={{ display:"grid", gridTemplateColumns:"100px 1fr", borderBottom:`1px solid ${T.border}` }}>
                    <div style={{ padding:"8px 10px", background:T.bg, borderRight:`1px solid ${T.border}`, fontSize:11, fontWeight:600, color:T.muted, display:"flex", alignItems:"center" }}>Nodo</div>
                    <div>
                      <select style={{ ...S.select, border:"none", borderRadius:0, fontSize:12 }}
                        value={ordenForm.nodo || `Nod_${String(cliente.nodo).padStart(2,"0")}`}
                        onChange={e => {
                          const n = e.target.value;
                          setOrdenForm(p=>({...p, nodo:n, empresa:empresaPorNodo(n), usuarioNodo:"", vlan:VLAN_POR_NODO[n]||"", idPerfil:"", idRedIpv4:"", ipMikrotik:"", idPlantilla:""}));
                          setUsuariosNodo([]);
                          setShowUsuarioDrop(false);
                          if(n) cargarUsuariosNodo(n);
                        }}>
                        {NODOS_BASE.map(n => <option key={n} value={n}>{n} ({empresaPorNodo(n)})</option>)}
                      </select>
                    </div>
                  </div>
                  {!!VLAN_POR_NODO[ordenForm.nodo || `Nod_${String(cliente.nodo).padStart(2,"0")}`] && (
                    <div style={{ display:"grid", gridTemplateColumns:"100px 1fr", borderBottom:`1px solid ${T.border}` }}>
                      <div style={{ padding:"8px 10px", background:T.bg, borderRight:`1px solid ${T.border}`, fontSize:11, fontWeight:600, color:T.muted, display:"flex", alignItems:"center" }}>VLAN</div>
                      <div>
                        <input style={{ ...S.input, border:"none", borderRadius:0, fontSize:12 }}
                          value={ordenForm.vlan || VLAN_POR_NODO[ordenForm.nodo || `Nod_${String(cliente.nodo).padStart(2,"0")}`] || ""}
                          onChange={e => setOrdenForm(p=>({...p, vlan:e.target.value.replace(/\D/g,"")}))}
                          placeholder="VLAN" />
                      </div>
                    </div>
                  )}
                  {NODOS_MKW_AUTO.includes(ordenForm.nodo || `Nod_${String(cliente.nodo).padStart(2,"0")}`) ? (
                    <div style={{ display:"grid", gridTemplateColumns:"100px 1fr", borderBottom:`1px solid ${T.border}` }}>
                      <div style={{ padding:"8px 10px", background:T.bg, borderRight:`1px solid ${T.border}`, fontSize:11, fontWeight:600, color:T.muted, display:"flex", alignItems:"center" }}>Plan (Mikrowisp)</div>
                      <div>
                        <select style={{ ...S.select, border:"none", borderRadius:0, fontSize:12 }}
                          value={ordenForm.idPerfil}
                          onChange={e => {
                            const idPerfil = e.target.value;
                            const perfil = mkwPerfilesOrden.find(p=>String(p.id)===idPerfil);
                            setOrdenForm(p=>({...p, idPerfil, velocidad: perfil?String(perfil.plan||"").trim():p.velocidad, precioPlan: perfil?String(perfil.costo||""):p.precioPlan}));
                          }}>
                          <option value="">{cargandoCatalogoOrden?"Cargando planes...":"— Seleccionar —"}</option>
                          {mkwPerfilesOrden.map(pf => <option key={pf.id} value={pf.id}>{String(pf.plan||"").trim()} — S/{pf.costo}</option>)}
                        </select>
                      </div>
                    </div>
                  ) : (
                    <div style={{ display:"grid", gridTemplateColumns:"100px 1fr", borderBottom:`1px solid ${T.border}` }}>
                      <div style={{ padding:"8px 10px", background:T.bg, borderRight:`1px solid ${T.border}`, fontSize:11, fontWeight:600, color:T.muted, display:"flex", alignItems:"center" }}>Velocidad</div>
                      <div>
                        <select style={{ ...S.select, border:"none", borderRadius:0, fontSize:12 }}
                          value={ordenForm.velocidad} onChange={e => setOrdenForm(p=>({...p, velocidad:e.target.value}))}>
                          <option value="">— Seleccionar —</option>
                          {["100 Mbps","200 Mbps","300 Mbps","400 Mbps","500 Mbps","600 Mbps","800 Mbps","1000 Mbps"].map(v=><option key={v}>{v}</option>)}
                        </select>
                      </div>
                    </div>
                  )}
                  {NODOS_MKW_AUTO.includes(ordenForm.nodo || `Nod_${String(cliente.nodo).padStart(2,"0")}`) && (
                    <div style={{ display:"grid", gridTemplateColumns:"100px 1fr", borderBottom:`1px solid ${T.border}` }}>
                      <div style={{ padding:"8px 10px", background:T.bg, borderRight:`1px solid ${T.border}`, fontSize:11, fontWeight:600, color:T.muted, display:"flex", alignItems:"center" }}>Facturación</div>
                      <div>
                        <select style={{ ...S.select, border:"none", borderRadius:0, fontSize:12 }}
                          value={ordenForm.idPlantilla} onChange={e => setOrdenForm(p=>({...p, idPlantilla:e.target.value}))}>
                          <option value="">{cargandoCatalogoOrden?"Cargando...":"— Seleccionar —"}</option>
                          {mkwPlantillasOrden.map(pl => <option key={pl.id} value={pl.id}>{pl.nombre}</option>)}
                        </select>
                      </div>
                    </div>
                  )}
                  {!NODOS_MKW_AUTO.includes(ordenForm.nodo || `Nod_${String(cliente.nodo).padStart(2,"0")}`) && (
                    <div style={{ display:"grid", gridTemplateColumns:"100px 1fr", borderBottom:`1px solid ${T.border}` }}>
                      <div style={{ padding:"8px 10px", background:T.bg, borderRight:`1px solid ${T.border}`, fontSize:11, fontWeight:600, color:T.muted, display:"flex", alignItems:"center" }}>Precio plan</div>
                      <div>
                        <input style={{ ...S.input, border:"none", borderRadius:0, fontSize:12 }} type="number" placeholder="S/ 0.00"
                          value={ordenForm.precioPlan} onChange={e => setOrdenForm(p=>({...p, precioPlan:e.target.value}))} />
                      </div>
                    </div>
                  )}
                  <div style={{ display:"grid", gridTemplateColumns:"100px 1fr", borderBottom:`1px solid ${T.border}` }}>
                    <div style={{ padding:"8px 10px", background:T.bg, borderRight:`1px solid ${T.border}`, fontSize:11, fontWeight:600, color:T.muted, display:"flex", alignItems:"center" }}>Usuario nodo</div>
                    <div style={{ display:"flex", alignItems:"center", gap:6 }}>
                      <div style={{ position:"relative", flex:1 }}>
                        <input style={{ ...S.input, border:"none", borderRadius:0, fontSize:12 }}
                          placeholder="user@americanet"
                          value={ordenForm.usuarioNodo}
                          onChange={e => setOrdenForm(p=>({...p, usuarioNodo:e.target.value}))}
                          onFocus={() => { setShowUsuarioDrop(true); const n = ordenForm.nodo || `Nod_${String(cliente.nodo).padStart(2,"0")}`; if(!usuariosNodo.length && n) cargarUsuariosNodo(n); }}
                          onBlur={() => { setTimeout(()=>setShowUsuarioDrop(false),150); if(NODOS_MKW_AUTO.includes(ordenForm.nodo || `Nod_${String(cliente.nodo).padStart(2,"0")}`)) buscarIpOrdenNod04(); }} />
                        {showUsuarioDrop && usuariosNodo.length > 0 && (
                          <div style={{ position:"absolute", top:"100%", left:0, right:0, background:"#fff", border:`1px solid ${T.border}`, borderRadius:6, boxShadow:"0 4px 16px rgba(0,0,0,0.12)", zIndex:999, maxHeight:180, overflowY:"auto" }}>
                            {usuariosNodo.map((u,i) => (
                              <div key={u.usuario} onMouseDown={() => { setOrdenForm(p=>({...p, usuarioNodo:u.usuario})); setShowUsuarioDrop(false); if(NODOS_MKW_AUTO.includes(ordenForm.nodo || `Nod_${String(cliente.nodo).padStart(2,"0")}`)) buscarIpOrdenNod04(u.usuario); }}
                                style={{ padding:"8px 12px", cursor:u.ocupado?"default":"pointer", fontSize:12, display:"flex", justifyContent:"space-between", alignItems:"center",
                                  color:u.ocupado?"#dc2626":i===0?"#1e40af":"#374151", fontWeight:i===0?700:400,
                                  background:i===0&&!u.ocupado?"#eff6ff":"transparent", borderBottom:i<usuariosNodo.length-1?`1px solid ${T.border}`:"none" }}>
                                <span>{u.usuario}{i===0&&!u.ocupado?" ✓":""}</span>
                                {u.ocupado && <span style={{ fontSize:10, background:"#fef2f2", color:"#dc2626", borderRadius:4, padding:"1px 6px", fontWeight:700 }}>Ocupado</span>}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                      {NODOS_MKW_AUTO.includes(ordenForm.nodo || `Nod_${String(cliente.nodo).padStart(2,"0")}`) && (
                        <span title="IP detectada automaticamente en el Mikrotik — no editable" style={{ fontSize:10, fontFamily:"monospace", fontWeight:700, padding:"5px 8px", borderRadius:6, whiteSpace:"nowrap", flexShrink:0,
                          background: buscandoIpOrden?"#eff6ff":ordenForm.ipMikrotik?"#f0fdf4":"#f9fafb",
                          color: buscandoIpOrden?"#1d4ed8":ordenForm.ipMikrotik?"#15803d":"#9ca3af",
                          border:`1px solid ${buscandoIpOrden?"#bfdbfe":ordenForm.ipMikrotik?"#86efac":"#e5e7eb"}` }}>
                          {buscandoIpOrden?"Buscando IP...":ordenForm.ipMikrotik||"Sin IP"}
                        </span>
                      )}
                      {NODOS_MKW_AUTO.includes(ordenForm.nodo || `Nod_${String(cliente.nodo).padStart(2,"0")}`) && !buscandoIpOrden && !ordenForm.ipMikrotik && (
                        <button type="button" title="Reintentar busqueda de IP" onClick={()=>buscarIpOrdenNod04()}
                          style={{fontSize:10,fontWeight:700,padding:"5px 8px",borderRadius:6,border:`1px solid ${T.border}`,background:"#fff",color:T.blue,cursor:"pointer",flexShrink:0}}>
                          ↻ Reintentar
                        </button>
                      )}
                    </div>
                  </div>
                  <div style={{ display:"grid", gridTemplateColumns:"100px 1fr", borderBottom:`1px solid ${T.border}` }}>
                    <div style={{ padding:"8px 10px", background:T.bg, borderRight:`1px solid ${T.border}`, fontSize:11, fontWeight:600, color:T.muted, display:"flex", alignItems:"center" }}>Contraseña PPP</div>
                    <div>
                      <input style={{ ...S.input, border:"none", borderRadius:0, fontSize:12 }} type="text" placeholder="aqp0021"
                        value={ordenForm.passwordUsuario} onChange={e => setOrdenForm(p=>({...p, passwordUsuario:e.target.value}))} />
                    </div>
                  </div>
                  <div style={{ display:"grid", gridTemplateColumns:"100px 1fr", borderBottom:`1px solid ${T.border}` }}>
                    <div style={{ padding:"8px 10px", background:T.bg, borderRight:`1px solid ${T.border}`, fontSize:11, fontWeight:600, color:T.muted, display:"flex", alignItems:"center" }}>SN ONU</div>
                    <div>
                      <input style={{ ...S.input, border:"none", borderRadius:0, fontSize:12 }} type="text" placeholder="HWTC12345678"
                        value={ordenForm.snOnu} onChange={e => setOrdenForm(p=>({...p, snOnu:e.target.value}))} />
                    </div>
                  </div>
                </>)}
                {/* Autor */}
                <div style={{ display:"grid", gridTemplateColumns:"100px 1fr", borderBottom:`1px solid ${T.border}` }}>
                  <div style={{ padding:"8px 10px", background:T.bg, borderRight:`1px solid ${T.border}`, fontSize:11, fontWeight:600, color:T.muted, display:"flex", alignItems:"center" }}>Autor</div>
                  <div>
                    {autorLista.length > 0 ? (
                      <select style={{ ...S.select, border:"none", borderRadius:0, fontSize:12 }}
                        value={ordenForm.autorOrden} onChange={e => setOrdenForm(p => ({...p, autorOrden:e.target.value}))}>
                        <option value="">— Seleccionar autor —</option>
                        {autorLista.map(u => <option key={u.nombre} value={u.nombre}>{u.nombre}{u.rol !== "Tecnico" ? ` (${u.rol})` : ""}</option>)}
                      </select>
                    ) : (
                      <div style={{ padding:"8px 10px", fontSize:12, color:T.muted, fontStyle:"italic" }}>Cargando usuarios...</div>
                    )}
                  </div>
                </div>
                {/* Técnico */}
                <div style={{ display:"grid", gridTemplateColumns:"100px 1fr", borderBottom:`1px solid ${T.border}` }}>
                  <div style={{ padding:"8px 10px", background:T.bg, borderRight:`1px solid ${T.border}`, fontSize:11, fontWeight:600, color:T.muted, display:"flex", alignItems:"center" }}>Técnico</div>
                  <div>
                    {tecnicosLista.length > 0 ? (
                      <select style={{ ...S.select, border:"none", borderRadius:0, fontSize:12 }}
                        value={ordenForm.tecnico} onChange={e => setOrdenForm(p => ({...p, tecnico:e.target.value}))}>
                        <option value="">— Seleccionar —</option>
                        {tecnicosLista.map(t => <option key={t.nombre} value={t.nombre}>{t.nombre}</option>)}
                      </select>
                    ) : (
                      <input style={{ ...S.input, border:"none", borderRadius:0, fontSize:12 }} type="text"
                        placeholder="Nombre del técnico" value={ordenForm.tecnico}
                        onChange={e => setOrdenForm(p => ({...p, tecnico:e.target.value}))} />
                    )}
                  </div>
                </div>
                {/* Coordenadas */}
                <div style={{ display:"grid", gridTemplateColumns:"100px 1fr", borderBottom:`1px solid ${T.border}` }}>
                  <div style={{ padding:"8px 10px", background:T.bg, borderRight:`1px solid ${T.border}`, fontSize:11, fontWeight:600, color:T.muted, display:"flex", alignItems:"center" }}>
                    <MapPin size={11} style={{ marginRight:3 }} />Coords.
                  </div>
                  <div style={{ display:"flex", flexDirection:"column" }}>
                    <div style={{ display:"flex", alignItems:"center" }}>
                      <input style={{ ...S.input, border:"none", borderRadius:0, fontSize:11, flex:1, fontFamily:"monospace" }}
                        type="text" placeholder="-16.438490, -71.598208"
                        value={ordenForm.coordenadas}
                        onChange={e => { setOrdenForm(p => ({...p, coordenadas:e.target.value})); setShowOrdenMap(false); }} />
                      <button onClick={extraerCoordsDeChat} disabled={buscandoCoords}
                        title="Extraer ubicación del chat"
                        style={{ ...S.btnSm("#16a34a"), borderRadius:0, padding:"0 8px", height:"100%", fontSize:11, whiteSpace:"nowrap", flexShrink:0, opacity:buscandoCoords?0.6:1 }}>
                        {buscandoCoords ? "..." : "📍 Chat"}
                      </button>
                    </div>
                    {/* Selector cuando hay múltiples ubicaciones */}
                    {coordsLista.length > 0 && (
                      <div style={{ borderTop:`1px solid ${T.border}`, padding:"6px 8px", background:"#f0fdf4" }}>
                        <div style={{ fontSize:10, fontWeight:700, color:"#16a34a", marginBottom:5 }}>
                          📍 {coordsLista.length} ubicaciones encontradas — elegí una:
                        </div>
                        {coordsLista.map((c, i) => (
                          <div key={i} style={{ display:"flex", alignItems:"center", gap:6, marginBottom:4 }}>
                            <button onClick={() => { setOrdenForm(p=>({...p,coordenadas:c})); setCoordsLista([]); setShowOrdenMap(false); }}
                              style={{ ...S.btnSm(ordenForm.coordenadas===c ? T.green : T.blue), fontSize:10, flex:1, textAlign:"left", padding:"4px 8px", fontFamily:"monospace" }}>
                              {ordenForm.coordenadas===c ? "✓ " : ""}{c}
                            </button>
                            <a href={`https://maps.google.com/?q=${c}`} target="_blank" rel="noopener noreferrer"
                              style={{ fontSize:10, color:T.blue, textDecoration:"none", fontWeight:600, flexShrink:0 }}>G↗</a>
                          </div>
                        ))}
                      </div>
                    )}
                    {(() => {
                      const [lat, lng] = (ordenForm.coordenadas || "").split(",").map(Number);
                      const valid = lat && lng && !isNaN(lat) && !isNaN(lng);
                      return valid ? (
                        <div style={{ display:"flex", alignItems:"center", gap:6, padding:"4px 8px" }}>
                        <BadgeCobertura lat={lat} lng={lng} />
                        <button onClick={() => setShowOrdenMap(m => !m)}
                          style={{ ...S.btnSm(showOrdenMap ? T.blueDk : T.blue), borderRadius:4, flex:1, padding:"4px 10px", fontSize:10, whiteSpace:"nowrap" }}>
                          {showOrdenMap ? "Ocultar mapa" : "Ver mapa"}
                        </button>
                        </div>
                      ) : null;
                    })()}
                  </div>
                </div>
                <label style={{display:"flex",alignItems:"center",gap:6,padding:"6px 10px",fontSize:11,color:"#92400e",cursor:"pointer",borderBottom:`1px solid ${T.border}`}}>
                  <input type="checkbox" checked={!!ordenForm.ubicacionReferencial} onChange={e=>setOrdenForm(p=>({...p,ubicacionReferencial:e.target.checked}))} />
                  📍 Es una ubicación referencial — falta la exacta
                </label>
                {detalle?._servicio?.id && !detalle._servicio.coordenadas && ordenForm.coordenadas && (
                  <div style={{ padding:"6px 10px", borderBottom:`1px solid ${T.border}` }}>
                    <button onClick={guardarCoordEnMikrowisp} disabled={guardandoCoordMkw}
                      style={{...S.btnSm("#7c3aed"),fontSize:11,opacity:guardandoCoordMkw?0.6:1}}>
                      {guardandoCoordMkw?"Guardando...":"📤 MikroWisp no tiene esta ubicación — guardarla ahí"}
                    </button>
                  </div>
                )}
                {/* Mapa -- interactivo (Leaflet), no una imagen estatica: zoom/pan
                    reales y el pin se arrastra o se mueve con un clic. */}
                {showOrdenMap && (() => {
                  const [lat, lng] = (ordenForm.coordenadas || "").split(",").map(Number);
                  if (!lat || !lng) return null;
                  return (
                    <div style={{ position:"relative" }}>
                      <div ref={ordenCoordMapRefSB} style={{ width:"100%", height:200 }} />
                      <div style={{ fontSize:9.5, color:T.muted, textAlign:"center", padding:"4px 0", background:T.bg }}>
                        Arrastra el punto (o toca el mapa) para ajustar la ubicación
                      </div>
                      <a href={`https://maps.google.com/?q=${lat},${lng}`} target="_blank" rel="noopener noreferrer"
                        style={{ position:"absolute", bottom:34, right:8, background:"rgba(0,0,0,0.6)", color:"#fff", fontSize:10, padding:"3px 8px", borderRadius:4, textDecoration:"none", fontWeight:600, zIndex:401 }}>
                        Google Maps ↗
                      </a>
                      <StreetViewThumb coordenadas={ordenForm.coordenadas} height={160} style={{ marginTop: 4, borderRadius: 0 }} />
                    </div>
                  );
                })()}
                {/* Descripción */}
                <div style={{ display:"grid", gridTemplateColumns:"100px 1fr" }}>
                  <div style={{ padding:"8px 10px", background:T.bg, borderRight:`1px solid ${T.border}`, fontSize:11, fontWeight:600, color:T.muted, paddingTop:10 }}>Detalle</div>
                  <div>
                    <textarea style={{ ...S.input, border:"none", borderRadius:0, fontSize:12, resize:"vertical", minHeight:60 }}
                      placeholder="Descripción del problema o trabajo (opcional)"
                      value={ordenForm.descripcion} onChange={e => setOrdenForm(p => ({...p, descripcion:e.target.value}))} />
                  </div>
                </div>
                {/* Crear cuenta IPTV junto con la orden */}
                {["Instalacion Internet","Instalacion Internet y Cable","Instalacion TV"].includes(ordenForm.tipoActuacion) && (
                  <label style={{ display:"flex", alignItems:"center", gap:8, padding:"8px 10px", borderTop:`1px solid ${T.border}`, cursor:"pointer" }}>
                    <input type="checkbox" checked={ordenIncluirIptv} onChange={e => setOrdenIncluirIptv(e.target.checked)} />
                    <span style={{ fontSize:11, fontWeight:600, color:T.navy }}>📺 Crear cuenta IPTV (MaxPlayer) y adjuntarla a esta orden</span>
                  </label>
                )}
                {["Instalacion Internet","Instalacion Internet y Cable","Instalacion TV"].includes(ordenForm.tipoActuacion) && ordenIncluirIptv && (
                  <div style={{ display:"flex", alignItems:"center", gap:8, padding:"0 10px 8px 10px" }}>
                    <span style={{ fontSize:11, fontWeight:600, color:T.muted }}>Plan:</span>
                    <select value={ordenIptvPlan} onChange={e=>setOrdenIptvPlan(e.target.value)}
                      style={{ padding:"4px 8px", borderRadius:5, border:"1px solid #d1d5db", fontSize:12 }}>
                      {PLANES_IPTV_NOMBRES.map(p => <option key={p} value={p}>{p}</option>)}
                    </select>
                    <span style={{ fontSize:11, fontWeight:600, color:T.muted }}>Pantallas:</span>
                    <select value={ordenIptvPantallas} onChange={e=>setOrdenIptvPantallas(e.target.value)}
                      style={{ padding:"4px 8px", borderRadius:5, border:"1px solid #d1d5db", fontSize:12 }}>
                      {[1,2,3,4,5].map(n => <option key={n} value={n}>{n}</option>)}
                    </select>
                  </div>
                )}
              </div>

              <button onClick={crearOrden} disabled={creandoOrden || !ordenForm.tipoActuacion || !ordenForm.tecnico.trim() || !ordenForm.autorOrden.trim()}
                className="sb-btn-action"
                style={{ ...S.btn(creandoOrden || !ordenForm.tecnico.trim() || !ordenForm.autorOrden.trim() ? "#9ca3af" : T.blue),
                  opacity: creandoOrden || !ordenForm.tecnico.trim() || !ordenForm.autorOrden.trim() ? 0.55 : 1 }}>
                {creandoOrden ? "Creando orden..." : ordenIncluirIptv ? "Crear orden + cuenta IPTV" : "Crear orden de servicio"}
              </button>
              {convId && <div style={{ color:T.muted, fontSize:11, textAlign:"center", marginTop:5 }}>Se enviará como nota interna en esta conversación</div>}
            </>)}
          </div>
        )}

        {/* ══ SETUP MIKROWISP ══ */}
        <div style={{ padding:"8px 8px 0" }}>
          <div style={S.divider} />
          <div style={{ display:"flex", justifyContent:"flex-end", marginBottom: mwOpen?8:0 }}>
            <button onClick={() => { setMwOpen(v=>!v); if(!mwOpen) { setMwStep(0); setMwCliSupa(null); setMwMsg(""); } }}
              className="sb-btn-action"
              style={{ background: mwOpen ? T.bg : "transparent", color: mwOpen ? T.slate : T.blue,
                border:`1px solid ${mwOpen ? T.border : T.blue + "55"}`, borderRadius:5,
                padding:"8px 16px", fontWeight:700, fontSize:12, cursor:"pointer",
                display:"flex", alignItems:"center", gap:6 }}>
              <Rocket size={14} /> {mwOpen ? "Cerrar Setup Mikrowisp" : "Setup Mikrowisp"}
            </button>
          </div>
          {mwOpen && (
            <div style={{ border:`1.5px solid #fcd34d`, borderRadius:8, overflow:"hidden", marginBottom:8 }}>
              <div style={{ background:"#fffbeb", padding:"8px 12px", borderBottom:`1px solid #fcd34d`, display:"flex", gap:2 }}>
                {["Buscar","Agregar","Servicio","Facturas","Sync"].map((s,i) => (
                  <div key={i} style={{ flex:1, textAlign:"center", fontSize:9, fontWeight:700,
                    color: mwStep===i?"#d97706": mwStep>i?"#16a34a":"#94a3b8",
                    borderBottom:`2px solid ${mwStep===i?"#d97706":mwStep>i?"#16a34a":"transparent"}`, paddingBottom:4 }}>
                    {mwStep>i?"✓":""}{s}
                  </div>
                ))}
              </div>
              <div style={{ padding:"12px" }}>
                {mwStep===0 && (
                  <div style={{ display:"grid", gap:8 }}>
                    <div style={{ fontSize:11, color:"#92400e" }}>Pendientes MW — Nod_01 · Nod_03 · Nod_04 · sin registrar</div>
                    <input style={{ ...S.input, fontSize:12 }} placeholder="DNI o nombre (opcional)..."
                      value={mwBusqVal} onChange={e=>setMwBusqVal(e.target.value)}
                      onKeyDown={e=>e.key==="Enter" && mwBuscarEnClientes()} />
                    <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:6 }}>
                      <div><label style={S.label}>Desde</label><input type="date" style={{ ...S.input, fontSize:12 }} value={mwBusqDesde} onChange={e=>setMwBusqDesde(e.target.value)} /></div>
                      <div><label style={S.label}>Hasta</label><input type="date" style={{ ...S.input, fontSize:12 }} value={mwBusqHasta} onChange={e=>setMwBusqHasta(e.target.value)} /></div>
                    </div>
                    <button onClick={() => { setMwBusqEliminados(v=>!v); setMwResultados([]); setMwMsg(""); }}
                      style={{ ...S.btnOut, fontSize:11, color: mwBusqEliminados?"#dc2626":"#92400e", borderColor: mwBusqEliminados?"#fca5a5":"#fcd34d", background: mwBusqEliminados?"#fff5f5":"#fffbeb" }}>
                      {mwBusqEliminados ? "✕ Ocultar eliminados" : "🗑 Ver eliminados de MW"}
                    </button>
                    <button onClick={mwBuscarEnClientes} disabled={mwBusqLoad||(!mwBusqVal.trim()&&!mwBusqDesde&&!mwBusqHasta)}
                      style={{ ...S.btn(mwBusqEliminados?"#dc2626":T.blue), opacity:(mwBusqLoad||(!mwBusqVal.trim()&&!mwBusqDesde&&!mwBusqHasta))?0.5:1 }}>
                      {mwBusqLoad?"Buscando...": mwBusqEliminados?"🔍 Buscar eliminados":"🔍 Buscar pendientes"}
                    </button>
                    {mwResultados.length > 0 && (
                      <div style={{ border:`1px solid ${mwBusqEliminados?"#fca5a5":"#fcd34d"}`, borderRadius:6, overflow:"hidden" }}>
                        <div style={{ padding:"6px 10px", background: mwBusqEliminados?"#fff5f5":"#fffbeb", borderBottom:`1px solid ${mwBusqEliminados?"#fca5a5":"#fcd34d"}`, fontSize:10, fontWeight:700, color: mwBusqEliminados?"#dc2626":"#92400e" }}>
                          {mwResultados.length} {mwBusqEliminados?"eliminado":"pendiente"}{mwResultados.length!==1?"s":""} — click para seleccionar
                        </div>
                        {mwResultados.map((c, i) => (
                          <div key={c.id||c.dni} onClick={() => mwSeleccionarCliente(c)}
                            style={{ padding:"8px 10px", cursor:"pointer", background: i%2===0?"#fff": mwBusqEliminados?"#fff5f5":"#fffbeb",
                              borderBottom: i<mwResultados.length-1?`1px solid ${mwBusqEliminados?"#fecaca":"#fde68a"}`:"none",
                              display:"flex", justifyContent:"space-between", alignItems:"center" }}>
                            <div>
                              <div style={{ fontWeight:700, fontSize:12, color:"#0f172a" }}>{c.nombre}</div>
                              <div style={{ fontSize:10, color:"#64748b", marginTop:1 }}>DNI {c.dni} · <span style={{ color:T.blue, fontWeight:600 }}>{c.nodo}</span> · {String(c.fecha_registro||"").split("T")[0]}</div>
                            </div>
                            <span style={{ fontSize:10, color:"#d97706", fontWeight:700 }}>Setup →</span>
                          </div>
                        ))}
                      </div>
                    )}
                    {mwMsg && <div style={{ fontSize:11, color:T.red, fontWeight:600 }}>{mwMsg}</div>}
                  </div>
                )}
                {mwStep===1 && mwCliSupa && (
                  <div style={{ display:"grid", gap:8 }}>
                    <div style={{ background:"#f0f9ff", border:`1px solid #bae6fd`, borderRadius:6, padding:"10px 12px" }}>
                      <div style={{ fontWeight:800, fontSize:13, color:"#0f172a", marginBottom:4 }}>{mwCliSupa.nombre}</div>
                      <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:"3px 12px", fontSize:11, color:"#475569" }}>
                        <span onClick={() => copiarAlPortapapeles(mwCliSupa.dni, "DNI")} title="Click para copiar DNI" style={{ cursor:"pointer" }}>DNI: <strong>{mwCliSupa.dni}</strong></span>
                        <span>Nodo: <strong>{mwCliSupa.nodo}</strong></span>
                        <span>Plan: <strong>{mwCliSupa.velocidad||"—"}</strong></span>
                        <span>S/: <strong>{mwCliSupa.precio_plan||"—"}</strong></span>
                        {mwCliSupa.celular && <span style={{gridColumn:"1/-1"}}>Tel: <strong>{mwCliSupa.celular}</strong></span>}
                        {mwCliSupa.direccion && <span style={{gridColumn:"1/-1"}}>Dir: <strong>{mwCliSupa.direccion}</strong></span>}
                        {mwCliSupa.email && <span style={{gridColumn:"1/-1"}}>Email: <strong>{mwCliSupa.email}</strong></span>}
                      </div>
                    </div>
                    {!MW_NODOS_OK.includes(String(mwCliSupa.nodo||"")) && (
                      <div style={{ background:"#fef9c3", border:`1px solid #fde047`, borderRadius:6, padding:"8px 10px", fontSize:11, color:"#854d0e", fontWeight:600 }}>
                        ⚠ Nodo {mwCliSupa.nodo} no habilitado para Mikrowisp (solo Nod_01, Nod_03, Nod_04).
                      </div>
                    )}
                    {MW_NODOS_OK.includes(String(mwCliSupa.nodo||"")) && (
                      <button onClick={mwAgregarMkw} disabled={mwAgregando} style={{ ...S.btn("#f59e0b"), opacity:mwAgregando?0.6:1 }}>
                        {mwAgregando?"Agregando...":"➕ Agregar a Mikrowisp"}
                      </button>
                    )}
                    <button onClick={()=>{setMwStep(0);setMwCliSupa(null);setMwMsg("");}} style={{ ...S.btnOut, textAlign:"center" }}>← Volver</button>
                    {mwMsg && <div style={{ fontSize:11, color:T.red, fontWeight:600 }}>{mwMsg}</div>}
                  </div>
                )}

                {/* Panel liquidaciones — visible en pasos 2 y 3 (instancia cliente encontrado) */}
                {(mwStep===2 || mwStep===3) && mwWizardLiq.length > 0 && (
                  <div style={{ background:T.accent, border:"1.5px solid #d8b4fe", borderRadius:10, padding:"10px 14px", marginBottom:4 }}>
                    <div style={{ fontSize:10, fontWeight:800, color:T.blue, textTransform:"uppercase", letterSpacing:"0.06em", marginBottom:8 }}>📋 Liquidaciones del cliente</div>
                    <div style={{ display:"grid", gap:6 }}>
                      {mwWizardLiq.map((l,i) => {
                        const cobrado = l.cobro_realizado===true || l.cobro_realizado==="SI" || l.cobro_realizado===1;
                        return (
                          <div key={i} style={{ background:"#fff", border:`1px solid ${cobrado?"#86efac":"#fde047"}`, borderRadius:8, padding:"8px 10px" }}>
                            <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center" }}>
                              <div style={{ display:"flex", gap:6, alignItems:"center" }}>
                                <span style={{ fontWeight:800, fontSize:12, color:T.blue }}>{l.codigo}</span>
                                <span style={{ fontSize:10, background: cobrado?"#dcfce7":"#fef9c3", color: cobrado?"#15803d":"#854d0e", padding:"1px 6px", borderRadius:99, fontWeight:700 }}>{cobrado?"✓ Cobrado":"Pendiente"}</span>
                              </div>
                              {l.monto_cobrado && <span style={{ fontWeight:800, fontSize:12, color: cobrado?"#16a34a":"#92400e" }}>S/{l.monto_cobrado}</span>}
                            </div>
                            <div style={{ fontSize:11, color:"#64748b", marginTop:3, display:"flex", gap:8, flexWrap:"wrap" }}>
                              {l.tipo_actuacion && <span>{l.tipo_actuacion}</span>}
                              {l.medio_pago && <span>· {l.medio_pago}</span>}
                              {l.tecnico_liquida && <span>· {l.tecnico_liquida}</span>}
                              {l.fecha_liquidacion && <span>· {String(l.fecha_liquidacion).slice(0,10)}</span>}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* PASO 2 — Crear servicio */}
                {mwStep===2 && (
                  <div style={{ display:"grid", gap:8 }}>
                    <div style={{ fontSize:11, fontWeight:700, color:"#16a34a" }}>✓ Cliente en Mikrowisp (ID: {mwMkwId})</div>
                    <div>
                      <label style={{ ...S.label }}>Plan *</label>
                      <select style={S.select} value={mwForm.id_perfil} onChange={e=>{ const pid=e.target.value; const pl=mwPerfiles.find(p=>String(p.id)===pid); setMwForm(f=>({...f,id_perfil:pid,costo:pl?String(pl.costo):f.costo})); }}>
                        <option value="">— Seleccionar plan —</option>
                        {mwPerfiles.map(p=><option key={p.id} value={p.id}>{p.plan} — S/{p.costo}</option>)}
                      </select>
                    </div>
                    <div>
                      <label style={{ ...S.label }}>Rango IPv4 *</label>
                      <select style={S.select} value={mwForm.id_red_ipv4} onChange={e=>setMwForm(f=>({...f,id_red_ipv4:e.target.value}))}>
                        <option value="">— Seleccionar rango —</option>
                        {mwRedes.map(r=><option key={r.id} value={r.id}>{r.red} ({r.disponibles??'?'} disp.)</option>)}
                      </select>
                    </div>
                    {mwPlantillas.length > 0 && (
                      <div>
                        <label style={{ ...S.label }}>Plantilla de facturación *</label>
                        <select style={S.select} value={mwPlantillaId} onChange={e=>setMwPlantillaId(Number(e.target.value))}>
                          {mwPlantillas.map(p => {
                            const cfg = p.datos?.config || {};
                            return <option key={p.id} value={p.id}>{p.nombre} — Día pago: {cfg.diapago} · Corte: {cfg.corteautomatico} días · {cfg.tipopago==="0"?"Prepago":"Postpago"}</option>;
                          })}
                        </select>
                      </div>
                    )}
                    <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:6 }}>
                      <div><label style={{ ...S.label }}>Fecha instalación</label><input type="date" style={{...S.input,fontSize:12}} value={mwForm.fecha_instalacion} onChange={e=>setMwForm(f=>({...f,fecha_instalacion:e.target.value}))} /></div>
                      <div><label style={{ ...S.label }}>Costo mensual S/</label><input type="number" style={{...S.input,fontSize:12}} value={mwForm.costo} onChange={e=>setMwForm(f=>({...f,costo:e.target.value}))} /></div>
                      <div>
                        <label style={{ ...S.label }}>Router MikroWisp (ID)</label>
                        <input style={{...S.input,fontSize:12}} value={mwForm.routerId} onChange={e=>setMwForm(f=>({...f,routerId:e.target.value.replace(/\D/g,"")}))}
                          onBlur={e=>{ if(e.target.value) void mwCargarPerfiles(mwCliSupa?.nodo, mwMkwId, mwCliSupa?.vlan, e.target.value); }}
                          placeholder="10" />
                        <div style={{ fontSize:10, color:T.muted, marginTop:2 }}>Al cambiarlo se recargan planes y rangos IPv4 de ese router</div>
                      </div>
                      <div><label style={{ ...S.label }}>Usuario PPP</label><input style={{...S.input,fontSize:12}} value={mwForm.userppp} onChange={e=>setMwForm(f=>({...f,userppp:e.target.value}))} /></div>
                      <div><label style={{ ...S.label }}>Contraseña PPP</label><input style={{...S.input,fontSize:12}} value={mwForm.passppp} onChange={e=>setMwForm(f=>({...f,passppp:e.target.value}))} /></div>
                    </div>
                    <div>
                      <label style={{ ...S.label }}>IP asignada <span style={{fontWeight:400,textTransform:"none"}}>(opcional)</span></label>
                      <div style={{ display:"flex", gap:6 }}>
                        <input style={{...S.input,fontSize:12,fontFamily:"monospace",flex:1}} placeholder="192.168.x.x" value={mwForm.ip} onChange={e=>setMwForm(f=>({...f,ip:e.target.value}))} />
                        <button onClick={mwBuscarIpMikrotik} disabled={mwIpLoad||!mwForm.userppp} style={{padding:"8px 10px",background:mwIpLoad?"#d1fae5":"#f0fdf4",border:"1.5px solid #86efac",borderRadius:8,fontSize:11,fontWeight:700,color:"#15803d",cursor:"pointer",whiteSpace:"nowrap",opacity:(!mwForm.userppp)?0.5:1}}>{mwIpLoad?"...":"🔍 IP MikroTik"}</button>
                      </div>
                    </div>
                    <div>
                      <label style={{ ...S.label }}>Coordenadas <span style={{fontWeight:400,textTransform:"none"}}>(opcional)</span></label>
                      <input style={{...S.input,fontSize:11,fontFamily:"monospace"}} placeholder="-16.438490, -71.598208" value={mwForm.coordenadas} onChange={e=>setMwForm(f=>({...f,coordenadas:e.target.value}))} />
                    </div>
                    <button onClick={mwCrearServicio} disabled={mwCreandoSvc||!mwForm.id_perfil||!mwForm.id_red_ipv4}
                      style={{ ...S.btn("#16a34a"), opacity:(mwCreandoSvc||!mwForm.id_perfil||!mwForm.id_red_ipv4)?0.5:1 }}>
                      {mwCreandoSvc?"Creando servicio...":"✓ Crear Servicio"}
                    </button>
                    {mwMsg && <div style={{ fontSize:11, color:T.red, fontWeight:600 }}>{mwMsg}</div>}
                  </div>
                )}

                {/* PASO 3 — Facturas */}
                {mwStep===3 && (() => {
                  const c=T.blue, bo=T.border;
                  const empresa=mwEsDim(mwCliSupa?.nodo)?"dimfiber":"americanet";
                  const pasarelas=PASARELAS[empresa]||PASARELAS.americanet;
                  const instDate=mwProrrFecha?new Date(mwProrrFecha+"T00:00:00"):null;
                  const venceDate=mwProrrVence?new Date(mwProrrVence+"T00:00:00"):null;
                  const prec=parseFloat(mwProrrPrec)||0;
                  let diasSvc=0,diasPer=0,montoAuto="";
                  if(instDate&&venceDate&&venceDate>instDate){diasSvc=Math.round((venceDate-instDate)/86400000);const ini=new Date(venceDate);ini.setMonth(ini.getMonth()-1);diasPer=Math.round((venceDate-ini)/86400000);if(prec>0&&diasPer>0)montoAuto=String(Math.round(prec*diasSvc/diasPer));}
                  return(<div style={{display:"grid",gap:8}}>
                    <div style={{display:"flex",gap:4}}>{[{s:1,l:"1️⃣ Pago instalación"},{s:2,l:"2️⃣ Prorrateo"}].map(({s,l})=>(<button key={s} onClick={()=>setMwFactSub(s)} style={{flex:1,padding:"6px",borderRadius:6,border:"none",fontSize:10,fontWeight:700,cursor:"pointer",background:mwFactSub===s?c:T.accent,color:mwFactSub===s?"#fff":c}}>{mwFactDone&&s===1?"✓ "+l:l}</button>))}</div>
                    {mwFactSub===1&&(<div style={{display:"grid",gap:8}}>
                      <div style={{display:"flex",gap:4}}>{[{m:"normal",l:"📄 Normal"},{m:"libre",l:"🎁 Libre/Promo"}].map(({m,l})=>(<button key={m} onClick={()=>setMwFactModo(m)} style={{flex:1,padding:"5px",borderRadius:5,border:"none",fontSize:10,fontWeight:700,cursor:"pointer",background:mwFactModo===m?c:T.accent,color:mwFactModo===m?"#fff":c}}>{l}</button>))}</div>
                      {mwFactModo==="libre"&&<input style={{...S.input,fontSize:12}} placeholder="Ej: Instalación Plan 100Mbps" value={mwFactDesc} onChange={e=>setMwFactDesc(e.target.value)} />}
                      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:6}}>
                        <div><label style={S.label}>Monto S/ *</label><input type="number" step="0.01" style={{...S.input,fontSize:12}} placeholder="50.00" value={mwFactMonto} onChange={e=>setMwFactMonto(e.target.value)} /></div>
                        <div><label style={S.label}>Vencimiento *</label><input type="date" style={{...S.input,fontSize:12}} value={mwFactVence} onChange={e=>setMwFactVence(e.target.value)} /></div>
                      </div>
                      <label style={{display:"flex",alignItems:"center",gap:6,cursor:"pointer",fontSize:12,fontWeight:600,color:c}}><input type="checkbox" checked={mwFactPagada} onChange={e=>setMwFactPagada(e.target.checked)} style={{width:14,height:14}} />Registrar como pagada</label>
                      {mwFactPagada&&<select style={{...S.select,fontSize:12}} value={mwFactPasarela} onChange={e=>setMwFactPasarela(e.target.value)}>{pasarelas.map(p=><option key={p}>{p}</option>)}</select>}
                      <div style={{display:"flex",gap:6}}>
                        <button onClick={mwCrearFactura} disabled={mwFactCreando||!mwFactMonto||!mwFactVence||(mwFactModo==="libre"&&!mwFactDesc)} style={{...S.btn(c),flex:1,opacity:(mwFactCreando||!mwFactMonto||!mwFactVence)?0.5:1}}>{mwFactCreando?"Creando...":"✓ Crear y continuar →"}</button>
                        <button onClick={()=>{setMwFactDone(true);setMwFactSub(2);setMwProrrFecha(mwForm.fecha_instalacion);setMwProrrPrec(mwForm.costo||String(mwCliSupa?.precio_plan||""));}} style={{...S.btnOut}}>Omitir</button>
                      </div>
                    </div>)}
                    {mwFactSub===2&&(<div style={{display:"grid",gap:8}}>
                      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:6}}>
                        <div><label style={S.label}>F. Instalación</label><input type="date" style={{...S.input,fontSize:11}} value={mwProrrFecha} onChange={e=>setMwProrrFecha(e.target.value)} /></div>
                        <div><label style={S.label}>Próx. Vence *</label><input type="date" style={{...S.input,fontSize:11}} value={mwProrrVence} onChange={e=>setMwProrrVence(e.target.value)} /></div>
                        <div><label style={S.label}>Precio S/</label><input type="number" step="0.01" style={{...S.input,fontSize:11}} value={mwProrrPrec} onChange={e=>setMwProrrPrec(e.target.value)} /></div>
                      </div>
                      {montoAuto&&<div style={{background:T.accent,border:`1px solid ${bo}`,borderRadius:6,padding:"8px 10px",fontSize:11,color:c,fontWeight:700}}>S/{prec.toFixed(2)} × {diasSvc}d / {diasPer}d = <span style={{fontSize:14}}>S/{montoAuto}</span></div>}
                      <div><label style={S.label}>Monto prorrateo S/ <span style={{fontWeight:400,textTransform:"none"}}>(editable)</span></label><input type="number" step="0.01" style={{...S.input,fontSize:12}} placeholder={montoAuto||"Auto-calculado"} value={mwProrrMonto} onChange={e=>setMwProrrMonto(e.target.value)} /></div>
                      <div style={{display:"flex",gap:6}}>
                        <button onClick={mwCrearProrrateo} disabled={mwFactCreando||!mwProrrVence||!(parseFloat(mwProrrMonto||montoAuto)>0)} style={{...S.btn(c),flex:1,opacity:(mwFactCreando||!mwProrrVence)?0.5:1}}>{mwFactCreando?"Creando...":"✓ Crear prorrateo →"}</button>
                        <button onClick={()=>setMwStep(4)} style={{...S.btnOut}}>Omitir</button>
                      </div>
                    </div>)}
                    {mwMsg&&<div style={{fontSize:11,color:T.red,fontWeight:600}}>{mwMsg}</div>}
                  </div>);
                })()}

                {/* PASO 4 — Sync */}
                {mwStep===4 && (
                  <div style={{ display:"grid", gap:10 }}>
                    <div style={{ fontSize:11, color:"#64748b" }}>Sincroniza los datos del cliente entre Supabase y Mikrowisp para que n8n los use.</div>
                    {mwSyncDone?(<div style={{background:"#fff7ed",border:"1.5px solid #fdba74",borderRadius:8,padding:"12px",display:"flex",alignItems:"center",gap:10}}><span style={{fontSize:22}}>✅</span><div style={{fontWeight:800,fontSize:12,color:"#c2410c"}}>Sincronizado correctamente</div></div>):(<button onClick={mwSincronizar} disabled={mwSyncLoad} style={{...S.btn(T.blue),opacity:mwSyncLoad?0.6:1}}>{mwSyncLoad?"⏳ Sincronizando...":"📱 Sincronizar con Mikrowisp"}</button>)}
                    <button onClick={mwEnviarSms} disabled={mwSmsSent} style={{...S.btn(T.blue),opacity:mwSmsSent?0.6:1}}>{mwSmsSent?"✓ SMS enviado":"💬 Enviar SMS Bienvenida"}</button>
                    {mwMsg&&<div style={{fontSize:11,color:mwMsg.startsWith("✓")?T.green:T.red,fontWeight:600}}>{mwMsg}</div>}
                    <button onClick={mwReset} style={{...S.btn(mwSyncDone?"#16a34a":"#6b7280")}}>{mwSyncDone?"✅ Finalizar":"Cerrar"}</button>
                  </div>
                )}

              </div>
            </div>
          )}
        </div>

        {/* ══ TAB: IPTV ══ */}
        {tab === "iptv" && (
          <div key="iptv" className="sb-tab-fade" style={{ margin:"8px", ...S.card, padding:"14px 16px" }}>
            <div style={{ fontWeight:700, fontSize:13, color:T.navy, marginBottom:12 }}>📺 IPTV MaxPlayer</div>

            {iptvData ? (
              <>
                {/* Credenciales actuales */}
                <div style={{ border:`1px solid ${T.border}`, borderRadius:6, overflow:"hidden", marginBottom:12 }}>
                  {[
                    ["Usuario",    iptvData.iptv_usuario],
                    ["Contraseña", iptvData.iptv_password],
                    ["Creado por", iptvData.creado_por || "—"],
                    ["Fecha",      iptvData.created_at ? new Date(iptvData.created_at).toLocaleDateString("es-PE",{day:"2-digit",month:"2-digit",year:"numeric"}) : "—"],
                  ].map(([l,v], i, arr) => (
                    <div key={l} style={{ display:"grid", gridTemplateColumns:"110px 1fr", borderBottom: `1px solid ${T.border}` }}>
                      <div style={{ padding:"8px 10px", background:T.bg, borderRight:`1px solid ${T.border}`, fontSize:11, fontWeight:600, color:T.muted }}>{l}</div>
                      <div style={{ padding:"8px 10px", fontSize:12, fontWeight:700, color:T.navy, fontFamily: l==="Usuario"||l==="Contraseña" ? "monospace" : "inherit" }}>{v}</div>
                    </div>
                  ))}
                  <div style={{ display:"grid", gridTemplateColumns:"110px 1fr" }}>
                    <div style={{ padding:"8px 10px", background:T.bg, borderRight:`1px solid ${T.border}`, fontSize:11, fontWeight:600, color:T.muted }}>Plan</div>
                    <div style={{ padding:"6px 10px", display:"flex", alignItems:"center", gap:8 }}>
                      <select
                        value={iptvData.plan || "Premium"}
                        disabled={actualizandoPlan || !iptvData.xtream_user_id}
                        onChange={(e) => actualizarPlanIptv(e.target.value)}
                        title={!iptvData.xtream_user_id ? "Cuenta antigua sin línea Xtream asociada" : "Editar plan"}
                        style={{ padding:"3px 6px", borderRadius:5, border:"1px solid #d1d5db", fontSize:12, opacity: !iptvData.xtream_user_id ? 0.5 : 1 }}
                      >
                        {PLANES_IPTV_NOMBRES.map(p => <option key={p} value={p}>{p}</option>)}
                      </select>
                      {actualizandoPlan && <span style={{ fontSize:11, color:T.muted }}>Guardando...</span>}
                    </div>
                  </div>
                  <div style={{ display:"grid", gridTemplateColumns:"110px 1fr" }}>
                    <div style={{ padding:"8px 10px", background:T.bg, borderRight:`1px solid ${T.border}`, fontSize:11, fontWeight:600, color:T.muted }}>Pantallas</div>
                    <div style={{ padding:"6px 10px", display:"flex", alignItems:"center", gap:8 }}>
                      <select
                        value={iptvData.max_connections || 1}
                        disabled={actualizandoPantallas || !iptvData.xtream_user_id}
                        onChange={(e) => actualizarPantallasIptv(Number(e.target.value))}
                        title={!iptvData.xtream_user_id ? "Cuenta antigua sin línea Xtream asociada" : "Editar pantallas"}
                        style={{ padding:"3px 6px", borderRadius:5, border:"1px solid #d1d5db", fontSize:12, opacity: !iptvData.xtream_user_id ? 0.5 : 1 }}
                      >
                        {[1,2,3,4,5].map(n => <option key={n} value={n}>{n}</option>)}
                      </select>
                      {actualizandoPantallas && <span style={{ fontSize:11, color:T.muted }}>Guardando...</span>}
                    </div>
                  </div>
                </div>

                {/* App info */}
                <div style={{ background:"#eff6ff", border:`1px solid #bfdbfe`, borderRadius:5, padding:"8px 10px", marginBottom:12, fontSize:11, color:"#1e40af" }}>
                  <div style={{ fontWeight:700, marginBottom:3 }}>📱 Datos de conexión</div>
                  <div>Servidor: <b>tv.americanet.club</b></div>
                  <div>Puerto: <b>25461</b></div>
                  <div>App: <b>MaxPlayer</b></div>
                </div>

                <button onClick={enviarIPTV} disabled={iptvEnviando || !contact?.phone_number}
                  style={{ ...S.btn(iptvEnviando ? "#9ca3af" : T.blue), opacity: iptvEnviando ? 0.6 : 1, marginBottom: 6 }}>
                  {iptvEnviando ? "Enviando..." : "📲 Enviar credenciales al cliente"}
                </button>
                {iptvCambioPass ? (
                  <div style={{ marginBottom: 6 }}>
                    <input
                      type="text"
                      placeholder="Nueva contraseña"
                      value={iptvNuevaPass}
                      onChange={e => setIptvNuevaPass(e.target.value)}
                      style={{ width:"100%", padding:"6px 8px", borderRadius:5, border:"1px solid #d1d5db", fontSize:13, marginBottom:4, boxSizing:"border-box" }}
                    />
                    <div style={{ display:"flex", gap:4 }}>
                      <button onClick={cambiarPassIPTV} disabled={iptvCreando}
                        style={{ ...S.btn(iptvCreando ? "#9ca3af" : T.blue), flex:1, opacity: iptvCreando ? 0.6 : 1 }}>
                        {iptvCreando ? "Guardando..." : "✅ Confirmar"}
                      </button>
                      <button onClick={() => { setIptvCambioPass(false); setIptvNuevaPass(""); }}
                        style={{ ...S.btn("#6b7280"), flex:1 }}>
                        Cancelar
                      </button>
                    </div>
                  </div>
                ) : (
                  <button onClick={() => setIptvCambioPass(true)} disabled={iptvCreando}
                    style={{ ...S.btn(iptvCreando ? "#9ca3af" : T.blue), opacity: iptvCreando ? 0.6 : 1, marginBottom: 6 }}>
                    🔑 Cambiar contraseña
                  </button>
                )}
                <button onClick={eliminarIPTV} disabled={iptvCreando}
                  style={{ ...S.btn(iptvCreando ? "#9ca3af" : "#dc2626"), opacity: iptvCreando ? 0.6 : 1, marginBottom: 6 }}>
                  {iptvCreando ? "Eliminando..." : "🗑️ Eliminar cuenta IPTV"}
                </button>
                {!contact?.phone_number && <div style={{ fontSize:10, color:T.muted, textAlign:"center" }}>Sin número de contacto</div>}
              </>
            ) : (
              <>
                {/* Preview usuario a crear */}
                {cliente && (
                  <div style={{ background:T.accent, border:`1px solid ${T.border}`, borderRadius:5, padding:"10px 12px", marginBottom:12 }}>
                    <div style={{ fontSize:11, color:T.muted, fontWeight:600, marginBottom:6 }}>Se creará el siguiente usuario:</div>
                    {[
                      ["Usuario",    `${String(cliente.cedula||"").replace(/\D/g,"")}-${MP_NODO_SUFFIX[Number(cliente.nodo)]??Number(cliente.nodo)??1}`],
                      ["Contraseña", "******* (aleatoria)"],
                      ["Servidor",   "tv.americanet.club:25461"],
                    ].map(([l,v]) => (
                      <div key={l} style={{ display:"flex", justifyContent:"space-between", fontSize:12, marginBottom:3 }}>
                        <span style={{ color:T.muted, fontWeight:600 }}>{l}:</span>
                        <span style={{ fontWeight:700, color:T.navy, fontFamily:"monospace" }}>{v}</span>
                      </div>
                    ))}
                  </div>
                )}
                <label style={{ fontSize:11, color:T.muted, fontWeight:600, display:"block", marginBottom:4 }}>
                  Plan
                </label>
                <select
                  value={iptvPlan}
                  onChange={e => setIptvPlan(e.target.value)}
                  style={{ width:"100%", padding:"6px 8px", borderRadius:5, border:"1px solid #d1d5db", fontSize:13, marginBottom:10, boxSizing:"border-box" }}
                >
                  {PLANES_IPTV_NOMBRES.map(p => <option key={p} value={p}>{p}</option>)}
                </select>
                <label style={{ fontSize:11, color:T.muted, fontWeight:600, display:"block", marginBottom:4 }}>
                  Pantallas (conexiones simultáneas)
                </label>
                <select
                  value={iptvPantallas}
                  onChange={e => setIptvPantallas(e.target.value)}
                  style={{ width:"100%", padding:"6px 8px", borderRadius:5, border:"1px solid #d1d5db", fontSize:13, marginBottom:10, boxSizing:"border-box" }}
                >
                  {[1,2,3,4,5].map(n => <option key={n} value={n}>{n}</option>)}
                </select>
                <button onClick={crearIPTV} disabled={iptvCreando || !cliente}
                  style={{ ...S.btn(iptvCreando ? "#9ca3af" : T.blue), opacity: iptvCreando ? 0.6 : 1 }}>
                  {iptvCreando ? "Creando usuario..." : "➕ Crear usuario IPTV"}
                </button>
                {!cliente && <div style={{ fontSize:10, color:T.muted, textAlign:"center", marginTop:6 }}>Carga un cliente primero</div>}

                <div style={{ borderTop:`1px solid ${T.border}`, marginTop:16, paddingTop:12 }}>
                  <div style={{ fontSize:12, fontWeight:700, color:"#7c3aed", marginBottom:4 }}>🎬 Cuenta demo</div>
                  <div style={{ fontSize:10, color:T.muted, marginBottom:8 }}>Para prospectos que aún no son clientes. Vence sola pasadas las horas elegidas.</div>
                  <input
                    type="text"
                    placeholder="Nombre / identificador"
                    value={demoNombre}
                    onChange={e => setDemoNombre(e.target.value)}
                    style={{ width:"100%", padding:"6px 8px", borderRadius:5, border:"1px solid #d1d5db", fontSize:13, marginBottom:8, boxSizing:"border-box" }}
                  />
                  <div style={{ display:"flex", gap:8, marginBottom:8 }}>
                    <select value={demoPantallas} onChange={e => setDemoPantallas(e.target.value)}
                      style={{ flex:1, padding:"6px 8px", borderRadius:5, border:"1px solid #d1d5db", fontSize:13 }}>
                      {[1,2,3,4,5].map(n => <option key={n} value={n}>{n} pantalla{n>1?"s":""}</option>)}
                    </select>
                    <select value={demoHoras} onChange={e => setDemoHoras(e.target.value)}
                      style={{ flex:1, padding:"6px 8px", borderRadius:5, border:"1px solid #d1d5db", fontSize:13 }}>
                      {[12,24,48,72].map(h => <option key={h} value={h}>{h} horas</option>)}
                    </select>
                  </div>
                  <button onClick={crearDemoIPTV} disabled={creandoDemo || !demoNombre.trim()}
                    style={{ ...S.btn(creandoDemo ? "#9ca3af" : "#7c3aed"), opacity: (creandoDemo || !demoNombre.trim()) ? 0.6 : 1 }}>
                    {creandoDemo ? "Creando demo..." : "🎬 Crear demo"}
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {/* ══ NOTAS DEL CLIENTE — boton flotante, siempre al alcance sin
            importar el scroll (antes era una seccion colapsable al fondo
            del panel, habia que bajar todo para llegar). ══ */}
        <button onClick={() => setShowNotas(v => !v)}
          title="Notas del cliente"
          style={{ position:"fixed", right:16, bottom:16, zIndex:9998,
            width:48, height:48, borderRadius:"50%", border:"none", cursor:"pointer",
            background:`linear-gradient(135deg, ${T.blue}, ${shade(T.blue)})`, color:"#fff", boxShadow:"0 4px 14px rgba(0,0,0,0.25)",
            display:"flex", alignItems:"center", justifyContent:"center" }}>
          <FileText size={20} />
          {notasCliente.length > 0 && (
            <span style={{ position:"absolute", top:-3, right:-3, background:T.red, color:"#fff",
              borderRadius:99, minWidth:18, height:18, padding:"0 4px", fontSize:10, fontWeight:700,
              display:"flex", alignItems:"center", justifyContent:"center", border:`2px solid ${T.bg}` }}>
              {notasCliente.length}
            </span>
          )}
        </button>

        {showNotas && (
          <>
            <div onClick={() => setShowNotas(false)}
              style={{ position:"fixed", inset:0, zIndex:9997, background:"rgba(10,10,26,0.25)",
                animation:"sbToastBackdropIn .2s ease both" }} />
            <div style={{ position:"fixed", right:16, bottom:72, zIndex:9998, width:300, maxWidth:"calc(100vw - 32px)",
              maxHeight:"70vh", display:"flex", flexDirection:"column",
              background:T.card, borderRadius:12, border:`1px solid ${T.border}`,
              boxShadow:"0 12px 32px rgba(0,0,0,0.25)", overflow:"hidden",
              animation:"sbToastCardIn .28s cubic-bezier(.34,1.56,.64,1) both" }}>
              <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between",
                padding:"10px 12px", borderBottom:`1px solid ${T.border}`, flexShrink:0 }}>
                <span style={{ fontSize:12, fontWeight:700, color:T.navy, display:"flex", alignItems:"center", gap:6 }}>
                  <FileText size={14} color={T.blue} /> Notas del cliente
                </span>
                <button onClick={() => setShowNotas(false)} className="sb-btn-ghost" title="Cerrar">
                  <XCircle size={16} />
                </button>
              </div>
              <div style={{ padding:"10px 12px", overflowY:"auto" }}>
                {/* Formulario nueva nota */}
                <div style={{ display:"flex", gap:6, marginBottom:10 }}>
                  <textarea
                    placeholder="Agregar nota..."
                    value={notaNueva}
                    onChange={e => setNotaNueva(e.target.value)}
                    rows={2}
                    style={{ flex:1, padding:"7px 9px", border:`1.5px solid ${T.border}`, borderRadius:6, fontSize:12, fontFamily:"inherit", resize:"vertical", outline:"none", background:T.card, color:T.navy }}
                  />
                  <button onClick={() => guardarNota(cliente.cedula || detalle?.cedula)}
                    disabled={notaGuardando || !notaNueva.trim()}
                    style={{ padding:"0 12px", background: notaNueva.trim() ? T.blue : T.border, color:"#fff", border:"none", borderRadius:6, fontSize:12, fontWeight:700, cursor: notaNueva.trim() ? "pointer" : "default", alignSelf:"stretch" }}>
                    {notaGuardando ? "..." : "✓"}
                  </button>
                </div>
                {/* Lista de notas */}
                {notasCliente.length === 0 ? (
                  <div style={{ fontSize:11, color:T.muted, textAlign:"center", padding:"6px 0" }}>Sin notas registradas</div>
                ) : (
                  <div style={{ display:"grid", gap:6 }}>
                    {notasCliente.map(n => (
                      <div key={n.id} style={{ background:T.bg, border:`1px solid ${T.border}`, borderRadius:6, padding:"8px 10px" }}>
                        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", marginBottom:4 }}>
                          <div style={{ fontSize:10, color:T.blue, fontWeight:700 }}>
                            {n.autor} · {new Date(n.created_at).toLocaleDateString("es-PE",{day:"2-digit",month:"short",year:"numeric"})} {new Date(n.created_at).toLocaleTimeString("es-PE",{hour:"2-digit",minute:"2-digit"})}
                          </div>
                          <button onClick={() => eliminarNota(n.id)}
                            style={{ background:"none", border:"none", cursor:"pointer", fontSize:12, color:T.red, padding:"0 2px", lineHeight:1 }}>✕</button>
                        </div>
                        <div style={{ fontSize:12, color:T.navy, lineHeight:1.5, whiteSpace:"pre-wrap" }}>{n.nota}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </>
        )}

        {/* ══ FOOTER ══ */}
        <div style={{ textAlign:"center", padding:"8px 0 14px" }}>
          <a href={`${cliente.empresa==="dimfiber"?"http://app.dimfiber.com":"https://americanet.club"}/index.php?r=clientes/view&id=${cliente.mikrowisp_id}`}
            target="_blank" rel="noopener noreferrer"
            style={{ color:T.muted, fontSize:11, textDecoration:"none" }}>
            Ver perfil completo en Mikrowisp ↗
          </a>
        </div>

      </>)}

      </div>)}
    </div>
  );
}
