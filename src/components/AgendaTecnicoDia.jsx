// Agenda del dia del tecnico dentro del formulario de orden (09-dic).
// Junta las ordenes de Americanet y DIM (Luis y Cristian trabajan en ambas): de la otra
// empresa solo se ve tipo, nodo, hora y estado. Muestra la barra del dia, los huecos libres
// (se tocan para elegir la hora), la linea de "ahora" y avisa si la hora elegida choca.
// La base bloquea igual el choque (trigger ordenes_validar_horario); este aviso ademas
// mira la otra empresa: onChoque(texto | null) para que el formulario no deje guardar.
import { useEffect, useMemo, useState } from "react";
import { supabase } from "../supabaseClient";

const BASES = {
  Americanet: { url: "https://vgwbqbzpjlbkmxtfghdm.supabase.co", key: "sb_publishable_sC_66p4UKHUudDVyWyNcyA_bkrl_J2_" },
  DIM: { url: "https://dqrhfrbjbgjqiofijoxh.supabase.co", key: "sb_publishable_OlqQuf2PAcPCa-FvcnfEVg_PsNKEINR" },
};
const PROPIA = /dqrhfrbjbgjqiofijoxh/.test(String(supabase?.supabaseUrl || supabase?.rest?.url || "")) ? "DIM" : "Americanet";
const OTRA = PROPIA === "DIM" ? "Americanet" : "DIM";
const JORNADA = { ini: 8 * 60, fin: 18 * 60 };

const aMin = (h) => { const m = String(h || "").match(/^(\d{1,2}):(\d{2})/); return m ? +m[1] * 60 + +m[2] : null; };
const aHora = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const h12 = (m) => `${Math.floor(m / 60) % 12 || 12}:${String(m % 60).padStart(2, "0")} ${m < 720 ? "a. m." : "p. m."}`;
const h12c = (m) => `${Math.floor(m / 60) % 12 || 12}${m % 60 ? ":" + String(m % 60).padStart(2, "0") : ""}${m < 720 ? "a" : "p"}`;
const minutosTipo = (t) => { const s = String(t || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, ""); return s.startsWith("instalacion") || s.startsWith("traslado") ? 120 : 60; };
const tipoCorto = (t) => String(t || "").replace(/ Internet$/, "").replace(/^Incidencia$/, "Avería").replace(/^Instalacion/, "Instalación");
const durTxt = (m) => (m >= 60 ? `${m % 60 ? (m / 60).toFixed(1) : m / 60} h` : `${m} min`);
const hoyISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const diaLargo = (iso) => new Date(iso + "T12:00:00").toLocaleDateString("es-PE", { weekday: "long", day: "2-digit", month: "short" });
const abierta = (o) => /^(pendiente|en proceso)$/i.test(o.estado || "") && !o.porCoordinar;

const cache = new Map();
async function leerDia(tecnico, fecha) {
  const k = `${tecnico}|${fecha}`;
  const c = cache.get(k);
  if (c && Date.now() - c.t < 20000) return c.d;
  const campos = "id,codigo,nombre,tipo_actuacion,orden_tipo,nodo,hora,estado,por_coordinar_desde";
  const propia = supabase.from("ordenes").select(campos).eq("tecnico", tecnico).eq("fecha_actuacion", fecha).neq("estado", "Cancelada").limit(200)
    .then(({ data, error }) => { if (error) throw error; return data || []; });
  const { url, key } = BASES[OTRA];
  const otra = fetch(`${url}/rest/v1/ordenes?select=tipo_actuacion,orden_tipo,nodo,hora,estado,por_coordinar_desde&tecnico=eq.${encodeURIComponent(tecnico)}&fecha_actuacion=eq.${fecha}&estado=neq.Cancelada&limit=200`, { headers: { apikey: key, Authorization: `Bearer ${key}` } })
    .then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const [a, b] = await Promise.all([propia, otra]);
  const fila = (o, empresa) => ({ ...o, empresa, propia: empresa === PROPIA, tipo: o.tipo_actuacion || o.orden_tipo || "", minutos: minutosTipo(o.tipo_actuacion || o.orden_tipo), porCoordinar: !!o.por_coordinar_desde, hora: o.hora ? String(o.hora).slice(0, 5) : "" });
  const d = { ordenes: [...a.map((o) => fila(o, PROPIA)), ...(b || []).map((o) => fila(o, OTRA))].sort((x, y) => (x.hora || "99").localeCompare(y.hora || "99")), otraOk: b !== null };
  cache.set(k, { t: Date.now(), d });
  return d;
}

const choques = (ords, ini, dur) => ords.filter((o) => { const a = aMin(o.hora); return a != null && a < ini + dur && ini < a + o.minutos; });
function huecosLibres(ords, dur, fecha) {
  let desde = JORNADA.ini;
  if (fecha === hoyISO()) { const d = new Date(); desde = Math.max(desde, Math.ceil((d.getHours() * 60 + d.getMinutes()) / 30) * 30); }
  const out = [];
  for (let m = desde; m + dur <= JORNADA.fin; m += 30) {
    if (choques(ords, m, dur).length) continue;
    const u = out[out.length - 1];
    if (u && u.ultimo === m - 30) { u.ultimo = m; u.fin = m + dur; } else out.push({ ini: m, ultimo: m, fin: m + dur });
  }
  return out;
}

export default function AgendaTecnicoDia({ tecnico, fecha, hora, tipo, excluirId, onHora, onChoque, isDark }) {
  const [d, setD] = useState(null);
  const [cargando, setCargando] = useState(false);
  const [ahora, setAhora] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setAhora(new Date()), 60000); return () => clearInterval(t); }, []);
  useEffect(() => {
    if (!tecnico || !/^\d{4}-\d{2}-\d{2}$/.test(fecha || "")) { setD(null); return; }
    let vivo = true;
    setCargando(true);
    leerDia(tecnico, fecha).then((r) => vivo && setD(r)).catch((e) => vivo && setD({ error: e.message || "No se pudo leer la agenda" })).finally(() => vivo && setCargando(false));
    return () => { vivo = false; };
  }, [tecnico, fecha]);

  const dur = minutosTipo(tipo);
  const ordenes = useMemo(() => (d?.ordenes || []).filter((o) => !(excluirId && o.propia && String(o.id) === String(excluirId))), [d, excluirId]);
  const activas = ordenes.filter(abierta);
  const conHora = activas.filter((o) => o.hora);
  const sel = aMin(hora);
  const choc = sel != null ? choques(conHora, sel, dur) : [];
  const huecos = d && !d.error ? huecosLibres(conHora, dur, fecha) : [];
  const textoChoque = choc.length ? `Choque de horario: ${String(tecnico).split(" ")[0]} ya tiene ${choc.map((o) => `${o.propia ? o.codigo || "una orden" : "una orden de " + o.empresa} (${tipoCorto(o.tipo)}) de ${h12(aMin(o.hora))} a ${h12(aMin(o.hora) + o.minutos)}`).join(" y ")}.${huecos[0] ? ` Próximo hueco libre: ${h12(huecos[0].ini)}.` : " No queda hueco ese día."}` : null;
  useEffect(() => { onChoque?.(textoChoque); }, [textoChoque]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!tecnico || !fecha) return null;
  let ini = JORNADA.ini, fin = JORNADA.fin;
  for (const o of [...conHora, ...(sel != null ? [{ hora, minutos: dur }] : [])]) { const a = aMin(o.hora); ini = Math.min(ini, Math.floor(a / 60) * 60); fin = Math.max(fin, Math.ceil((a + o.minutos) / 60) * 60); }
  const pct = (m) => `${((Math.min(Math.max(m, ini), fin) - ini) / (fin - ini)) * 100}%`;
  const ancho = (a, b) => `calc(${pct(b)} - ${pct(a)})`;
  const marcas = []; for (let m = Math.ceil(ini / 60) * 60; m <= fin; m += 60) marcas.push(m);
  const ocupado = conHora.reduce((s, o) => s + o.minutos, 0);
  const minAhora = ahora.getHours() * 60 + ahora.getMinutes();
  const tocar = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const m = Math.round((ini + ((e.clientX - r.left) / r.width) * (fin - ini)) / 30) * 30;
    if (huecos.some((h) => m >= h.ini && m <= h.ultimo)) onHora?.(aHora(m));
  };
  const esAM = (e) => e === "Americanet";
  const hayDos = ordenes.some((o) => !o.propia);

  return (
    <div className={`atd ${isDark ? "oscuro" : ""} ${choc.length ? "choca" : ""}`}>
      <style>{CSS}</style>
      <div className="atd-cab">
        <span className="atd-av">{String(tecnico).charAt(0)}</span>
        <div className="atd-tit">
          <b>{String(tecnico).split(" ")[0]} <span>· {diaLargo(fecha)}</span></b>
          <small>
            {!d ? "Cargando agenda…" : d.error ? "" : <>
              {activas.length ? `${activas.length} trabajo${activas.length > 1 ? "s" : ""}` : "Día libre"}
              {ocupado ? ` · ${durTxt(ocupado)} ocupado` : ""}
              {hayDos ? <span className="atd-dos"><i className="am" /><i className="dim" /> AM + DIM</span> : null}
            </>}
          </small>
        </div>
        {cargando ? <span className="atd-gira" /> : null}
      </div>
      {d?.error ? <p className="atd-err">{d.error}</p> : d && (
        <>
          <div className="atd-barra" onClick={tocar} title="Toca un espacio libre para elegir esa hora">
            {marcas.map((m) => <span key={m} className="atd-guia" style={{ left: pct(m) }} />)}
            {huecos.map((h, i) => <span key={"h" + i} className="atd-libre" style={{ left: pct(h.ini), width: ancho(h.ini, h.fin) }} />)}
            {conHora.map((o, i) => { const a = aMin(o.hora); return (
              <span key={i} className={`atd-blq ${esAM(o.empresa) ? "am" : "dim"} ${choc.includes(o) ? "cruce" : ""} ${o.estado === "En Proceso" ? "curso" : ""}`} style={{ left: pct(a), width: ancho(a, a + o.minutos) }} title={`${h12(a)} – ${h12(a + o.minutos)} · ${tipoCorto(o.tipo)} · ${o.nodo || ""}`}>
                <em>{h12c(a)} {tipoCorto(o.tipo)}</em>
              </span>); })}
            {fecha === hoyISO() && minAhora > ini && minAhora < fin ? <span className="atd-ahora" style={{ left: pct(minAhora) }} /> : null}
            {sel != null ? <span key={hora} className={`atd-sel ${choc.length ? "cruce" : ""}`} style={{ left: pct(sel), width: ancho(sel, sel + dur) }}><em>{choc.length ? "Choca" : "Nueva"}</em></span> : null}
          </div>
          <div className="atd-eje">{marcas.map((m) => <span key={m} style={{ left: pct(m) }}>{h12c(m)}</span>)}</div>

          {choc.length ? <p className="atd-aviso">⚠️ <span>No se puede guardar: se cruza con {choc.map((o) => `${tipoCorto(o.tipo).toLowerCase()} de ${h12(aMin(o.hora))} a ${h12(aMin(o.hora) + o.minutos)}${o.propia ? "" : ` (${o.empresa})`}`).join(" y ")}.</span></p> : null}

          <div className="atd-huecos">
            {huecos.length ? <>
              <span className="atd-huecos-t">✨ Huecos de {durTxt(dur)}</span>
              {huecos.slice(0, 4).map((h, i) => { const on = sel != null && sel >= h.ini && sel <= h.ultimo; return (
                <button key={i} type="button" className={`atd-chip ${i === 0 ? "primero" : ""} ${on ? "on" : ""}`} onClick={() => onHora?.(aHora(h.ini))}>
                  {i === 0 && !on ? <b>Próximo</b> : null}{h12(h.ini)}{h.ultimo > h.ini ? <small> · hasta {h12(h.ultimo)}</small> : null}
                </button>); })}
            </> : <span className="atd-lleno">⚠️ No queda un hueco de {durTxt(dur)} ese día: elige otra fecha u otro técnico</span>}
            {!d.otraOk ? <span className="atd-tenue">· sin datos de {OTRA}</span> : null}
          </div>

          {ordenes.length ? (
            <ul className="atd-lista">
              {ordenes.map((o, i) => { const a = aMin(o.hora); const hecha = /liquid|complet/i.test(o.estado || ""); return (
                <li key={i} className={`${esAM(o.empresa) ? "am" : "dim"} ${choc.includes(o) ? "cruce" : ""} ${hecha ? "hecha" : ""}`} style={{ animationDelay: `${i * 40}ms` }}>
                  <span className="atd-h">{a != null ? <>{h12(a)}<small>{h12(a + o.minutos)}</small></> : o.porCoordinar ? "por coordinar" : "sin hora"}</span>
                  <span className="atd-txt"><b>{tipoCorto(o.tipo)}</b><i className={`atd-emp ${esAM(o.empresa) ? "am" : "dim"}`}>{esAM(o.empresa) ? "AM" : "DIM"}</i><small>{o.nodo || "—"}{o.propia && o.nombre ? ` · ${o.nombre}` : ""}{o.propia && o.codigo ? ` · ${o.codigo}` : ""}</small></span>
                  <span className={`atd-est ${hecha ? "ok" : o.estado === "En Proceso" ? "curso" : ""}`}>{hecha ? "Hecha" : o.estado === "En Proceso" ? "En curso" : o.estado}</span>
                </li>); })}
            </ul>
          ) : null}
        </>
      )}
    </div>
  );
}

const CSS = `
.atd { --p:#fff; --b:#e2e8f0; --t:#0f172a; --s:#64748b; --g:#f1f5f9; --ac:#2563eb; --am:#2563eb; --dim:#059669; --r:#e5484d; --v:#10b981;
  display:grid; gap:10px; padding:14px; margin-top:8px; border-radius:16px; border:1px solid var(--b); color:var(--t); font-size:12.5px;
  background:linear-gradient(180deg, color-mix(in srgb, var(--ac) 4%, var(--p)), var(--p) 70%); box-shadow:0 1px 2px rgba(0,0,0,.04), 0 8px 24px -18px rgba(0,0,0,.3); animation:atd-in .28s ease-out; transition:border-color .25s, box-shadow .25s; }
.atd.oscuro { --p:#111a2e; --b:#24324d; --t:#e2e8f0; --s:#93a2bd; --g:#1a2540; --ac:#5b8cff; --am:#5b8cff; --dim:#2bc48a; --r:#ff6b70; }
.atd.choca { border-color:color-mix(in srgb, var(--r) 60%, var(--b)); box-shadow:0 0 0 3px color-mix(in srgb, var(--r) 14%, transparent); }
@keyframes atd-in { from { opacity:0; transform:translateY(4px); } to { opacity:1; transform:none; } }
.atd-cab { display:flex; align-items:center; gap:10px; }
.atd-av { width:34px; height:34px; border-radius:11px; display:grid; place-items:center; font-weight:700; font-size:14px; color:#fff; background:linear-gradient(135deg,#0f766e,#14b8a6); box-shadow:0 4px 10px -4px #0f766e; flex:none; }
.atd-tit { display:grid; gap:3px; flex:1; min-width:0; }
.atd-tit b { font-size:13.5px; } .atd-tit b span { font-weight:500; color:var(--s); text-transform:capitalize; }
.atd-tit small { color:var(--s); font-size:11.5px; display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.atd-dos { display:inline-flex; align-items:center; gap:3px; padding:1px 7px 1px 4px; border-radius:99px; background:var(--g); color:var(--t); font-weight:600; font-size:10.5px; }
.atd-dos i { width:8px; height:8px; border-radius:50%; display:inline-block; } .atd-dos i.am { background:var(--am); } .atd-dos i.dim { background:var(--dim); margin-left:-5px; box-shadow:0 0 0 1.5px var(--g); }
.atd-gira { width:14px; height:14px; border-radius:50%; border:2px solid var(--b); border-top-color:var(--ac); animation:atd-g .8s linear infinite; }
@keyframes atd-g { to { transform:rotate(360deg); } }
.atd-barra { position:relative; height:40px; border-radius:10px; background:var(--g); overflow:hidden; cursor:pointer; box-shadow:inset 0 1px 2px rgba(0,0,0,.06); }
.atd-guia { position:absolute; top:0; bottom:0; width:1px; background:color-mix(in srgb, var(--s) 18%, transparent); }
.atd-libre { position:absolute; top:4px; bottom:4px; border-radius:7px; background:repeating-linear-gradient(135deg, color-mix(in srgb, var(--v) 16%, transparent) 0 6px, color-mix(in srgb, var(--v) 7%, transparent) 6px 12px); box-shadow:inset 0 0 0 1px color-mix(in srgb, var(--v) 28%, transparent); transition:filter .2s; }
.atd-barra:hover .atd-libre { filter:saturate(1.8); }
.atd-blq { position:absolute; top:4px; bottom:4px; border-radius:7px; display:flex; align-items:center; padding:0 6px; overflow:hidden; color:#fff; box-shadow:0 2px 6px -2px rgba(0,0,0,.3); }
.atd-blq em { font-style:normal; font-size:10.5px; font-weight:600; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.atd-blq.am { background:linear-gradient(135deg, var(--am), color-mix(in srgb, var(--am) 75%, #000)); }
.atd-blq.dim { background:linear-gradient(135deg, var(--dim), color-mix(in srgb, var(--dim) 75%, #000)); }
.atd-blq.curso { box-shadow:0 0 0 2px #f59e0b; }
.atd-blq.cruce { box-shadow:0 0 0 2px var(--r); animation:atd-lat 1.2s ease-in-out infinite; }
@keyframes atd-lat { 50% { filter:brightness(1.25); } }
.atd-ahora { position:absolute; top:0; bottom:0; width:2px; margin-left:-1px; background:var(--r); z-index:3; }
.atd-ahora::before { content:""; position:absolute; top:-1px; left:-3px; width:8px; height:8px; border-radius:50%; background:var(--r); }
.atd-sel { position:absolute; top:1px; bottom:1px; border-radius:9px; border:2px dashed var(--ac); background:color-mix(in srgb, var(--ac) 18%, transparent); z-index:2; display:flex; align-items:flex-end; justify-content:center; animation:atd-pop .25s ease-out; }
.atd-sel em { font-style:normal; font-size:9.5px; font-weight:700; text-transform:uppercase; letter-spacing:.04em; color:var(--ac); }
.atd-sel.cruce { border-color:var(--r); background:color-mix(in srgb, var(--r) 16%, transparent); animation:atd-pop .25s ease-out, atd-tiembla .4s .25s; }
.atd-sel.cruce em { color:var(--r); }
@keyframes atd-pop { from { transform:scaleY(.6); opacity:0; } to { transform:none; opacity:1; } }
@keyframes atd-tiembla { 25% { transform:translateX(-3px); } 75% { transform:translateX(3px); } }
.atd-eje { position:relative; height:13px; margin-top:-6px; font-size:10px; color:var(--s); }
.atd-eje span { position:absolute; transform:translateX(-50%); white-space:nowrap; } .atd-eje span:first-child { transform:none; } .atd-eje span:last-child { transform:translateX(-100%); }
.atd-aviso { display:flex; gap:8px; margin:0; padding:9px 11px; border-radius:11px; background:color-mix(in srgb, var(--r) 11%, transparent); color:var(--r); font-weight:600; line-height:1.35; animation:atd-in .2s ease-out; }
.atd-err { margin:0; color:var(--r); }
.atd-huecos { display:flex; align-items:center; gap:6px; flex-wrap:wrap; }
.atd-huecos-t { font-size:11px; font-weight:600; color:var(--s); margin-right:2px; }
.atd-chip { display:inline-flex; align-items:center; gap:5px; padding:5px 10px; border-radius:99px; border:1px solid color-mix(in srgb, var(--v) 35%, var(--b)); background:color-mix(in srgb, var(--v) 8%, var(--p)); color:var(--t); font:600 12px inherit; font-family:inherit; cursor:pointer; transition:transform .12s, box-shadow .15s, background .15s; }
.atd-chip:hover { transform:translateY(-1px); box-shadow:0 4px 10px -6px var(--v); }
.atd-chip small { font-weight:500; color:var(--s); font-size:10.5px; }
.atd-chip b { font-size:9.5px; text-transform:uppercase; letter-spacing:.04em; padding:1px 6px; border-radius:99px; background:var(--v); color:#fff; }
.atd-chip.primero { border-color:var(--v); }
.atd-chip.on { background:var(--v); border-color:var(--v); color:#fff; } .atd-chip.on small { color:rgba(255,255,255,.85); }
.atd-lleno { color:#b45309; font-weight:600; } .atd.oscuro .atd-lleno { color:#fbbf24; }
.atd-tenue { color:var(--s); font-size:11px; }
.atd-lista { list-style:none; margin:0; padding:0; display:grid; gap:5px; }
.atd-lista li { display:grid; grid-template-columns:72px 1fr auto; align-items:center; gap:10px; padding:7px 10px 7px 12px; border-radius:10px; background:color-mix(in srgb, var(--g) 70%, transparent); position:relative; overflow:hidden; animation:atd-in .25s ease-out backwards; }
.atd-lista li::before { content:""; position:absolute; left:0; top:0; bottom:0; width:3px; }
.atd-lista li.am::before { background:var(--am); } .atd-lista li.dim::before { background:var(--dim); }
.atd-lista li.hecha { opacity:.5; } .atd-lista li.cruce { background:color-mix(in srgb, var(--r) 10%, transparent); } .atd-lista li.cruce .atd-h { color:var(--r); }
.atd-h { display:grid; font-weight:650; font-size:12px; line-height:1.2; font-variant-numeric:tabular-nums; white-space:nowrap; } .atd-h small { font-weight:500; font-size:10.5px; color:var(--s); }
.atd-txt { display:grid; grid-template-columns:auto auto 1fr; align-items:center; column-gap:6px; min-width:0; }
.atd-txt small { grid-column:1 / -1; color:var(--s); font-size:11px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.atd-emp { font-style:normal; font-size:9.5px; font-weight:700; padding:1px 6px; border-radius:6px; }
.atd-emp.am { background:color-mix(in srgb, var(--am) 15%, transparent); color:var(--am); } .atd-emp.dim { background:color-mix(in srgb, var(--dim) 15%, transparent); color:var(--dim); }
.atd-est { font-size:10.5px; font-weight:600; padding:2px 8px; border-radius:99px; background:var(--g); color:var(--s); white-space:nowrap; }
.atd-est.curso { background:color-mix(in srgb, #f59e0b 18%, transparent); color:#b45309; } .atd-est.ok { background:color-mix(in srgb, var(--v) 16%, transparent); color:#047857; }
.atd.oscuro .atd-est.curso { color:#fbbf24; } .atd.oscuro .atd-est.ok { color:#6ee7b7; }
`;
