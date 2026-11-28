import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../supabaseClient";

const HUAWEI_OLT_SNMP_API = String(import.meta.env.VITE_HUAWEI_OLT_SNMP_API || "https://huawei-olt-snmp.wolgest.com").trim().replace(/\/$/, "");
// Las acciones reales (reiniciar/eliminar/cambiar velocidad) NO le pegan
// directo a HUAWEI_OLT_SNMP_API -- pasan por el proxy del servidor "diagno"
// (que guarda el token de accion server-side, nunca expuesto al navegador).
const DIAGNO_BASE = String(import.meta.env.VITE_DIAGNO_URL || "").trim().replace(/\/$/, "");
// Planes de velocidad conocidos -- cirKbps = Mbps * 1048, misma proporcion
// que usa SmartOLT (confirmado: 500M -> 524032 kbps, 1G -> 1048000 kbps).
// La traffic-table se crea sola en el OLT si todavia no existe.
const PLANES_VELOCIDAD = [100, 200, 300, 400, 500, 600, 700, 1000].map((mbps) => ({
  mbps,
  nombre: mbps === 1000 ? "1G" : `${mbps}M`,
  cirKbps: Math.round(mbps * 1048),
}));

const ESTADO = {
  online:         { label: "Online",          dot: "#22c55e", text: "#15803d", bg: "#dcfce7" },
  power_fail:     { label: "Power Fail",      dot: "#f59e0b", text: "#92400e", bg: "#fef3c7" },
  los:            { label: "Sin señal (LOS)", dot: "#dc0000", text: "#991b1b", bg: "#fee2e2" },
  admin_disabled: { label: "Deshabilitado",   dot: "#6b7280", text: "#374151", bg: "#e5e7eb" },
};
const ESTADO_DESCONOCIDO = { label: "Desconocido", dot: "#d1d5db", text: "#6b7280", bg: "#f3f4f6" };

const RANGOS_SENAL_HISTORIAL = [
  { key: "dia", label: "Diario", horas: 24 },
  { key: "semana", label: "Semanal", horas: 24 * 7 },
  { key: "mes", label: "Mensual", horas: 24 * 30 },
  { key: "anio", label: "Anual", horas: 24 * 365 },
];

const PAGE_SIZE = 100;

// Umbrales tipicos de sensibilidad Rx en GPON -- >= -22 excelente, -22 a -25
// buena, -25 a -27 al limite (atencion), peor que -27 debil/cerca del
// minimo del receptor.
function formatoMac(mac) {
  const limpio = String(mac || "").toLowerCase().replace(/[^0-9a-f]/g, "");
  if (limpio.length !== 12) return mac || "—";
  return limpio.match(/.{2}/g).join(":");
}

function colorSenalRx(rx) {
  if (rx == null) return "#9ca3af";
  if (rx >= -22) return "#16a34a";
  if (rx >= -25) return "#65a30d";
  if (rx >= -27) return "#eab308";
  return "#dc2626";
}

// ── Iconos SVG (linea, estilo feather) ──────────────────────────────────────
const Ico = {
  search: (p) => <svg {...p} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></svg>,
  filter: (p) => <svg {...p} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" /></svg>,
  signal: (p) => <svg {...p} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="4" y1="20" x2="4" y2="14" /><line x1="10" y1="20" x2="10" y2="10" /><line x1="16" y1="20" x2="16" y2="6" /><line x1="22" y1="20" x2="22" y2="3" /></svg>,
  server: (p) => <svg {...p} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="3" width="20" height="7" rx="1.5" /><rect x="2" y="14" width="20" height="7" rx="1.5" /><line x1="6" y1="6.5" x2="6.01" y2="6.5" /><line x1="6" y1="17.5" x2="6.01" y2="17.5" /></svg>,
  plug: (p) => <svg {...p} viewBox="0 0 384 512" fill="currentColor"><path d="M96 0C78.3 0 64 14.3 64 32l0 96 64 0 0-96c0-17.7-14.3-32-32-32zM288 0c-17.7 0-32 14.3-32 32l0 96 64 0 0-96c0-17.7-14.3-32-32-32zM32 160c-17.7 0-32 14.3-32 32s14.3 32 32 32l0 32c0 77.4 55 142 128 156.8l0 67.2c0 17.7 14.3 32 32 32s32-14.3 32-32l0-67.2C297 398 352 333.4 352 256l0-32c17.7 0 32-14.3 32-32s-14.3-32-32-32L32 160z" /></svg>,
  pin: (p) => <svg {...p} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0Z" /><circle cx="12" cy="10" r="3" /></svg>,
  calendar: (p) => <svg {...p} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" /></svg>,
  x: (p) => <svg {...p} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>,
  chip: (p) => <svg {...p} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="6" y="6" width="12" height="12" rx="1.5" /><line x1="9" y1="2" x2="9" y2="6" /><line x1="15" y1="2" x2="15" y2="6" /><line x1="9" y1="18" x2="9" y2="22" /><line x1="15" y1="18" x2="15" y2="22" /><line x1="2" y1="9" x2="6" y2="9" /><line x1="2" y1="15" x2="6" y2="15" /><line x1="18" y1="9" x2="22" y2="9" /><line x1="18" y1="15" x2="22" y2="15" /></svg>,
  refresh: (p) => <svg {...p} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 4v6h6" /><path d="M23 20v-6h-6" /><path d="M20.49 9A9 9 0 005.64 5.64L1 10M23 14l-4.64 4.36A9 9 0 013.51 15" /></svg>,
  chevronRight: (p) => <svg {...p} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 18 15 12 9 6" /></svg>,
  card: (p) => <svg {...p} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="4" width="20" height="16" rx="2" /><line x1="2" y1="10" x2="22" y2="10" /></svg>,
  checkCircle: (p) => <svg {...p} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" /><polyline points="22 4 12 14.01 9 11.01" /></svg>,
  alertTriangle: (p) => <svg {...p} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" /><line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" /></svg>,
  wifiOff: (p) => <svg {...p} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="1" y1="1" x2="23" y2="23" /><path d="M16.72 11.06A10.94 10.94 0 0 1 19 12.55" /><path d="M5 12.55a10.94 10.94 0 0 1 5.17-2.39" /><path d="M10.71 5.05A16 16 0 0 1 22.58 9" /><path d="M1.42 9a15.91 15.91 0 0 1 4.7-2.88" /><path d="M8.53 16.11a6 6 0 0 1 6.95 0" /><line x1="12" y1="20" x2="12.01" y2="20" /></svg>,
  slash: (p) => <svg {...p} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><line x1="4.93" y1="4.93" x2="19.07" y2="19.07" /></svg>,
  globe: (p) => <svg {...p} viewBox="0 0 512 512" fill="currentColor"><path d="M57.7 193l9.4 16.4c8.3 14.5 21.9 25.2 38 29.8L163 255.7c17.2 4.9 29 20.6 29 38.5l0 39.9c0 11 6.2 21 16 25.9s16 14.9 16 25.9l0 39c0 15.6 14.9 26.9 29.9 22.6c16.1-4.6 28.6-17.5 32.7-33.8l2.8-11.2c4.2-16.9 15.2-31.4 30.3-40l8.1-4.6c15-8.5 24.2-24.5 24.2-41.7l0-8.3c0-12.7-5.1-24.9-14.1-33.9l-3.9-3.9c-9-9-21.2-14.1-33.9-14.1L257 256c-11.1 0-22.1-2.9-31.8-8.4l-34.5-19.7c-4.3-2.5-7.6-6.5-9.2-11.2c-3.2-9.6 1.1-20 10.2-24.5l5.9-3c6.6-3.3 14.3-3.9 21.3-1.5l23.2 7.7c8.2 2.7 17.2-.4 21.9-7.5c4.7-7 4.2-16.3-1.2-22.8l-13.6-16.3c-10-12-9.9-29.5 .3-41.3l15.7-18.3c8.8-10.3 10.2-25 3.5-36.7l-2.4-4.2c-3.5-.2-6.9-.3-10.4-.3C163.1 48 84.4 108.9 57.7 193zM464 256c0-36.8-9.6-71.4-26.4-101.5L412 164.8c-15.7 6.3-23.8 23.8-18.5 39.8l16.9 50.7c3.5 10.4 12 18.3 22.6 20.9l29.1 7.3c1.2-9 1.8-18.2 1.8-27.5zM0 256a256 256 0 1 1 512 0A256 256 0 1 1 0 256z" /></svg>,
  linkOff: (p) => <svg {...p} viewBox="0 0 640 512" fill="currentColor"><path d="M38.8 5.1C28.4-3.1 13.3-1.2 5.1 9.2S-1.2 34.7 9.2 42.9l592 464c10.4 8.2 25.5 6.3 33.7-4.1s6.3-25.5-4.1-33.7L489.3 358.2l90.5-90.5c56.5-56.5 56.5-148 0-204.5c-50-50-128.8-56.5-186.3-15.4l-1.6 1.1c-14.4 10.3-17.7 30.3-7.4 44.6s30.3 17.7 44.6 7.4l1.6-1.1c32.1-22.9 76-19.3 103.8 8.6c31.5 31.5 31.5 82.5 0 114l-96 96-31.9-25C430.9 239.6 420.1 175.1 377 132c-52.2-52.3-134.5-56.2-191.3-11.7L38.8 5.1zM239 162c30.1-14.9 67.7-9.9 92.8 15.3c20 20 27.5 48.3 21.7 74.5L239 162zM406.6 416.4L220.9 270c-2.1 39.8 12.2 80.1 42.2 110c38.9 38.9 94.4 51 143.6 36.3zm-290-228.5L60.2 244.3c-56.5 56.5-56.5 148 0 204.5c50 50 128.8 56.5 186.3 15.4l1.6-1.1c14.4-10.3 17.7-30.3 7.4-44.6s-30.3-17.7-44.6-7.4l-1.6 1.1c-32.1 22.9-76 19.3-103.8-8.6C74 372 74 321 105.5 289.5l61.8-61.8-50.6-39.9z" /></svg>,
};

const ESTADO_ICONO = { online: Ico.globe, power_fail: Ico.plug, los: Ico.linkOff, admin_disabled: Ico.slash };

// ── Ficha detallada (drawer lateral) ────────────────────────────────────────
export function FichaOnuDrawer({ sn, onClose, isDark }) {
  const [ficha, setFicha] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [rango, setRango] = useState("dia");
  const [filas, setFilas] = useState([]);
  const [loadingHist, setLoadingHist] = useState(false);
  const [filasTrafico, setFilasTrafico] = useState([]);
  const [loadingTrafico, setLoadingTrafico] = useState(false);
  const [accionando, setAccionando] = useState("");
  const [mensajeAccion, setMensajeAccion] = useState(null);
  const [planSeleccionado, setPlanSeleccionado] = useState(1000);
  const [editando, setEditando] = useState(false);
  const [nombreEdit, setNombreEdit] = useState("");
  const [zonaEdit, setZonaEdit] = useState("");
  const [comentarioEdit, setComentarioEdit] = useState("");
  const [editandoPppoe, setEditandoPppoe] = useState(false);
  const [accesoRemotoEdit, setAccesoRemotoEdit] = useState("");
  const [pppoeUserEdit, setPppoeUserEdit] = useState("");
  const [pppoePassEdit, setPppoePassEdit] = useState("");

  const [diagCompleto, setDiagCompleto] = useState(null);
  const [diagCargando, setDiagCargando] = useState(false);
  const [diagError, setDiagError] = useState("");
  const [mostrarDiag, setMostrarDiag] = useState(false);

  const consultarDiagnosticoCompleto = useCallback(async () => {
    setMostrarDiag(true);
    setDiagCargando(true);
    setDiagError("");
    try {
      const r = await fetch(`${DIAGNO_BASE}/api/onu-diagnostico-completo?sn=${encodeURIComponent(sn)}`).then((r) => r.json());
      if (!r.ok) throw new Error(r.error || "No se pudo armar el diagnóstico.");
      setDiagCompleto(r);
    } catch (e) {
      setDiagError(e.message || "Error de red.");
    } finally {
      setDiagCargando(false);
    }
  }, [sn]);

  // TR-069 a pedido (GenieACS propio): se consulta solo cuando se pide, para no abrir
  // una sesion de consola en la OLT cada vez que se mira una ficha.
  const [tr069, setTr069] = useState(null); // { activo, gestion, vigilancia } | null
  const [tr069Cargando, setTr069Cargando] = useState("");
  const [tr069Msg, setTr069Msg] = useState(null);
  const tr069Timer = useRef(null);
  useEffect(() => () => clearTimeout(tr069Timer.current), []);
  useEffect(() => { setTr069(null); setTr069Msg(null); clearTimeout(tr069Timer.current); }, [sn]);

  const llamarTr069 = useCallback(async (ruta, body) => {
    const r = await fetch(`${DIAGNO_BASE}/api/huawei-onu/${ruta}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    return r.json().catch(() => ({ ok: false, error: "Respuesta inválida del servidor." }));
  }, []);

  const consultarTr069 = useCallback(async (f, seguirVigilando = false, intento = 0) => {
    setTr069Cargando((c) => c || "consultar");
    try {
      const j = await llamarTr069("tr069-estado", { board: f.board, port: f.port, ontId: f.onuId });
      if (!j.ok) throw new Error(j.error || "No se pudo consultar.");
      setTr069(j);
      if (seguirVigilando && j.vigilancia?.estado === "verificando" && intento < 8) {
        tr069Timer.current = setTimeout(() => consultarTr069(f, true, intento + 1), 30000);
      } else if (j.vigilancia?.estado === "revertido") {
        setTr069Msg({ ok: false, texto: j.vigilancia.detalle });
      } else if (seguirVigilando && j.vigilancia?.estado === "ok") {
        setTr069Msg({ ok: true, texto: "TR-069 activo y el internet del cliente sigue conectado." });
      }
    } catch (e) {
      setTr069Msg({ ok: false, texto: e.message || "Error de red." });
    } finally {
      setTr069Cargando("");
    }
  }, [llamarTr069]);

  const accionTr069 = useCallback(async (f, accion) => {
    const esHuawei = /^HWTC/i.test(String(sn || ""));
    const msg = accion === "activar"
      ? `¿Activar TR-069 en esta ONU?\n\nSe le abre el canal de gestión (VLAN 99, IP por DHCP) y queda administrable desde GenieACS (WiFi, reinicio). El internet del cliente no se toca.${esHuawei ? "" : "\n\n⚠ No es Huawei: en algunas ZTE el internet se cae con TR-069. Si pasa, se quita solo en ~3 min."}`
      : "¿Quitar TR-069 de esta ONU?\n\nSe borra su canal de gestión y deja de verse en GenieACS (y en SmartOLT si estaba ahí). El internet del cliente no se toca.";
    if (!window.confirm(msg)) return;
    setTr069Cargando(accion);
    setTr069Msg(null);
    clearTimeout(tr069Timer.current);
    try {
      const j = await llamarTr069("tr069", { board: f.board, port: f.port, ontId: f.onuId, accion });
      if (!j.ok) throw new Error(j.error || "La OLT no aceptó el cambio.");
      setTr069Msg({ ok: true, texto: accion === "activar"
        ? (j.vigilando ? "Activado. Verificando que el internet siga bien (~3 min)… En unos minutos aparece en GenieACS." : "Activado. En unos minutos aparece en GenieACS.")
        : "TR-069 quitado. La ONU queda sin gestión." });
      setTr069Cargando("");
      await consultarTr069(f, accion === "activar" && j.vigilando);
    } catch (e) {
      setTr069Msg({ ok: false, texto: e.message || "Error de red." });
      setTr069Cargando("");
    }
  }, [sn, llamarTr069, consultarTr069]);

  // Serie como la muestra GenieACS: los 4 primeros caracteres (vendor) en hex.
  const serieGenie = useMemo(() => {
    const s = String(sn || "").toUpperCase();
    if (!/^[A-Z]{4}[0-9A-F]{8}$/.test(s)) return s;
    return s.slice(0, 4).split("").map((ch) => ch.charCodeAt(0).toString(16).toUpperCase()).join("") + s.slice(4);
  }, [sn]);

  const ejecutarAccion = useCallback(async (accion, ruta, body, confirmMsg) => {
    if (confirmMsg && !window.confirm(confirmMsg)) return;
    setAccionando(accion);
    setMensajeAccion(null);
    try {
      const r = await fetch(`${DIAGNO_BASE}/api/huawei-onu/${ruta}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await r.json().catch(() => ({ ok: false, error: "Respuesta inválida del servidor." }));
      setMensajeAccion({ ok: !!json.ok, texto: json.ok ? "Listo." : (json.error || "No se pudo completar la acción.") });
    } catch (e) {
      setMensajeAccion({ ok: false, texto: e.message || "Error de red." });
    } finally {
      setAccionando("");
    }
  }, []);

  useEffect(() => {
    if (!sn) return undefined;
    let cancelado = false;
    setLoading(true);
    setError("");
    fetch(`${HUAWEI_OLT_SNMP_API}/onu-info?sn=${encodeURIComponent(sn)}`)
      .then(r => r.json())
      .then(json => {
        if (cancelado) return;
        if (!json.ok) { setError(json.error || "No se pudo obtener la ficha."); setFicha(null); }
        else {
          setFicha(json);
          setNombreEdit(json.nombre || "");
          setZonaEdit(json.zona || "");
          setComentarioEdit(json.comentario || "");
          setAccesoRemotoEdit(
            json.accesoRemotoAplicado ? (json.accesoRemotoAplicado.habilitado ? "on" : "off") : ""
          );
        }
      })
      .catch(e => { if (!cancelado) setError(e.message || "Error de red."); })
      .finally(() => { if (!cancelado) setLoading(false); });
    return () => { cancelado = true; };
  }, [sn]);

  useEffect(() => {
    if (!sn) return undefined;
    let cancelado = false;
    setLoadingHist(true);
    const cfg = RANGOS_SENAL_HISTORIAL.find(r => r.key === rango) || RANGOS_SENAL_HISTORIAL[0];
    const desde = new Date(Date.now() - cfg.horas * 3600 * 1000).toISOString();
    supabase.from("senal_onu_historial").select("rx_dbm,tx_dbm,medido_en")
      .eq("sn_onu", sn).gte("medido_en", desde).order("medido_en", { ascending: true })
      .then(({ data }) => { if (!cancelado) { setFilas(data || []); setLoadingHist(false); } });
    return () => { cancelado = true; };
  }, [sn, rango]);

  useEffect(() => {
    if (!sn) return undefined;
    let cancelado = false;
    setLoadingTrafico(true);
    const cfg = RANGOS_SENAL_HISTORIAL.find(r => r.key === rango) || RANGOS_SENAL_HISTORIAL[0];
    const desde = new Date(Date.now() - cfg.horas * 3600 * 1000).toISOString();
    supabase.from("trafico_onu_historial").select("up_bps,down_bps,medido_en")
      .eq("sn_onu", sn).gte("medido_en", desde).order("medido_en", { ascending: true })
      .then(({ data }) => { if (!cancelado) { setFilasTrafico(data || []); setLoadingTrafico(false); } });
    return () => { cancelado = true; };
  }, [sn, rango]);

  // Resumen por periodo (Hoy/Ayer/Semana/Mes/Año) -- independiente del
  // selector de rango del grafico, siempre trae hasta 1 año para tener los
  // baldes completos.
  const [filasResumen, setFilasResumen] = useState([]);
  useEffect(() => {
    if (!sn) return undefined;
    let cancelado = false;
    const desde = new Date(Date.now() - 366 * 24 * 3600 * 1000).toISOString();
    supabase.from("trafico_onu_historial").select("up_bps,down_bps,medido_en")
      .eq("sn_onu", sn).gte("medido_en", desde).order("medido_en", { ascending: true })
      .then(({ data }) => { if (!cancelado) setFilasResumen(data || []); });
    return () => { cancelado = true; };
  }, [sn]);

  const resumenPeriodos = useMemo(() => {
    if (filasResumen.length < 2) return null;
    const inicioDia = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x.getTime(); };
    const ahora = new Date();
    const hoy0 = inicioDia(ahora);
    const ayer0 = hoy0 - 86400000;
    const diaSemana = (new Date(hoy0).getDay() + 6) % 7; // lunes=0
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

    for (let i = 1; i < filasResumen.length; i++) {
      const prev = filasResumen[i - 1], cur = filasResumen[i];
      const tPrev = new Date(prev.medido_en).getTime();
      const tCur = new Date(cur.medido_en).getTime();
      const gapSeg = Math.min((tCur - tPrev) / 1000, 1800); // tope 30min para no inflar tras un corte
      if (gapSeg <= 0) continue;
      const bytesDown = cur.down_bps != null ? (cur.down_bps * gapSeg) / 8 : 0;
      const bytesUp = cur.up_bps != null ? (cur.up_bps * gapSeg) / 8 : 0;
      for (const b of Object.values(buckets)) {
        if (tCur > b.desde && tCur <= b.hasta) { b.down += bytesDown; b.up += bytesUp; }
      }
    }
    return buckets;
  }, [filasResumen]);

  const fmtBytes = (b) => {
    if (!b || b <= 0) return "—";
    const gb = b / 1e9;
    if (gb >= 1) return `${gb.toFixed(2)} GB`;
    return `${(b / 1e6).toFixed(2)} MB`;
  };

  const puntos = useMemo(() => filas.filter(f => f.rx_dbm != null).map(f => ({ t: new Date(f.medido_en).getTime(), rx: Number(f.rx_dbm) })), [filas]);
  const puntosTrafico = useMemo(() => filasTrafico
    .filter(f => f.up_bps != null || f.down_bps != null)
    .map(f => ({ t: new Date(f.medido_en).getTime(), up: f.up_bps != null ? f.up_bps / 1e6 : null, down: f.down_bps != null ? f.down_bps / 1e6 : null })), [filasTrafico]);
  const W = 480, H = 150, PAD_L = 40, PAD_R = 10, PAD_T = 10, PAD_B = 24;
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
    const ticksX = Array.from({ length: 5 }, (_, i) => {
      const t = tMin + ((tMax - tMin) * i) / 4;
      return { t, x: x(t) };
    });
    return { d, ticksY, ticksX, ultimo: puntos[puntos.length - 1], max: Math.max(...rxVals) };
  }, [puntos]);

  const chartTrafico = useMemo(() => {
    if (puntosTrafico.length < 2) return null;
    const todos = puntosTrafico.flatMap(p => [p.up, p.down]).filter(v => v != null);
    if (!todos.length) return null;
    let max = Math.max(...todos, 0.1);
    max *= 1.15;
    const tMin = puntosTrafico[0].t, tMax = puntosTrafico[puntosTrafico.length - 1].t;
    const x = (t) => PAD_L + ((t - tMin) / (tMax - tMin || 1)) * (W - PAD_L - PAD_R);
    const y = (v) => PAD_T + (1 - v / max) * (H - PAD_T - PAD_B);
    const lineaDe = (campo) => {
      const pts = puntosTrafico.filter(p => p[campo] != null);
      if (pts.length < 2) return "";
      return pts.map((p, i) => `${i === 0 ? "M" : "L"}${x(p.t).toFixed(1)},${y(p[campo]).toFixed(1)}`).join(" ");
    };
    const ticksY = [0, max / 2, max].map(v => ({ v, y: y(v) }));
    const ticksX = Array.from({ length: 5 }, (_, i) => {
      const t = tMin + ((tMax - tMin) * i) / 4;
      return { t, x: x(t) };
    });
    const ultimoUp = [...puntosTrafico].reverse().find(p => p.up != null)?.up;
    const ultimoDown = [...puntosTrafico].reverse().find(p => p.down != null)?.down;
    return { dUp: lineaDe("up"), dDown: lineaDe("down"), ticksY, ticksX, ultimoUp, ultimoDown, maxDown: Math.max(...puntosTrafico.map(p => p.down || 0)) };
  }, [puntosTrafico]);

  const fmtFecha = (t) => {
    const d = new Date(t);
    if (rango === "dia") return d.toLocaleTimeString("es-PE", { hour: "2-digit", minute: "2-digit" });
    if (rango === "semana" || rango === "mes") return d.toLocaleDateString("es-PE", { day: "2-digit", month: "2-digit" });
    return d.toLocaleDateString("es-PE", { month: "short", year: "2-digit" });
  };

  const cfg = ficha?.estado ? (ESTADO[ficha.estado] || ESTADO_DESCONOCIDO) : null;
  const col = isDark ? { bg: "#111c33", card: "#1a2740", border: "#2c3c58", text: "#e6ecf7", sub: "#93a2bd" }
                      : { bg: "#fff", card: "#f8fafc", border: "#e2e8f0", text: "#111827", sub: "#6b7280" };

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 200, display: "flex", justifyContent: "flex-end" }}>
      <div onClick={onClose} style={{ position: "absolute", inset: 0, background: "rgba(15,23,42,0.45)" }} />
      <div style={{ position: "relative", width: "min(520px, 100vw)", height: "100%", background: col.bg, boxShadow: "-8px 0 24px rgba(0,0,0,.15)", overflowY: "auto", padding: 20 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 14 }}>
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, color: col.sub, textTransform: "uppercase", letterSpacing: "0.06em" }}>Ficha de ONU</div>
            <div style={{ fontSize: 16, fontWeight: 800, color: col.text, fontFamily: "monospace" }}>{sn}</div>
          </div>
          <button onClick={onClose} style={{ background: "none", border: "none", cursor: "pointer", color: col.sub, padding: 4 }}><Ico.x width={20} height={20} /></button>
        </div>

        {loading && <div style={{ fontSize: 13, color: col.sub }}>Consultando la OLT…</div>}
        {!loading && error && <div style={{ fontSize: 13, color: "#dc2626" }}>{error}</div>}
        {!loading && !error && ficha && (
          <>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8, marginBottom: 14 }}>
              {cfg && (
                <div style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "5px 12px", borderRadius: 999, fontSize: 12, fontWeight: 700, background: cfg.bg, color: cfg.text }}>
                  <span style={{ width: 7, height: 7, borderRadius: "50%", background: cfg.dot }} />
                  {cfg.label}
                </div>
              )}
              <button
                onClick={consultarDiagnosticoCompleto}
                style={{ padding: "6px 12px", fontSize: 12, fontWeight: 700, borderRadius: 8, cursor: "pointer", border: "none", background: "#7c3aed", color: "#fff" }}
              >🔎 Diagnóstico completo</button>
            </div>

            {mostrarDiag && (
              <div style={{ marginBottom: 16, padding: 14, borderRadius: 10, background: col.card, border: "1.5px solid #7c3aed" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 800, color: col.text }}>Diagnóstico completo (OLT + MikroTik + cliente)</div>
                  <button onClick={() => setMostrarDiag(false)} style={{ background: "none", border: "none", cursor: "pointer", color: col.sub }}><Ico.x width={16} height={16} /></button>
                </div>
                {diagCargando && <div style={{ fontSize: 12.5, color: col.sub }}>Consultando OLT, MikroTik y Supabase…</div>}
                {!diagCargando && diagError && <div style={{ fontSize: 12.5, color: "#dc2626" }}>{diagError}</div>}
                {!diagCargando && !diagError && diagCompleto && (
                  <>
                    <div style={{ fontSize: 11.5, color: col.sub, marginBottom: 10 }}>
                      MAC: <span style={{ fontFamily: "monospace", color: col.text }}>{diagCompleto.mac ? formatoMac(diagCompleto.mac) : "no encontrada"}</span>
                    </div>

                    {!diagCompleto.mikrotik && (
                      <div style={{ fontSize: 12, color: col.sub, marginBottom: 8 }}>No se encontró un secret de MikroTik (Tiabaya) con esta MAC.</div>
                    )}
                    {diagCompleto.mikrotik && (
                      <div style={{ marginBottom: 12 }}>
                        <div style={{ fontSize: 10.5, fontWeight: 800, color: col.sub, textTransform: "uppercase", marginBottom: 6 }}>MikroTik (Tiabaya)</div>
                        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 8 }}>
                          {[
                            ["Usuario", diagCompleto.mikrotik.usuario],
                            ["Comentario", diagCompleto.mikrotik.comentario],
                            ["Estado", diagCompleto.mikrotik.conectadoAhora ? "Conectado ahora" : "No conectado"],
                            ["IP", diagCompleto.mikrotik.ip],
                            ["Uptime", diagCompleto.mikrotik.uptime],
                            ["Última desconexión", diagCompleto.mikrotik.ultimaDesconexion],
                            ["Perfil", diagCompleto.mikrotik.perfil],
                          ].map(([label, value], i) => (
                            <div key={i} style={{ background: col.bg, borderRadius: 8, padding: "7px 9px", border: `1px solid ${col.border}` }}>
                              <div style={{ fontSize: 9, color: col.sub, fontWeight: 700, textTransform: "uppercase" }}>{label}</div>
                              <div style={{ fontSize: 12, color: col.text, fontWeight: 600 }}>{value || "—"}</div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {!diagCompleto.cliente && diagCompleto.mikrotik && (
                      <div style={{ fontSize: 12, color: col.sub }}>No se encontró cliente en Supabase con usuario_nodo = "{diagCompleto.mikrotik.usuario}".</div>
                    )}
                    {diagCompleto.cliente && (
                      <div>
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
                          <div style={{ fontSize: 10.5, fontWeight: 800, color: col.sub, textTransform: "uppercase" }}>Cliente (Supabase)</div>
                          <button
                            onClick={() => {
                              const usuarioMk = diagCompleto.mikrotik?.usuario || "";
                              const nombreCliente = diagCompleto.cliente.nombre || "";
                              const sugerido = usuarioMk && nombreCliente ? `${nombreCliente} - ${usuarioMk}` : (nombreCliente || usuarioMk);
                              setNombreEdit(sugerido);
                              setEditando(true);
                              setEditandoPppoe(false);
                              setMostrarDiag(false);
                            }}
                            style={{ padding: "5px 10px", fontSize: 11, fontWeight: 700, borderRadius: 6, cursor: "pointer", border: "1.5px solid #16a34a", background: "transparent", color: "#16a34a" }}
                          >✎ Usar este nombre en la OLT</button>
                        </div>
                        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 8, marginBottom: 10 }}>
                          {[
                            ["Nombre", diagCompleto.cliente.nombre],
                            ["DNI", diagCompleto.cliente.dni],
                            ["Celular", diagCompleto.cliente.celular],
                            ["Dirección", diagCompleto.cliente.direccion],
                            ["Nodo", diagCompleto.cliente.nodo],
                            ["Código abonado", diagCompleto.cliente.codigo_abonado],
                            ["Estado servicio", diagCompleto.cliente.estado_servicio],
                            ["Caja NAP", diagCompleto.cliente.caja_nap],
                          ].map(([label, value], i) => (
                            <div key={i} style={{ background: col.bg, borderRadius: 8, padding: "7px 9px", border: `1px solid ${col.border}` }}>
                              <div style={{ fontSize: 9, color: col.sub, fontWeight: 700, textTransform: "uppercase" }}>{label}</div>
                              <div style={{ fontSize: 12, color: col.text, fontWeight: 600 }}>{value || "—"}</div>
                            </div>
                          ))}
                        </div>

                        {diagCompleto.cliente.ubicacion && (() => {
                          const partes = String(diagCompleto.cliente.ubicacion).split(",").map((p) => p.trim());
                          const url = partes.length === 2 ? `https://www.google.com/maps?q=${partes[0]},${partes[1]}` : null;
                          return url ? (
                            <a href={url} target="_blank" rel="noreferrer" style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 700, color: "#2563eb", textDecoration: "none", marginBottom: 10 }}>
                              <Ico.pin width={13} height={13} /> Ver ubicación en el mapa
                            </a>
                          ) : null;
                        })()}

                        {(diagCompleto.cliente.foto_fachada || (diagCompleto.cliente.fotos_liquidacion || []).length > 0) && (
                          <div>
                            <div style={{ fontSize: 9, color: col.sub, fontWeight: 700, textTransform: "uppercase", marginBottom: 6 }}>Fotos</div>
                            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                              {diagCompleto.cliente.foto_fachada && (
                                <a href={diagCompleto.cliente.foto_fachada} target="_blank" rel="noreferrer">
                                  <img src={diagCompleto.cliente.foto_fachada} alt="Fachada" style={{ width: 72, height: 72, objectFit: "cover", borderRadius: 8, border: `1px solid ${col.border}` }} />
                                </a>
                              )}
                              {(diagCompleto.cliente.fotos_liquidacion || []).map((url, i) => (
                                <a key={i} href={url} target="_blank" rel="noreferrer">
                                  <img src={url} alt={`Liquidación ${i + 1}`} style={{ width: 72, height: 72, objectFit: "cover", borderRadius: 8, border: `1px solid ${col.border}` }} />
                                </a>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))", gap: 10, marginBottom: 16 }}>
              {[
                [Ico.chip, "SN", sn],
                [Ico.signal, "Rx ONU (dBm)", ficha.rxPower ?? "—"],
                [Ico.signal, "Tx ONU (dBm)", ficha.txPower ?? "—"],
                [Ico.signal, "Rx OLT (dBm)", ficha.rxPowerOlt ?? "—"],
                [Ico.server, "MAC WAN (router cliente)", ficha.wanMac ? formatoMac(ficha.wanMac) : "—"],
                [Ico.card, "Nombre (en la OLT)", ficha.nombre || "—"],
                [Ico.pin, "Zona", ficha.zona || "—"],
                [Ico.card, "Comentario/Dirección", ficha.comentario || "—"],
                [Ico.calendar, "Fecha de autorización", ficha.fechaAutorizacion || "—"],
                [Ico.chip, "Tipo de ONU", ficha.onuType || "—"],
                [Ico.chip, "Perfil de línea", ficha.perfilLinea || "—"],
                [Ico.chip, "Modelo", ficha.modelo || "—"],
                [Ico.chip, "Firmware", ficha.firmware || "—"],
                [Ico.server, "IP WAN (PPPoE)", ficha.wanIp || "—"],
                [Ico.signal, "Distancia a la OLT", ficha.distanciaMetros != null ? `${ficha.distanciaMetros} m (aprox.)` : "—"],
                [Ico.calendar, "Última conexión", ficha.ultimaConexion ? new Date(ficha.ultimaConexion).toLocaleString("es-PE", { dateStyle: "short", timeStyle: "short" }) : "—"],
                [Ico.calendar, "Última desconexión", ficha.ultimaDesconexion ? new Date(ficha.ultimaDesconexion).toLocaleString("es-PE", { dateStyle: "short", timeStyle: "short" }) : "—"],
              ].map(([Icon, label, value], i) => (
                <div key={i} style={{ background: col.card, borderRadius: 10, padding: "9px 11px", border: `1px solid ${col.border}` }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 9, color: col.sub, fontWeight: 700, textTransform: "uppercase", marginBottom: 3 }}>
                    <Icon width={11} height={11} />{label}
                  </div>
                  <div style={{ fontSize: 12.5, color: col.text, fontWeight: 600, wordBreak: "break-word" }}>{value}</div>
                </div>
              ))}
            </div>

            <div style={{ background: col.card, border: `1px solid ${col.border}`, borderRadius: 12, padding: "14px 16px", marginBottom: 16 }}>
              <div style={{ fontSize: 11, fontWeight: 800, color: col.text, textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 10 }}>
                Acciones sobre la ONU
              </div>

              {/* 1. Lo mas usado: plan de velocidad, destacado arriba */}
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 14, paddingBottom: 14, borderBottom: `1px solid ${col.border}` }}>
                <span style={{ fontSize: 10.5, fontWeight: 700, color: col.sub, textTransform: "uppercase" }}>Plan</span>
                <select
                  value={planSeleccionado}
                  onChange={(e) => setPlanSeleccionado(Number(e.target.value))}
                  disabled={!!accionando}
                  style={{ padding: "7px 10px", fontSize: 12.5, fontWeight: 600, borderRadius: 8, border: `1.5px solid ${col.border}`, background: col.bg, color: col.text }}
                >
                  {PLANES_VELOCIDAD.map((p) => <option key={p.mbps} value={p.mbps}>{p.nombre} ({p.mbps} Mbps)</option>)}
                </select>
                <button
                  disabled={!!accionando}
                  onClick={() => {
                    const plan = PLANES_VELOCIDAD.find((p) => p.mbps === planSeleccionado);
                    ejecutarAccion("velocidad", "velocidad", { board: ficha.board, port: ficha.port, ontId: ficha.onuId, planNombre: plan.nombre, cirKbps: plan.cirKbps },
                      `¿Cambiar el plan de esta ONU a ${plan.nombre} (${plan.mbps} Mbps)?`);
                  }}
                  style={{ padding: "8px 14px", fontSize: 12.5, fontWeight: 700, borderRadius: 8, cursor: accionando ? "not-allowed" : "pointer", opacity: accionando ? 0.6 : 1, border: "1.5px solid #2563eb", background: "#dbeafe", color: "#1e40af" }}
                >{accionando === "velocidad" ? "Aplicando…" : "⚡ Cambiar velocidad"}</button>
              </div>

              {/* 2. Configuracion (mismo peso visual, neutro) */}
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
                <button
                  disabled={!!accionando}
                  onClick={() => { setEditando((v) => !v); setEditandoPppoe(false); }}
                  style={{ padding: "8px 14px", fontSize: 12.5, fontWeight: 700, borderRadius: 8, cursor: accionando ? "not-allowed" : "pointer", opacity: accionando ? 0.6 : 1, border: `1.5px solid ${col.border}`, background: editando ? col.card : "transparent", color: col.text }}
                >✎ {editando ? "Cancelar edición" : "Editar nombre/zona"}</button>

                <button
                  disabled={!!accionando}
                  onClick={() => { setEditandoPppoe((v) => !v); setEditando(false); }}
                  style={{ padding: "8px 14px", fontSize: 12.5, fontWeight: 700, borderRadius: 8, cursor: accionando ? "not-allowed" : "pointer", opacity: accionando ? 0.6 : 1, border: `1.5px solid ${col.border}`, background: editandoPppoe ? col.card : "transparent", color: col.text }}
                >🔑 {editandoPppoe ? "Cancelar" : "Configurar Routing/PPPoE"}</button>
              </div>

              {editando && (
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 12, padding: 10, borderRadius: 8, background: isDark ? "#0d172a" : "#f8fafc" }}>
                  <input value={nombreEdit} onChange={(e) => setNombreEdit(e.target.value)} placeholder="Nombre del cliente"
                    style={{ padding: "7px 10px", fontSize: 12.5, borderRadius: 8, border: `1.5px solid ${col.border}`, background: col.bg, color: col.text, gridColumn: "1 / -1" }} />
                  <input value={zonaEdit} onChange={(e) => setZonaEdit(e.target.value)} placeholder="Zona"
                    style={{ padding: "7px 10px", fontSize: 12.5, borderRadius: 8, border: `1.5px solid ${col.border}`, background: col.bg, color: col.text }} />
                  <input value={comentarioEdit} onChange={(e) => setComentarioEdit(e.target.value)} placeholder="Dirección/comentario"
                    style={{ padding: "7px 10px", fontSize: 12.5, borderRadius: 8, border: `1.5px solid ${col.border}`, background: col.bg, color: col.text }} />
                  <button
                    disabled={!!accionando}
                    onClick={async () => {
                      await ejecutarAccion("editar", "editar", {
                        board: ficha.board, port: ficha.port, ontId: ficha.onuId,
                        nombre: nombreEdit, zona: zonaEdit, comentario: comentarioEdit,
                        fechaAutorizacionISO: ficha.fechaAutorizacionISO,
                      });
                      setEditando(false);
                    }}
                    style={{ gridColumn: "1 / -1", padding: "8px 14px", fontSize: 12.5, fontWeight: 700, borderRadius: 8, cursor: accionando ? "not-allowed" : "pointer", opacity: accionando ? 0.6 : 1, border: "none", background: "#16a34a", color: "#fff" }}
                  >{accionando === "editar" ? "Guardando…" : "Guardar cambios"}</button>
                </div>
              )}

              {editandoPppoe && (
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 12, padding: 10, borderRadius: 8, background: isDark ? "#0d172a" : "#f8fafc" }}>
                  <input value={pppoeUserEdit} onChange={(e) => setPppoeUserEdit(e.target.value)} placeholder="Usuario PPPoE"
                    style={{ padding: "7px 10px", fontSize: 12.5, borderRadius: 8, border: `1.5px solid ${col.border}`, background: col.bg, color: col.text }} />
                  <input value={pppoePassEdit} onChange={(e) => setPppoePassEdit(e.target.value)} placeholder="Contraseña PPPoE"
                    style={{ padding: "7px 10px", fontSize: 12.5, borderRadius: 8, border: `1.5px solid ${col.border}`, background: col.bg, color: col.text }} />
                  <button
                    disabled={!!accionando || !pppoeUserEdit.trim() || !pppoePassEdit.trim()}
                    onClick={async () => {
                      if (!window.confirm("¿Configurar/cambiar el usuario y contraseña PPPoE de esta ONU?\n\nSi el cliente ya tenía otro usuario cargado en su router, va a dejar de funcionar hasta que se lo actualicen ahí también.")) return;
                      await ejecutarAccion("wan", "wan", {
                        board: ficha.board, port: ficha.port, ontId: ficha.onuId,
                        pppoeUser: pppoeUserEdit.trim(), pppoePass: pppoePassEdit.trim(),
                      });
                      setEditandoPppoe(false);
                    }}
                    style={{ gridColumn: "1 / -1", padding: "8px 14px", fontSize: 12.5, fontWeight: 700, borderRadius: 8, cursor: accionando ? "not-allowed" : "pointer", opacity: (accionando || !pppoeUserEdit.trim() || !pppoePassEdit.trim()) ? 0.6 : 1, border: "none", background: "#2563eb", color: "#fff" }}
                  >{accionando === "wan" ? "Aplicando…" : "Guardar PPPoE"}</button>
                </div>
              )}

              {/* Acceso remoto: un solo selector, no dos botones ambiguos --
                  no hay forma confiable de leer el estado actual del equipo,
                  asi que se muestra lo ULTIMO que se aplico desde este panel
                  (persistido en Supabase) en vez de mostrar "Habilitar"/
                  "Deshabilitar" como si fueran informativos del OLT. */}
              <div style={{ marginBottom: 14, paddingBottom: 14, borderBottom: `1px solid ${col.border}` }}>
                <div style={{ fontSize: 10.5, fontWeight: 700, color: col.sub, textTransform: "uppercase", marginBottom: 4 }}>Acceso remoto WAN</div>
                <div style={{ fontSize: 11, color: col.sub, marginBottom: 8 }}>
                  {ficha.accesoRemotoAplicado
                    ? `Último aplicado desde este panel: ${ficha.accesoRemotoAplicado.habilitado ? "Habilitado" : "Deshabilitado"} (${new Date(ficha.accesoRemotoAplicado.actualizadoEn).toLocaleString("es-PE", { dateStyle: "short", timeStyle: "short" })}). El OLT no permite leer el estado real.`
                    : "Sin registro de acciones previas desde este panel. El OLT no permite leer el estado real."}
                </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <select
                  value={accesoRemotoEdit}
                  onChange={(e) => setAccesoRemotoEdit(e.target.value)}
                  disabled={!!accionando}
                  style={{ padding: "7px 10px", fontSize: 12.5, fontWeight: 600, borderRadius: 8, border: `1.5px solid ${col.border}`, background: col.bg, color: col.text }}
                >
                  <option value="" disabled>Elegir acción…</option>
                  <option value="on">Habilitar</option>
                  <option value="off">Deshabilitar</option>
                </select>
                <button
                  disabled={!!accionando || !accesoRemotoEdit}
                  onClick={() => ejecutarAccion("acceso-remoto", "acceso-remoto", { board: ficha.board, port: ficha.port, ontId: ficha.onuId, habilitar: accesoRemotoEdit === "on" },
                    `¿${accesoRemotoEdit === "on" ? "Habilitar" : "Deshabilitar"} el acceso remoto a la página web de esta ONU?\n\nNo se puede leer el estado actual desde el equipo, así que confirmá según lo que necesites dejar.`)}
                  style={{ padding: "8px 14px", fontSize: 12.5, fontWeight: 700, borderRadius: 8, cursor: (accionando || !accesoRemotoEdit) ? "not-allowed" : "pointer", opacity: (accionando || !accesoRemotoEdit) ? 0.6 : 1, border: `1.5px solid ${col.border}`, background: "transparent", color: col.text }}
                >{accionando === "acceso-remoto" ? "Aplicando…" : "Aplicar"}</button>
              </div>
              </div>

              {/* TR-069 a pedido (GenieACS propio, reemplazo de SmartOLT) */}
              <div style={{ marginBottom: 14, paddingBottom: 14, borderBottom: `1px solid ${col.border}` }}>
                <div style={{ fontSize: 10.5, fontWeight: 700, color: col.sub, textTransform: "uppercase", marginBottom: 4 }}>TR-069 (WiFi remoto)</div>
                <div style={{ fontSize: 11.5, color: col.sub, marginBottom: 8 }}>
                  {!tr069
                    ? "Sin consultar. Actívalo solo si el cliente lo necesita (cambiar nombre o clave del WiFi, reinicio remoto)."
                    : tr069.activo
                      ? `Activo · IP de gestión ${tr069.gestion?.ip && tr069.gestion.ip !== "-" ? tr069.gestion.ip : "(pidiendo por DHCP…)"} · ${/dhcp/i.test(tr069.gestion?.tipo || "") ? "DHCP" : "fija (SmartOLT)"}`
                      : "Sin TR-069 (la ONU no tiene canal de gestión)."}
                  {tr069?.vigilancia?.estado === "verificando" && " · verificando internet…"}
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <button
                    disabled={!!tr069Cargando || !!accionando}
                    onClick={() => consultarTr069(ficha)}
                    style={{ padding: "8px 14px", fontSize: 12.5, fontWeight: 700, borderRadius: 8, cursor: tr069Cargando ? "not-allowed" : "pointer", opacity: tr069Cargando ? 0.6 : 1, border: `1.5px solid ${col.border}`, background: "transparent", color: col.text }}
                  >{tr069Cargando === "consultar" ? "Consultando…" : "Consultar"}</button>
                  {tr069 && (!tr069.activo || !/dhcp/i.test(tr069.gestion?.tipo || "")) && (
                    <button
                      disabled={!!tr069Cargando || !!accionando}
                      onClick={() => accionTr069(ficha, "activar")}
                      style={{ padding: "8px 14px", fontSize: 12.5, fontWeight: 700, borderRadius: 8, cursor: tr069Cargando ? "not-allowed" : "pointer", opacity: tr069Cargando ? 0.6 : 1, border: "none", background: "#2563eb", color: "#fff" }}
                    >{tr069Cargando === "activar" ? "Activando…" : tr069.activo ? "Pasar al TR-069 propio" : "Activar TR-069"}</button>
                  )}
                  {tr069?.activo && (
                    <>
                      <a
                        href={`https://acs-panel.wolgest.com/#!/devices?filter=${encodeURIComponent(`DeviceID.SerialNumber = "${serieGenie}"`)}`}
                        target="_blank" rel="noreferrer"
                        style={{ padding: "8px 14px", fontSize: 12.5, fontWeight: 700, borderRadius: 8, border: "none", background: "#2563eb", color: "#fff", textDecoration: "none" }}
                      >Abrir en GenieACS ↗</a>
                      <button
                        disabled={!!tr069Cargando || !!accionando}
                        onClick={() => accionTr069(ficha, "quitar")}
                        style={{ padding: "8px 14px", fontSize: 12.5, fontWeight: 700, borderRadius: 8, cursor: tr069Cargando ? "not-allowed" : "pointer", opacity: tr069Cargando ? 0.6 : 1, border: "1.5px solid #dc2626", background: "transparent", color: "#991b1b" }}
                      >{tr069Cargando === "quitar" ? "Quitando…" : "Quitar TR-069"}</button>
                    </>
                  )}
                </div>
                {tr069Msg && (
                  <div style={{ marginTop: 8, fontSize: 12, fontWeight: 600, color: tr069Msg.ok ? "#166534" : "#991b1b" }}>
                    {tr069Msg.ok ? "✓ " : "✗ "}{tr069Msg.texto}
                  </div>
                )}
              </div>

              {/* 3. Acciones de riesgo, separadas visualmente al final */}
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                <button
                  disabled={!!accionando}
                  onClick={() => ejecutarAccion("reiniciar", "reiniciar", { board: ficha.board, port: ficha.port, ontId: ficha.onuId },
                    "¿Reiniciar esta ONU?\n\nEl cliente se queda sin internet unos 30-60 segundos mientras vuelve a conectar.")}
                  style={{ padding: "8px 14px", fontSize: 12.5, fontWeight: 700, borderRadius: 8, cursor: accionando ? "not-allowed" : "pointer", opacity: accionando ? 0.6 : 1, border: "1.5px solid #f59e0b", background: "#fef3c7", color: "#92400e" }}
                >{accionando === "reiniciar" ? "Reiniciando…" : "↻ Reiniciar"}</button>

                <button
                  disabled={!!accionando}
                  onClick={() => ejecutarAccion("eliminar", "eliminar", { board: ficha.board, port: ficha.port, ontId: ficha.onuId },
                    "¿ELIMINAR esta ONU del OLT?\n\nEl cliente queda SIN SERVICIO hasta que alguien la autorice de nuevo. Esta acción no se deshace automáticamente.")}
                  style={{ padding: "8px 14px", fontSize: 12.5, fontWeight: 700, borderRadius: 8, cursor: accionando ? "not-allowed" : "pointer", opacity: accionando ? 0.6 : 1, border: "1.5px solid #dc2626", background: "#fee2e2", color: "#991b1b" }}
                >{accionando === "eliminar" ? "Eliminando…" : "✕ Eliminar"}</button>
              </div>

              {mensajeAccion && (
                <div style={{ marginTop: 12, fontSize: 12, fontWeight: 600, color: mensajeAccion.ok ? "#166534" : "#991b1b" }}>
                  {mensajeAccion.ok ? "✓ " : "✗ "}{mensajeAccion.texto}
                </div>
              )}
            </div>
          </>
        )}

        <div style={{ background: col.card, border: `1px solid ${col.border}`, borderRadius: 12, padding: "14px 16px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8, flexWrap: "wrap", gap: 8 }}>
            <span style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, fontWeight: 800, color: col.text, textTransform: "uppercase", letterSpacing: "0.06em" }}>
              <Ico.signal width={13} height={13} />Historial de señal (Rx)
            </span>
            <div style={{ display: "flex", gap: 4 }}>
              {RANGOS_SENAL_HISTORIAL.map(r => (
                <button key={r.key} onClick={() => setRango(r.key)} style={{
                  padding: "4px 9px", fontSize: 10.5, fontWeight: 700, borderRadius: 7, cursor: "pointer",
                  border: rango === r.key ? "1.5px solid #16a34a" : `1.5px solid ${col.border}`,
                  background: rango === r.key ? "#dcfce7" : "transparent",
                  color: rango === r.key ? "#166534" : col.sub,
                }}>{r.label}</button>
              ))}
            </div>
          </div>
          {loadingHist && <div style={{ fontSize: 12, color: col.sub, padding: "16px 0" }}>Cargando historial…</div>}
          {!loadingHist && !chart && <div style={{ fontSize: 12, color: col.sub, padding: "16px 0" }}>Todavía no hay suficiente historial guardado para este período.</div>}
          {!loadingHist && chart && (
            <>
              <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} preserveAspectRatio="none" style={{ display: "block" }}>
                <defs>
                  <linearGradient id="gradSenalDrawer" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#f97316" stopOpacity="0.22" />
                    <stop offset="100%" stopColor="#f97316" stopOpacity="0" />
                  </linearGradient>
                </defs>
                {chart.ticksY.map((t, i) => (
                  <g key={i}>
                    <line x1={PAD_L} x2={W - PAD_R} y1={t.y} y2={t.y} stroke={isDark ? "#2c3c58" : "#e5e7eb"} strokeWidth="1" />
                    <text x={PAD_L - 6} y={t.y + 3} textAnchor="end" fontSize="9" fill={col.sub}>{t.v.toFixed(1)}</text>
                  </g>
                ))}
                {chart.ticksX.map((t, i) => (
                  <text key={i} x={t.x} y={H - 8} textAnchor="middle" fontSize="9" fill={col.sub}>{fmtFecha(t.t)}</text>
                ))}
                <path d={`${chart.d} L${(W - PAD_R).toFixed(1)},${(H - PAD_B).toFixed(1)} L${PAD_L},${(H - PAD_B).toFixed(1)} Z`} fill="url(#gradSenalDrawer)" stroke="none" />
                <path d={chart.d} fill="none" stroke="#f97316" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <div style={{ display: "flex", gap: 14, fontSize: 11, color: col.sub, marginTop: 4 }}>
                <span>Actual: <strong style={{ color: col.text }}>{chart.ultimo.rx.toFixed(2)}</strong></span>
                <span>Máximo: <strong style={{ color: col.text }}>{chart.max.toFixed(2)}</strong></span>
              </div>
            </>
          )}
        </div>

        <div style={{ background: col.card, border: `1px solid ${col.border}`, borderRadius: 12, padding: "14px 16px", marginTop: 12 }}>
          <span style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, fontWeight: 800, color: col.text, textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 8 }}>
            <Ico.signal width={13} height={13} />Tráfico (Upload/Download)
          </span>
          {loadingTrafico && <div style={{ fontSize: 12, color: col.sub, padding: "16px 0" }}>Cargando tráfico…</div>}
          {!loadingTrafico && !chartTrafico && (
            <div style={{ fontSize: 12, color: col.sub, padding: "16px 0" }}>
              Todavía no hay suficiente historial de tráfico guardado (se mide cada 15 min, necesita al menos 2 lecturas).
            </div>
          )}
          {!loadingTrafico && chartTrafico && (
            <>
              <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} preserveAspectRatio="none" style={{ display: "block" }}>
                {chartTrafico.ticksY.map((t, i) => (
                  <g key={i}>
                    <line x1={PAD_L} x2={W - PAD_R} y1={t.y} y2={t.y} stroke={isDark ? "#2c3c58" : "#e5e7eb"} strokeWidth="1" />
                    <text x={PAD_L - 6} y={t.y + 3} textAnchor="end" fontSize="9" fill={col.sub}>{t.v.toFixed(1)}</text>
                  </g>
                ))}
                {chartTrafico.ticksX.map((t, i) => (
                  <text key={i} x={t.x} y={H - 8} textAnchor="middle" fontSize="9" fill={col.sub}>{fmtFecha(t.t)}</text>
                ))}
                <path d={chartTrafico.dDown} fill="none" stroke="#3b82f6" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                <path d={chartTrafico.dUp} fill="none" stroke="#f97316" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <div style={{ display: "flex", gap: 14, fontSize: 11, color: col.sub, marginTop: 4, flexWrap: "wrap" }}>
                <span><span style={{ display: "inline-block", width: 8, height: 8, background: "#f97316", borderRadius: 2, marginRight: 4 }} />Upload: <strong style={{ color: col.text }}>{chartTrafico.ultimoUp != null ? `${chartTrafico.ultimoUp.toFixed(2)} Mbps` : "—"}</strong></span>
                <span><span style={{ display: "inline-block", width: 8, height: 8, background: "#3b82f6", borderRadius: 2, marginRight: 4 }} />Download: <strong style={{ color: col.text }}>{chartTrafico.ultimoDown != null ? `${chartTrafico.ultimoDown.toFixed(2)} Mbps` : "—"}</strong></span>
                <span>Máximo Download: <strong style={{ color: col.text }}>{chartTrafico.maxDown.toFixed(2)} Mbps</strong></span>
              </div>
            </>
          )}

          {resumenPeriodos && (
            <div style={{ marginTop: 14, borderTop: `1px solid ${col.border}`, paddingTop: 12 }}>
              <div style={{ fontSize: 10, fontWeight: 700, color: col.sub, textTransform: "uppercase", letterSpacing: "0.05em", marginBottom: 8 }}>Resumen de consumo</div>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11.5 }}>
                <thead>
                  <tr>
                    {["", "Download", "Upload", "Total"].map((h, i) => (
                      <th key={i} style={{ textAlign: i === 0 ? "left" : "right", padding: "3px 6px", color: col.sub, fontWeight: 700, fontSize: 10, textTransform: "uppercase" }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[
                    ["Hoy", resumenPeriodos.hoy],
                    ["Ayer", resumenPeriodos.ayer],
                    ["Esta semana", resumenPeriodos.semana],
                    ["Este mes", resumenPeriodos.mes],
                    ["Mes pasado", resumenPeriodos.mesPasado],
                    ["Este año", resumenPeriodos.anio],
                  ].map(([label, b]) => (
                    <tr key={label} style={{ borderTop: `1px solid ${col.border}` }}>
                      <td style={{ padding: "4px 6px", color: col.text }}>{label}</td>
                      <td style={{ padding: "4px 6px", textAlign: "right", color: col.text }}>{fmtBytes(b.down)}</td>
                      <td style={{ padding: "4px 6px", textAlign: "right", color: col.text }}>{fmtBytes(b.up)}</td>
                      <td style={{ padding: "4px 6px", textAlign: "right", color: col.text, fontWeight: 700 }}>{fmtBytes(b.down + b.up)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ── ONUs sin configurar (autofind) + autorizar ──────────────────────────────
function OnusSinConfigurar({ isDark, col }) {
  const [lista, setLista] = useState(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState("");
  const [seleccionada, setSeleccionada] = useState(null);
  const borderStyle = { border: `1px solid ${isDark ? "#2c3c58" : "#dbe4ef"}` };

  const buscar = useCallback(async (forzar) => {
    setCargando(true);
    setError("");
    try {
      const json = await fetch(`${DIAGNO_BASE}/api/huawei-onu/autofind${forzar ? "?refresh=1" : ""}`).then(r => r.json());
      if (!json.ok) throw new Error(json.error || "No se pudo obtener el listado.");
      setLista(json.onus || []);
    } catch (e) {
      setError(e.message || "Error de red.");
      setLista([]);
    } finally {
      setCargando(false);
    }
  }, []);

  // Autofind es SNMP directo (~1s), no el barrido Telnet viejo -- se puede
  // refrescar solo cada 20s sin problema, sin esperar a que alguien
  // apriete el boton.
  useEffect(() => {
    buscar(false);
    const id = setInterval(() => buscar(false), 10000);
    return () => clearInterval(id);
  }, [buscar]);

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div style={{ background: col.card, ...borderStyle, borderRadius: 14, padding: 16 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
          <div>
            <div style={{ fontSize: 15, fontWeight: 800, color: col.text }}>ONUs detectadas sin autorizar</div>
            <div style={{ fontSize: 12.5, color: col.sub, marginTop: 2 }}>Se actualiza solo cada 10 s (consulta directa por SNMP).</div>
          </div>
          <button onClick={buscar} disabled={cargando} style={{ padding: "9px 16px", fontSize: 13, fontWeight: 700, borderRadius: 10, cursor: cargando ? "not-allowed" : "pointer", border: "none", background: "#ea580c", color: "#fff", opacity: cargando ? 0.6 : 1 }}>
            {cargando ? "Buscando…" : "Buscar ONUs nuevas"}
          </button>
        </div>
      </div>

      {error && <div style={{ color: "#dc2626", fontSize: 13 }}>{error}</div>}
      {lista === null && !cargando && !error && (
        <div style={{ color: col.sub, fontSize: 13, textAlign: "center", padding: 30 }}>Tocá "Buscar ONUs nuevas" para recorrer el OLT.</div>
      )}
      {lista && lista.length === 0 && (
        <div style={{ color: col.sub, fontSize: 13, textAlign: "center", padding: 30 }}>No se detectó ninguna ONU nueva sin autorizar.</div>
      )}
      {lista && lista.length > 0 && (
        <div style={{ background: col.card, ...borderStyle, borderRadius: 14, overflow: "hidden" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                {["Board", "Puerto", "SN", "Modelo", "Detectado", ""].map((h) => (
                  <th key={h} style={{ padding: "9px 12px", textAlign: "left", fontSize: 10, fontWeight: 700, color: col.sub, textTransform: "uppercase" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {lista.map((o, i) => (
                <tr key={i} style={borderStyle}>
                  <td style={{ padding: "9px 12px", fontSize: 13, color: col.text }}>{o.board}</td>
                  <td style={{ padding: "9px 12px", fontSize: 13, color: col.text }}>{o.port}</td>
                  <td style={{ padding: "9px 12px", fontSize: 13, color: col.text, fontFamily: "monospace" }}>{o.sn}</td>
                  <td style={{ padding: "9px 12px", fontSize: 12.5, color: col.sub }}>{o.equipmentId || "—"}</td>
                  <td style={{ padding: "9px 12px", fontSize: 12, color: col.sub }}>{o.detectadoEn || "—"}</td>
                  <td style={{ padding: "9px 12px" }}>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      {o.accion === "registrada" ? (
                        <span title="La OLT la ve sin autorizar pero ya tiene registro en este mismo puerto: no termina de conectar (ONU prendiendo/apagando, fibra o conector malo, o SN duplicado). Autorizarla otra vez la duplicaría."
                          style={{ padding: "6px 10px", fontSize: 11.5, fontWeight: 700, borderRadius: 8, border: "1.5px solid #dc2626", background: "#fee2e2", color: "#991b1b" }}>
                          Ya registrada (ONT {o.previa?.onuId ?? "?"}{o.previa?.nombre ? ` · ${o.previa.nombre}` : ""}) · no conecta, revisar en campo
                        </span>
                      ) : o.accion !== "mover" && (
                        <button onClick={() => setSeleccionada({ ...o, modoForzado: "autorizar" })}
                          style={{ padding: "6px 12px", fontSize: 12, fontWeight: 700, borderRadius: 8, cursor: "pointer", border: "1.5px solid #16a34a", background: "#dcfce7", color: "#166534" }}>
                          Autorizar
                        </button>
                      )}
                      {o.accion === "mover" && (
                        <button onClick={() => setSeleccionada({ ...o, modoForzado: "mover" })} title={`Ya estaba autorizada en board ${o.previa.board}/puerto ${o.previa.port} como "${o.previa.nombre || "sin nombre"}"`}
                          style={{ padding: "6px 12px", fontSize: 12, fontWeight: 700, borderRadius: 8, cursor: "pointer", border: "1.5px solid #d97706", background: "#fef3c7", color: "#92400e" }}>
                          ↔ Mover
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {seleccionada && (
        <AutorizarOnuModal onu={seleccionada} isDark={isDark} col={col} onClose={() => setSeleccionada(null)}
          onAutorizada={() => {
            // Saca la ONU de la lista al instante (no esperar el cache de
            // fondo, que puede tardar hasta 5 min en refrescarse solo).
            // OJO: no volver a llamar buscar() aca -- el endpoint devuelve
            // el cache VIEJO al toque (solo dispara el refresco atras), asi
            // que pisaria este quite optimista con la misma lista vieja.
            // El refresh=1 solo sirve para que la PROXIMA carga ya venga
            // actualizada, se ignora la respuesta de esta llamada.
            setLista((prev) => (prev || []).filter((o) => !(o.board === seleccionada.board && o.port === seleccionada.port && o.sn === seleccionada.sn)));
            setSeleccionada(null);
            fetch(`${DIAGNO_BASE}/api/huawei-onu/autofind?refresh=1`).catch(() => {});
          }} />
      )}
    </div>
  );
}

// ── Modal de autorizacion (ont add + service-port + WAN/PPPoE opcional) ─────
function AutorizarOnuModal({ onu, isDark, col, onClose, onAutorizada }) {
  const hoy = new Date();
  const yyyymmdd = `${hoy.getFullYear()}${String(hoy.getMonth() + 1).padStart(2, "0")}${String(hoy.getDate()).padStart(2, "0")}`;
  // 25-nov-2026: el ONT-ID ya no se elige ni se edita -- lo asigna el servidor
  // (primer libre del puerto). Aca solo se muestra cual sera, o "puerto lleno".
  // null = buscando, numero = siguiente libre, -1 = puerto lleno, -2 = no se pudo consultar
  const [ontLibre, setOntLibre] = useState(null);
  useEffect(() => {
    let cancelado = false;
    setOntLibre(null);
    fetch(`${HUAWEI_OLT_SNMP_API}/onu-siguiente-id?board=${onu.board}&port=${onu.port}`)
      .then(r => r.json())
      .then(json => { if (!cancelado) setOntLibre(json.ok ? (json.ontId != null ? Number(json.ontId) : -1) : -2); })
      .catch(() => { if (!cancelado) setOntLibre(-2); });
    return () => { cancelado = true; };
  }, [onu.board, onu.port]);
  const esMover = onu.modoForzado === "mover";
  const [nombre, setNombre] = useState(esMover ? (onu.previa.nombre || "") : "");
  const [zona, setZona] = useState(esMover ? (onu.previa.zona || "") : "");
  const [comentario, setComentario] = useState("");
  const [vlan, setVlan] = useState(100);
  // Desplegable de VLAN: las que ya usa este puerto PON (mas usada primero) + las de los nodos
  const [vlansPuerto, setVlansPuerto] = useState([]);
  const [vlansNodos, setVlansNodos] = useState([]);
  const [vlanManual, setVlanManual] = useState(false);
  const vlanTocadaRef = useRef(false);
  useEffect(() => {
    let cancelado = false;
    supabase.from("nodos_config").select("nodo,vlan,activo").then(({ data }) => {
      if (cancelado) return;
      setVlansNodos((data || []).filter((n) => n.activo !== false && parseInt(n.vlan, 10)).map((n) => ({ nodo: n.nodo, vlan: parseInt(n.vlan, 10) })));
    }, () => {});
    fetch(`${HUAWEI_OLT_SNMP_API}/onu-vlans-puerto?board=${onu.board}&port=${onu.port}`)
      .then((r) => r.json())
      .then((j) => {
        if (cancelado || !j.ok) return;
        setVlansPuerto(j.vlans || []);
        if (!vlanTocadaRef.current && j.vlans?.length) setVlan(j.vlans[0].vlan);
      })
      .catch(() => {});
    return () => { cancelado = true; };
  }, [onu.board, onu.port]);
  const opcionesVlan = useMemo(() => {
    const m = new Map();
    for (const v of vlansPuerto) m.set(v.vlan, { vlan: v.vlan, cantidad: v.cantidad, nodos: [] });
    for (const n of vlansNodos) {
      const e = m.get(n.vlan) || { vlan: n.vlan, cantidad: 0, nodos: [] };
      e.nodos.push(n.nodo);
      m.set(n.vlan, e);
    }
    if (vlan && !m.has(vlan)) m.set(vlan, { vlan, cantidad: 0, nodos: [] });
    return [...m.values()].sort((a, b) => b.cantidad - a.cantidad || a.vlan - b.vlan);
  }, [vlansPuerto, vlansNodos, vlan]);
  const [configurarWan, setConfigurarWan] = useState(true);
  // TR-069 al instalar: la ONU queda administrable y el CRM le pone el WiFi que el cliente eligio en su orden
  const [activarTr069, setActivarTr069] = useState(true);
  const [pppoeUser, setPppoeUser] = useState("");
  const [pppoePass, setPppoePass] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [mensaje, setMensaje] = useState(null);
  // Buscar la orden de instalacion y llenar todo solo (nombre, PPPoE, clave, plan, VLAN del nodo)
  const [qOrden, setQOrden] = useState("");
  const [ordenes, setOrdenes] = useState([]);
  const [buscandoOrden, setBuscandoOrden] = useState(false);
  const [ordenSel, setOrdenSel] = useState(null);
  const buscarOrden = async () => {
    const q = qOrden.trim();
    if (q.length < 3) return;
    setBuscandoOrden(true);
    try {
      const qq = q.replace(/[%,()]/g, " ");
      const { data } = await supabase.from("ordenes")
        .select("id,codigo,nombre,dni,direccion,nodo,velocidad,usuario_nodo,password_usuario,sn_onu,estado,fecha_creacion")
        .or(`codigo.ilike.%${qq}%,dni.ilike.%${qq}%,nombre.ilike.%${qq}%,usuario_nodo.ilike.%${qq}%`)
        .order("fecha_creacion", { ascending: false }).limit(8);
      setOrdenes(data || []);
      if (!data?.length) setMensaje({ ok: false, texto: "No se encontró ninguna orden con ese dato." });
      else setMensaje(null);
    } catch (e) {
      setMensaje({ ok: false, texto: "No se pudo buscar la orden: " + (e.message || e) });
    } finally {
      setBuscandoOrden(false);
    }
  };
  const elegirOrden = async (o) => {
    setOrdenSel(o);
    setOrdenes([]);
    setNombre(String(o.nombre || "").trim());
    setZona(String(o.nodo || "").trim());
    setComentario(`${o.codigo || ""} ${String(o.direccion || "").trim()}`.trim().slice(0, 60));
    if (o.usuario_nodo) { setPppoeUser(String(o.usuario_nodo).trim()); setConfigurarWan(true); }
    if (o.password_usuario) setPppoePass(String(o.password_usuario).trim());
    if (o.nodo) {
      const { data } = await supabase.from("nodos_config").select("vlan").eq("nodo", o.nodo).maybeSingle();
      const v = parseInt(data?.vlan, 10);
      if (v) { vlanTocadaRef.current = true; setVlan(v); }
    }
  };

  const inputStyle = { border: isDark ? "1px solid #2c3c58" : "1px solid #cbd5e1", borderRadius: 8, padding: "8px 10px", background: isDark ? "#0d172a" : "#fff", color: col.text, fontSize: 13, width: "100%", boxSizing: "border-box" };
  const labelStyle = { fontSize: 11, fontWeight: 700, color: col.sub, textTransform: "uppercase", marginBottom: 4, display: "block" };
  const campo = (label, children) => <div><span style={labelStyle}>{label}</span>{children}</div>;

  const enviar = async () => {
    if (ontLibre === -1) { setMensaje({ ok: false, texto: `Puerto 0/${onu.board}/${onu.port} lleno (128 de 128): hay que liberar un ONT-ID antes de autorizar.` }); return; }
    if (!nombre.trim()) { setMensaje({ ok: false, texto: "Falta el nombre del cliente." }); return; }
    if (configurarWan && (!pppoeUser.trim() || !pppoePass.trim())) { setMensaje({ ok: false, texto: "Falta usuario o contraseña PPPoE." }); return; }
    setEnviando(true);
    setMensaje(null);
    const descripcion = `${nombre.trim()}_zone_${zona.trim() || "Sin zona"}_descr_${comentario.trim()}_authd_${yyyymmdd}`;
    try {
      const ruta = esMover ? "mover" : "autorizar";
      // sin ontId ni plan: el servidor asigna el primer ONT-ID libre y plan 1G
      const cuerpo = { board: onu.board, port: onu.port, snHex: onu.snHex, vlan, descripcion };
      // 25-nov: WAN/PPPoE y TR-069 van en la misma llamada (una sola entrada a la OLT)
      if (configurarWan) Object.assign(cuerpo, { pppoeUser: pppoeUser.trim(), pppoePass: pppoePass.trim() });
      if (activarTr069) cuerpo.tr069 = true;
      if (esMover) Object.assign(cuerpo, { previaBoard: onu.previa.board, previaPort: onu.previa.port, previaOnuId: onu.previa.onuId });
      const rAuth = await fetch(`${DIAGNO_BASE}/api/huawei-onu/${ruta}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(cuerpo),
      }).then(r => r.json());
      if (!rAuth.ok) { setMensaje({ ok: false, texto: rAuth.error || `No se pudo ${esMover ? "mover" : "autorizar"} la ONU.` }); setEnviando(false); return; }
      const ontId = rAuth.ontId;
      if (ontId == null) { setMensaje({ ok: false, texto: "La OLT no devolvió el ONT-ID asignado; revisá la ONU en el listado." }); setEnviando(false); return; }

      // Si el servicio ya lo hizo junto (wanOk true) no se repite; si fallo o es un servicio viejo, se intenta aparte.
      if (configurarWan && rAuth.wanOk !== true) {
        const rWan = await fetch(`${DIAGNO_BASE}/api/huawei-onu/wan`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ board: onu.board, port: onu.port, ontId, vlan, pppoeUser: pppoeUser.trim(), pppoePass: pppoePass.trim() }),
        }).then(r => r.json());
        if (!rWan.ok) { setMensaje({ ok: false, texto: `ONU autorizada, pero falló la config de WAN/PPPoE: ${rWan.error || "error desconocido"}` }); setEnviando(false); return; }
      }
      // Guardar el SN en la orden (si estaba vacio) para que quede vinculada
      if (ordenSel?.id && !String(ordenSel.sn_onu || "").trim()) {
        await supabase.from("ordenes").update({ sn_onu: onu.sn }).eq("id", ordenSel.id).then(() => {}, () => {});
      }
      let extraTr069 = "";
      if (activarTr069 && rAuth.tr069Ok === true) {
        extraTr069 = " TR-069 activado: el WiFi de la orden se aplica solo en unos minutos.";
      } else if (activarTr069) {
        const rTr = await fetch(`${DIAGNO_BASE}/api/huawei-onu/tr069`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ board: onu.board, port: onu.port, ontId, accion: "activar" }),
        }).then(r => r.json()).catch((e) => ({ ok: false, error: e.message }));
        extraTr069 = rTr.ok ? " TR-069 activado: el WiFi de la orden se aplica solo en unos minutos." : ` (TR-069 no se pudo activar: ${rTr.error || "error"}; se puede activar luego desde la ficha.)`;
      }
      setMensaje({ ok: true, texto: (esMover ? "ONU movida" : "ONU autorizada") + ` (ONT-ID ${ontId})` + (configurarWan ? " y configurada con Routing/PPPoE." : ".") + extraTr069 });
      setTimeout(() => onAutorizada(), 1200);
    } catch (e) {
      setMensaje({ ok: false, texto: e.message || "Error de red." });
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 210, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div onClick={onClose} style={{ position: "absolute", inset: 0, background: "rgba(15,23,42,0.55)" }} />
      <div style={{ position: "relative", width: "min(480px, 100%)", maxHeight: "90vh", overflowY: "auto", background: col.bg, borderRadius: 14, padding: 20, boxShadow: "0 12px 36px rgba(0,0,0,.25)" }}>
        <div style={{ fontSize: 16, fontWeight: 800, color: col.text, marginBottom: 4 }}>{esMover ? "Mover ONU" : "Autorizar ONU"}</div>
        <div style={{ fontSize: 12.5, color: col.sub, marginBottom: esMover ? 4 : 16, fontFamily: "monospace" }}>{onu.sn} · gpon 0/{onu.board}/{onu.port} · {onu.equipmentId || "modelo desconocido"}</div>
        {esMover && (
          <div style={{ fontSize: 12, color: "#92400e", background: "#fef3c7", borderRadius: 8, padding: "8px 10px", marginBottom: 16 }}>
            Ya estaba autorizada en <strong>board {onu.previa.board} / puerto {onu.previa.port}</strong> como "{onu.previa.nombre || "sin nombre"}". Al confirmar se borra ese registro viejo y se crea uno nuevo acá.
          </div>
        )}

        <div style={{ marginBottom: 12, padding: 10, borderRadius: 10, background: isDark ? "#0f1e36" : "#eff6ff", border: `1px solid ${isDark ? "#1e3a8a" : "#bfdbfe"}` }}>
          <span style={labelStyle}>Buscar orden (llena todo solo)</span>
          <div style={{ display: "flex", gap: 6 }}>
            <input value={qOrden} onChange={e => setQOrden(e.target.value)} onKeyDown={e => { if (e.key === "Enter") buscarOrden(); }} style={inputStyle} placeholder="Código ORD, DNI, nombre o usuario PPPoE" />
            <button onClick={buscarOrden} disabled={buscandoOrden} style={{ padding: "8px 14px", fontSize: 12.5, fontWeight: 700, borderRadius: 8, border: "none", background: "#1d4ed8", color: "#fff", cursor: "pointer", whiteSpace: "nowrap" }}>{buscandoOrden ? "…" : "Buscar"}</button>
          </div>
          {ordenes.length > 0 && (
            <div style={{ marginTop: 6, display: "grid", gap: 4 }}>
              {ordenes.map((o) => (
                <button key={o.id} onClick={() => elegirOrden(o)} style={{ textAlign: "left", padding: "7px 9px", borderRadius: 8, border: `1px solid ${isDark ? "#2c3c58" : "#cbd5e1"}`, background: isDark ? "#0d172a" : "#fff", color: col.text, cursor: "pointer", fontSize: 12 }}>
                  <strong>{o.codigo}</strong> · {o.nombre} · {o.nodo || "sin nodo"} · {o.velocidad || "—"} · {o.usuario_nodo || "sin usuario"} <span style={{ color: col.sub }}>({o.estado})</span>
                </button>
              ))}
            </div>
          )}
          {ordenSel && <div style={{ marginTop: 6, fontSize: 12, color: isDark ? "#93c5fd" : "#1d4ed8", fontWeight: 600 }}>✓ Orden {ordenSel.codigo} cargada — revisá los datos y autorizá.</div>}
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 10 }}>
          {campo("ONT-ID (automático)", (
            <div style={{ ...inputStyle, background: "transparent", fontWeight: 700, color: ontLibre === -1 ? "#b91c1c" : col.text }}>
              {ontLibre === null ? "buscando…" : ontLibre === -1 ? "Puerto lleno (128/128)" : ontLibre === -2 ? "se asigna al autorizar" : `${ontLibre} (se asigna solo)`}
            </div>
          ))}
          {campo("VLAN", vlanManual ? (
            <div style={{ display: "flex", gap: 6 }}>
              <input type="number" value={vlan} onChange={e => { vlanTocadaRef.current = true; setVlan(Number(e.target.value)); }} style={inputStyle} autoFocus />
              <button type="button" onClick={() => setVlanManual(false)} style={{ ...inputStyle, width: "auto", cursor: "pointer" }} title="Volver a la lista">☰</button>
            </div>
          ) : (
            <select value={vlan} onChange={e => { vlanTocadaRef.current = true; if (e.target.value === "otra") setVlanManual(true); else setVlan(Number(e.target.value)); }} style={inputStyle}>
              {opcionesVlan.map((o) => (
                <option key={o.vlan} value={o.vlan}>
                  VLAN {o.vlan}{o.nodos.length ? ` · ${o.nodos.join("/")}` : ""}{o.cantidad ? ` · ${o.cantidad} ONUs en este puerto` : ""}
                </option>
              ))}
              <option value="otra">Otra…</option>
            </select>
          ))}
        </div>

        <div style={{ marginBottom: 10 }}>{campo("Nombre del cliente", <input value={nombre} onChange={e => setNombre(e.target.value)} style={inputStyle} placeholder="Juan Pérez" />)}</div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 10 }}>
          {campo("Zona", <>
            <input value={zona} onChange={e => setZona(e.target.value)} style={inputStyle} placeholder="Nod_01, Cural…" list="zonas-autorizar" />
            <datalist id="zonas-autorizar">{vlansNodos.map((n) => <option key={n.nodo} value={n.nodo} />)}</datalist>
          </>)}
          {campo("Plan en la OLT", <div style={{ ...inputStyle, background: "transparent", color: col.sub }}>1G (fijo; la velocidad la limita el MikroTik)</div>)}
        </div>
        <div style={{ marginBottom: 14 }}>{campo("Dirección / comentario", <input value={comentario} onChange={e => setComentario(e.target.value)} style={inputStyle} placeholder="Dirección, DNI, celular…" />)}</div>

        <label style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10, cursor: "pointer" }}>
          <input type="checkbox" checked={configurarWan} onChange={e => setConfigurarWan(e.target.checked)} />
          <span style={{ fontSize: 12.5, fontWeight: 600, color: col.text }}>Configurar Routing + PPPoE ahora (si no, la ONU queda en modo "configurar desde su propia página web")</span>
        </label>

        {configurarWan && (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 14 }}>
            {campo("Usuario PPPoE", <input value={pppoeUser} onChange={e => setPppoeUser(e.target.value)} style={inputStyle} />)}
            {campo("Contraseña PPPoE", <input value={pppoePass} onChange={e => setPppoePass(e.target.value)} style={inputStyle} />)}
          </div>
        )}

        <label style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14, cursor: "pointer" }}>
          <input type="checkbox" checked={activarTr069} onChange={e => setActivarTr069(e.target.checked)} />
          <span style={{ fontSize: 12.5, fontWeight: 600, color: col.text }}>Activar TR-069 (WiFi automático): le pone el nombre y la clave que el cliente eligió en su orden</span>
        </label>

        {mensaje && <div style={{ fontSize: 12.5, fontWeight: 600, color: mensaje.ok ? "#166534" : "#991b1b", marginBottom: 10 }}>{mensaje.ok ? "✓ " : "✗ "}{mensaje.texto}</div>}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button onClick={onClose} disabled={enviando} style={{ padding: "9px 16px", fontSize: 13, fontWeight: 600, borderRadius: 8, cursor: "pointer", border: `1px solid ${isDark ? "#2c3c58" : "#cbd5e1"}`, background: "transparent", color: col.text }}>Cancelar</button>
          <button onClick={enviar} disabled={enviando || ontLibre === -1} style={{ padding: "9px 16px", fontSize: 13, fontWeight: 700, borderRadius: 8, cursor: enviando || ontLibre === -1 ? "not-allowed" : "pointer", border: "none", background: "#16a34a", color: "#fff", opacity: enviando || ontLibre === -1 ? 0.6 : 1 }}>
            {enviando ? (esMover ? "Moviendo…" : "Autorizando…") : (esMover ? "Mover" : "Autorizar")}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Panel principal ──────────────────────────────────────────────────────────
export default function OnuInventarioPanel({ theme }) {
  const isDark = theme === "dark";
  const [onus, setOnus] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [estadoFiltro, setEstadoFiltro] = useState("");
  const [boardFiltro, setBoardFiltro] = useState("");
  const [portFiltro, setPortFiltro] = useState("");
  const [zonaFiltro, setZonaFiltro] = useState("");
  const [vlanFiltro, setVlanFiltro] = useState("");
  const [busqueda, setBusqueda] = useState("");
  const [busquedaInput, setBusquedaInput] = useState("");
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState("");
  const [generadoEn, setGeneradoEn] = useState(null);
  const [conteoEstados, setConteoEstados] = useState({ online: 0, power_fail: 0, los: 0, admin_disabled: 0 });
  const [facetas, setFacetas] = useState({ boards: [], ports: [], zonas: [] });
  const [snSeleccionado, setSnSeleccionado] = useState(null);
  const [tab, setTab] = useState("configuradas");

  // Tiempo real: estado previo por SN para resaltar las filas que cambian
  const estadosPrevRef = useRef(new Map());
  const [cambiadas, setCambiadas] = useState({});
  const [estadosEn, setEstadosEn] = useState(null);
  const [ahora, setAhora] = useState(Date.now());
  useEffect(() => { const id = setInterval(() => setAhora(Date.now()), 1000); return () => clearInterval(id); }, []);

  const cargar = useCallback(async ({ refresh = false, silencioso = false } = {}) => {
    if (!silencioso) { setCargando(true); setError(""); }
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
      if (estadoFiltro) params.set("estado", estadoFiltro);
      if (boardFiltro) params.set("board", boardFiltro);
      if (portFiltro) params.set("port", portFiltro);
      if (zonaFiltro) params.set("zona", zonaFiltro);
      if (vlanFiltro) params.set("vlan", vlanFiltro);
      if (busqueda) params.set("q", busqueda);
      if (refresh) params.set("refresh", "1");
      const json = await fetch(`${HUAWEI_OLT_SNMP_API}/onu-list?${params}`).then(r => r.json());
      if (json.cargando) {
        setError("");
        setOnus([]);
        setTotal(0);
        setGeneradoEn(null);
        return;
      }
      if (!json.ok) throw new Error(json.error || "Error consultando el listado de ONUs.");
      const lista = Array.isArray(json.onus) ? json.onus : [];
      // Resaltar las que cambiaron de estado desde la ultima consulta
      const prev = estadosPrevRef.current;
      const nuevas = {};
      for (const o of lista) {
        if (prev.has(o.sn) && prev.get(o.sn) !== o.estado) nuevas[o.sn] = Date.now();
        prev.set(o.sn, o.estado);
      }
      if (Object.keys(nuevas).length) setCambiadas((c) => ({ ...c, ...nuevas }));
      setOnus(lista);
      setTotal(Number(json.total) || 0);
      setGeneradoEn(json.generadoEn || null);
      setEstadosEn(json.estadosEn || json.generadoEn || null);
      if (json.conteoEstados) setConteoEstados(json.conteoEstados);
      if (json.facetas) setFacetas(json.facetas);
      if (silencioso) setError("");
    } catch (e) {
      // En el refresco automatico un fallo puntual no borra la lista que ya se ve
      if (!silencioso) { setError(String(e?.message || "Error consultando el servicio SNMP.")); setOnus([]); }
    } finally {
      if (!silencioso) setCargando(false);
    }
  }, [page, estadoFiltro, boardFiltro, portFiltro, zonaFiltro, vlanFiltro, busqueda]);

  // En vivo: refresca solo cada 10 s mientras la pestaña esta visible
  useEffect(() => {
    if (tab !== "configuradas") return undefined;
    const id = setInterval(() => { if (document.visibilityState === "visible") cargar({ silencioso: true }); }, 10000);
    const alVolver = () => { if (document.visibilityState === "visible") cargar({ silencioso: true }); };
    document.addEventListener("visibilitychange", alVolver);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", alVolver); };
  }, [cargar, tab]);

  // El resaltado dura 15 s
  useEffect(() => {
    const vivos = Object.entries(cambiadas).filter(([, t]) => ahora - t < 15000);
    if (vivos.length !== Object.keys(cambiadas).length) setCambiadas(Object.fromEntries(vivos));
  }, [ahora, cambiadas]);

  const hace = (iso) => {
    if (!iso) return "";
    const s = Math.max(0, Math.round((ahora - new Date(iso).getTime()) / 1000));
    if (s < 60) return `hace ${s} s`;
    if (s < 3600) return `hace ${Math.floor(s / 60)} min`;
    if (s < 86400) return `hace ${Math.floor(s / 3600)} h`;
    return `hace ${Math.floor(s / 86400)} d`;
  };

  // Si el board cambia, el puerto elegido puede ya no existir en esa
  // tarjeta -- se resetea para no quedar en un filtro imposible.
  useEffect(() => { setPortFiltro(""); }, [boardFiltro]);

  useEffect(() => { cargar(); }, [cargar]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const fmtGenerado = generadoEn ? new Date(generadoEn).toLocaleTimeString("es-PE", { hour: "2-digit", minute: "2-digit" }) : "—";

  // Paleta (claro / oscuro)
  const c = isDark
    ? { card: "#16233b", borde: "#25344f", bordeSuave: "#1e2c45", texto: "#e6ecf7", sub: "#93a2bd", tenue: "#5b6b8a", hover: "#1b2a45", head: "#132038", input: "#0d172a", acento: "#60a5fa" }
    : { card: "#ffffff", borde: "#e3e8f0", bordeSuave: "#eef2f7", texto: "#0f172a", sub: "#64748b", tenue: "#cbd5e1", hover: "#f8fafc", head: "#f8fafc", input: "#ffffff", acento: "#1d4ed8" };
  const s = {
    card: { border: `1px solid ${c.borde}`, borderRadius: 16, background: c.card, boxShadow: isDark ? "none" : "0 1px 2px rgba(15,23,42,.04)" },
    input: { border: `1px solid ${c.borde}`, borderRadius: 10, padding: "9px 12px", background: c.input, color: c.texto, fontSize: 13, outline: "none" },
    select: { border: `1px solid ${c.borde}`, borderRadius: 10, padding: "9px 10px", background: c.input, color: c.texto, fontSize: 12.5, cursor: "pointer", minWidth: 110 },
    th: { padding: "11px 14px", textAlign: "left", fontSize: 10.5, fontWeight: 700, color: c.sub, textTransform: "uppercase", letterSpacing: "0.06em", background: c.head, whiteSpace: "nowrap", position: "sticky", top: 0, zIndex: 1, borderBottom: `1px solid ${c.borde}` },
    td: { padding: "11px 14px", fontSize: 13, color: c.texto, verticalAlign: "middle" },
  };
  // Colores de estado legibles tambien en oscuro
  const tonoEstado = (k) => {
    const e = ESTADO[k] || ESTADO_DESCONOCIDO;
    if (!isDark) return e;
    const oscuro = { online: ["#0f2e1c", "#86efac"], power_fail: ["#3a2a0c", "#fcd34d"], los: ["#3a1414", "#fca5a5"], admin_disabled: ["#26303f", "#cbd5e1"] }[k] || ["#26303f", "#cbd5e1"];
    return { ...e, bg: oscuro[0], text: oscuro[1] };
  };
  const ETIQUETA_CORTA = { online: "Online", power_fail: "Sin luz", los: "LOS", admin_disabled: "Deshabilitada" };
  const totalEstados = Object.values(conteoEstados).reduce((a, b) => a + (Number(b) || 0), 0) || 1;
  const atraso = estadosEn ? (ahora - new Date(estadosEn).getTime()) / 1000 : Infinity;
  const enVivo = atraso < 180;

  const barrasSenal = (rx) => {
    const nivel = rx == null ? 0 : rx >= -22 ? 4 : rx >= -25 ? 3 : rx >= -27 ? 2 : 1;
    const col = colorSenalRx(rx);
    return (
      <span style={{ display: "inline-flex", alignItems: "flex-end", gap: 2, height: 14 }}>
        {[1, 2, 3, 4].map((n) => (
          <span key={n} style={{ width: 3, height: 3 + n * 2.6, borderRadius: 1, background: n <= nivel ? col : c.tenue, opacity: n <= nivel ? 1 : 0.6 }} />
        ))}
      </span>
    );
  };

  const kpis = [
    { key: "online", Icon: Ico.globe },
    { key: "power_fail", Icon: Ico.plug },
    { key: "los", Icon: Ico.linkOff },
    { key: "admin_disabled", Icon: Ico.slash },
  ];
  const hayFiltros = Boolean(estadoFiltro || boardFiltro || portFiltro || zonaFiltro || vlanFiltro || busqueda);

  return (
    <div style={{ display: "grid", gap: 14 }}>
      {/* Encabezado */}
      <div style={{ ...s.card, padding: "18px 20px", display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
        <div style={{ width: 44, height: 44, borderRadius: 12, display: "flex", alignItems: "center", justifyContent: "center", background: isDark ? "#1e3a8a" : "#e0e7ff", color: isDark ? "#bfdbfe" : "#1d4ed8", flexShrink: 0 }}>
          <Ico.server width={22} height={22} />
        </div>
        <div style={{ flex: "1 1 260px", minWidth: 0 }}>
          <h2 style={{ margin: 0, fontSize: 20, fontWeight: 800, color: c.texto, letterSpacing: "-0.01em" }}>Central OLT</h2>
          <div style={{ marginTop: 3, color: c.sub, fontSize: 12.5 }}>
            Huawei MA5800 · <strong style={{ color: c.texto }}>{total.toLocaleString("es-PE")}</strong> ONUs · inventario {fmtGenerado}
          </div>
        </div>
        <div title={estadosEn ? `Estados leídos ${new Date(estadosEn).toLocaleTimeString("es-PE")}` : ""}
          style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 12, fontWeight: 700, padding: "6px 12px", borderRadius: 99, background: enVivo ? (isDark ? "#0f2e1c" : "#dcfce7") : (isDark ? "#3a2a0c" : "#fef3c7"), color: enVivo ? (isDark ? "#86efac" : "#166534") : (isDark ? "#fcd34d" : "#92400e") }}>
          <span style={{ position: "relative", width: 8, height: 8 }}>
            <span style={{ position: "absolute", inset: 0, borderRadius: "50%", background: enVivo ? "#22c55e" : "#f59e0b" }} />
            {enVivo && <span style={{ position: "absolute", inset: -3, borderRadius: "50%", border: "2px solid #22c55e", opacity: 0.35 }} />}
          </span>
          {enVivo ? `En vivo · ${hace(estadosEn)}` : (estadosEn ? `Sin actualizar · ${hace(estadosEn)}` : "Conectando…")}
        </div>
        <button type="button" onClick={() => cargar({ refresh: true })} disabled={cargando} title="Vuelve a leer toda la OLT (nombres, puertos, señal). Tarda unos minutos."
          style={{ display: "flex", alignItems: "center", gap: 6, padding: "8px 12px", background: "transparent", color: c.sub, border: `1px solid ${c.borde}`, borderRadius: 10, fontWeight: 600, fontSize: 12, cursor: cargando ? "wait" : "pointer" }}>
          <Ico.refresh width={13} height={13} />{cargando ? "Actualizando…" : "Releer OLT"}
        </button>
      </div>

      {/* Pestañas */}
      <div style={{ display: "inline-flex", gap: 4, padding: 4, borderRadius: 12, background: isDark ? "#132038" : "#eef2f7", width: "fit-content", maxWidth: "100%" }}>
        {[["configuradas", "ONUs configuradas"], ["sinconfigurar", "Sin configurar (nuevas)"]].map(([key, label]) => (
          <button key={key} type="button" onClick={() => setTab(key)}
            style={{
              padding: "8px 16px", borderRadius: 9, fontSize: 13, fontWeight: 700, cursor: "pointer", border: "none",
              background: tab === key ? c.card : "transparent",
              color: tab === key ? c.texto : c.sub,
              boxShadow: tab === key && !isDark ? "0 1px 3px rgba(15,23,42,.12)" : "none",
            }}>{label}</button>
        ))}
      </div>

      {tab === "sinconfigurar" && <OnusSinConfigurar isDark={isDark} col={{ card: c.card, border: `1px solid ${c.borde}`, text: c.texto, sub: c.sub, bg: isDark ? "#111c33" : "#fff" }} />}

      {tab === "configuradas" && (<>
      {/* Tarjetas de estado (tocar = filtrar) */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 10 }}>
        {kpis.map(({ key, Icon }) => {
          const t = tonoEstado(key);
          const activo = estadoFiltro === key;
          const v = Number(conteoEstados[key]) || 0;
          return (
            <button key={key} type="button" onClick={() => { setPage(1); setEstadoFiltro(activo ? "" : key); }}
              title={activo ? "Quitar filtro" : `Ver solo ${t.label}`}
              style={{ ...s.card, padding: activo ? "13px 15px" : "14px 16px", display: "flex", alignItems: "center", gap: 12, cursor: "pointer", textAlign: "left",
                border: activo ? `2px solid ${t.dot}` : `1px solid ${c.borde}` }}>
              <span style={{ width: 38, height: 38, borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "center", background: t.bg, color: isDark ? t.text : t.dot, flexShrink: 0 }}>
                <Icon width={18} height={18} />
              </span>
              <span style={{ minWidth: 0 }}>
                <span style={{ display: "block", fontSize: 22, fontWeight: 800, color: c.texto, lineHeight: 1.1, fontVariantNumeric: "tabular-nums" }}>{v.toLocaleString("es-PE")}</span>
                <span style={{ display: "block", fontSize: 12, color: c.sub, marginTop: 2 }}>{t.label} · {Math.round((v / totalEstados) * 100)}%</span>
              </span>
            </button>
          );
        })}
      </div>

      {/* Filtros */}
      <div style={{ ...s.card, padding: 12, display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
        <form onSubmit={e => { e.preventDefault(); setPage(1); setBusqueda(busquedaInput.trim()); }} style={{ flex: "2 1 260px", position: "relative", display: "flex" }}>
          <Ico.search width={15} height={15} style={{ position: "absolute", left: 11, top: "50%", transform: "translateY(-50%)", color: c.sub }} />
          <input value={busquedaInput} onChange={e => setBusquedaInput(e.target.value)} placeholder="Buscar por nombre, SN o zona y Enter…" style={{ ...s.input, flex: 1, paddingLeft: 34, paddingRight: 32 }} />
          {busqueda && (
            <button type="button" onClick={() => { setBusquedaInput(""); setBusqueda(""); setPage(1); }} title="Limpiar búsqueda"
              style={{ position: "absolute", right: 8, top: "50%", transform: "translateY(-50%)", border: "none", background: "transparent", color: c.sub, cursor: "pointer", display: "flex" }}>
              <Ico.x width={15} height={15} />
            </button>
          )}
        </form>
        <select value={boardFiltro} onChange={e => { setPage(1); setBoardFiltro(e.target.value); }} style={s.select} title="Tarjeta">
          <option value="">Todas las tarjetas</option>
          {facetas.boards.map(b => <option key={b} value={b}>Tarjeta {b}</option>)}
        </select>
        <select value={portFiltro} onChange={e => { setPage(1); setPortFiltro(e.target.value); }} style={s.select} title="Puerto PON">
          <option value="">Todos los puertos</option>
          {facetas.ports.map(p => <option key={p} value={p}>Puerto {p}</option>)}
        </select>
        <select value={zonaFiltro} onChange={e => { setPage(1); setZonaFiltro(e.target.value); }} style={{ ...s.select, maxWidth: 220 }} title="Zona">
          <option value="">Todas las zonas</option>
          {facetas.zonas.map(z => <option key={z} value={z}>{z}</option>)}
        </select>
        <select value={vlanFiltro} onChange={e => { setPage(1); setVlanFiltro(e.target.value); }} style={s.select} title="VLAN del cliente">
          <option value="">Todas las VLAN</option>
          {(facetas.vlans || []).map(v => <option key={v} value={v}>VLAN {v}</option>)}
          <option value="sin">Sin VLAN</option>
        </select>
        {hayFiltros && (
          <button type="button" onClick={() => { setEstadoFiltro(""); setBoardFiltro(""); setPortFiltro(""); setZonaFiltro(""); setVlanFiltro(""); setBusqueda(""); setBusquedaInput(""); setPage(1); }}
            style={{ border: "none", background: "transparent", color: c.acento, fontWeight: 700, fontSize: 12.5, cursor: "pointer" }}>Limpiar filtros</button>
        )}
      </div>

      {error ? <div style={{ ...s.card, padding: 14, color: "#b91c1c", fontWeight: 600 }}>{error}</div> : null}

      {/* Tabla */}
      <div style={{ ...s.card, padding: 0, overflow: "hidden" }}>
        <div style={{ overflow: "auto", maxHeight: "calc(100vh - 330px)", minHeight: 240 }}>
          <table style={{ width: "100%", borderCollapse: "separate", borderSpacing: 0 }}>
            <thead>
              <tr>
                {["Estado", "Cliente", "SN", "PON", "VLAN", "Señal RX", "TX", "Alta", ""].map((h, i) => (
                  <th key={i} style={{ ...s.th, textAlign: i === 5 || i === 6 ? "right" : "left" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {cargando && onus.length === 0 ? (
                <tr><td colSpan={9} style={{ ...s.td, textAlign: "center", padding: 48, color: c.sub }}>Cargando…</td></tr>
              ) : total === 0 && !error ? (
                <tr><td colSpan={9} style={{ ...s.td, textAlign: "center", padding: 48, color: c.sub }}>
                  Leyendo la OLT por primera vez (unos minutos). Se llena solo, no hace falta recargar.
                </td></tr>
              ) : onus.length === 0 ? (
                <tr><td colSpan={9} style={{ ...s.td, textAlign: "center", padding: 48, color: c.sub }}>Sin resultados con estos filtros.</td></tr>
              ) : onus.map((o, i) => {
                const t = tonoEstado(o.estado);
                const IconoFila = ESTADO_ICONO[o.estado] || Ico.signal;
                const recien = Boolean(cambiadas[o.sn]);
                const fondoFila = recien ? (o.estado === "online" ? (isDark ? "#0f2e1c" : "#ecfdf5") : (isDark ? "#3a1414" : "#fef2f2")) : "transparent";
                const cambioReciente = o.estadoDesde && (ahora - new Date(o.estadoDesde).getTime()) < 24 * 3600 * 1000;
                const celda = { ...s.td, borderBottom: `1px solid ${c.bordeSuave}` };
                return (
                  <tr key={`${o.sn}-${i}`} onClick={() => setSnSeleccionado(o.sn)}
                    style={{ cursor: "pointer", background: fondoFila, transition: "background .6s" }}
                    onMouseEnter={e => { e.currentTarget.style.background = c.hover; }}
                    onMouseLeave={e => { e.currentTarget.style.background = fondoFila; }}>
                    <td style={{ ...celda, width: 1, whiteSpace: "nowrap" }}>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "4px 10px 4px 8px", borderRadius: 99, background: t.bg, color: t.text, fontSize: 12, fontWeight: 700 }}>
                        <IconoFila width={13} height={13} style={{ color: isDark ? t.text : t.dot }} />
                        {ETIQUETA_CORTA[o.estado] || t.label}
                      </span>
                    </td>
                    <td style={{ ...celda, minWidth: 220 }}>
                      <div style={{ fontWeight: 600, lineHeight: 1.3 }}>{o.nombre || <span style={{ color: c.tenue }}>Sin nombre</span>}</div>
                      <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 3, flexWrap: "wrap" }}>
                        {o.zona && <span style={{ fontSize: 11, fontWeight: 600, color: c.sub, background: isDark ? "#1e2c45" : "#f1f5f9", padding: "1px 7px", borderRadius: 6 }}>{o.zona}</span>}
                        {cambioReciente && (
                          <span style={{ fontSize: 11, fontWeight: 600, color: t.text }}>
                            {ETIQUETA_CORTA[o.estado] || t.label} {hace(o.estadoDesde)}{o.estadoAnterior && ETIQUETA_CORTA[o.estadoAnterior] ? ` · antes ${ETIQUETA_CORTA[o.estadoAnterior]}` : ""}
                          </span>
                        )}
                      </div>
                    </td>
                    <td style={{ ...celda, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 12, color: c.sub, whiteSpace: "nowrap" }}>{o.sn}</td>
                    <td style={{ ...celda, whiteSpace: "nowrap" }}>
                      {o.board != null ? (
                        <span style={{ fontSize: 12, color: c.texto, fontWeight: 600 }}>0/{o.board}/{o.port}<span style={{ color: c.sub, fontWeight: 500 }}> · #{o.onuId}</span></span>
                      ) : <span style={{ color: c.tenue }}>—</span>}
                    </td>
                    <td style={{ ...celda, whiteSpace: "nowrap" }} title="VLAN del cliente (service-port en la OLT)">
                      {o.vlan != null ? (
                        <span style={{ display: "inline-block", fontSize: 12, fontWeight: 700, fontVariantNumeric: "tabular-nums", padding: "2px 8px", borderRadius: 6, color: isDark ? "#c7d2fe" : "#3730a3", background: isDark ? "#1e1b4b" : "#eef2ff" }}>{o.vlan}</span>
                      ) : <span style={{ color: c.tenue }} title="Sin service-port del cliente (o todavía no se leyó)">—</span>}
                    </td>
                    <td style={{ ...celda, textAlign: "right", whiteSpace: "nowrap" }}>
                      {o.rxPower != null ? (
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                          <span style={{ fontVariantNumeric: "tabular-nums", fontWeight: 600, color: colorSenalRx(o.rxPower) }}>{o.rxPower.toFixed(2)}</span>
                          {barrasSenal(o.rxPower)}
                        </span>
                      ) : <span style={{ color: c.tenue }}>—</span>}
                    </td>
                    <td style={{ ...celda, textAlign: "right", fontVariantNumeric: "tabular-nums", color: c.sub, whiteSpace: "nowrap" }}>{o.txPower != null ? o.txPower.toFixed(2) : "—"}</td>
                    <td style={{ ...celda, fontSize: 12, color: c.sub, whiteSpace: "nowrap" }}>{o.fechaAutorizacion || "—"}</td>
                    <td style={{ ...celda, width: 24, color: c.tenue }}><Ico.chevronRight width={15} height={15} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {/* Paginación */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", padding: "10px 14px", borderTop: `1px solid ${c.borde}`, fontSize: 12.5, color: c.sub }}>
          <span>
            {total ? <>Mostrando <strong style={{ color: c.texto }}>{(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)}</strong> de <strong style={{ color: c.texto }}>{total.toLocaleString("es-PE")}</strong></> : "—"}
          </span>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <button type="button" disabled={page <= 1} onClick={() => setPage(p => Math.max(1, p - 1))}
              style={{ ...s.input, padding: "6px 12px", cursor: page <= 1 ? "default" : "pointer", opacity: page <= 1 ? 0.45 : 1 }}>‹ Anterior</button>
            <span style={{ minWidth: 70, textAlign: "center" }}>{page} / {totalPages}</span>
            <button type="button" disabled={page >= totalPages} onClick={() => setPage(p => Math.min(totalPages, p + 1))}
              style={{ ...s.input, padding: "6px 12px", cursor: page >= totalPages ? "default" : "pointer", opacity: page >= totalPages ? 0.45 : 1 }}>Siguiente ›</button>
          </div>
        </div>
      </div>
      </>)}

      {snSeleccionado && <FichaOnuDrawer sn={snSeleccionado} onClose={() => setSnSeleccionado(null)} isDark={isDark} />}
    </div>
  );
}
