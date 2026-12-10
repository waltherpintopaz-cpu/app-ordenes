// 10-dic-2026: permiso EXCEPCIONAL (solo administrador) para que el tecnico edite una liquidacion pasada
// desde su app. Tabla liquidacion_permisos_edicion (liquidacion_id, hasta, otorgado_por, motivo, revocado_at, usado_at).
// La app del tecnico (AM v421 / DIM v119) muestra "Editar (permiso hasta ...)" mientras este vigente.
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { supabase } from "../supabaseClient";

const DURACIONES = [
  { k: "hoy", t: "Hasta hoy 11:59 p. m." },
  { k: "24", t: "24 horas" },
  { k: "48", t: "48 horas" },
  { k: "168", t: "7 días" },
];
const MOTIVOS = ["Corregir materiales", "Corregir equipos / SN", "Agregar fotos", "Corregir datos del cliente", "Corregir resultado"];
const finDeHoyLima = () => {
  const ymd = new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10);
  return new Date(`${ymd}T23:59:00-05:00`);
};
const fmt = (iso) => new Date(iso).toLocaleString("es-PE", { timeZone: "America/Lima", weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

const CSS = `
.pet-fondo{position:fixed;inset:0;background:rgba(15,23,42,.45);backdrop-filter:blur(3px);display:flex;align-items:center;justify-content:center;z-index:9999;animation:pet-in .18s ease}
.pet-modal{width:min(440px,92vw);border-radius:18px;padding:20px;background:#fff;color:#0f172a;box-shadow:0 24px 60px -20px rgba(15,23,42,.45);animation:pet-pop .22s cubic-bezier(.2,.9,.3,1.2)}
.pet-modal.oscuro{background:#111a2e;color:#e6ecf7;border:1px solid #2c3c58}
.pet-cab{display:flex;gap:12px;align-items:flex-start}
.pet-ico{width:38px;height:38px;border-radius:12px;display:grid;place-items:center;background:linear-gradient(135deg,#f59e0b,#f97316);color:#fff;font-size:18px;flex-shrink:0}
.pet-tit{font-weight:800;font-size:15.5px}
.pet-sub{font-size:12.5px;opacity:.7;margin-top:2px}
.pet-lbl{font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:.05em;opacity:.65;margin:14px 0 6px}
.pet-chips{display:flex;flex-wrap:wrap;gap:6px}
.pet-chip{padding:6px 11px;border-radius:999px;border:1px solid #e2e8f0;background:transparent;color:inherit;font-size:12.5px;font-weight:600;cursor:pointer;transition:all .15s}
.oscuro .pet-chip{border-color:#2c3c58}
.pet-chip:hover{border-color:#f59e0b}
.pet-chip.sel{background:#f59e0b;border-color:#f59e0b;color:#fff}
.pet-in{width:100%;box-sizing:border-box;margin-top:8px;padding:9px 11px;border-radius:10px;border:1px solid #e2e8f0;background:transparent;color:inherit;font-size:13px}
.oscuro .pet-in{border-color:#2c3c58}
.pet-activo{margin-top:14px;padding:10px 12px;border-radius:12px;background:rgba(16,185,129,.1);border:1px solid rgba(16,185,129,.35);font-size:12.5px;display:flex;justify-content:space-between;gap:10px;align-items:center}
.pet-pie{display:flex;justify-content:flex-end;gap:8px;margin-top:18px}
.pet-btn{padding:8px 14px;border-radius:10px;border:none;font-weight:700;font-size:13px;cursor:pointer}
.pet-btn.sec{background:transparent;color:inherit;opacity:.75}
.pet-btn.pri{background:linear-gradient(135deg,#f59e0b,#f97316);color:#fff;box-shadow:0 6px 16px -8px #f97316}
.pet-btn.pri:disabled{opacity:.5;cursor:default}
.pet-btn.rojo{background:transparent;color:#dc2626;border:1px solid rgba(220,38,38,.35);padding:5px 10px;font-size:12px}
.pet-disp{display:inline-flex;align-items:center;gap:5px;padding:5px 10px;border-radius:8px;font-size:11px;font-weight:700;cursor:pointer;border:1px solid #fcd34d;background:#fffbeb;color:#b45309;transition:transform .12s}
.pet-disp:hover{transform:translateY(-1px)}
.pet-disp.oscuro{background:#2a2213;border-color:#7c5a12;color:#fbbf24}
.pet-disp.on{border-color:#6ee7b7;background:#ecfdf5;color:#047857}
.pet-disp.on.oscuro{background:#0f2a22;border-color:#1f6b52;color:#6ee7b7}
@keyframes pet-in{from{opacity:0}to{opacity:1}}
@keyframes pet-pop{from{opacity:0;transform:translateY(8px) scale(.97)}to{opacity:1;transform:none}}
`;

export function BotonPermisoTecnico({ liquidacion, usuario, isDark = false, compacto = false, cargarAlMontar = false }) {
  const id = Number(liquidacion?.id) || null;
  const tecnico = String(liquidacion?.tecnicoLiquida || liquidacion?.tecnico || liquidacion?.tecnico_liquida || "").trim();
  const codigo = String(liquidacion?.codigo || liquidacion?.codigo_orden || "").trim();
  const [abierto, setAbierto] = useState(false);
  const [activo, setActivo] = useState(null);
  const [dur, setDur] = useState("24");
  const [motivo, setMotivo] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState("");

  const cargar = useCallback(async () => {
    if (!id) return;
    const { data } = await supabase.from("liquidacion_permisos_edicion").select("id,hasta,otorgado_por,motivo,usado_at")
      .eq("liquidacion_id", id).is("revocado_at", null).gt("hasta", new Date().toISOString()).order("hasta", { ascending: false }).limit(1);
    setActivo(data?.[0] || null);
  }, [id]);
  useEffect(() => { if (cargarAlMontar) void cargar(); }, [cargarAlMontar, cargar]);
  useEffect(() => { if (abierto) { setError(""); void cargar(); } }, [abierto, cargar]);

  async function dar() {
    if (!motivo.trim()) return setError("Elige o escribe el motivo.");
    setGuardando(true); setError("");
    const hasta = dur === "hoy" ? finDeHoyLima() : new Date(Date.now() + Number(dur) * 3600000);
    const { error: e } = await supabase.from("liquidacion_permisos_edicion").insert({
      liquidacion_id: id, codigo, tecnico, hasta: hasta.toISOString(), otorgado_por: usuario?.nombre || "Administrador", motivo: motivo.trim().slice(0, 200),
    });
    setGuardando(false);
    if (e) return setError(e.message);
    await cargar();
    setAbierto(false);
  }
  async function quitar() {
    if (!activo?.id) return;
    setGuardando(true);
    await supabase.from("liquidacion_permisos_edicion").update({ revocado_at: new Date().toISOString() }).eq("liquidacion_id", id).is("revocado_at", null);
    setGuardando(false);
    setActivo(null);
  }
  if (!id) return null;

  return (
    <>
      <style>{CSS}</style>
      <button type="button" className={`pet-disp ${activo ? "on" : ""} ${isDark ? "oscuro" : ""}`} onClick={(e) => { e.stopPropagation(); setAbierto(true); }}
        title={activo ? `El técnico puede editarla hasta ${fmt(activo.hasta)}` : "Dar permiso al técnico para editar esta liquidación desde su app"}>
        🔓 {activo ? (compacto ? "Permiso activo" : `Técnico puede editar · hasta ${fmt(activo.hasta)}`) : compacto ? "Permiso téc." : "Permitir editar al técnico"}
      </button>
      {abierto && createPortal(
        <div className="pet-fondo" onClick={() => setAbierto(false)}>
          <div className={`pet-modal ${isDark ? "oscuro" : ""}`} onClick={(e) => e.stopPropagation()}>
            <div className="pet-cab">
              <div className="pet-ico">🔓</div>
              <div>
                <div className="pet-tit">Permitir editar al técnico</div>
                <div className="pet-sub">{codigo || `Liquidación #${id}`}{tecnico ? ` · ${tecnico}` : ""}</div>
              </div>
            </div>
            {activo && (
              <div className="pet-activo">
                <span>✅ Ya tiene permiso hasta <b>{fmt(activo.hasta)}</b>{activo.otorgado_por ? ` (dado por ${activo.otorgado_por})` : ""}{activo.usado_at ? " · ya la editó" : ""}</span>
                <button type="button" className="pet-btn rojo" disabled={guardando} onClick={quitar}>Quitar</button>
              </div>
            )}
            <div className="pet-lbl">{activo ? "Extender / dar de nuevo" : "¿Por cuánto tiempo?"}</div>
            <div className="pet-chips">
              {DURACIONES.map((d) => <button type="button" key={d.k} className={`pet-chip ${dur === d.k ? "sel" : ""}`} onClick={() => setDur(d.k)}>{d.t}</button>)}
            </div>
            <div className="pet-lbl">Motivo</div>
            <div className="pet-chips">
              {MOTIVOS.map((m) => <button type="button" key={m} className={`pet-chip ${motivo === m ? "sel" : ""}`} onClick={() => setMotivo(m)}>{m}</button>)}
            </div>
            <input className="pet-in" value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="u otro motivo…" />
            <div className="pet-sub" style={{ marginTop: 10 }}>El técnico verá <b>“Editar”</b> en esta liquidación de su historial (app actualizada). Solo puede editar las suyas; se conserva la fecha original.</div>
            {error && <div style={{ color: "#dc2626", fontSize: 12.5, marginTop: 8 }}>{error}</div>}
            <div className="pet-pie">
              <button type="button" className="pet-btn sec" onClick={() => setAbierto(false)}>Cerrar</button>
              <button type="button" className="pet-btn pri" disabled={guardando} onClick={dar}>{guardando ? "Guardando…" : activo ? "Actualizar permiso" : "Dar permiso"}</button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
