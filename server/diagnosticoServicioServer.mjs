import http from "node:http";
import { RouterOSAPI } from "node-routeros";

const DEFAULT_SUPABASE_URL = "https://vgwbqbzpjlbkmxtfghdm.supabase.co";
const DEFAULT_SUPABASE_ANON_KEY = "sb_publishable_sC_66p4UKHUudDVyWyNcyA_bkrl_J2_";
const DEFAULT_MIKROWISP_API_BASE = "https://americanet.club/api/v1";
const DEFAULT_MIKROWISP_TOKEN = "LzNXSERnUHBMMS91b0NzUGFTVkFkZz09";
const DEFAULT_MIKROWISP_NOD04_API_BASE = "https://app.dimfiber.com/api/v1";
const DEFAULT_MIKROWISP_NOD04_TOKEN = "THlaZzQ2UEQ2dHEyUjFBTkdIQ2UzUT09";
const DEFAULT_SMARTOLT_API_BASE = "https://americanet.smartolt.com/api";
const WISPRO_BASE = "https://www.cloud.wispro.co/api/v1";
const DEFAULT_SMARTOLT_TOKEN = "0cb1ad391ea4458cab6efe97769c761d";
const DEFAULT_CHATWOOT_BASE = "https://chat.americanet.club";
const DEFAULT_CHATWOOT_TOKEN = "Wm9K5UiCrfJPcgFJrWgxftYv";
// Pasarela WhatsApp para avisos al grupo del equipo -- mismo endpoint y
// apikey ya probados en produccion por bot-pagos-comprobante.
const DEFAULT_WA_GRUPO_API = "https://api.americanet.space/message/sendText/premium";
const DEFAULT_WA_GRUPO_APIKEY = "1NhNmO0e1NxlpGIMB9edgIliZApOcRGe";
// Default a 0.0.0.0 (no 127.0.0.1): EasyPanel/Traefik le habla al contenedor
// por la red interna, no por localhost. Un reset del env (ya paso 2 veces)
// que borre DIAGNOSTICO_SERVER_HOST dejaba el servicio inalcanzable aunque
// el proceso siguiera vivo y funcionando -- con este default ya no importa.
const SERVER_HOST = String(process.env.DIAGNOSTICO_SERVER_HOST || "0.0.0.0").trim() || "0.0.0.0";
const SERVER_PORT = Number(process.env.DIAGNOSTICO_SERVER_PORT || 8787) || 8787;
const SUPABASE_URL = String(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || DEFAULT_SUPABASE_URL).trim();
const SUPABASE_ANON_KEY = String(process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON_KEY).trim();
const WA_GRUPO_API = String(process.env.WA_GRUPO_API || DEFAULT_WA_GRUPO_API).trim();
const WA_GRUPO_APIKEY = String(process.env.WA_GRUPO_APIKEY || DEFAULT_WA_GRUPO_APIKEY).trim();
// Reenvio server-a-server del formulario web opcional de instalacion (ver
// FormularioInstalacionEnviar mas abajo) hacia bot-pagos-comprobante -- sin
// default a proposito, ninguno de los dos valores existia antes de este
// feature. BOT_PAGOS_WEBHOOK_SECRET debe ser EXACTAMENTE el mismo valor que
// WEBHOOK_SECRET configurado en el servicio bot-pagos-comprobante.
const BOT_PAGOS_URL = String(process.env.BOT_PAGOS_URL || "").trim().replace(/\/+$/, "");
const BOT_PAGOS_WEBHOOK_SECRET = String(process.env.BOT_PAGOS_WEBHOOK_SECRET || "").trim();
const MIKROWISP_API_BASE =
  String(process.env.MIKROWISP_API_BASE || DEFAULT_MIKROWISP_API_BASE).trim().replace(/\/+$/, "") || DEFAULT_MIKROWISP_API_BASE;
const MIKROWISP_TOKEN = String(process.env.MIKROWISP_TOKEN || DEFAULT_MIKROWISP_TOKEN).trim();
const MIKROWISP_NOD04_API_BASE =
  String(process.env.MIKROWISP_NOD04_API_BASE || DEFAULT_MIKROWISP_NOD04_API_BASE).trim().replace(/\/+$/, "") || DEFAULT_MIKROWISP_NOD04_API_BASE;
const MIKROWISP_NOD04_TOKEN = String(process.env.MIKROWISP_NOD04_TOKEN || DEFAULT_MIKROWISP_NOD04_TOKEN).trim();
const SMARTOLT_API_BASE =
  String(process.env.SMARTOLT_API_BASE || process.env.VITE_API_BASE_URL || DEFAULT_SMARTOLT_API_BASE)
    .trim()
    .replace(/\/+$/, "") || DEFAULT_SMARTOLT_API_BASE;
const SMARTOLT_TOKEN = String(process.env.SMARTOLT_TOKEN || process.env.VITE_SMART_OLT_TOKEN || DEFAULT_SMARTOLT_TOKEN).trim();
const CHATWOOT_BASE = String(process.env.CHATWOOT_BASE || DEFAULT_CHATWOOT_BASE).trim().replace(/\/+$/, "") || DEFAULT_CHATWOOT_BASE;
const CHATWOOT_TOKEN = String(process.env.CHATWOOT_TOKEN || DEFAULT_CHATWOOT_TOKEN).trim();
// Proxy hacia las acciones reales de huawei-olt-signal (reiniciar/eliminar/
// velocidad) -- el token NUNCA va en una VITE_* (esas quedan visibles en el
// bundle publico del navegador, ver historial). Se queda solo server-side
// aca, el frontend le pega a este proxy sin conocer el token.
const HUAWEI_OLT_SNMP_API = String(process.env.HUAWEI_OLT_SNMP_API || "https://huawei-olt-snmp.wolgest.com").trim().replace(/\/+$/, "");
const HUAWEI_ACCION_TOKEN = String(process.env.HUAWEI_ACCION_TOKEN || "").trim();
// Mismo patron que arriba, pero para el servicio VSOL (olt-signal, nodos
// DIM) -- el ACCION_TOKEN de ese servicio protege su /averia-config (guarda
// un bot token de Telegram) y no debe viajar al navegador.
const OLT_SSH_API = String(process.env.OLT_SSH_API || "https://olt-signal-dim.wolgest.com").trim().replace(/\/+$/, "");
// "vsol" (DIM, via OLT_SSH_API /signal) o "huawei" (Americanet, via
// HUAWEI_OLT_SNMP_API /onu-info) -- ambos devuelven el mismo campo
// "rxPower", asi que el resto de handleActualizarContactoChatwoot no
// necesita saber cual proveedor respondio. Mismo criterio por nodo que ya
// usa el panel web (esNodoOltSsh/NODOS_HUAWEI en SidebarApp.jsx): Nod_01/02/03
// son Huawei (OLT propia de Americanet), el resto es VSOL (olt-signal-dim).
const OLT_SIGNAL_PROVIDER = String(process.env.OLT_SIGNAL_PROVIDER || "vsol").trim().toLowerCase();
const NODOS_HUAWEI = new Set(["Nod_01", "Nod_02", "Nod_03"]);
const proveedorSenalPorNodo = (nodo) => (NODOS_HUAWEI.has(String(nodo || "")) ? "huawei" : "vsol");
const VSOL_ACCION_TOKEN = String(process.env.VSOL_ACCION_TOKEN || "").trim();
// La key de OpenAI NUNCA debe vivir en el navegador (antes estaba en varios
// paneles como VITE_OPENAI_KEY, 100% extraible del bundle publico -- ver
// auditoria de seguridad, 2026-09-28). Ahora solo vive aca, server-side.
const OPENAI_API_KEY = String(process.env.OPENAI_API_KEY || "").trim();
const VPN_ADMIN_API = String(process.env.VPN_ADMIN_API || "http://185.173.110.145:7700").trim().replace(/\/+$/, "");
const VPN_ADMIN_SECRET = String(process.env.VPN_ADMIN_SECRET || "").trim();
const MIKROTIK_ROUTERS_TABLE = "mikrotik_routers";
const MIKROTIK_NODO_ROUTER_TABLE = "mikrotik_nodo_router";
const MOROSOS_ADDRESS_LIST = String(process.env.MIKROTIK_MOROSOS_LIST || "morosos").trim() || "morosos";

// Mismas reglas que ya usa el frontend (SidebarApp.jsx/App.jsx) para sugerir
// usuario/password al crear una orden -- se duplican aca (server) para poder
// generar el lote correlativo con el mismo patron sin depender del frontend.
const NODO_USUARIO_RULES = {
  NOD_01: { prefix: "user", suffix: "@americanet", pad: 0 },
  NOD_02: { prefix: "usuario_", suffix: "", pad: 0 },
  NOD_03: { prefix: "", suffix: "@americanet", pad: 4 },
  NOD_04: { prefix: "user", suffix: "@fiber", pad: 0 },
  NOD_05: { prefix: "", suffix: "@dim", pad: 3 },
  NOD_06: { prefix: "", suffix: "@amnet", pad: 0 },
  NOD_07: { prefix: "Acliente", suffix: "", pad: 0 },
};
const NODO_PASSWORD_RULES = {
  NOD_01: "madrid0021", NOD_02: "speedy2000", NOD_03: "aqp0021",
  NOD_04: "uchumayo0021", NOD_05: "selva0021", NOD_06: "apipa0021",
};

const ROUTERS = {
  tiabaya: {
    id: "tiabaya",
    nombre: "Router Tiabaya",
    host: String(process.env.MIKROTIK_ROUTER_TIABAYA_HOST || "").trim(),
    port: Number(process.env.MIKROTIK_ROUTER_TIABAYA_PORT || 8730) || 8730,
    user: String(process.env.MIKROTIK_ROUTER_TIABAYA_USER || "").trim(),
    password: String(process.env.MIKROTIK_ROUTER_TIABAYA_PASSWORD || "").trim(),
    nodos: ["Nod_01", "Nod_02", "Nod_03"],
  },
  congata: {
    id: "congata",
    nombre: "Router Congata",
    host: String(process.env.MIKROTIK_ROUTER_CONGATA_HOST || "").trim(),
    port: Number(process.env.MIKROTIK_ROUTER_CONGATA_PORT || 8000) || 8000,
    user: String(process.env.MIKROTIK_ROUTER_CONGATA_USER || "").trim(),
    password: String(process.env.MIKROTIK_ROUTER_CONGATA_PASSWORD || "").trim(),
    nodos: ["Nod_04"],
  },
  apipa: {
    id: "apipa",
    nombre: "Router Apipa",
    host: String(process.env.MIKROTIK_ROUTER_APIPA_HOST || "").trim(),
    port: Number(process.env.MIKROTIK_ROUTER_APIPA_PORT || 8730) || 8730,
    user: String(process.env.MIKROTIK_ROUTER_APIPA_USER || "").trim(),
    password: String(process.env.MIKROTIK_ROUTER_APIPA_PASSWORD || "").trim(),
    nodos: ["Nod_06"],
  },
};

const buildEnvRouters = () =>
  Object.fromEntries(
    Object.entries(ROUTERS).map(([key, value]) => [
      key,
      {
        ...value,
        nodos: [...(Array.isArray(value.nodos) ? value.nodos : [])],
      },
    ])
  );

// Excepciones confirmadas por el usuario (2026-09-28): estos 2 numeros
// pelados NO siguen el patron "N -> Nod_0N" normal -- son codigos legacy
// de una numeracion vieja que ya no corresponde al nodo del mismo numero.
const NODO_NUMERO_LEGACY_EXCEPCIONES = { "9": "NOD_01", "10": "NOD_03" };

const normalizeNodo = (value = "") => {
  const base = String(value || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "_");
  if (NODO_NUMERO_LEGACY_EXCEPCIONES[base]) return NODO_NUMERO_LEGACY_EXCEPCIONES[base];
  // Datos legacy: 156 ordenes en Supabase (confirmado 2026-09-28) tienen
  // "nodo" guardado como numero pelado ("1", "5"...) en vez de "Nod_01" --
  // vienen de una importacion vieja. Sin esto, resolveRouterByNodo no
  // encontraba router para esas ordenes ("No hay router configurado para
  // el nodo 1."), aunque el nodo real SI esta configurado.
  if (/^\d+$/.test(base)) return `NOD_${base.padStart(2, "0")}`;
  return base;
};

const normalizeRouterKey = (value = "") =>
  String(value || "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

const findRouterByNodo = (routers, nodo = "") => {
  const key = normalizeNodo(nodo);
  return Object.values(routers || {}).find((router) => router.nodos.some((item) => normalizeNodo(item) === key)) || null;
};

// Cache de /api/ppp-activos (etiquetado por MikroTik): nodo -> { at, data, enVuelo }
const pppActivosCache = new Map();
const leerPppActivos = async (nodo) => {
  const clave = normalizeNodo(nodo);
  const c = pppActivosCache.get(clave);
  if (c?.data && Date.now() - c.at < 2000) return c.data;
  if (c?.enVuelo) return c.enVuelo;
  const enVuelo = (async () => {
    const routers = (await loadRoutersConfigFromSupabase()) || buildEnvRouters();
    const router = findRouterByNodo(routers, nodo);
    if (!router) throw new Error(`No hay router configurado para el nodo ${nodo}.`);
    const configError = buildRouterConfigError(router);
    if (configError) throw new Error(configError);
    const conn = await connectToRouter(router);
    try {
      const filas = await withTimeout(conn.api.write("/ppp/active/print", ["=.proplist=name,uptime"]), 15000, `Listar PPP Active en ${router.nombre}`);
      const usuarios = filas.map((f) => ({ u: String(f.name || "").trim(), up: f.uptime || null })).filter((f) => f.u);
      const data = { total: usuarios.length, usuarios, at: new Date().toISOString() };
      pppActivosCache.set(clave, { at: Date.now(), data, enVuelo: null });
      return data;
    } finally {
      await closeRouterApiSafe(conn.api);
    }
  })();
  pppActivosCache.set(clave, { ...(c || {}), enVuelo });
  try {
    return await enVuelo;
  } finally {
    const actual = pppActivosCache.get(clave);
    if (actual?.enVuelo === enVuelo) pppActivosCache.set(clave, { ...actual, enVuelo: null });
  }
};

const readJsonBody = async (req) => {
  const raw = (await readRawBody(req)).toString("utf8");
  if (!raw.trim()) return {};
  return JSON.parse(raw);
};

const readRawBody = async (req) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
};

const writeJson = (res, status, data) => {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS,DELETE",
    "Access-Control-Allow-Headers": "Content-Type, Accept, X-Token, token, Authorization, X-App-Token",
  });
  res.end(JSON.stringify(data));
};

// Antes cualquiera que conociera la URL de este servidor podia llamar estos
// endpoints sin autenticarse y cortar/activar clientes reales o crear
// credenciales PPPoE en el MikroTik de produccion (hallazgo de auditoria,
// 2026-09-28). Ahora exigen un token compartido que solo conoce el panel,
// enviado como header "X-App-Token" y configurado server-side via
// DIAGNOSTICO_INTERNAL_TOKEN (nunca en una VITE_*, para que no termine en
// el bundle publico -- el panel lo manda pero el valor real solo vive en
// las variables de entorno del backend y del build del panel privado).
const INTERNAL_API_TOKEN = String(process.env.DIAGNOSTICO_INTERNAL_TOKEN || "").trim();
const RUTAS_PROTEGIDAS_INTERNAS = new Set([
  "/api/diagnostico-servicio/suspender",
  "/api/diagnostico-servicio/activar",
  "/api/diagnostico-servicio/habilitar-secret",
  "/api/diagnostico-servicio/cambiar-perfil",
  "/api/diagnostico-servicio/pausa",
  "/api/diagnostico-servicio/crear-secrets-lote",
  "/api/diagnostico-servicio/sync-router",
  "/api/diagnostico-servicio/sync-all",
  "/api/clientes/sincronizar-estados-mikrowisp",
  "/api/cruce-mac-aplicar",
  "/api/clientes/revisar-prorrateos-vencidos",
  "/api/diagnostico-servicio/estado-nodo",
  "/api/diagnostico-servicio/inventario-nodo",
  "/api/diagnostico-servicio/crear-secrets-lista",
]);
const requiereAuthInterna = (req) => RUTAS_PROTEGIDAS_INTERNAS.has(String(req.url || "").split("?")[0]);
const tieneTokenInternoValido = (req) => {
  if (!INTERNAL_API_TOKEN) return false;
  const recibido = String(req.headers["x-app-token"] || "").trim();
  return recibido === INTERNAL_API_TOKEN;
};

const pickFirst = (...values) => {
  for (const value of values) {
    const text = String(value ?? "").trim();
    if (text) return text;
  }
  return "";
};

const buildRouterInfo = (router) => ({
  id: router?.id,
  nombre: router?.nombre,
  host: router?.host,
  port: router?.port,
});

const buildRouterConfigError = (router) => {
  const missing = [];
  if (!router?.host) missing.push("host");
  if (!router?.port) missing.push("port");
  if (!router?.user) missing.push("user");
  if (!router?.password) missing.push("password");
  return missing.length ? `Falta configurar ${missing.join(", ")} para ${router?.nombre || "router"} en .env.diagnostico.local` : "";
};

const formatErrorDetail = (error) => {
  const detail =
    typeof error === "string"
      ? error
      : pickFirst(error?.message, error?.error?.message, error?.error, error?.reason, error?.code, error?.errno);
  return String(detail || "Error desconocido");
};

const withTimeout = async (promise, ms, label) =>
  await Promise.race([
    promise,
    new Promise((_, reject) => {
      setTimeout(() => reject(new Error(`${label} excedió ${ms / 1000}s`)), ms);
    }),
  ]);

const fetchSupabaseRows = async (table, query = "") => {
  const url = `${SUPABASE_URL}/rest/v1/${table}?${query}`;
  const res = await fetch(url, {
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      Accept: "application/json",
    },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Supabase ${table} HTTP ${res.status}: ${text || "sin detalle"}`);
  }
  return res.json();
};

const mergeRouterRow = (base, row = {}) => {
  const port = Number(row?.port);
  return {
    ...(base || {}),
    id: normalizeRouterKey(row?.router_key) || base?.id || normalizeRouterKey(row?.nombre),
    nombre: pickFirst(row?.nombre, base?.nombre),
    host: pickFirst(row?.host, base?.host),
    port: Number.isFinite(port) && port > 0 ? port : base?.port || 8730,
    user: pickFirst(row?.api_user, base?.user),
    password: pickFirst(row?.api_password, base?.password),
    nodos: [...(Array.isArray(base?.nodos) ? base.nodos : [])],
  };
};

const loadRoutersConfigFromSupabase = async () => {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return null;
  try {
    const [routerRows, nodoRows] = await Promise.all([
      fetchSupabaseRows(
        MIKROTIK_ROUTERS_TABLE,
        "select=router_key,nombre,host,port,api_user,api_password,activo&activo=eq.true&order=router_key.asc"
      ),
      fetchSupabaseRows(
        MIKROTIK_NODO_ROUTER_TABLE,
        "select=nodo,router_key,activo&activo=eq.true&order=nodo.asc"
      ),
    ]);

    const routers = buildEnvRouters();
    let hasSupabaseRouters = false;
    (Array.isArray(routerRows) ? routerRows : []).forEach((row) => {
      const key = normalizeRouterKey(row?.router_key);
      if (!key) return;
      const merged = mergeRouterRow(routers[key], row);
      if (!merged.host || !merged.user || !merged.password) return;
      routers[key] = merged;
      hasSupabaseRouters = true;
    });

    const activeMaps = Array.isArray(nodoRows) ? nodoRows : [];
    if (activeMaps.length) {
      Object.values(routers).forEach((router) => {
        router.nodos = [];
      });
      activeMaps.forEach((row) => {
        const key = normalizeRouterKey(row?.router_key);
        const nodo = String(row?.nodo || "").trim();
        if (!key || !nodo || !routers[key]) return;
        routers[key].nodos.push(nodo);
      });
    }

    return hasSupabaseRouters ? routers : null;
  } catch (error) {
    console.warn("No se pudo cargar configuración MikroTik desde Supabase. Se usará .env.", error);
    return null;
  }
};

// Migracion a VLAN 102: originalmente solo clientes de Nod_03, pero ya se
// estan pasando clientes de OTROS nodos tambien a este mismo Mikrotik fisico
// (router_key "nod03_nuevo" -- el nombre quedo de cuando era exclusivo de
// Nod_03, pero ahora es el router VLAN 102 general). El resto de cada nodo
// (VLAN 100 o sin VLAN) sigue en su router de siempre. Se resuelve por VLAN
// del cliente, SIN filtrar por nodo -- antes el chequeo de vlan==102 solo
// corria "if (nodo === NOD_03)", asi que un cliente VLAN 102 de otro nodo
// (ej. Nod_01) caia siempre al router equivocado (el de su nodo de toda la
// vida) y mostraba "Desconectado" aunque estuviera conectado de verdad.
const ROUTER_KEY_VLAN102 = "nod03_nuevo";

const fetchClienteVlanPorPppoe = async (userPppoe = "") => {
  const user = String(userPppoe || "").trim();
  if (!user || !SUPABASE_URL || !SUPABASE_ANON_KEY) return null;
  try {
    const rows = await fetchSupabaseRows(
      "clientes",
      `select=vlan&usuario_nodo=eq.${encodeURIComponent(user)}&limit=1`
    );
    const vlan = Array.isArray(rows) && rows[0] ? rows[0].vlan : null;
    return vlan == null ? null : Number(vlan);
  } catch (error) {
    console.warn("No se pudo consultar VLAN del cliente para enrutar Mikrotik.", error);
    return null;
  }
};

const resolveRouterByNodo = async (nodo = "", userPppoe = "") => {
  const routers = (await loadRoutersConfigFromSupabase()) || buildEnvRouters();
  let router = null;
  const vlan = await fetchClienteVlanPorPppoe(userPppoe);
  if (vlan === 102 && routers[ROUTER_KEY_VLAN102]) {
    router = routers[ROUTER_KEY_VLAN102];
  }
  if (!router) router = findRouterByNodo(routers, nodo);
  if (!router) throw new Error(`No hay router configurado para el nodo ${nodo || "-"}.`);
  const configError = buildRouterConfigError(router);
  if (configError) throw new Error(configError);
  return router;
};

const connectToRouter = async (router) => {
  const api = new RouterOSAPI({
    host: router.host,
    port: router.port,
    user: router.user,
    password: router.password,
    timeout: 8,
  });

  let asyncSocketError = null;
  api.on("error", (error) => {
    asyncSocketError = error;
    console.error(`MikroTik error [${router.nombre}] ${router.host}:${router.port}`, error);
  });
  api.on("close", () => {
    if (asyncSocketError) {
      console.warn(`MikroTik conexión cerrada tras error [${router.nombre}] ${router.host}:${router.port}`);
    }
  });

  try {
    await withTimeout(api.connect(), 10000, `Conexión a ${router.nombre}`);
  } catch (error) {
    const detail = formatErrorDetail(asyncSocketError || error);
    try {
      await api.close();
    } catch {
      // noop
    }
    throw new Error(`No se pudo consultar ${router.nombre} (${router.host}:${router.port}): ${detail}`);
  }

  return {
    api,
    router,
    getSocketError: () => asyncSocketError,
  };
};

const connectRouterByNodo = async (nodo = "", userPppoe = "") => {
  const router = await resolveRouterByNodo(nodo, userPppoe);
  return connectToRouter(router);
};

const connectRouterByKey = async (routerKey = "") => {
  const routers = (await loadRoutersConfigFromSupabase()) || buildEnvRouters();
  const key = normalizeRouterKey(routerKey);
  const router = routers[key];
  if (!router) throw new Error(`Router "${routerKey}" no encontrado.`);
  const configError = buildRouterConfigError(router);
  if (configError) throw new Error(configError);
  return connectToRouter(router);
};

const closeRouterApiSafe = async (api) => {
  try {
    await api.close();
  } catch {
    // noop
  }
};

// ── Core (CCR2216): salida a internet por cliente ───────────────────────
// El core decide por que linea sale cada cliente con reglas mangle
// mark-routing en prerouting, evaluadas de arriba hacia abajo (gana la
// primera, passthrough=no): reglas por src-address y despues las listas
// Balanceo -> Misticom -> Empresa_mov. Sin coincidencia = balanceo por
// defecto (tabla main). El core ve la IP privada del cliente (la misma de
// "IP ACTIVA"). Solo aplica a Nod_01..Nod_04 (los que salen por este core).
// Acceso por el tunel WG nuevo: VPS 10.91.0.30 -> core 10.91.0.1 (2026-10-25).
// Credenciales SOLO por variables de entorno -- nunca en mikrotik_routers,
// que hoy se puede leer con la clave publica.
const CORE_API_HOST = String(process.env.CORE_API_HOST || "").trim();
const CORE_API_PORT = Number(process.env.CORE_API_PORT || 8728);
const CORE_API_USER = String(process.env.CORE_API_USER || "").trim();
const CORE_API_PASSWORD = String(process.env.CORE_API_PASSWORD || "");
const CORE_NODOS = new Set(["Nod_01", "Nod_02", "Nod_03", "Nod_04"]);
const CORE_LINEAS = {
  balanceo: { label: "Balanceo", lista: "Balanceo", mark: "to_balanceo" },
  misticom: { label: "Dedicado Misticom", lista: "Misticom", mark: "to_misticom" },
  movistar: { label: "Movistar", lista: "Empresa_mov", mark: "to_movistar" },
};
const CORE_DURACIONES = { "24h": "1d", "7d": "1w", permanente: null };
// Condiciones que hacen que una regla NO dependa solo del cliente (ej. las
// de Speedtest, que dependen del destino) -- no deciden la linea general.
const CORE_CONDICIONES_DESTINO = [
  "dst-address", "dst-address-list", "dst-address-type", "dst-port", "protocol",
  "src-port", "port", "connection-mark", "packet-mark", "routing-mark", "connection-state",
  "out-interface", "out-interface-list", "layer7-protocol", "content", "tls-host",
];

const ipv4ANumero = (ip) => {
  const p = String(ip || "").trim().split(".");
  if (p.length !== 4 || p.some((x) => !/^\d{1,3}$/.test(x) || Number(x) > 255)) return null;
  return ((Number(p[0]) << 24) >>> 0) + (Number(p[1]) << 16) + (Number(p[2]) << 8) + Number(p[3]);
};
// "192.168.1.5", "10.101.0.0/24" o rango "a-b" (formatos de RouterOS).
const ipEnRango = (ip, rango) => {
  const n = ipv4ANumero(ip);
  const r = String(rango || "").trim();
  if (n == null || !r) return false;
  if (r.includes("-")) {
    const [a, b] = r.split("-").map(ipv4ANumero);
    return a != null && b != null && n >= a && n <= b;
  }
  const [base, bitsTxt] = r.split("/");
  const b = ipv4ANumero(base);
  if (b == null) return false;
  const bits = bitsTxt == null ? 32 : Number(bitsTxt);
  if (!(bits >= 0 && bits <= 32)) return false;
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return ((n & mask) >>> 0) === ((b & mask) >>> 0);
};
const coincideNegable = (valor, test) => {
  const v = String(valor || "");
  return v.startsWith("!") ? !test(v.slice(1)) : test(v);
};
const lineaPorMark = (mark) => {
  const m = String(mark || "").toLowerCase();
  return Object.entries(CORE_LINEAS).find(([, l]) => l.mark === m)?.[0] || null;
};

const conectarCore = async () => {
  if (!CORE_API_HOST || !CORE_API_USER || !CORE_API_PASSWORD) {
    throw new Error("Acceso al core no configurado (faltan CORE_API_HOST / CORE_API_USER / CORE_API_PASSWORD en diagno).");
  }
  return connectToRouter({ nombre: "Core", host: CORE_API_HOST, port: CORE_API_PORT, user: CORE_API_USER, password: CORE_API_PASSWORD });
};

// Simula el orden del core para una IP. Devuelve la linea y por que.
// Lee del core las reglas mark-routing activas (en orden) y las entradas
// de las listas que usan. Se separa de la evaluacion para poder evaluar
// varias veces (ej. "a que linea vuelve al vencer") sin releer el core.
const cargarEstadoCore = async (api) => {
  const mangle = await withTimeout(api.write("/ip/firewall/mangle/print", []), 15000, "Leer mangle del core");
  const reglas = (mangle || []).map((r, i) => ({ ...r, numero: i }))
    .filter((r) => r.chain === "prerouting" && r.action === "mark-routing" && r.disabled !== "true");
  const listasUsadas = [...new Set(reglas.map((r) => String(r["src-address-list"] || "").replace(/^!/, "")).filter(Boolean))];
  const entradasPorLista = {};
  for (const lista of listasUsadas) {
    const filas = await withTimeout(api.write("/ip/firewall/address-list/print", [`?list=${lista}`]), 15000, `Leer lista ${lista}`);
    entradasPorLista[lista] = (filas || []).filter((e) => e.disabled !== "true");
  }
  return { reglas, entradasPorLista };
};

// Simula el orden del core para una IP. ignorarIds: entradas de lista a
// tratar como si no existieran (para calcular a donde vuelve al vencer).
const evaluarSalidaCore = ({ reglas, entradasPorLista }, ip, ignorarIds = new Set()) => {
  const entradaDe = (lista) => (entradasPorLista[lista] || []).find((e) => !ignorarIds.has(e[".id"]) && ipEnRango(ip, e.address)) || null;
  for (const r of reglas) {
    if (CORE_CONDICIONES_DESTINO.some((k) => r[k] != null && r[k] !== "")) continue;
    const srcAddr = r["src-address"];
    const srcLista = r["src-address-list"];
    if (srcAddr && !coincideNegable(srcAddr, (v) => ipEnRango(ip, v))) continue;
    if (srcLista && !coincideNegable(srcLista, (v) => !!entradaDe(v))) continue;
    const linea = lineaPorMark(r["new-routing-mark"]);
    const motivo = srcLista
      ? { tipo: "lista", lista: srcLista.replace(/^!/, ""), entrada: entradaDe(srcLista.replace(/^!/, "")), regla: r.numero }
      : { tipo: srcAddr ? "regla" : "regla-global", regla: r.numero, comentario: r.comment || null, srcAddress: srcAddr || null };
    return { linea: linea || "otra", routingMark: r["new-routing-mark"], motivo };
  }
  return { linea: "balanceo", routingMark: null, motivo: { tipo: "defecto" } };
};

const labelLinea = (ev) => CORE_LINEAS[ev.linea]?.label || `Otra (${ev.routingMark})`;

const resumirSalida = (estado, ip) => {
  const ev = evaluarSalidaCore(estado, ip);
  const e = ev.motivo?.entrada;
  // Entrada temporal: a que linea vuelve cuando vence (la siguiente que
  // gane si esa entrada no existiera).
  const alVencer = e?.timeout ? labelLinea(evaluarSalidaCore(estado, ip, new Set([e[".id"]]))) : null;
  return {
    ip,
    linea: ev.linea,
    label: labelLinea(ev),
    routingMark: ev.routingMark,
    motivo: {
      tipo: ev.motivo.tipo,
      regla: ev.motivo.regla ?? null,
      comentario: ev.motivo.comentario || e?.comment || null,
      lista: ev.motivo.lista || null,
      vence: e?.timeout || null,
      alVencer,
      desde: e?.["creation-time"] || null,
      dinamica: e?.dynamic === "true",
    },
  };
};

const consultarSalidaCore = async (ip) => {
  const conn = await conectarCore();
  try {
    return resumirSalida(await cargarEstadoCore(conn.api), ip);
  } finally {
    await closeRouterApiSafe(conn.api);
  }
};

// Mueve la IP a la linea pedida. Solo toca entradas EXACTAS de esa IP
// (nunca subredes compartidas). Permanente: la saca de las 3 listas y la
// agrega a la destino. Temporal: solo quita las entradas que impedirian el
// cambio (listas con mas prioridad que la destino, segun el orden del
// mangle) y conserva las demas -- asi al vencer vuelve sola a su linea de
// antes. Si una regla individual por src-address tiene prioridad, no
// cambia nada y avisa (la lista no tendria efecto).
const cambiarSalidaCore = async ({ ip, linea, duracion, usuario, cliente }) => {
  const destino = CORE_LINEAS[linea];
  if (!destino) throw new Error("Linea no valida.");
  if (!(duracion in CORE_DURACIONES)) throw new Error("Duracion no valida.");
  const conn = await conectarCore();
  try {
    const { api } = conn;
    const estadoAntes = await cargarEstadoCore(api);
    const antes = evaluarSalidaCore(estadoAntes, ip);
    if (antes.motivo.tipo === "regla" || antes.motivo.tipo === "regla-global") {
      return {
        ok: false,
        error: `El core tiene una regla individual (#${antes.motivo.regla}${antes.motivo.comentario ? ` "${antes.motivo.comentario}"` : ""}) que tiene prioridad sobre las listas. Desactivala en el core para poder cambiar la linea desde aqui.`,
        actual: resumirSalida(estadoAntes, ip),
      };
    }
    const temporal = !!CORE_DURACIONES[duracion];
    const prioridad = (lista) => {
      const r = estadoAntes.reglas.find((x) => String(x["src-address-list"] || "") === lista);
      return r ? r.numero : Infinity;
    };
    const prioridadDestino = prioridad(destino.lista);
    for (const l of Object.values(CORE_LINEAS)) {
      const quitar = !temporal || l.lista === destino.lista || prioridad(l.lista) < prioridadDestino;
      if (!quitar) continue;
      for (const f of estadoAntes.entradasPorLista[l.lista] || []) {
        if (f.address !== ip && f.address !== `${ip}/32`) continue;
        if (f.dynamic === "true" && !f.timeout) continue;
        await withTimeout(api.write("/ip/firewall/address-list/remove", [`=.id=${f[".id"]}`]), 15000, `Quitar de ${l.lista}`);
      }
    }
    const fecha = new Date().toLocaleString("es-PE", { timeZone: "America/Lima", dateStyle: "short", timeStyle: "short" });
    const comentario = `Sistema: ${destino.label} por ${usuario || "?"} ${fecha}${cliente ? ` - ${cliente}` : ""}`.slice(0, 200);
    const intermedio = evaluarSalidaCore(await cargarEstadoCore(api), ip);
    // Balanceo permanente sin lista ya es balanceo -- solo se agrega a la
    // lista Balanceo si algo (ej. una subred en otra lista) lo desvia.
    if (linea !== "balanceo" || intermedio.linea !== "balanceo") {
      const params = [`=list=${destino.lista}`, `=address=${ip}`, `=comment=${comentario}`];
      if (temporal) params.push(`=timeout=${CORE_DURACIONES[duracion]}`);
      await withTimeout(api.write("/ip/firewall/address-list/add", params), 15000, `Agregar a ${destino.lista}`);
    }
    const despues = resumirSalida(await cargarEstadoCore(api), ip);
    console.log(`[core-salida] ${ip} -> ${despues.label} (${duracion}) por ${usuario || "?"}${cliente ? ` / ${cliente}` : ""}`);
    if (despues.linea !== linea) {
      return { ok: false, error: `Se aplico el cambio pero el core sigue resolviendo "${despues.label}" para esta IP. Revisa las reglas del core.`, actual: despues };
    }
    return { ok: true, actual: despues };
  } finally {
    await closeRouterApiSafe(conn.api);
  }
};

// ── Cache de IPs por router (sync masivo) ───────────────────────────────
// En vez de conectar al Mikrotik una vez por cada busqueda individual (lento
// y con cuelgues intermitentes cuando el router tarda en responder), se trae
// TODA la lista de secrets+activos de un router de una sola conexion y se
// guarda en Supabase. Las busquedas normales primero miran esta cache
// (instantaneo) y solo conectan en vivo al Mikrotik si no encuentran nada
// ahi (fallback, mismo comportamiento que antes).
const MIKROTIK_IP_CACHE_TABLE = "mikrotik_ip_cache";

const upsertIpCacheRows = async (routerKey, rows) => {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !rows.length) return;
  const url = `${SUPABASE_URL}/rest/v1/${MIKROTIK_IP_CACHE_TABLE}?on_conflict=router_key,usuario_pppoe`;
  const CHUNK = 200;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    const res = await fetch(url, {
      method: "POST",
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates,return=minimal",
      },
      body: JSON.stringify(chunk.map((r) => ({ ...r, router_key: routerKey, actualizado_en: new Date().toISOString() }))),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`Supabase ${MIKROTIK_IP_CACHE_TABLE} upsert HTTP ${res.status}: ${text || "sin detalle"}`);
    }
  }
};

const lookupIpCache = async (routerKey, userPppoe) => {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return null;
  try {
    const rows = await fetchSupabaseRows(
      MIKROTIK_IP_CACHE_TABLE,
      `select=ip,origen,profile,actualizado_en&router_key=eq.${encodeURIComponent(routerKey)}&usuario_pppoe=eq.${encodeURIComponent(userPppoe)}&limit=1`
    );
    return Array.isArray(rows) && rows[0] ? rows[0] : null;
  } catch (error) {
    console.warn("No se pudo consultar mikrotik_ip_cache.", error);
    return null;
  }
};

const syncRouterIpCache = async (routerKey) => {
  let connection = null;
  try {
    connection = await connectRouterByKey(routerKey);
    const { api, router } = connection;
    const [secretRows, activeRows] = await Promise.all([
      withTimeout(api.write("/ppp/secret/print", []), 25000, `Listar PPP Secret en ${router.nombre}`),
      withTimeout(api.write("/ppp/active/print", []), 15000, `Listar PPP Active en ${router.nombre}`).catch(() => []),
    ]);
    const activeByName = new Map();
    (Array.isArray(activeRows) ? activeRows : []).forEach((row) => {
      const name = pickFirst(row?.name);
      if (name) activeByName.set(name, row);
    });
    // Deduplicar por usuario -- algunos routers tienen secrets duplicados
    // (mismo nombre repetido) y un solo INSERT...ON CONFLICT no puede tocar
    // la misma fila dos veces. Nos quedamos con la ultima ocurrencia.
    const porUsuario = new Map();
    (Array.isArray(secretRows) ? secretRows : []).forEach((secret) => {
      const usuario = pickFirst(secret?.name);
      if (!usuario) return;
      const active = activeByName.get(usuario) || null;
      const ip = active ? pickFirst(active.address) : resolveSecretRemoteAddress(secret, null);
      if (!ip) return;
      porUsuario.set(usuario, {
        usuario_pppoe: usuario,
        ip,
        origen: active ? "ppp-active" : "ppp-secret",
        profile: pickFirst(secret?.profile),
      });
    });
    const cacheRows = Array.from(porUsuario.values());
    await upsertIpCacheRows(router.id, cacheRows);
    return { ok: true, router: buildRouterInfo(router), total: cacheRows.length };
  } catch (error) {
    const detail = formatErrorDetail(connection?.getSocketError?.() || error);
    throw new Error(`Sync IP cache falló para "${routerKey}": ${detail}`);
  } finally {
    if (connection?.api) await closeRouterApiSafe(connection.api);
  }
};

const syncAllRoutersIpCache = async () => {
  const routers = (await loadRoutersConfigFromSupabase()) || buildEnvRouters();
  const resultados = [];
  for (const router of Object.values(routers)) {
    if (buildRouterConfigError(router)) continue;
    try {
      const r = await syncRouterIpCache(router.id);
      resultados.push(r);
    } catch (error) {
      resultados.push({ ok: false, router: buildRouterInfo(router), error: formatErrorDetail(error) });
    }
  }
  return resultados;
};

// ── Creacion masiva y correlativa de PPP secrets ────────────────────────
// El pool de IP en si (rango/subred en el Mikrotik) lo crea el usuario a
// mano -- esto solo genera los secrets PPPoE correlativos (usuario+IP+clave)
// dentro de un rango de IP ya existente que el usuario indica explicitamente
// (ipInicio..ipFin), evitando cualquier adivinanza sobre que pool esta
// "activo" cuando un router tiene varias subredes.
const ipToInt = (ip) => {
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(String(ip || "").trim());
  if (!m) return null;
  // "<<" en JS es de 32 bits CON signo: para el primer octeto >=128 el
  // resultado se vuelve negativo, rompiendo el orden numerico justo en esa
  // frontera (ej. 128.0.0.1 quedaba "menor" que 127.255.255.255). Se usa
  // multiplicacion (sin signo, cabe entero en un Number normal) en vez de
  // bit-shift para evitarlo.
  return Number(m[1]) * 16777216 + Number(m[2]) * 65536 + Number(m[3]) * 256 + Number(m[4]);
};
const intToIp = (n) => [24, 16, 8, 0].map((shift) => (n >>> shift) & 0xff).join(".");

const buildRangoIp = (ipInicio, ipFin) => {
  const a = ipToInt(ipInicio);
  const b = ipToInt(ipFin);
  if (a === null || b === null) throw new Error("ipInicio/ipFin invalidos.");
  if (b < a) throw new Error("ipFin debe ser mayor o igual a ipInicio.");
  if (b - a > 500) throw new Error("Rango demasiado grande (maximo 500 IPs por lote, por seguridad).");
  const out = [];
  for (let n = a; n <= b; n++) out.push(intToIp(n));
  return out;
};

const buildUsuario = (nodo, numero) => {
  const key = normalizeNodo(nodo);
  const rule = NODO_USUARIO_RULES[key];
  if (!rule) throw new Error(`No hay patron de usuario configurado para el nodo ${nodo}.`);
  const numText = rule.pad > 0 ? String(numero).padStart(rule.pad, "0") : String(numero);
  return `${rule.prefix || ""}${numText}${rule.suffix || ""}`;
};

const buildLotePreview = ({ nodo, ipInicio, ipFin, numeroInicio, password, profile, localAddress }) => {
  const ips = buildRangoIp(ipInicio, ipFin);
  const pass = password || NODO_PASSWORD_RULES[normalizeNodo(nodo)] || "";
  if (!pass) throw new Error(`No hay clave por defecto configurada para el nodo ${nodo}; indica "password".`);
  if (!profile) throw new Error('Falta "profile" (perfil PPP de Mikrotik a asignar).');
  // Sin esto, un numeroInicio no numerico (string vacio, texto) generaba
  // Number(numeroInicio) = NaN para TODO el lote, y buildUsuario producia el
  // mismo nombre "userNaN@..." para cada IP del rango sin que el dry-run lo
  // bloqueara.
  const inicioNum = Number(numeroInicio);
  if (!Number.isFinite(inicioNum) || !Number.isInteger(inicioNum)) {
    throw new Error(`"numeroInicio" debe ser un numero entero valido (recibido: ${JSON.stringify(numeroInicio)}).`);
  }
  return ips.map((ip, i) => ({
    usuario: buildUsuario(nodo, inicioNum + i),
    ip,
    password: pass,
    profile,
    localAddress: localAddress || "", // vacio = se hereda del perfil PPP, como ya funciona hoy
  }));
};

// Mutex simple en memoria por router: dos llamadas a crearSecretsLote para
// el MISMO router (dos operadores, o un doble clic) antes se dejaban correr
// en paralelo -- ambas leian el mismo snapshot de secrets existentes y
// podian crear el mismo usuario/IP duplicado en el Mikrotik real. Con esto,
// la segunda llamada espera a que la primera termine (y vea sus secrets ya
// creados) antes de leer su propio snapshot.
const routerLocks = new Map();
const withRouterLock = async (routerKey, fn) => {
  const prev = routerLocks.get(routerKey) || Promise.resolve();
  let release;
  const gate = new Promise((r) => { release = r; });
  routerLocks.set(routerKey, prev.then(() => gate));
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
};

const crearSecretsLote = ({ routerKey, lote }) => withRouterLock(routerKey, async () => {
  let connection = null;
  const resultados = [];
  try {
    connection = await connectRouterByKey(routerKey);
    const { api, router } = connection;
    const secretRows = await withTimeout(api.write("/ppp/secret/print", []), 15000, `Listar PPP Secret en ${router.nombre}`);
    const existentesPorNombre = new Set((Array.isArray(secretRows) ? secretRows : []).map((s) => pickFirst(s?.name).toLowerCase()));
    const existentesPorIp = new Set(
      (Array.isArray(secretRows) ? secretRows : [])
        .map((s) => resolveSecretRemoteAddress(s, null))
        .filter(Boolean)
    );
    for (const item of lote) {
      if (existentesPorNombre.has(item.usuario.toLowerCase())) {
        resultados.push({ ...item, ok: false, motivo: "El usuario ya existe -- se omitio." });
        continue;
      }
      if (existentesPorIp.has(item.ip)) {
        resultados.push({ ...item, ok: false, motivo: "La IP ya esta asignada a otro secret -- se omitio." });
        continue;
      }
      try {
        const params = [
          `=name=${item.usuario}`,
          `=password=${item.password}`,
          "=service=pppoe",
          `=profile=${item.profile}`,
          `=remote-address=${item.ip}`,
        ];
        if (item.localAddress) params.push(`=local-address=${item.localAddress}`);
        await withTimeout(
          api.write("/ppp/secret/add", params),
          10000,
          `Crear secret ${item.usuario} en ${router.nombre}`
        );
        resultados.push({ ...item, ok: true });
      } catch (error) {
        resultados.push({ ...item, ok: false, motivo: formatErrorDetail(error) });
      }
    }
    return { router: buildRouterInfo(router), resultados };
  } catch (error) {
    // Si el socket se cae a mitad de lote, antes se perdia el detalle de
    // cuales items ya se habian creado (resultados) al lanzar un error
    // generico -- ahora se adjunta lo que ya se proceso, para no tener que
    // volver a listar el router a mano para saber que quedo a medias.
    const detail = formatErrorDetail(connection?.getSocketError?.() || error);
    const err = new Error(`Creacion en lote fallo: ${detail}`);
    err.resultadosParciales = resultados;
    throw err;
  } finally {
    if (connection?.api) await closeRouterApiSafe(connection.api);
  }
});

// Se pide la lista COMPLETA (sin filtro "?name=") y se busca el usuario en
// el servidor, en vez de dejar que el Mikrotik filtre. Se comprobo que en
// algunos routers (ej. Apipa) la consulta filtrada por nombre se cuelga ~10s
// y truena cuando el usuario no existe todavia (caso normal al asignar un
// PPPoE nuevo a una orden), mientras que pedir la lista completa responde
// rapido siempre -- es la misma consulta que ya usa el sync masivo.
const findByName = (rows, userPppoe) => {
  const list = Array.isArray(rows) ? rows : [];
  const target = String(userPppoe || "").trim();
  return (
    list.find((row) => pickFirst(row?.name) === target) ||
    list.find((row) => pickFirst(row?.name).toLowerCase() === target.toLowerCase()) ||
    null
  );
};

const loadSecretAndActive = async ({ api, router, userPppoe }) => {
  const secretRows = await withTimeout(
    api.write("/ppp/secret/print", []),
    15000,
    `Listar PPP Secret en ${router.nombre}`
  );
  const secret = findByName(secretRows, userPppoe);
  let active = null;
  let activeTimedOut = false;
  try {
    const activeRows = await withTimeout(
      api.write("/ppp/active/print", []),
      10000,
      `Listar PPP Active en ${router.nombre}`
    );
    active = findByName(activeRows, userPppoe);
  } catch (error) {
    const detail = formatErrorDetail(error);
    activeTimedOut = detail.toLowerCase().includes("ppp active") && detail.toLowerCase().includes("excedió");
    if (!secret || !activeTimedOut) {
      throw error;
    }
  }
  return { secret, active, activeTimedOut };
};

const loadSecretOnly = async ({ api, router, userPppoe }) => {
  const secretRows = await withTimeout(
    api.write("/ppp/secret/print", []),
    15000,
    `Listar PPP Secret en ${router.nombre}`
  );
  return findByName(secretRows, userPppoe);
};

// Mikrowisp nombra sus propias entradas de corte como "Corte_Servicio_<id>"
// (confirmado visualmente en su panel), donde <id> es el mikrowisp_id del
// cliente -- NO el usuario PPPoE. Sin este patron, una entrada creada por
// Mikrowisp mismo (la gran mayoria) nunca hacia match por userPppoe/ip y
// quedaba invisible para nuestro respaldo.
const buildMorosoCommentRegex = (mikrowispId) =>
  mikrowispId ? new RegExp(`corte_servicio_${String(mikrowispId).trim()}\\b`, "i") : null;

const findMorosoEntries = async ({ api, userPppoe, ip = "", mikrowispId = "" }) => {
  let rows = [];
  try {
    rows = await withTimeout(
      api.write("/ip/firewall/address-list/print", [`?list=${MOROSOS_ADDRESS_LIST}`]),
      10000,
      `Consulta address-list ${MOROSOS_ADDRESS_LIST}`
    );
  } catch (error) {
    const code = String(error?.errno || error?.code || "").toUpperCase();
    const reply = String(error?.reply || error?.error?.reply || "").toLowerCase();
    const detail = formatErrorDetail(error).toLowerCase();
    const isEmptyReply =
      code === "UNKNOWNREPLY" &&
      (reply.includes("!empty") || detail.includes("unknown reply: !empty"));
    if (!isEmptyReply) throw error;
    rows = [];
  }
  const normalizedUser = String(userPppoe || "").trim().toLowerCase();
  const normalizedIp = String(ip || "").trim();
  const idRe = buildMorosoCommentRegex(mikrowispId);
  return (Array.isArray(rows) ? rows : []).filter((row) => {
    const rowIp = pickFirst(row?.address);
    const comment = String(pickFirst(row?.comment) || "");
    const commentLower = comment.toLowerCase();
    return (
      (normalizedIp && rowIp === normalizedIp) ||
      (normalizedUser && commentLower.includes(normalizedUser)) ||
      (idRe && idRe.test(comment))
    );
  });
};

const resolveSecretRemoteAddress = (secret = null, active = null) =>
  pickFirst(secret?.["remote-address"], secret?.remoteaddress, secret?.["remote_address"], active?.address);

const queryRouterOnRouter = async (router, userPppoe) => {
  let connection = null;
  try {
    connection = await connectToRouter(router);
    const { api } = connection;
    const { secret, active, activeTimedOut } = await loadSecretAndActive({ api, router, userPppoe });

    if (active) {
      return {
        router: buildRouterInfo(router),
        estado: "conectado",
        origen: "ppp-active",
        userPppoe,
        ip: pickFirst(active.address),
        uptime: pickFirst(active.uptime),
        lastLoggedOut: "",
        disabled: false,
        profile: pickFirst(active.profile),
        callerId: pickFirst(active["caller-id"], active.callerid),
        lastCallerId: pickFirst(secret?.["last-caller-id"], active["caller-id"]),
      };
    }

    if (!secret) {
      return {
        router: buildRouterInfo(router),
        estado: "no-encontrado",
        origen: "sin-registro",
        userPppoe,
        ip: "",
        uptime: "",
        lastLoggedOut: "",
        disabled: "",
        profile: "",
        callerId: "",
      };
    }

    return {
      router: buildRouterInfo(router),
      estado: "no-conectado",
      origen: activeTimedOut ? "ppp-secret-fallback" : "ppp-secret",
      userPppoe,
      ip: resolveSecretRemoteAddress(secret, active),
      uptime: "",
      lastLoggedOut: pickFirst(secret["last-logged-out"], secret.lastloggedout, secret["last_logged_out"]),
      disabled: pickFirst(secret.disabled),
      profile: pickFirst(secret.profile),
      callerId: pickFirst(secret["caller-id"], secret.callerid),
      // MAC del router con la que se conecto por ultima vez ("Buscar SN por MAC" con el cliente desconectado)
      lastCallerId: pickFirst(secret["last-caller-id"]),
    };
  } catch (error) {
    const detail = formatErrorDetail(connection?.getSocketError?.() || error);
    throw new Error(`No se pudo consultar ${router.nombre} (${router.host}:${router.port}): ${detail}`);
  } finally {
    if (connection?.api) await closeRouterApiSafe(connection.api);
  }
};

const queryRouter = async ({ nodo, userPppoe }) => {
  const routers = (await loadRoutersConfigFromSupabase()) || buildEnvRouters();
  const routerPrincipal = findRouterByNodo(routers, nodo);
  if (!routerPrincipal) throw new Error(`No hay router configurado para el nodo ${nodo || "-"}.`);
  const configErrorPrincipal = buildRouterConfigError(routerPrincipal);
  if (configErrorPrincipal) throw new Error(configErrorPrincipal);

  const resultadoPrincipal = await queryRouterOnRouter(routerPrincipal, userPppoe);
  if (resultadoPrincipal.estado === "conectado") return resultadoPrincipal;

  // Fallback VLAN 102: no se confia unicamente en que alguien haya marcado
  // "vlan=102" a mano en la tabla "clientes" (campo que en la practica queda
  // sin llenar -- confirmado en vivo con un cliente real migrado sin ese
  // dato) -- si el router de su nodo de toda la vida no encuentra ni
  // secret ni sesion activa, se prueba tambien el Mikrotik nuevo (VLAN 102,
  // compartido entre nodos) antes de darlo por desconectado. Sin esto,
  // cualquier cliente migrado sin el campo vlan actualizado se mostraba
  // "Desconectado" aunque estuviera conectado de verdad.
  const routerVlan102 = routers[ROUTER_KEY_VLAN102];
  if (!routerVlan102 || normalizeRouterKey(routerPrincipal.id) === ROUTER_KEY_VLAN102) return resultadoPrincipal;
  if (buildRouterConfigError(routerVlan102)) return resultadoPrincipal;

  try {
    const resultadoVlan102 = await queryRouterOnRouter(routerVlan102, userPppoe);
    if (resultadoVlan102.estado === "conectado") {
      // Autocorreccion: ya que se confirmo en vivo que esta en el router
      // VLAN 102, guardar ese dato en "clientes" para que la proxima
      // consulta (aca y en resolveRouterByNodo, que SI depende de este
      // campo para suspender/activar) vaya directo sin pasar por el
      // fallback. Fire-and-forget: si falla el guardado no debe tumbar la
      // respuesta, que ya es valida igual.
      if (SUPABASE_URL && SUPABASE_ANON_KEY) {
        fetch(`${SUPABASE_URL}/rest/v1/clientes?usuario_nodo=eq.${encodeURIComponent(userPppoe)}`, {
          method: "PATCH",
          headers: {
            apikey: SUPABASE_ANON_KEY,
            Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
            "Content-Type": "application/json",
            Prefer: "return=minimal",
          },
          body: JSON.stringify({ vlan: 102 }),
        }).catch((e) => console.warn("[queryRouter] no se pudo autocorregir vlan=102 en clientes:", e.message));
      }
      return resultadoVlan102;
    }
    // Ninguno de los 2 tiene sesion activa -- preferir el que al menos tenga
    // el secret registrado (mas informativo que "sin-registro" generico).
    return resultadoPrincipal.estado === "no-conectado" ? resultadoPrincipal : resultadoVlan102;
  } catch {
    // Si el router VLAN 102 no responde (ej. caido), no tapar el resultado
    // valido (aunque sea "desconectado") del router principal con un error.
    return resultadoPrincipal;
  }
};

// comentario opcional (17-nov-2026, Cobranza): "Corte_Servicio_<id>" igual que Mikrowisp.
// Sin comentario valido se mantiene el de siempre: "suspendido:<pppoe>".
const COMENTARIO_CORTE_RE = /^[A-Za-z0-9_:@.\-]{1,64}$/;
// ── Corte por PERFIL (26-nov-2026) ──────────────────────────────────────
// Para routers cuyos PPP Secrets NO tienen IP fija (Nod_07: todos toman IP de
// un pool). Ahi meter la IP en "morosos" no sirve: el cliente reconecta, le
// toca otra IP y queda libre. Cortar = pasar el secret al perfil de corte y
// reconectar su sesion: ese perfil da IP del pool de cortes y mete la IP SOLA
// en "morosos" (campo address-list del perfil), asi siguen sirviendo las
// reglas del firewall y los conteos de siempre. Reconectar = volver al perfil
// anterior (guardado en el comentario del secret como [antes:<perfil>]).
// Solo aplica a los router_key de CORTE_POR_PERFIL, ej.
// CORTE_POR_PERFIL="router_4:CLIENTES EN CORTE" (coma para varios). Sin la
// variable (Americanet y el resto) no cambia nada.
const perfilCorteDe = (router) => {
  for (const par of String(process.env.CORTE_POR_PERFIL || "").split(",")) {
    const i = par.indexOf(":");
    if (i > 0 && normalizeRouterKey(par.slice(0, i)) === router?.id) return par.slice(i + 1).trim() || null;
  }
  return null;
};
const PERFIL_ANTES_RE = /\s*\[antes:([^\]]+)\]/;
const perfilAntesDe = (comentario) => (String(comentario || "").match(PERFIL_ANTES_RE)?.[1] || "").trim() || null;

// corta la sesion PPPoE activa para que reconecte con el perfil nuevo (segundos sin servicio)
const reconectarSesionPppoe = async ({ api, router, userPppoe }) => {
  let activos = [];
  try {
    activos = await withTimeout(api.write("/ppp/active/print", [`?name=${userPppoe}`]), 8000, `Sesion PPPoE ${userPppoe} en ${router.nombre}`);
  } catch { activos = []; } // sin sesion: el router puede contestar !empty
  let n = 0;
  for (const a of Array.isArray(activos) ? activos : []) {
    const id = pickFirst(a?.[".id"], a?.id);
    if (!id || String(pickFirst(a?.name) || "") !== userPppoe) continue;
    await withTimeout(api.write("/ppp/active/remove", [`=.id=${id}`]), 10000, `Reconectar ${userPppoe} en ${router.nombre}`);
    n += 1;
  }
  return n;
};

const suspenderPorPerfil = async ({ api, router, secret, userPppoe, perfilCorte }) => {
  const id = pickFirst(secret[".id"], secret.id);
  const perfilActual = String(pickFirst(secret.profile) || "default");
  const comentario = String(pickFirst(secret.comment) || "");
  if (perfilActual === perfilCorte) {
    return { router: buildRouterInfo(router), userPppoe, perfil: perfilCorte, perfilAnterior: perfilAntesDe(comentario), sesionesReconectadas: 0,
      secretDisabled: pickFirst(secret.disabled), estado: "suspendido", origen: "perfil", message: `Ya estaba cortado (perfil ${perfilCorte}).` };
  }
  if (!id) throw new Error(`El PPP Secret de ${userPppoe} no trae .id en ${router.nombre}.`);
  const nuevoComentario = `${comentario.replace(PERFIL_ANTES_RE, "")} [antes:${perfilActual}]`.trim();
  await withTimeout(api.write("/ppp/secret/set", [`=.id=${id}`, `=profile=${perfilCorte}`, `=comment=${nuevoComentario}`]), 10000, `Perfil de corte ${userPppoe} en ${router.nombre}`);
  const sesiones = await reconectarSesionPppoe({ api, router, userPppoe });
  return { router: buildRouterInfo(router), userPppoe, perfil: perfilCorte, perfilAnterior: perfilActual, sesionesReconectadas: sesiones,
    secretDisabled: pickFirst(secret.disabled), estado: "suspendido", origen: "perfil", message: `Servicio suspendido: perfil ${perfilActual} -> ${perfilCorte}.` };
};

const activarPorPerfil = async ({ api, router, secret, userPppoe, perfilCorte }) => {
  const id = pickFirst(secret[".id"], secret.id);
  const perfilActual = String(pickFirst(secret.profile) || "default");
  const comentario = String(pickFirst(secret.comment) || "");
  if (perfilActual !== perfilCorte) {
    return { router: buildRouterInfo(router), userPppoe, perfil: perfilActual, removedEntries: 0, secretDisabled: pickFirst(secret.disabled),
      estado: "activo", origen: "perfil", message: `Servicio activo. No estaba cortado (perfil ${perfilActual}).` };
  }
  const antes = perfilAntesDe(comentario);
  if (!antes) throw new Error(`${userPppoe} esta en el perfil de corte pero no se sabe su perfil anterior (falta [antes:...] en el comentario). Ponerle su plan a mano en ${router.nombre}.`);
  if (!id) throw new Error(`El PPP Secret de ${userPppoe} no trae .id en ${router.nombre}.`);
  await withTimeout(api.write("/ppp/secret/set", [`=.id=${id}`, `=profile=${antes}`, `=comment=${comentario.replace(PERFIL_ANTES_RE, "").trim()}`]), 10000, `Volver perfil ${userPppoe} en ${router.nombre}`);
  const sesiones = await reconectarSesionPppoe({ api, router, userPppoe });
  return { router: buildRouterInfo(router), userPppoe, perfil: antes, removedEntries: 1, sesionesReconectadas: sesiones, secretDisabled: pickFirst(secret.disabled),
    estado: "activo", origen: "perfil", message: `Servicio activado: perfil ${perfilCorte} -> ${antes}.` };
};

const suspenderRouter = async ({ nodo, userPppoe, comentario = "" }) => {
  let connection = null;
  try {
    connection = await connectRouterByNodo(nodo, userPppoe);
    const { api, router } = connection;
    const secret = await loadSecretOnly({ api, router, userPppoe });
    if (!secret) {
      throw new Error(`No existe PPP Secret para ${userPppoe} en ${router.nombre}.`);
    }
    const perfilCorte = perfilCorteDe(router);
    if (perfilCorte) return await suspenderPorPerfil({ api, router, secret, userPppoe, perfilCorte });

    const ip = resolveSecretRemoteAddress(secret, null);
    if (!ip) {
      throw new Error(`El PPP Secret de ${userPppoe} no tiene remote-address configurado.`);
    }

    try {
      await withTimeout(
        api.write("/ip/firewall/address-list/add", [
          `=list=${MOROSOS_ADDRESS_LIST}`,
          `=address=${ip}`,
          `=comment=${COMENTARIO_CORTE_RE.test(String(comentario || "")) ? comentario : `suspendido:${userPppoe}`}`,
        ]),
        10000,
        `Alta address-list ${MOROSOS_ADDRESS_LIST} en ${router.nombre}`
      );
    } catch (error) {
      const detail = formatErrorDetail(error).toLowerCase();
      const duplicate =
        detail.includes("already have such entry") ||
        detail.includes("failure: already have") ||
        detail.includes("already exists");
      if (!duplicate) throw error;
    }

    return {
      router: buildRouterInfo(router),
      userPppoe,
      ip,
      listName: MOROSOS_ADDRESS_LIST,
      secretDisabled: pickFirst(secret.disabled),
      estado: "suspendido",
      origen: "address-list",
      message: `Servicio suspendido. IP fija ${ip} agregada a ${MOROSOS_ADDRESS_LIST}.`,
    };
  } catch (error) {
    const detail = formatErrorDetail(connection?.getSocketError?.() || error);
    const router = connection?.router;
    if (router) {
      throw new Error(`No se pudo suspender en ${router.nombre} (${router.host}:${router.port}): ${detail}`);
    }
    throw error;
  } finally {
    if (connection?.api) await closeRouterApiSafe(connection.api);
  }
};

// Habilitar el PPP Secret del cliente si esta deshabilitado (disabled=yes -> no). Pedido
// 16-nov-2026 para los nodos sin Mikrowisp (Nod_05/06): boton en el CRM. Solo habilita,
// nunca deshabilita; si ya estaba habilitado no toca nada.
// routerKey (opcional, 12-dic): habilitar en un admin concreto (ej. "tiabaya" / "nod03_nuevo")
// cuando el usuario existe en los dos y el enrutado por VLAN elegiria el otro.
const habilitarSecretRouter = async ({ nodo, userPppoe, routerKey = "" }) => {
  let connection = null;
  try {
    connection = routerKey ? await connectRouterByKey(routerKey) : await connectRouterByNodo(nodo, userPppoe);
    const { api, router } = connection;
    const secret = await loadSecretOnly({ api, router, userPppoe });
    if (!secret) throw new Error(`No existe PPP Secret para ${userPppoe} en ${router.nombre}.`);
    const id = pickFirst(secret[".id"], secret.id);
    const estabaDeshabilitado = ["true", "yes"].includes(String(pickFirst(secret.disabled) || "").toLowerCase());
    if (estabaDeshabilitado) {
      if (!id) throw new Error(`El PPP Secret de ${userPppoe} no trae .id en ${router.nombre}.`);
      await withTimeout(api.write("/ppp/secret/set", [`=.id=${id}`, "=disabled=no"]), 10000, `Habilitar PPP Secret ${userPppoe} en ${router.nombre}`);
    }
    return {
      router: buildRouterInfo(router),
      userPppoe,
      estabaDeshabilitado,
      message: estabaDeshabilitado ? `Usuario ${userPppoe} habilitado en ${router.nombre}.` : `El usuario ${userPppoe} ya estaba habilitado en ${router.nombre}.`,
    };
  } catch (error) {
    const detail = formatErrorDetail(connection?.getSocketError?.() || error);
    const router = connection?.router;
    if (router) throw new Error(`No se pudo habilitar en ${router.nombre} (${router.host}:${router.port}): ${detail}`);
    throw error;
  } finally {
    if (connection?.api) await closeRouterApiSafe(connection.api);
  }
};

// 04-dic: cambio de plan desde Cobranza/CRM -> perfil PPP del secret (velocidad). Si reconectar, se cierra la
// sesion activa para que el cliente vuelva a entrar ya con el perfil nuevo (corte de unos segundos).
const cambiarPerfilRouter = async ({ nodo, userPppoe, profile, reconectar = true }) => {
  let connection = null;
  try {
    connection = await connectRouterByNodo(nodo, userPppoe);
    const { api, router } = connection;
    const perfiles = await withTimeout(api.write("/ppp/profile/print", ["=.proplist=name"]), 15000, `Listar perfiles PPP en ${router.nombre}`);
    if (!perfiles.some((p) => pickFirst(p.name) === profile)) throw new Error(`El perfil "${profile}" no existe en ${router.nombre}.`);
    const secret = await loadSecretOnly({ api, router, userPppoe });
    if (!secret) throw new Error(`No existe PPP Secret para ${userPppoe} en ${router.nombre}.`);
    const id = pickFirst(secret[".id"], secret.id);
    const antes = pickFirst(secret.profile);
    let sesionesCerradas = 0;
    if (antes !== profile) {
      if (!id) throw new Error(`El PPP Secret de ${userPppoe} no trae .id en ${router.nombre}.`);
      await withTimeout(api.write("/ppp/secret/set", [`=.id=${id}`, `=profile=${profile}`]), 10000, `Cambiar perfil de ${userPppoe} en ${router.nombre}`);
      if (reconectar) {
        const activos = await withTimeout(api.write("/ppp/active/print", ["=.proplist=.id,name"]), 15000, `Listar PPP Active en ${router.nombre}`).catch(() => []);
        for (const a of activos.filter((x) => pickFirst(x.name) === userPppoe)) {
          await withTimeout(api.write("/ppp/active/remove", [`=.id=${pickFirst(a[".id"], a.id)}`]), 10000, "Cerrar sesion PPP").then(() => sesionesCerradas++, () => {});
        }
      }
    }
    return { router: buildRouterInfo(router), userPppoe, antes, profile, cambiado: antes !== profile, sesionesCerradas,
      message: antes === profile ? `${userPppoe} ya tenia el perfil ${profile}.` : `Perfil de ${userPppoe}: ${antes || "-"} -> ${profile}${sesionesCerradas ? " (sesion reiniciada)" : ""}.` };
  } catch (error) {
    const detail = formatErrorDetail(connection?.getSocketError?.() || error);
    const router = connection?.router;
    if (router) throw new Error(`No se pudo cambiar el perfil en ${router.nombre}: ${detail}`);
    throw error;
  } finally {
    if (connection?.api) await closeRouterApiSafe(connection.api);
  }
};

const activarRouter = async ({ nodo, userPppoe, ip = "", mikrowispId = "" }) => {
  let connection = null;
  try {
    connection = await connectRouterByNodo(nodo, userPppoe);
    const { api, router } = connection;
    const secret = await loadSecretOnly({ api, router, userPppoe });
    if (!secret) {
      throw new Error(`No existe PPP Secret para ${userPppoe} en ${router.nombre}.`);
    }
    const perfilCorte = perfilCorteDe(router);
    if (perfilCorte) return await activarPorPerfil({ api, router, secret, userPppoe, perfilCorte });

    const targetIp = pickFirst(ip, resolveSecretRemoteAddress(secret, null));
    if (!targetIp) {
      throw new Error(`El PPP Secret de ${userPppoe} no tiene remote-address configurado.`);
    }

    const entries = await findMorosoEntries({ api, userPppoe, ip: targetIp, mikrowispId });
    for (const row of entries) {
      const rowId = pickFirst(row?.[".id"], row?.id);
      if (!rowId) continue;
      await withTimeout(
        api.write("/ip/firewall/address-list/remove", [`=.id=${rowId}`]),
        10000,
        `Baja address-list ${MOROSOS_ADDRESS_LIST} en ${router.nombre}`
      );
    }

    return {
      router: buildRouterInfo(router),
      userPppoe,
      ip: targetIp,
      removedEntries: entries.length,
      listName: MOROSOS_ADDRESS_LIST,
      secretDisabled: pickFirst(secret.disabled),
      estado: "activo",
      origen: "address-list",
      message:
        entries.length > 0
          ? `Servicio activado. Se retiró ${entries.length} registro(s) de ${MOROSOS_ADDRESS_LIST} para la IP ${targetIp}.`
          : `Servicio activo. No había bloqueo vigente en ${MOROSOS_ADDRESS_LIST} para la IP ${targetIp}.`,
    };
  } catch (error) {
    const detail = formatErrorDetail(connection?.getSocketError?.() || error);
    const router = connection?.router;
    if (router) {
      throw new Error(`No se pudo activar en ${router.nombre} (${router.host}:${router.port}): ${detail}`);
    }
    throw error;
  } finally {
    if (connection?.api) await closeRouterApiSafe(connection.api);
  }
};

// ── Pausa del cliente (control parental del portal /mi, 04-dic-2026) ─────
// Lista APARTE de "morosos": pausar/reanudar desde el portal nunca toca un corte por deuda (ni al reves).
// Regla en /ip/firewall/raw (prerouting, antes del connection tracking y del fasttrack): corta al instante
// incluso las conexiones ya abiertas. La entrada lleva timeout cuando la pausa tiene fin (1 hora, horario):
// si el CRM se cae, el router la quita solo igual.
const PAUSA_LIST = String(process.env.MIKROTIK_PAUSA_LIST || "pausa_cliente").trim() || "pausa_cliente";
const PAUSA_REGLA_COMENTARIO = "Portal del cliente: pausa de internet (control parental) - lista pausa_cliente";
const contarRos = async (api, ruta, filtros, label) => {
  const c = await withTimeout(api.write(ruta, ["=count-only=", ...filtros]), 8000, label);
  const ret = Array.isArray(c) ? (c[0]?.ret ?? c.ret) : c?.ret;
  return ret != null ? Number(ret) : 0;
};
const asegurarReglaPausa = async (api) => {
  if (await contarRos(api, "/ip/firewall/raw/print", [`?src-address-list=${PAUSA_LIST}`], "regla pausa")) return false;
  const total = await contarRos(api, "/ip/firewall/raw/print", [], "reglas raw");
  const args = ["=chain=prerouting", `=src-address-list=${PAUSA_LIST}`, "=action=drop", `=comment=${PAUSA_REGLA_COMENTARIO}`];
  if (total > 0) {
    const filas = await withTimeout(api.write("/ip/firewall/raw/print", ["=.proplist=.id"]), 10000, "ids raw");
    const primero = pickFirst(filas?.[0]?.[".id"]);
    if (primero) args.push(`=place-before=${primero}`);
  }
  await withTimeout(api.write("/ip/firewall/raw/add", args), 10000, "alta regla pausa");
  return true;
};
const entradasPausa = async (api, ip) => {
  if (!(await contarRos(api, "/ip/firewall/address-list/print", [`?list=${PAUSA_LIST}`, `?address=${ip}`], "conteo pausa"))) return [];
  const filas = await withTimeout(api.write("/ip/firewall/address-list/print", [`?list=${PAUSA_LIST}`, `?address=${ip}`]), 10000, "lista pausa");
  return Array.isArray(filas) ? filas : [];
};
// accion: "pausar" (segundos opcional = timeout), "reanudar", "estado"
const pausaRouter = async ({ nodo, userPppoe, accion, segundos = 0 }) => {
  let connection = null;
  try {
    connection = await connectRouterByNodo(nodo, userPppoe);
    const { api, router } = connection;
    const secret = await loadSecretOnly({ api, router, userPppoe });
    if (!secret) throw new Error(`No existe PPP Secret para ${userPppoe} en ${router.nombre}.`);
    const ip = resolveSecretRemoteAddress(secret, null);
    if (!ip) throw new Error(`El PPP Secret de ${userPppoe} no tiene IP fija: no se puede pausar.`);
    const previas = await entradasPausa(api, ip);
    if (accion === "estado") return { router: buildRouterInfo(router), ip, pausado: previas.length > 0, timeout: pickFirst(previas[0]?.timeout) || null };
    for (const row of previas) {
      const id = pickFirst(row?.[".id"]);
      if (id) await withTimeout(api.write("/ip/firewall/address-list/remove", [`=.id=${id}`]), 10000, "baja pausa");
    }
    let reglaCreada = false;
    if (accion === "pausar") {
      reglaCreada = await asegurarReglaPausa(api);
      const args = [`=list=${PAUSA_LIST}`, `=address=${ip}`, `=comment=pausa:${userPppoe}`];
      const seg = Math.floor(Number(segundos) || 0);
      if (seg > 0) args.push(`=timeout=${Math.min(seg, 7 * 86400)}s`);
      await withTimeout(api.write("/ip/firewall/address-list/add", args), 10000, "alta pausa");
    }
    return { router: buildRouterInfo(router), ip, pausado: accion === "pausar", quitadas: previas.length, reglaCreada };
  } catch (error) {
    const detail = formatErrorDetail(connection?.getSocketError?.() || error);
    const router = connection?.router;
    throw new Error(router ? `Pausa en ${router.nombre}: ${detail}` : detail);
  } finally {
    if (connection?.api) await closeRouterApiSafe(connection.api);
  }
};

// ── Reconciliacion de la lista "morosos" (version EN VIVO, 2026-11-05) ───
// Caso que resuelve: el cliente paga, Mikrowisp lo marca ACTIVO, pero no
// llega a sacar su IP de "morosos" en el Mikrotik (se le cae la conexion
// al router o se demora) -- el cliente queda pagado pero cortado.
//
// La version anterior decidia con mikrowisp_clientes.estado (tabla espejo
// que NO se actualiza) y borraba cortes reales: cada "Reparar" de
// Mikrowisp quedaba deshecho a los minutos (incidente 2026-11-05). Esta
// version nunca usa la tabla espejo para decidir:
//   1. lee "morosos" del Mikrotik y toma cada "Corte_Servicio_<idcliente>"
//      (el numero ES el id de cliente de Mikrowisp, verificado por IP);
//   2. le pregunta EN VIVO a Mikrowisp (GetClientsDetails por idcliente);
//   3. solo es candidato a salir si Mikrowisp responde ACTIVO **y** uno de
//      sus servicios tiene exactamente la IP de esa entrada (asegura que
//      es el mismo cliente y el Mikrowisp correcto -- ej. una entrada de un
//      router DIM consultada contra el Mikrowisp de Americanet no calza
//      por IP y no se toca);
//   4. cualquier duda (sin respuesta, error, estado raro, IP distinta) =
//      no se toca.
// Modo informe por defecto: solo lista a quien sacaria. Saca de verdad
// unicamente si se pide aplicar Y RECONCILIAR_MOROSOS_APLICAR=1, y nunca
// mas de RECONCILIAR_MOROSOS_MAX por pasada contando TODOS los routers
// (si hay mas candidatos que eso, algo anda mal: no saca a nadie y avisa).
const RECONCILIAR_MOROSOS_APLICAR = String(process.env.RECONCILIAR_MOROSOS_APLICAR || "").trim() === "1";
const RECONCILIAR_MOROSOS_MAX = Math.max(Number(process.env.RECONCILIAR_MOROSOS_MAX) || 20, 1);

async function consultarMikrowispPorIdCliente(idcliente) {
  const endpoint = buildAbsoluteApiUrl(MIKROWISP_API_BASE, "/GetClientsDetails");
  const response = await fetchConTimeout(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ token: MIKROWISP_TOKEN, idcliente: Number(idcliente) }),
  }, 20000);
  return readProxyJsonResponse(response, "Mikrowisp GetClientsDetails (reconciliar morosos)");
}

const reconciliarMorosos = async ({ aplicar = false } = {}) => {
  const aplicarDeVerdad = aplicar && RECONCILIAR_MOROSOS_APLICAR;
  const routers = (await loadRoutersConfigFromSupabase()) || buildEnvRouters();
  const resumen = {
    modo: aplicarDeVerdad ? "aplicar" : "informe",
    routersRevisados: 0, entradasRevisadas: 0,
    candidatos: [], noSeToca: { suspendido: 0, ipDistinta: 0, sinRespuesta: 0, estadoRaro: 0 },
    removidas: 0, bloqueadoPorTope: false, errores: [],
  };
  const paraSacar = [];

  // Paso 1: juntar candidatos de todos los routers (solo lectura).
  for (const router of Object.values(routers)) {
    if (buildRouterConfigError(router)) continue;
    resumen.routersRevisados++;
    let connection = null;
    let rows = [];
    try {
      connection = await connectToRouter(router);
      rows = await withTimeout(
        connection.api.write("/ip/firewall/address-list/print", [`?list=${MOROSOS_ADDRESS_LIST}`]),
        15000,
        `Consulta address-list ${MOROSOS_ADDRESS_LIST} en ${router.nombre}`
      ).catch((error) => {
        const code = String(error?.errno || error?.code || "").toUpperCase();
        const reply = String(error?.reply || error?.error?.reply || "").toLowerCase();
        const detail = formatErrorDetail(error).toLowerCase();
        const isEmptyReply = code === "UNKNOWNREPLY" && (reply.includes("!empty") || detail.includes("unknown reply: !empty"));
        if (!isEmptyReply) throw error;
        return [];
      });
    } catch (e) {
      resumen.errores.push(`${router.nombre}: ${e.message || e}`);
      continue;
    } finally {
      if (connection?.api) await closeRouterApiSafe(connection.api);
    }
    rows = Array.isArray(rows) ? rows : [];
    resumen.entradasRevisadas += rows.length;

    for (const row of rows) {
      const comment = String(pickFirst(row?.comment) || "");
      const m = comment.match(/corte_servicio_(\d+)/i);
      if (!m) continue;
      const idcliente = m[1];
      const ipEntrada = String(pickFirst(row?.address) || "").trim();
      let resp;
      try {
        resp = await consultarMikrowispPorIdCliente(idcliente);
      } catch (_) {
        resumen.noSeToca.sinRespuesta++;
        continue;
      }
      await new Promise((r) => setTimeout(r, 150)); // no saturar la API de Mikrowisp
      const datos = Array.isArray(resp?.datos) ? resp.datos : (resp?.datos ? [resp.datos] : []);
      const cliente = datos.find((d) => String(d?.id) === idcliente) || null;
      if (!cliente) { resumen.noSeToca.sinRespuesta++; continue; }
      const estado = normalizarEstadoMikrowispSync(cliente.estado);
      if (estado === "SUSPENDIDO") { resumen.noSeToca.suspendido++; continue; }
      if (estado !== "ACTIVO") { resumen.noSeToca.estadoRaro++; continue; }
      const ipsCliente = (Array.isArray(cliente.servicios) ? cliente.servicios : [])
        .map((s) => String(s?.ip || "").trim())
        .filter(Boolean);
      if (!ipEntrada || !ipsCliente.includes(ipEntrada)) { resumen.noSeToca.ipDistinta++; continue; }
      const candidato = { router: router.nombre, idcliente, nombre: cliente.nombre || "", ip: ipEntrada };
      resumen.candidatos.push(candidato);
      paraSacar.push({ ...candidato, routerObj: router, rowId: pickFirst(row?.[".id"], row?.id) });
    }
  }

  // Paso 2: recien con TODOS los candidatos juntos se decide. Si superan el
  // tope, no se saca a nadie.
  if (aplicarDeVerdad && paraSacar.length) {
    if (paraSacar.length > RECONCILIAR_MOROSOS_MAX) {
      resumen.bloqueadoPorTope = true;
      console.warn(`[reconciliar-morosos] ${paraSacar.length} candidatos superan el tope (${RECONCILIAR_MOROSOS_MAX}) -- NO se saco a nadie. Revisar manualmente.`);
    } else {
      const porRouter = new Map();
      for (const c of paraSacar) {
        if (!porRouter.has(c.routerObj)) porRouter.set(c.routerObj, []);
        porRouter.get(c.routerObj).push(c);
      }
      for (const [router, lista] of porRouter) {
        let connection = null;
        try {
          connection = await connectToRouter(router);
          for (const c of lista) {
            if (!c.rowId) continue;
            try {
              await withTimeout(
                connection.api.write("/ip/firewall/address-list/remove", [`=.id=${c.rowId}`]),
                10000,
                `Baja address-list ${MOROSOS_ADDRESS_LIST} en ${router.nombre}`
              );
              resumen.removidas++;
              console.log(`[reconciliar-morosos] ${router.nombre}: IP ${c.ip} (idcliente ${c.idcliente}, ${c.nombre}) retirada de ${MOROSOS_ADDRESS_LIST} -- Mikrowisp en vivo: ACTIVO, IP coincide.`);
            } catch (e) {
              resumen.errores.push(`${router.nombre} (sacar ${c.ip}): ${e.message || e}`);
            }
          }
        } catch (e) {
          resumen.errores.push(`${router.nombre} (conectar para sacar): ${e.message || e}`);
        } finally {
          if (connection?.api) await closeRouterApiSafe(connection.api);
        }
      }
    }
  }
  return resumen;
};

// El barrido automatico NO corre por defecto. Para encenderlo:
//   RECONCILIAR_MOROSOS_ACTIVO=1  -> corre cada RECONCILIAR_MOROSOS_MINUTOS
//                                   en modo INFORME (solo loguea a quien
//                                   sacaria, no toca el router)
//   + RECONCILIAR_MOROSOS_APLICAR=1 -> ademas saca de verdad (con el tope)
// Encender APLICAR solo despues de revisar varios informes.
const RECONCILIAR_MOROSOS_ACTIVO = String(process.env.RECONCILIAR_MOROSOS_ACTIVO || "").trim() === "1";
// Acotado a [1, 1440] min: setInterval con mas de ~24.8 dias (2^31 ms) o
// con NaN lo ejecuta practicamente cada 1 ms.
const RECONCILIAR_MOROSOS_MS = Math.min(Math.max(Number(process.env.RECONCILIAR_MOROSOS_MINUTOS) || 7, 1), 1440) * 60000;
let reconciliarMorososEnCurso = false;
if (RECONCILIAR_MOROSOS_ACTIVO) setInterval(() => {
  if (reconciliarMorososEnCurso) return; // una pasada lenta no se pisa con la siguiente
  reconciliarMorososEnCurso = true;
  reconciliarMorosos({ aplicar: true })
    .then((r) => {
      if (r.candidatos.length || r.errores.length) {
        console.log(`[reconciliar-morosos] modo=${r.modo} routers=${r.routersRevisados} entradas=${r.entradasRevisadas} candidatos=${r.candidatos.length} removidas=${r.removidas} tope=${r.bloqueadoPorTope ? "SUPERADO" : "ok"} noSeToca=${JSON.stringify(r.noSeToca)}`);
        r.candidatos.forEach((c) => console.log(`[reconciliar-morosos] candidato: ${c.router} ${c.ip} idcliente ${c.idcliente} ${c.nombre}`));
        if (r.errores.length) console.warn("[reconciliar-morosos] errores:", r.errores);
      }
    })
    .catch((e) => console.error("[reconciliar-morosos] fallo el barrido completo:", e))
    .finally(() => { reconciliarMorososEnCurso = false; });
}, RECONCILIAR_MOROSOS_MS);

const buildAbsoluteApiUrl = (base, path = "") => {
  const normalizedBase = String(base || "").trim().replace(/\/+$/, "");
  const normalizedPath = String(path || "").trim();
  if (!normalizedBase) return normalizedPath;
  if (!normalizedPath) return normalizedBase;
  return `${normalizedBase}${normalizedPath.startsWith("/") ? normalizedPath : `/${normalizedPath}`}`;
};

const readProxyJsonResponse = async (response, context = "API proxy") => {
  const text = await response.text();
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    const preview = text.slice(0, 200).replace(/\s+/g, " ").trim();
    throw new Error(`${context} devolvio respuesta no JSON (HTTP ${response.status}). ${preview || "<vacia>"}`);
  }
};

// El token real de Mikrowisp NUNCA debe venir del navegador (antes el
// frontend lo traia hardcodeado y lo mandaba en el body) -- se sobreescribe
// aca siempre con el token server-side, sea cual sea el que mande el panel.
const inyectarTokenMikrowisp = async (req, token) => {
  const rawBody = await readRawBody(req);
  let payload = {};
  if (rawBody.length) {
    try { payload = JSON.parse(rawBody.toString("utf8")); } catch { payload = {}; }
  }
  if (!payload || typeof payload !== "object") payload = {};
  payload.token = token;
  return JSON.stringify(payload);
};

const proxyMikrowispGetClientDetails = async (req) => {
  const body = await inyectarTokenMikrowisp(req, MIKROWISP_TOKEN);
  const endpoint = buildAbsoluteApiUrl(MIKROWISP_API_BASE, "/GetClientsDetails");
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body,
  });
  const json = await readProxyJsonResponse(response, "Mikrowisp GetClientsDetails");
  return { status: response.status, json };
};

const proxyMikrowispNod04GetClientDetails = async (req) => {
  const body = await inyectarTokenMikrowisp(req, MIKROWISP_NOD04_TOKEN);
  const endpoint = buildAbsoluteApiUrl(MIKROWISP_NOD04_API_BASE, "/GetClientsDetails");
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body,
  });
  const json = await readProxyJsonResponse(response, "Mikrowisp Nod04 GetClientsDetails");
  return { status: response.status, json };
};

// ─── Sincronizacion diaria de estado_servicio contra Mikrowisp (Nod_01/02/03) ──
// Pedido real: saber a diario cuantos clientes estan ACTIVO/SUSPENDIDO sin
// depender de que alguien entre a revisar Mikrowisp a mano. Existia una
// version MANUAL de esto en el panel web (App.jsx, "Sync MikroTik") que
// servia de base, pero tenia 2 problemas reales encontrados al auditarla
// antes de automatizarla (ver conversacion/memoria):
//   1. La ruta que usaba (/api/mikrowisp/GetClientsDetails) siempre inyecta
//      MIKROWISP_TOKEN del proceso -- si esa variable queda mal configurada
//      en EasyPanel (paso real, confirmado), la sync entera fallaba en
//      silencio sin que nadie lo notara.
//   2. Buscaba por DNI y tomaba el primer resultado -- un DNI con 2+
//      servicios (confirmado con datos reales: OBRAS HERGON S.A., Country
//      Club Tiabaya, etc.) podia terminar copiando el estado de un servicio
//      al otro sin ninguna base real, porque Mikrowisp solo devuelve el/los
//      servicio(s) que calcen con esa cedula en esa consulta puntual.
// Esta version corrige ambos: el token se usa server-side siempre (nunca
// via una ruta que dependa de un env var roto sin fallback), y cada fila se
// empareja con su servicio real de Mikrowisp comparando pppuser === usuario_nodo
// (dato que ya guardamos nosotros) -- si no hay forma de emparejar con
// certeza, esa fila NO se toca y queda marcada para revision manual.
const ESTADO_SYNC_NODOS = ["Nod_01", "Nod_02", "Nod_03"];

function normalizarEstadoMikrowispSync(raw) {
  const txt = String(raw || "").trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  if (!txt) return "DESCONOCIDO";
  if (txt.includes("activo") || txt.includes("online") || txt.includes("enabled") || txt === "up") return "ACTIVO";
  if (txt.includes("suspend") || txt.includes("cortado") || txt.includes("bloque") || txt.includes("disabled") || txt.includes("moroso") || txt.includes("deuda")) return "SUSPENDIDO";
  if (txt.includes("inactivo") || txt.includes("offline") || txt === "down") return "INACTIVO";
  return "DESCONOCIDO";
}

// select("*") de PostgREST tiene un tope de 1000 filas por defecto -- Nod_01/
// 02/03 con DNI ya son ~1746 filas, asi que hace falta paginar.
async function fetchSupabaseRowsPaginado(table, query, pageSize = 1000) {
  let offset = 0;
  let todas = [];
  for (;;) {
    const pagina = await fetchSupabaseRows(table, `${query}&limit=${pageSize}&offset=${offset}`);
    todas = todas.concat(pagina);
    if (!Array.isArray(pagina) || pagina.length < pageSize) break;
    offset += pageSize;
  }
  return todas;
}

async function consultarMikrowispPorCedula(cedula) {
  const endpoint = buildAbsoluteApiUrl(MIKROWISP_API_BASE, "/GetClientsDetails");
  const response = await fetchConTimeout(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ token: MIKROWISP_TOKEN, cedula }),
  }, 20000);
  return readProxyJsonResponse(response, "Mikrowisp GetClientsDetails (sync estados)");
}

// Mikrowisp entrega fecha_suspendido en hora local de Lima, sin offset
// ("2026-09-13 23:50:08") -- se le agrega "-05:00" explicito para que
// Postgres no la interprete como UTC por error (5 horas de diferencia).
function normalizarFechaSuspendidoMikrowisp(raw) {
  const txt = String(raw || "").trim();
  if (!txt || txt.startsWith("0000-00-00")) return null;
  return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(txt) ? `${txt}-05:00` : txt;
}

async function aplicarEstadoSiCambio(fila, estadoNuevo, fechaSuspendidoNueva, resumen) {
  if (!estadoNuevo || estadoNuevo === "DESCONOCIDO") {
    resumen.sin_match += 1;
    resumen.detalle_sin_match.push({ id: fila.id, dni: fila.dni, motivo: "Mikrowisp no devolvio un estado reconocible" });
    return;
  }
  const estadoCambio = estadoNuevo !== String(fila.estado_servicio || "").toUpperCase();
  // fecha_suspendido puede llegar vacia hoy (columna nueva, filas viejas sin
  // dato) aunque el estado no haya cambiado -- se completa igual la
  // primera vez que se ve, sin esperar a que el estado cambie de nuevo.
  const fechaCambio = (fechaSuspendidoNueva || null) !== (fila.fecha_suspendido || null);
  if (!estadoCambio && !fechaCambio) {
    resumen.sin_cambios += 1;
    return;
  }
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/clientes?id=eq.${fila.id}`, {
      method: "PATCH",
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      // Solo estado_servicio/fecha_suspendido -- NUNCA reescribir la fila
      // completa aca. Bug real ya ocurrido antes con la version manual:
      // reescribir todo el registro desde una copia en memoria pisaba
      // caja_nap/puerto_nap a null para cualquier cliente cuyo estado
      // hubiera cambiado.
      body: JSON.stringify({
        estado_servicio: estadoNuevo,
        fecha_suspendido: fechaSuspendidoNueva,
        ultima_actualizacion: new Date().toISOString(),
      }),
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    resumen.actualizados += 1;
  } catch (e) {
    resumen.errores += 1;
  }
}

async function sincronizarEstadosMikrowisp() {
  const resumen = {
    total_dnis: 0, total_filas: 0, actualizados: 0, sin_cambios: 0,
    sin_match: 0, errores: 0, detalle_sin_match: [], iniciado: new Date().toISOString(),
  };

  const filasCrudas = await fetchSupabaseRowsPaginado(
    "clientes",
    `select=id,dni,usuario_nodo,estado_servicio,fecha_suspendido&nodo=in.(${ESTADO_SYNC_NODOS.join(",")})&dni=not.is.null`
  );
  const filas = filasCrudas.filter((f) => String(f.dni || "").replace(/\D/g, "").length >= 6);
  resumen.total_filas = filas.length;

  const porDni = new Map();
  for (const f of filas) {
    const dni = String(f.dni || "").replace(/\D/g, "");
    if (!porDni.has(dni)) porDni.set(dni, []);
    porDni.get(dni).push(f);
  }
  resumen.total_dnis = porDni.size;

  const dnis = Array.from(porDni.keys());
  const CONCURRENCIA = 5;
  for (let i = 0; i < dnis.length; i += CONCURRENCIA) {
    const lote = dnis.slice(i, i + CONCURRENCIA);
    await Promise.all(lote.map(async (dni) => {
      const filasDelDni = porDni.get(dni);
      let resp;
      try {
        resp = await consultarMikrowispPorCedula(dni);
      } catch (e) {
        resumen.errores += filasDelDni.length;
        return;
      }
      const datosArr = Array.isArray(resp?.datos) ? resp.datos : (resp?.datos ? [resp.datos] : []);
      if (!datosArr.length) {
        resumen.sin_match += filasDelDni.length;
        filasDelDni.forEach((f) => resumen.detalle_sin_match.push({ id: f.id, dni, motivo: "Mikrowisp no devolvio datos para esta cedula" }));
        return;
      }
      // Un solo servicio registrado para este DNI en nuestra base -- no
      // hace falta emparejar por pppuser, se usa el estado del (unico)
      // resultado directo.
      if (filasDelDni.length === 1) {
        await aplicarEstadoSiCambio(
          filasDelDni[0],
          normalizarEstadoMikrowispSync(datosArr[0]?.estado),
          normalizarFechaSuspendidoMikrowisp(datosArr[0]?.fecha_suspendido),
          resumen
        );
        return;
      }
      // 2+ servicios para el mismo DNI: emparejar cada fila nuestra con el
      // registro de Mikrowisp cuyo servicios[].pppuser coincida con
      // usuario_nodo -- evita aplicar a ciegas el estado de un servicio al
      // otro solo por compartir DNI (bug real detectado con datos de
      // produccion antes de automatizar esto).
      for (const fila of filasDelDni) {
        const usuarioNodo = String(fila.usuario_nodo || "").trim().toLowerCase();
        if (!usuarioNodo) {
          resumen.sin_match += 1;
          resumen.detalle_sin_match.push({ id: fila.id, dni, motivo: "DNI con 2+ servicios y esta fila no tiene usuario_nodo guardado para emparejar" });
          continue;
        }
        const match = datosArr.find((d) =>
          Array.isArray(d?.servicios) && d.servicios.some((s) => String(s?.pppuser || "").trim().toLowerCase() === usuarioNodo)
        );
        if (!match) {
          resumen.sin_match += 1;
          resumen.detalle_sin_match.push({ id: fila.id, dni, motivo: `DNI con 2+ servicios, pppuser "${fila.usuario_nodo}" no aparece en la respuesta de Mikrowisp` });
          continue;
        }
        await aplicarEstadoSiCambio(
          fila,
          normalizarEstadoMikrowispSync(match?.estado),
          normalizarFechaSuspendidoMikrowisp(match?.fecha_suspendido),
          resumen
        );
      }
    }));
    await new Promise((r) => setTimeout(r, 250));
  }

  resumen.terminado = new Date().toISOString();
  return resumen;
}

// ─── Corte automatico de facturas "Libre" de prorrateo vencidas ─────────
// Mikrowisp NO corta ni avisa solo para facturas tipo "Libre" (solo para
// las "Servicios" normales) -- confirmado revisando su documentacion
// oficial. Sin esto, un cliente podia dejar de pagar el prorrateo de la
// instalacion sin ninguna consecuencia automatica, ya que con el fix de
// fecha_fija (ver mas arriba) tampoco se genera una factura "Servicios"
// hasta el siguiente ciclo completo.
// Pedido explicito del usuario: 10 dias de tolerancia desde el vencimiento,
// aviso por WhatsApp 1 dia antes de cortar (dia 9), corte al dia 10. Al
// pagar la factura (PaidInvoice, flujo normal de oficina), Mikrowisp
// reactiva solo -- documentado textualmente como "Pagar una factura y
// Activa al cliente si se encuentra suspendido" -- por eso este job NUNCA
// llama ActiveService, solo vigila para avisar/cortar.
const PRORRATEO_DIAS_GRACIA = Number(process.env.PRORRATEO_DIAS_GRACIA || 10);
const PRORRATEO_NODOS = (process.env.PRORRATEO_NODOS || "Nod_01,Nod_02,Nod_03")
  .split(",")
  .map((n) => n.trim())
  .filter(Boolean);

async function obtenerWhatsappConfigEmpresa(empresa) {
  try {
    const rows = await fetchSupabaseRows("whatsapp_config", `select=*&empresa=eq.${encodeURIComponent(empresa)}&limit=1`);
    return Array.isArray(rows) && rows[0] ? rows[0] : null;
  } catch {
    return null;
  }
}

async function enviarWhatsAppProrrateo(waCfg, fila, diasVencido) {
  if (!waCfg?.habilitado || !waCfg.base_url || !waCfg.api_key || !waCfg.instance_name) return false;
  const numeroRaw = String(fila.celular || "").split(/[,;/|]+/)[0].trim();
  if (!numeroRaw) return false;
  let phone = numeroRaw.replace(/[\s\-()]/g, "");
  if (phone.startsWith("+")) phone = phone.slice(1);
  if (/^9\d{8}$/.test(phone)) phone = "51" + phone;
  const tpl = waCfg.template_prorrateo_recordatorio ||
    "RECORDATORIO\n📣 {empresa}:\nHola {nombre}, le recordamos que tiene un pago pendiente de S/{monto} por la instalación de su servicio, con vencimiento el {fecha}.\n\nEvita el corte realizando tu pago a tiempo.\n\n📧 Envíanos tu comprobante o consulta los métodos de pago aquí 👇\n\nCódigo: {dni}🔑";
  const mensaje = tpl
    .replace(/{nombre}/g, fila.nombre || "")
    .replace(/{dni}/g, fila.dni || "")
    .replace(/{empresa}/g, fila.empresa || "AMERICANET")
    .replace(/{fecha}/g, fila.prorrateo_vencimiento || "")
    .replace(/{monto}/g, fila.prorrateo_monto != null ? String(fila.prorrateo_monto) : "");
  try {
    const url = `${String(waCfg.base_url).replace(/\/$/, "")}/message/sendText/${waCfg.instance_name}`;
    const res = await fetchConTimeout(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: waCfg.api_key },
      body: JSON.stringify({ number: phone, text: mensaje }),
    }, 10000);
    return res.ok;
  } catch {
    return false;
  }
}

async function revisarProrrateosVencidos() {
  const resumen = { revisados: 0, avisados: 0, suspendidos: 0, pagados: 0, errores: 0, iniciado: new Date().toISOString() };
  try {
    const filas = await fetchSupabaseRowsPaginado(
      "clientes",
      `select=id,dni,nombre,nodo,celular,empresa,prorrateo_factura_id,prorrateo_vencimiento,prorrateo_aviso_enviado&prorrateo_factura_id=not.is.null&nodo=in.(${PRORRATEO_NODOS.join(",")})`
    );
    resumen.revisados = filas.length;
    const hoyLima = new Date(Date.now() - 5 * 3600000); // UTC-5, sin horario de verano

    for (const fila of filas) {
      try {
        if (!fila.prorrateo_vencimiento) continue;
        const vence = new Date(fila.prorrateo_vencimiento + "T00:00:00");
        const diasVencido = Math.floor((hoyLima - vence) / 86400000);
        if (diasVencido < PRORRATEO_DIAS_GRACIA - 1) continue; // ni aviso ni corte todavia

        // Confirmar contra Mikrowisp si de verdad sigue sin pagar --
        // nunca confiar solo en nuestra copia local, puede estar desactualizada.
        const endpoint = buildAbsoluteApiUrl(MIKROWISP_API_BASE, "/GetInvoice");
        const response = await fetchConTimeout(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ token: MIKROWISP_TOKEN, idfactura: fila.prorrateo_factura_id }),
        }, 15000);
        const json = await readProxyJsonResponse(response, "Mikrowisp GetInvoice (prorrateo)");
        const factura = json?.factura || (Array.isArray(json?.datos) ? json.datos[0] : json?.datos) || json;
        const estado = String(factura?.estado || "").toLowerCase();

        if (estado === "pagado") {
          // Ya se pago -- dejar de vigilar esta factura. Mikrowisp ya
          // reactivo solo si estaba suspendido (PaidInvoice lo hace).
          await fetch(`${SUPABASE_URL}/rest/v1/clientes?id=eq.${fila.id}`, {
            method: "PATCH",
            headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}`, "Content-Type": "application/json", Prefer: "return=minimal" },
            body: JSON.stringify({ prorrateo_factura_id: null, prorrateo_vencimiento: null, prorrateo_aviso_enviado: false }),
          });
          resumen.pagados += 1;
          continue;
        }

        if (diasVencido === PRORRATEO_DIAS_GRACIA - 1) {
          // Dia 9: aviso, todavia sin cortar.
          if (fila.prorrateo_aviso_enviado) continue;
          const waCfg = await obtenerWhatsappConfigEmpresa(fila.empresa || "Americanet");
          const enviado = await enviarWhatsAppProrrateo(waCfg, { ...fila, prorrateo_monto: factura?.total }, diasVencido);
          if (enviado) {
            await fetch(`${SUPABASE_URL}/rest/v1/clientes?id=eq.${fila.id}`, {
              method: "PATCH",
              headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}`, "Content-Type": "application/json", Prefer: "return=minimal" },
              body: JSON.stringify({ prorrateo_aviso_enviado: true }),
            });
            resumen.avisados += 1;
          }
          continue;
        }

        if (diasVencido >= PRORRATEO_DIAS_GRACIA) {
          // Dia 10+: cortar via Mikrowisp (SuspendService) -- no por
          // Mikrotik directo, asi Mikrowisp tambien queda al tanto.
          // "clientes" no guarda el id interno de Mikrowisp (vive en el
          // espejo "mikrowisp_clientes", enlazado por cedula, no por id) --
          // se consulta en vivo por cedula, mismo patron ya usado en
          // sincronizarEstadosMikrowisp.
          const dniLimpio = String(fila.dni || "").replace(/\D/g, "");
          if (!dniLimpio) { resumen.errores += 1; continue; }
          const mkwResp = await consultarMikrowispPorCedula(dniLimpio).catch(() => null);
          const mkwId = mkwResp?.datos?.[0]?.id || mkwResp?.datos?.id;
          if (!mkwId) { resumen.errores += 1; continue; }
          const susEndpoint = buildAbsoluteApiUrl(MIKROWISP_API_BASE, "/SuspendService");
          const susRes = await fetchConTimeout(susEndpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ token: MIKROWISP_TOKEN, idcliente: mkwId }),
          }, 15000);
          await readProxyJsonResponse(susRes, "Mikrowisp SuspendService (prorrateo)");
          await fetch(`${SUPABASE_URL}/rest/v1/clientes?id=eq.${fila.id}`, {
            method: "PATCH",
            headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}`, "Content-Type": "application/json", Prefer: "return=minimal" },
            body: JSON.stringify({ prorrateo_factura_id: null, prorrateo_vencimiento: null, prorrateo_aviso_enviado: false }),
          });
          resumen.suspendidos += 1;
        }
      } catch (e) {
        resumen.errores += 1;
        console.error(`[prorrateo] error con cliente id=${fila.id}: ${e.message}`);
      }
    }
  } catch (e) {
    console.error("[prorrateo] error general:", e.message || e);
  }
  resumen.terminado = new Date().toISOString();
  return resumen;
}

// ─── Promo "1000 Mbps por S/25 el primer mes" (piloto DIM) ───────────────────
// Separado de revisarProrrateosVencidos() a proposito -- el prorrateo normal
// se queda EXACTAMENTE igual, sin riesgo de tocar su comportamiento ya en
// produccion. Este job solo corre sobre clientes.promo1000_estado.
//
// Diferencia clave con el prorrateo normal: el servicio es prepago, asi que
// la PRIMERA factura de cada cliente (el prorrateo previo si cae en el
// bucket "medio", o la promo misma si cae en "temprano"/"tardio") ya se
// cobro en campo y se marco pagada al momento de liquidar la orden (ver
// crearServicioMikrowispNod04AlLiquidar en la app movil). Este job entonces
// NO persigue el pago de esa primera factura -- solo hace las transiciones
// que dependen de la FECHA:
//   1. "prorrateo" -> "promo": cuando se cumple la fecha en que debe
//      arrancar la promo, sube el servicio a 1000 Mbps y genera la factura
//      de S/25 (esta SI hay que perseguirla, el cliente la paga por fuera,
//      no en campo).
//   2. "promo" -> completado: cuando se cumple el mes de promo, baja el
//      servicio al plan real elegido -- de ahi en adelante Mikrowisp cobra
//      solo, con su ciclo normal (fecha_fija ya quedo seteada al liquidar).
const PROMO1000_DIAS_GRACIA = Number(process.env.PROMO1000_DIAS_GRACIA || 10);

async function procesarPromos1000() {
  const resumen = { revisados: 0, subidas_a_promo: 0, bajadas_a_plan_real: 0, avisados: 0, suspendidos: 0, pagados: 0, errores: 0, iniciado: new Date().toISOString() };
  try {
    const filas = await fetchSupabaseRowsPaginado(
      "clientes",
      `select=id,dni,nombre,nodo,celular,empresa,promo1000_estado,promo1000_factura_id,promo1000_vencimiento,promo1000_aviso_enviado,promo1000_id_perfil_real,promo1000_id_perfil_promo,promo1000_fecha_cambio_plan&promo1000_estado=not.is.null`
    );
    resumen.revisados = filas.length;
    const hoyLima = new Date(Date.now() - 5 * 3600000); // UTC-5, sin horario de verano
    const hoyStr = hoyLima.toISOString().split("T")[0];

    for (const fila of filas) {
      try {
        const dniLimpio = String(fila.dni || "").replace(/\D/g, "");
        if (!dniLimpio) { resumen.errores += 1; continue; }

        // Paso 1: todavia en el prorrateo previo (bucket "medio") -- cuando
        // se cumple el dia siguiente al vencimiento de esa factura, arranca
        // la promo.
        if (fila.promo1000_estado === "prorrateo") {
          if (!fila.promo1000_vencimiento) { resumen.errores += 1; continue; }
          const promoInicio = new Date(fila.promo1000_vencimiento + "T00:00:00");
          promoInicio.setDate(promoInicio.getDate() + 1);
          if (hoyLima < promoInicio) continue; // todavia no le toca

          const mkwResp = await consultarMikrowispPorCedula(dniLimpio).catch(() => null);
          const cli = mkwResp?.datos?.[0] || mkwResp?.datos;
          const mkwId = cli?.id;
          const svc = cli?.servicios?.[0];
          if (!mkwId || !svc?.id) { resumen.errores += 1; continue; }

          await handleMkwProxyAccion("EditService", 5, {
            id_servicio: svc.id,
            id_router: Number(svc.id_router) || 5,
            id_perfil: Number(fila.promo1000_id_perfil_promo),
          }).catch(() => {});

          const facRes = await handleMkwProxyAccion("CreateInvoiceLibre", 5, {
            id_cliente: mkwId,
            fecha_vencimiento: hoyStr,
            items: [{ descripcion: "Promo 1000 Mbps - primer mes", cantidad: 1, precio: 25, impuesto: 18 }],
          }).catch(() => null);
          const idFactura = facRes?.factura_id;
          if (!idFactura) { resumen.errores += 1; continue; }

          await fetch(`${SUPABASE_URL}/rest/v1/clientes?id=eq.${fila.id}`, {
            method: "PATCH",
            headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}`, "Content-Type": "application/json", Prefer: "return=minimal" },
            body: JSON.stringify({ promo1000_estado: "promo", promo1000_factura_id: String(idFactura), promo1000_vencimiento: hoyStr, promo1000_aviso_enviado: false }),
          });
          resumen.subidas_a_promo += 1;
          continue; // el seguimiento de pago/corte de ESTA factura recien se revisa al dia siguiente
        }

        // Paso 2: en su mes de promo -- revisar si hay que avisar/cortar
        // por falta de pago (solo aplica de verdad al bucket "medio": en
        // "temprano"/"tardio" esta factura ya vino pagada desde la
        // liquidacion, GetInvoice simplemente lo confirma y no hace nada
        // mas) y, llegado el dia, bajar al plan real elegido.
        if (fila.promo1000_estado === "promo") {
          if (fila.promo1000_factura_id) {
            const facturaJson = await handleMkwProxyAccion("GetInvoice", 5, { idfactura: fila.promo1000_factura_id }).catch(() => null);
            const factura = facturaJson?.factura || (Array.isArray(facturaJson?.datos) ? facturaJson.datos[0] : facturaJson?.datos) || facturaJson;
            const estado = String(factura?.estado || "").toLowerCase();
            if (estado === "pagado") {
              resumen.pagados += 1;
            } else if (fila.promo1000_vencimiento) {
              const vence = new Date(fila.promo1000_vencimiento + "T00:00:00");
              const diasVencido = Math.floor((hoyLima - vence) / 86400000);
              if (diasVencido === PROMO1000_DIAS_GRACIA - 1 && !fila.promo1000_aviso_enviado) {
                const waCfg = await obtenerWhatsappConfigEmpresa(fila.empresa || "DIM");
                const enviado = await enviarWhatsAppProrrateo(waCfg, { ...fila, prorrateo_vencimiento: fila.promo1000_vencimiento, prorrateo_monto: 25 }, diasVencido);
                if (enviado) {
                  await fetch(`${SUPABASE_URL}/rest/v1/clientes?id=eq.${fila.id}`, {
                    method: "PATCH",
                    headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}`, "Content-Type": "application/json", Prefer: "return=minimal" },
                    body: JSON.stringify({ promo1000_aviso_enviado: true }),
                  });
                  resumen.avisados += 1;
                }
              } else if (diasVencido >= PROMO1000_DIAS_GRACIA) {
                const mkwResp = await consultarMikrowispPorCedula(dniLimpio).catch(() => null);
                const mkwId = mkwResp?.datos?.[0]?.id || mkwResp?.datos?.id;
                if (mkwId) {
                  await handleMkwProxyAccion("SuspendService", 5, { idcliente: mkwId }).catch(() => {});
                  resumen.suspendidos += 1;
                }
              }
            }
          }

          // Independiente del pago: si ya se cumplio el mes de promo, baja
          // al plan real igual (si quedo suspendido por falta de pago,
          // sigue suspendido -- Mikrowisp lo reactiva solo al pagar,
          // PaidInvoice ya confirmado que reactiva automaticamente).
          if (fila.promo1000_fecha_cambio_plan && hoyStr >= fila.promo1000_fecha_cambio_plan) {
            const mkwResp2 = await consultarMikrowispPorCedula(dniLimpio).catch(() => null);
            const cli2 = mkwResp2?.datos?.[0] || mkwResp2?.datos;
            const svc2 = cli2?.servicios?.[0];
            if (svc2?.id) {
              await handleMkwProxyAccion("EditService", 5, {
                id_servicio: svc2.id,
                id_router: Number(svc2.id_router) || 5,
                id_perfil: Number(fila.promo1000_id_perfil_real),
              }).catch(() => {});
              await fetch(`${SUPABASE_URL}/rest/v1/clientes?id=eq.${fila.id}`, {
                method: "PATCH",
                headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}`, "Content-Type": "application/json", Prefer: "return=minimal" },
                body: JSON.stringify({ promo1000_estado: null, promo1000_factura_id: null, promo1000_vencimiento: null, promo1000_aviso_enviado: false }),
              });
              resumen.bajadas_a_plan_real += 1;
            } else {
              resumen.errores += 1;
            }
          }
        }
      } catch (e) {
        resumen.errores += 1;
        console.error(`[promo1000] error con cliente id=${fila.id}: ${e.message}`);
      }
    }
  } catch (e) {
    console.error("[promo1000] error general:", e.message || e);
  }
  resumen.terminado = new Date().toISOString();
  return resumen;
}

const proxyMikrowispNewUser = async (req) => {
  const body = await inyectarTokenMikrowisp(req, MIKROWISP_TOKEN);
  const endpoint = buildAbsoluteApiUrl(MIKROWISP_API_BASE, "/NewUser");
  const response = await fetchConTimeout(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body,
  });
  const json = await readProxyJsonResponse(response, "Mikrowisp NewUser");
  return { status: response.status, json };
};

const proxyMikrowispNod04NewUser = async (req) => {
  const body = await inyectarTokenMikrowisp(req, MIKROWISP_NOD04_TOKEN);
  const endpoint = buildAbsoluteApiUrl(MIKROWISP_NOD04_API_BASE, "/NewUser");
  const response = await fetchConTimeout(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body,
  });
  const json = await readProxyJsonResponse(response, "Mikrowisp Nod04 NewUser");
  return { status: response.status, json };
};

// ── Proxy generico "sidebar-proxy" (reemplaza el webhook de n8n) ───────────
// Mismo contrato que el nodo "Code_Proxy" de n8n: recibe {nodo, accion,
// payload, token} y decide a que Mikrowisp/Chatwoot/SmartOLT pegarle. Vive
// aca (nuestro backend) en vez de n8n para evitar el salto extra de red y la
// contencion con otros workflows (bot de pagos) que corren en esa misma
// instancia de n8n compartida.
const MKW_PROXY_TIMEOUT_MS = 20000;
const fetchConTimeout = async (url, opts = {}, ms = MKW_PROXY_TIMEOUT_MS) => {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } catch (e) {
    if (e?.name === "AbortError") throw new Error(`Tiempo de espera agotado (${ms}ms) llamando a ${url}`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
};

// Nod_04=5, Nod_05=11, Nod_06=12 son el mismo Mikrowisp de DimFiber
// (app.dimfiber.com); el "4" se mantiene por compatibilidad con el codigo
// viejo de n8n que ya usaba ese valor ademas del 5.
// OJO: "12" se saco de este set -- colisiona con el router NUEVO de Nod_03
// (Americanet, VLAN 102), que por coincidencia tiene el mismo id numerico
// en la instancia de Mikrowisp de Americanet. Con "12" en este set, un
// pedido de GetRedesIpv4/GetPerfiles para el Nod_03 nuevo se clasificaba
// como DIM y se mandaba a la instancia de Mikrowisp equivocada
// (app.dimfiber.com en vez de americanet.club) -- por eso el "Rango IPv4"
// salia vacio al crear un servicio en Nod_03. Confirmado que nada de este
// codigo manda nodo=11/12 para DIM en este proxy generico (siempre manda
// nodo=5, literal, via el patron "esDim ? 5 : nodoNum"); "11" se deja
// porque no colisiona con ningun router de Americanet.
const MKW_PROXY_NODOS_DIM = new Set([4, 5, 11]);
const MKW_PROXY_ACCIONES = new Set([
  "GetInvoices", "GetInvoice", "GetClientsDetails", "PaidInvoice", "PromesaPago",
  "CreateInvoice", "CreateInvoiceLibre", "DeleteInvoice", "DeleteTransaccion",
  "ActiveService", "SuspendService", "UpdateUser", "GetPerfiles", "EditService",
  "GetRedesIpv4", "NewService", "GetPlantillasFacturacion", "NewSMS",
  "ChangeFacturacionConfig",
]);

// Tokens por defecto identicos a los que ya usaba el Code_Proxy de n8n
// (hardcodeados ahi tambien, no via env var). OJO: son distintos de
// MIKROWISP_TOKEN/MIKROWISP_NOD04_TOKEN de mas arriba -- esas dos si vienen
// de variables de entorno del servicio "diagno" en Easypanel, y la de
// Americanet (MIKROWISP_TOKEN) esta mal configurada ahi (se resuelve a
// "......" en vez del token real, confirmado con /api/mikrowisp/test). En la
// practica casi todas las llamadas ya mandan su propio token de agente, asi
// que esto solo importa como fallback cuando no se manda ninguno.
const MKW_PROXY_DEFAULT_TOKEN_DIM = "SE8xNXBlNzBvR2NFTFlQVWl0Y0psZz09";
const MKW_PROXY_DEFAULT_TOKEN_AMN = "LzNXSERnUHBMMS91b0NzUGFTVkFkZz09";

const handleMkwProxyAccion = async (accion, nodo, payload, tokenOverride, baseOverride, esDimOverride) => {
  if (!MKW_PROXY_ACCIONES.has(accion)) throw new Error("Accion no permitida: " + accion);
  // esDimOverride: nodo=12 es ambiguo (Nod_06 de DimFiber Y Nod_03 migrado de
  // Americanet usan ese mismo numero en sus respectivas instancias de
  // Mikrowisp -- ver comentario de MKW_PROXY_NODOS_DIM). Cuando el que llama
  // YA SABE a que cliente/instancia pertenece el dato (ej: SidebarApp leyendo
  // una fila de mikrowisp_clientes cuyo "empresa" ya resolvio como "nod06"),
  // manda este flag explicito en vez de confiar en la adivinanza por numero.
  const isDim = typeof esDimOverride === "boolean" ? esDimOverride : MKW_PROXY_NODOS_DIM.has(Number(nodo || 0));
  // baseOverride: permite que un cliente (via CRM/tenant_config) mande su
  // propia URL de Mikrowisp sin que el servidor tenga que conocerla de
  // antemano -- asi un tenant nuevo funciona sin tocar este archivo.
  const base = baseOverride || (isDim ? MIKROWISP_NOD04_API_BASE : MIKROWISP_API_BASE);
  const defaultTok = isDim ? MKW_PROXY_DEFAULT_TOKEN_DIM : MKW_PROXY_DEFAULT_TOKEN_AMN;
  const tok = tokenOverride || defaultTok;
  const endpoint = buildAbsoluteApiUrl(base, "/" + accion);
  const response = await fetchConTimeout(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ token: tok, ...(payload || {}) }),
  });
  const json = await readProxyJsonResponse(response, "Mikrowisp " + accion);
  return json;
};

// ─── Resolucion de credenciales de Chatwoot por tenant (multi-tenant aditivo) ──
// Permite que un ISP nuevo, dado de alta SOLO en el CRM (tabla tenant_config),
// use esta misma instancia compartida sin desplegar una copia propia ni tocar
// variables de entorno aca. Si el request no manda tenant_id, todo se
// comporta EXACTAMENTE igual que antes (constantes CHATWOOT_BASE/TOKEN de
// arriba) -- Americanet, DIM y cualquier otro tenant con instancia dedicada
// propia no se ven afectados por este cambio en absoluto.
//
// Seguridad: cada tenant tiene su PROPIO backend_token (nunca compartido
// entre tenants) guardado en tenant_config. El frontend de ese tenant lo
// manda en cada request junto a su tenant_id; aca se compara contra lo
// guardado antes de usar las credenciales de Chatwoot de ESE tenant. Si
// alguien extrae el token del bundle publico de un tenant (es un VITE_*,
// siempre extraible), solo puede suplantar a ESE tenant -- mismo radio de
// exposicion que ya existe hoy con las instancias dedicadas por tenant.
const AMNET_CRM_SUPABASE_URL = "https://cdwdmuwfahihqbnkxlxl.supabase.co";
const AMNET_CRM_SERVICE_ROLE_KEY = String(process.env.AMNET_CRM_SERVICE_ROLE_KEY || "").trim();
const TENANT_CREDS_CACHE_MS = 5 * 60 * 1000;
const tenantCredsCache = new Map(); // tenant_id -> { data, expiresAt }

async function resolveTenantChatwootCreds(tenantId, tenantToken) {
  if (!tenantId) return null; // sin tenant_id -> comportamiento de siempre
  if (!tenantToken) throw new Error("tenant_token requerido junto con tenant_id.");
  if (!AMNET_CRM_SERVICE_ROLE_KEY) {
    throw new Error("AMNET_CRM_SERVICE_ROLE_KEY no configurado en este servidor -- no se puede resolver tenants.");
  }
  const cacheado = tenantCredsCache.get(tenantId);
  if (cacheado && cacheado.expiresAt > Date.now()) return cacheado.data;
  const url = `${AMNET_CRM_SUPABASE_URL}/rest/v1/tenant_config?tenant_id=eq.${encodeURIComponent(tenantId)}&select=backend_token,chatwoot_url,chatwoot_token`;
  const res = await fetch(url, {
    headers: {
      apikey: AMNET_CRM_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${AMNET_CRM_SERVICE_ROLE_KEY}`,
      Accept: "application/json",
    },
  });
  if (!res.ok) throw new Error(`No se pudo consultar tenant_config del CRM (HTTP ${res.status}).`);
  const rows = await res.json().catch(() => []);
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row || !row.backend_token) throw new Error("Tenant desconocido o sin backend_token configurado en el CRM.");
  if (String(row.backend_token) !== String(tenantToken)) throw new Error("Token de tenant invalido.");
  if (!row.chatwoot_url || !row.chatwoot_token) throw new Error("Este tenant no tiene Chatwoot configurado en el CRM.");
  const data = { base: String(row.chatwoot_url).trim().replace(/\/+$/, ""), token: String(row.chatwoot_token).trim() };
  tenantCredsCache.set(tenantId, { data, expiresAt: Date.now() + TENANT_CREDS_CACHE_MS });
  return data;
}

// Override directo (sin pasar por el CRM/tenant_id) -- para un tenant que
// ya tiene su Chatwoot propio y conocido (ej. DIM: chat.wolgest.com) y no
// necesita el flujo de "onboarding" via el CRM. Mismo patron que ya usa
// Mikrowisp (body.token/body.apiBase) para esto mismo. Si el payload trae
// chatwoot_base + chatwoot_token, se usan tal cual, sin pisar nada mas.
function resolveCredsConOverride(body) {
  if (body?.payload?.chatwoot_base && body?.payload?.chatwoot_token) {
    return Promise.resolve({ base: String(body.payload.chatwoot_base).trim().replace(/\/+$/, ""), token: String(body.payload.chatwoot_token).trim() });
  }
  return resolveTenantChatwootCreds(body.tenant_id, body.tenant_token);
}

const cwBuscarContacto = async (phone, creds = null, acctId = "1", dni = "") => {
  const base = creds?.base || CHATWOOT_BASE;
  const token = creds?.token || CHATWOOT_TOKEN;
  const local = String(phone || "").slice(-9);
  for (const q of [phone, "51" + local, local]) {
    if (!q) continue;
    const sr = await fetchConTimeout(
      `${base}/api/v1/accounts/${acctId}/contacts/search?q=${encodeURIComponent(q)}`,
      { headers: { api_access_token: token } },
    ).then((r) => r.json()).catch(() => ({}));
    const contacts = sr?.payload?.contacts || sr?.payload || [];
    const found = Array.isArray(contacts) ? contacts[0] : null;
    if (found?.id) return found.id;
  }
  // Fallback: el celular registrado en la ficha puede no ser el que el
  // cliente realmente usa para escribir por WhatsApp (celular distinto al
  // de instalacion) -- confirmado con un caso real 2026-11-03. El DNI si
  // suele coincidir (es un atributo personalizado de contacto en
  // Chatwoot), asi que se intenta filtrar por ese atributo antes de
  // rendirse. Se prueban un par de variantes de la clave del atributo
  // porque no hay forma de confirmar el slug exacto sin acceso directo al
  // panel de Chatwoot de cada tenant.
  const dniLimpio = String(dni || "").replace(/\D/g, "");
  if (dniLimpio) {
    for (const attrKey of ["dni", "DNI"]) {
      const fr = await fetchConTimeout(
        `${base}/api/v1/accounts/${acctId}/contacts/filter`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", api_access_token: token },
          body: JSON.stringify({
            payload: [{
              attribute_key: attrKey,
              filter_operator: "equal_to",
              values: [dniLimpio],
              query_operator: null,
              attribute_model: "custom_attribute",
            }],
          }),
        },
      ).then((r) => r.json()).catch(() => ({}));
      const contacts = fr?.payload || [];
      const found = Array.isArray(contacts) ? contacts[0] : null;
      if (found?.id) return found.id;
    }
  }
  return null;
};

const cwFetchAllMessages = async (convId, acctId, creds = null) => {
  const base = creds?.base || CHATWOOT_BASE;
  const token = creds?.token || CHATWOOT_TOKEN;
  let all = [];
  let beforeId = null;
  for (let i = 0; i < 6; i++) {
    let url = `${base}/api/v1/accounts/${acctId}/conversations/${convId}/messages`;
    if (beforeId) url += "?before=" + beforeId;
    const mr = await fetchConTimeout(url, { headers: { api_access_token: token } }).then((r) => r.json()).catch(() => ({}));
    const page = mr?.payload?.messages || mr?.payload || [];
    if (!page.length) break;
    all = all.concat(page);
    const idsPagina = page.map((m) => Number(m.id)).filter((n) => Number.isFinite(n));
    if (!idsPagina.length) break;
    const masViejo = Math.min(...idsPagina);
    if (beforeId !== null && masViejo >= beforeId) break;
    beforeId = masViejo;
    if (page.length < 20) break;
  }
  return all;
};

const handleChatwootMessage = async (payload, creds = null) => {
  const base = creds?.base || CHATWOOT_BASE;
  const token = creds?.token || CHATWOOT_TOKEN;
  const phone = String(payload?.phone || "").replace(/\D/g, "");
  const msg = String(payload?.message || "");
  const acctId = String(payload?.account_id || "1");
  const attachmentUrl = payload?.attachment_url || null;
  // private: nota interna (solo visible para agentes, no para el cliente)
  // -- usado por bot-pagos-comprobante al escalar, para dejar el resumen
  // directo en la conversación además de avisar al grupo de WhatsApp.
  // Default false preserva el comportamiento de siempre para cualquier
  // llamador existente que no lo mande.
  const esPrivada = payload?.private === true;
  if (!msg) throw new Error("message requerido");
  // conv_id: opcional, pero CRITICO cuando lo manda el sidebar -- este
  // mismo bug ya se habia resuelto para Resolver_Conversacion/Asignar_Equipo
  // (ver handleChatwootResolverConversacion/handleChatwootAsignarEquipo, que
  // SI aceptan conv_id directo) pero el envio de mensajes (el que de verdad
  // dispara el "PAGO VALIDADO" etc) se quedo buscando SOLO por telefono.
  // Bug real reportado: un cliente con conversaciones en mas de una bandeja
  // (inbox) de Chatwoot podia recibir el mensaje por la conversacion
  // EQUIVOCADA -- "convs.find(open) || convs[0]" no tiene forma de saber
  // cual de esas conversaciones es la que el agente tiene abierta en el
  // sidebar en ese momento. Con conv_id, se usa esa EXACTA, sin adivinar.
  let convId = payload?.conv_id || null;
  if (!convId) {
    if (!phone) throw new Error("phone o conv_id requeridos");
    const contactId = await cwBuscarContacto(phone, creds, acctId);
    if (!contactId) throw new Error("Contacto no encontrado: " + phone);
    const cr = await fetchConTimeout(`${base}/api/v1/accounts/${acctId}/contacts/${contactId}/conversations`, {
      headers: { api_access_token: token },
    }).then((r) => r.json()).catch(() => ({}));
    const convs = cr?.payload || [];
    const conv = convs.find((c) => c.status === "open") || convs[0];
    convId = conv?.id;
  }
  if (!convId) throw new Error("Sin conversación activa");
  const conv = { id: convId };
  if (attachmentUrl) {
    const imgRes = await fetchConTimeout(attachmentUrl, {});
    const buf = Buffer.from(await imgRes.arrayBuffer());
    const contentType = imgRes.headers.get("content-type") || "image/jpeg";
    const fd = new FormData();
    fd.append("attachments[]", new Blob([buf], { type: contentType }), "imagen");
    fd.append("message_type", "outgoing");
    fd.append("private", "false");
    const upRes = await fetchConTimeout(`${base}/api/v1/accounts/${acctId}/conversations/${conv.id}/messages`, {
      method: "POST",
      headers: { api_access_token: token },
      body: fd,
    });
    await readProxyJsonResponse(upRes, "Chatwoot upload imagen").catch(() => ({}));
    const txtRes = await fetchConTimeout(`${base}/api/v1/accounts/${acctId}/conversations/${conv.id}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", api_access_token: token },
      body: JSON.stringify({ content: msg, message_type: "outgoing", private: false }),
    });
    return await readProxyJsonResponse(txtRes, "Chatwoot mensaje texto");
  }
  const mr = await fetchConTimeout(`${base}/api/v1/accounts/${acctId}/conversations/${conv.id}/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json", api_access_token: token },
    body: JSON.stringify({ content: msg, message_type: "outgoing", private: esPrivada }),
  });
  return await readProxyJsonResponse(mr, "Chatwoot mensaje");
};

// Cierra (marca "resolved") la conversación abierta de un cliente -- usado
// por bot-pagos-comprobante después de un pago confirmado, equivalente al
// nodo Resolver_Conversacion del n8n v2 (antes no existía este caso en el
// proxy, el bot nuevo contestaba pero dejaba la conversación abierta).
const handleChatwootResolverConversacion = async (payload, creds = null) => {
  const base = creds?.base || CHATWOOT_BASE;
  const token = creds?.token || CHATWOOT_TOKEN;
  const phone = String(payload?.phone || "").replace(/\D/g, "");
  const acctId = String(payload?.account_id || "1");
  const directConvId = payload?.conv_id || null;
  let convId = directConvId;
  if (!convId) {
    if (!phone) throw new Error("phone o conv_id requerido");
    const contactId = await cwBuscarContacto(phone, creds, acctId);
    if (!contactId) throw new Error("Contacto no encontrado: " + phone);
    const cr = await fetchConTimeout(`${base}/api/v1/accounts/${acctId}/contacts/${contactId}/conversations`, {
      headers: { api_access_token: token },
    }).then((r) => r.json()).catch(() => ({}));
    const convs = cr?.payload || [];
    const conv = convs.find((c) => c.status === "open") || convs[0];
    convId = conv?.id;
  }
  if (!convId) throw new Error("Sin conversación para resolver");
  const res = await fetchConTimeout(`${base}/api/v1/accounts/${acctId}/conversations/${convId}/toggle_status`, {
    method: "POST",
    headers: { "Content-Type": "application/json", api_access_token: token },
    body: JSON.stringify({ status: "resolved" }),
  });
  return await readProxyJsonResponse(res, "Chatwoot resolver conversacion");
};

// Asigna la conversación abierta de un cliente a un equipo de Chatwoot
// (ej. Soporte/Pagos) -- usado por bot-pagos-comprobante al escalar, para
// que la conversación aparezca filtrada en la bandeja del equipo correcto
// en vez de quedar sin asignar.
const handleChatwootAsignarEquipo = async (payload, creds = null) => {
  const base = creds?.base || CHATWOOT_BASE;
  const token = creds?.token || CHATWOOT_TOKEN;
  const phone = String(payload?.phone || "").replace(/\D/g, "");
  const acctId = String(payload?.account_id || "1");
  const teamId = payload?.team_id;
  if (!teamId) throw new Error("team_id requerido");
  const directConvId = payload?.conv_id || null;
  let convId = directConvId;
  if (!convId) {
    if (!phone) throw new Error("phone o conv_id requerido");
    const contactId = await cwBuscarContacto(phone, creds, acctId);
    if (!contactId) throw new Error("Contacto no encontrado: " + phone);
    const cr = await fetchConTimeout(`${base}/api/v1/accounts/${acctId}/contacts/${contactId}/conversations`, {
      headers: { api_access_token: token },
    }).then((r) => r.json()).catch(() => ({}));
    const convs = cr?.payload || [];
    const conv = convs.find((c) => c.status === "open") || convs[0];
    convId = conv?.id;
  }
  if (!convId) throw new Error("Sin conversación para asignar");
  const res = await fetchConTimeout(`${base}/api/v1/accounts/${acctId}/conversations/${convId}/assignments`, {
    method: "POST",
    headers: { "Content-Type": "application/json", api_access_token: token },
    body: JSON.stringify({ team_id: teamId }),
  });
  return await readProxyJsonResponse(res, "Chatwoot asignar equipo");
};

// Asigna la conversacion a un agente puntual (no a un equipo) -- usado por
// bot-pagos-comprobante cuando detecta que un asesor humano le escribio al
// cliente en una conversacion sin asignar: la auto-asigna a ese mismo
// agente para que quede clara la responsabilidad, en vez de quedar "sin
// asignar" aunque alguien ya la este atendiendo.
const handleChatwootAsignarAgente = async (payload, creds = null) => {
  const base = creds?.base || CHATWOOT_BASE;
  const token = creds?.token || CHATWOOT_TOKEN;
  const acctId = String(payload?.account_id || "1");
  const convId = payload?.conv_id;
  const assigneeId = payload?.assignee_id;
  if (!convId) throw new Error("conv_id requerido");
  if (!assigneeId) throw new Error("assignee_id requerido");
  const res = await fetchConTimeout(`${base}/api/v1/accounts/${acctId}/conversations/${convId}/assignments`, {
    method: "POST",
    headers: { "Content-Type": "application/json", api_access_token: token },
    body: JSON.stringify({ assignee_id: assigneeId }),
  });
  return await readProxyJsonResponse(res, "Chatwoot asignar agente");
};

// Marca la conversacion como leida y prende/apaga el indicador "escribiendo..."
// -- usado por bot-pagos-comprobante justo antes de mandar cada respuesta,
// para que no aparezca de la nada como un mensaje "robotico": un humano real
// primero ve el mensaje (check azul) y aparece escribiendo un rato antes de
// contestar. Ambas llamadas son best-effort puro (ver uso en server.mjs,
// chatwootTyping): si la version de Chatwoot no expone alguno de estos
// endpoints o la llamada falla, no debe romper ni demorar el envio real del
// mensaje, por eso cada una atrapa su propio error por separado.
const handleChatwootTyping = async (payload, creds = null) => {
  const base = creds?.base || CHATWOOT_BASE;
  const token = creds?.token || CHATWOOT_TOKEN;
  const phone = String(payload?.phone || "").replace(/\D/g, "");
  const acctId = String(payload?.account_id || "1");
  const status = payload?.status === "off" ? "off" : "on";
  let convId = payload?.conv_id || null;
  if (!convId) {
    if (!phone) throw new Error("phone o conv_id requerido");
    const contactId = await cwBuscarContacto(phone, creds, acctId);
    if (!contactId) throw new Error("Contacto no encontrado: " + phone);
    const cr = await fetchConTimeout(`${base}/api/v1/accounts/${acctId}/contacts/${contactId}/conversations`, {
      headers: { api_access_token: token },
    }).then((r) => r.json()).catch(() => ({}));
    const convs = cr?.payload || [];
    const conv = convs.find((c) => c.status === "open") || convs[0];
    convId = conv?.id;
  }
  if (!convId) throw new Error("Sin conversación");
  if (status === "on") {
    await fetchConTimeout(`${base}/api/v1/accounts/${acctId}/conversations/${convId}/update_last_seen`, {
      method: "POST",
      headers: { "Content-Type": "application/json", api_access_token: token },
    }).catch(() => {});
  }
  const res = await fetchConTimeout(`${base}/api/v1/accounts/${acctId}/conversations/${convId}/toggle_typing_status`, {
    method: "POST",
    headers: { "Content-Type": "application/json", api_access_token: token },
    body: JSON.stringify({ typing_status: status }),
  });
  return await readProxyJsonResponse(res, "Chatwoot typing status");
};

// Reenvia los datos del formulario web opcional de instalacion (ver
// AgendarInstalacionPage.jsx) hacia bot-pagos-comprobante, agregando el
// secreto compartido server-side -- el navegador del prospecto nunca lo
// conoce, solo manda conv_id/phone/token (ya verificados por el bot contra
// bot_pagos_v3_instalacion.form_token) mas los datos que escribio.
const handleFormularioInstalacionEnviar = async (payload) => {
  if (!BOT_PAGOS_URL || !BOT_PAGOS_WEBHOOK_SECRET) throw new Error("BOT_PAGOS_URL/BOT_PAGOS_WEBHOOK_SECRET no configurados en este servicio");
  const res = await fetchConTimeout(`${BOT_PAGOS_URL}/formulario-instalacion`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-webhook-secret": BOT_PAGOS_WEBHOOK_SECRET },
    body: JSON.stringify(payload || {}),
  });
  const json = await readProxyJsonResponse(res, "Formulario instalacion");
  // bot-pagos-comprobante ahora valida el token SINCRONO y devuelve
  // {ok:false, error} de verdad cuando el link no es valido (ver
  // tokenFormularioValido en ese servicio) -- si no se revisa aca y se
  // relanza como error real, este wrapper lo meteria dentro de "data" de
  // un {ok:true,...} exterior, y el formulario nunca se enteraria de que
  // en realidad fallo (mismo bug que motivo este cambio).
  if (!json?.ok) throw new Error(json?.error || "No se pudo enviar el formulario");
  return json;
};

// Envio MANUAL del link del formulario desde el Panel de Agentes
// (SidebarApp.jsx, boton "Enviar link de formulario") -- reenvia a
// bot-pagos-comprobante (/formulario-instalacion/enviar-manual), que
// genera el link y lo manda por WhatsApp de una. A diferencia de
// handleFormularioInstalacionEnviar, esta llamada SI espera la respuesta
// real (el agente necesita saber de inmediato si se mando bien).
const handleFormularioInstalacionLinkManual = async (payload) => {
  if (!BOT_PAGOS_URL || !BOT_PAGOS_WEBHOOK_SECRET) throw new Error("BOT_PAGOS_URL/BOT_PAGOS_WEBHOOK_SECRET no configurados en este servicio");
  const res = await fetchConTimeout(`${BOT_PAGOS_URL}/formulario-instalacion/enviar-manual`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-webhook-secret": BOT_PAGOS_WEBHOOK_SECRET },
    // marca: "americanet" | "dim" (boton del Panel de Agentes, 2026-11-09).
    body: JSON.stringify({ conv_id: payload?.conv_id, phone: payload?.phone, marca: payload?.marca || "americanet" }),
  });
  const json = await readProxyJsonResponse(res, "Formulario instalacion link manual");
  if (!json?.ok) throw new Error(json?.error || "No se pudo enviar el link");
  return json;
};

// Resuelve el token del link corto (ver generarLinkFormularioInstalacion en
// bot-pagos-comprobante -- el link ya NO lleva conv/tel en la URL, pedido
// explicito del usuario 2026-10-26: se veia largo y sospechoso) a
// conv_id/telefono. El formulario lo llama al cargar la pagina.
const handleFormularioInstalacionResolver = async (payload) => {
  if (!BOT_PAGOS_URL || !BOT_PAGOS_WEBHOOK_SECRET) throw new Error("BOT_PAGOS_URL/BOT_PAGOS_WEBHOOK_SECRET no configurados en este servicio");
  const res = await fetchConTimeout(`${BOT_PAGOS_URL}/formulario-instalacion/resolver`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-webhook-secret": BOT_PAGOS_WEBHOOK_SECRET },
    body: JSON.stringify({ token: payload?.token }),
  });
  const json = await readProxyJsonResponse(res, "Formulario instalacion resolver");
  if (!json?.ok) throw new Error(json?.error || "Link invalido");
  return json;
};

// Chequeo de cobertura en vivo para el mapa interactivo del formulario web
// (ver AgendarInstalacionPage.jsx) -- reenvia a bot-pagos-comprobante
// (/cobertura-check, SINCRONO a diferencia del resto de rutas de ese
// servicio) para reusar la MISMA logica de punto-en-poligono que ya usa el
// bot por WhatsApp (buscarZonaCobertura), sin duplicarla aca. Solo
// devuelve un booleano -- nunca la geometria real de las zonas, que es
// informacion propia del negocio y este formulario es publico.
const handleFormularioCoberturaCheck = async (payload) => {
  if (!BOT_PAGOS_URL || !BOT_PAGOS_WEBHOOK_SECRET) throw new Error("BOT_PAGOS_URL/BOT_PAGOS_WEBHOOK_SECRET no configurados en este servicio");
  const res = await fetchConTimeout(`${BOT_PAGOS_URL}/cobertura-check`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-webhook-secret": BOT_PAGOS_WEBHOOK_SECRET },
    body: JSON.stringify({ lat: payload?.lat, lng: payload?.lng }),
  });
  return await readProxyJsonResponse(res, "Cobertura check");
};

// Avisa al grupo de WhatsApp del equipo cuando un tecnico pausa su jornada
// (ver pausarJornada() en TecnicoSessionContext.js de la app movil). Lee
// el numero del grupo de bot_config -- mismo patron de credencial server-
// side ya usado en bot-pagos-comprobante, nunca en el APK.
const handleNotificarPausaJornada = async (payload) => {
  const tecnicoNombre = String(payload?.tecnico_nombre || "").trim() || "Un técnico";
  const motivo = String(payload?.motivo || "").trim();
  const res = await fetch(`${SUPABASE_URL}/rest/v1/bot_config?id=eq.1&select=notif_grupo_principal`, {
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
  });
  const rows = await res.json().catch(() => []);
  const numero = rows?.[0]?.notif_grupo_principal;
  if (!numero) throw new Error("bot_config.notif_grupo_principal no configurado");

  const horaLima = new Date(Date.now() - 5 * 3600000).toISOString().slice(11, 16);
  const lineas = [
    "⏸️ *Jornada pausada*",
    "",
    `👷 ${tecnicoNombre}`,
    `🕐 ${horaLima}`,
    motivo ? `📝 Motivo: ${motivo}` : "📝 Sin motivo (después de las 5pm)",
  ];
  const waRes = await fetchConTimeout(WA_GRUPO_API, {
    method: "POST",
    headers: { apikey: WA_GRUPO_APIKEY, "Content-Type": "application/json" },
    body: JSON.stringify({ number: numero, text: lineas.join("\n") }),
  });
  return await readProxyJsonResponse(waRes, "Notificar pausa jornada");
};

// Crea un peer WireGuard nuevo pegandole al vpn-admin-server nativo del VPS
// (no es Docker -- el contenedor de este servicio no tiene red hacia wg0).
// El secreto solo vive aqui, nunca llega al navegador.
const handleVpnCrearPeer = async (payload) => {
  if (!VPN_ADMIN_SECRET) throw new Error("VPN_ADMIN_SECRET no configurado");
  const tipo = String(payload?.tipo || "").trim();
  const nombre = String(payload?.nombre || "").trim();
  if (!["pc", "celular", "mikrotik"].includes(tipo) || !nombre) throw new Error("tipo/nombre requeridos");
  const creadoPor = String(payload?.creadoPor || "").trim() || null;
  const res = await fetchConTimeout(`${VPN_ADMIN_API}/peers`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Admin-Secret": VPN_ADMIN_SECRET },
    body: JSON.stringify({ tipo, nombre, creadoPor }),
  });
  return await readProxyJsonResponse(res, "VPN crear peer");
};

// Un Admin ve todos los accesos. Una Gestora solo ve los que el Admin le
// haya habilitado explicitamente por fila (peer.visiblePara incluye su
// usuario_id) -- si no se le configuro ninguno, no ve nada en la lista
// (pero igual puede generar accesos nuevos, eso no cambia). El filtrado se
// hace aca, server-side, para que una Gestora no pueda ver la lista
// completa mirando la respuesta de red del navegador.
// El comentario de cada acceso NUNCA viaja en este listado -- solo se
// manda si tiene o no (tieneComentario), para que el candado se muestre
// en pantalla. El texto real solo se entrega via VpnVerComentario, que el
// frontend llama recien despues de que el usuario reescribe su propia
// contraseña (verificada contra Supabase) -- asi el comentario no queda
// expuesto en la respuesta de red antes de esa confirmacion.
const handleVpnListarPeers = async (payload) => {
  if (!VPN_ADMIN_SECRET) throw new Error("VPN_ADMIN_SECRET no configurado");
  const res = await fetchConTimeout(`${VPN_ADMIN_API}/peers`, {
    method: "GET",
    headers: { "X-Admin-Secret": VPN_ADMIN_SECRET },
  });
  const data = await readProxyJsonResponse(res, "VPN listar peers");
  const limpiar = (p) => { const { comentario, ...resto } = p; return { ...resto, tieneComentario: !!comentario }; };
  if (payload?.esAdmin) return { ...data, peers: (data?.peers || []).map(limpiar) };
  const usuarioId = String(payload?.usuarioId || "").trim();
  const peers = (data?.peers || [])
    .filter((p) => usuarioId && Array.isArray(p.visiblePara) && p.visiblePara.includes(usuarioId))
    .map(limpiar);
  return { ...data, peers };
};

const handleVpnVerComentario = async (payload) => {
  if (!VPN_ADMIN_SECRET) throw new Error("VPN_ADMIN_SECRET no configurado");
  const ip = String(payload?.ip || "").trim();
  if (!ip) throw new Error("ip requerida");
  const res = await fetchConTimeout(`${VPN_ADMIN_API}/peers`, {
    method: "GET",
    headers: { "X-Admin-Secret": VPN_ADMIN_SECRET },
  });
  const data = await readProxyJsonResponse(res, "VPN listar peers");
  const peer = (data?.peers || []).find((p) => p.ip === ip);
  if (!peer) throw new Error("Acceso no encontrado");
  return { comentario: peer.comentario || "" };
};

const handleVpnEditarPeer = async (payload) => {
  if (!VPN_ADMIN_SECRET) throw new Error("VPN_ADMIN_SECRET no configurado");
  const ip = String(payload?.ip || "").trim();
  if (!ip) throw new Error("ip requerida");
  const nombre = payload?.nombre;
  const visiblePara = payload?.visiblePara;
  const comentario = payload?.comentario;
  const res = await fetchConTimeout(`${VPN_ADMIN_API}/peers`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", "X-Admin-Secret": VPN_ADMIN_SECRET },
    body: JSON.stringify({ ip, nombre, visiblePara, comentario }),
  });
  return await readProxyJsonResponse(res, "VPN editar peer");
};

const handleVpnEliminarPeer = async (payload) => {
  if (!VPN_ADMIN_SECRET) throw new Error("VPN_ADMIN_SECRET no configurado");
  const ip = String(payload?.ip || "").trim();
  if (!ip) throw new Error("ip requerida");
  const res = await fetchConTimeout(`${VPN_ADMIN_API}/peers?ip=${encodeURIComponent(ip)}`, {
    method: "DELETE",
    headers: { "X-Admin-Secret": VPN_ADMIN_SECRET },
  });
  return await readProxyJsonResponse(res, "VPN eliminar peer");
};

// Lista los inboxes reales de Chatwoot -- usado por el panel de config del
// bot (ej. BotPagosV3ConfigPanel) para que el admin elija el nombre exacto
// de un inbox en vez de tener que escribirlo a mano y arriesgarse a un
// typo que deje el bot sin procesar nada.
// Control manual de pausa del bot-pagos-comprobante por conversacion, desde
// el sidebar de Chatwoot (SidebarApp.jsx) -- mismo efecto que lograria un
// asesor humano escribiendole al cliente (pausar) o que resolver la
// conversacion en Chatwoot (liberar), pero sin depender de que esos eventos
// le lleguen bien al bot (bug real detectado 2026-10-22: el webhook de
// "conversacion resuelta" no le llego al bot para la conv 16280, dejandola
// pausada sin que nadie pudiera destrabarla salvo editando la base a mano).
// Opera directo sobre bot_pagos_v3_estado (Supabase de Americanet, mismo
// proyecto que usa este server por defecto) -- no existe tabla equivalente
// para bot-pagos-dim todavia, este control por ahora es solo para Americanet.
const handleBotPagosV3EstadoConv = async (payload) => {
  const convId = String(payload?.conv_id || "").trim();
  if (!convId) throw new Error("conv_id requerido");
  const accionEstado = payload?.accion;
  if (accionEstado === "pausar") {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/bot_pagos_v3_estado?on_conflict=conv_id`, {
      method: "POST",
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates,return=minimal",
      },
      body: JSON.stringify({ conv_id: convId, fase: "atendido_por_humano", actualizado_en: new Date().toISOString() }),
    });
    if (!res.ok) throw new Error(`Supabase upsert bot_pagos_v3_estado: HTTP ${res.status} ${await res.text().catch(() => "")}`);
    return { fase: "atendido_por_humano" };
  }
  if (accionEstado === "liberar") {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/bot_pagos_v3_estado?conv_id=eq.${encodeURIComponent(convId)}`, {
      method: "DELETE",
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}`, Prefer: "return=minimal" },
    });
    if (!res.ok) throw new Error(`Supabase delete bot_pagos_v3_estado: HTTP ${res.status}`);
    return { fase: null };
  }
  if (accionEstado === "consultar") {
    // El CRM lo usa para mostrar el interruptor "Bot pausado" de las lineas puente (crm:<id>)
    const res = await fetch(`${SUPABASE_URL}/rest/v1/bot_pagos_v3_estado?conv_id=eq.${encodeURIComponent(convId)}&select=fase,actualizado_en`, {
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
    });
    if (!res.ok) throw new Error(`Supabase select bot_pagos_v3_estado: HTTP ${res.status}`);
    const fila = (await res.json())?.[0] || null;
    return { fase: fila?.fase || null, actualizado_en: fila?.actualizado_en || null };
  }
  throw new Error(`accion invalida: "${accionEstado}" (esperado "pausar", "liberar" o "consultar")`);
};

// Lista los agentes (usuarios) de la cuenta de Chatwoot -- para poblar el
// selector del panel "Crear agente" sin tener que entrar a Chatwoot.
const handleChatwootListarAgentes = async (payload, creds = null) => {
  const base = creds?.base || CHATWOOT_BASE;
  const token = creds?.token || CHATWOOT_TOKEN;
  const acctId = String(payload?.account_id || "1");
  const res = await fetchConTimeout(`${base}/api/v1/accounts/${acctId}/agents`, {
    headers: { api_access_token: token },
  });
  const data = await readProxyJsonResponse(res, "Chatwoot listar agentes");
  const agentes = (Array.isArray(data) ? data : data?.payload || []).map((a) => ({
    id: a.id, nombre: a.name, correo: a.email, rol: a.role, disponible: a.availability_status || null,
  }));
  return { agentes };
};

// Crea un agente nuevo en la cuenta de Chatwoot (pedido 2026-11-03, para no
// tener que entrar directo al panel de Chatwoot cada vez que se contrata
// alguien nuevo). Requiere que el token configurado (CHATWOOT_TOKEN o el
// override del tenant) sea de un usuario Administrator de esa cuenta --
// mismo token que ya se usa para listar inboxes/asignar conversaciones.
// Chatwoot manda un correo de invitacion con el link para poner contraseña.
const handleChatwootCrearAgente = async (payload, creds = null) => {
  const base = creds?.base || CHATWOOT_BASE;
  const token = creds?.token || CHATWOOT_TOKEN;
  const acctId = String(payload?.account_id || "1");
  const nombre = String(payload?.nombre || "").trim();
  const correo = String(payload?.correo || "").trim();
  const rol = payload?.rol === "administrator" ? "administrator" : "agent";
  if (!nombre) throw new Error("nombre requerido");
  if (!correo) throw new Error("correo requerido");
  const res = await fetchConTimeout(`${base}/api/v1/accounts/${acctId}/agents`, {
    method: "POST",
    headers: { "Content-Type": "application/json", api_access_token: token },
    body: JSON.stringify({ name: nombre, email: correo, role: rol }),
  });
  const data = await readProxyJsonResponse(res, "Chatwoot crear agente");
  return { id: data?.id, nombre: data?.name, correo: data?.email, rol: data?.role };
};

// Elimina un agente de la cuenta de Chatwoot. Chatwoot responde 200 con
// cuerpo vacio en un delete exitoso, por eso no se usa readProxyJsonResponse
// (que espera JSON) sino que solo se valida el status.
const handleChatwootEliminarAgente = async (payload, creds = null) => {
  const base = creds?.base || CHATWOOT_BASE;
  const token = creds?.token || CHATWOOT_TOKEN;
  const acctId = String(payload?.account_id || "1");
  const agenteId = payload?.agente_id;
  if (!agenteId) throw new Error("agente_id requerido");
  const res = await fetchConTimeout(`${base}/api/v1/accounts/${acctId}/agents/${agenteId}`, {
    method: "DELETE",
    headers: { api_access_token: token },
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    throw new Error(`Chatwoot eliminar agente: HTTP ${res.status}${txt ? " — " + txt.slice(0, 200) : ""}`);
  }
  return { eliminado: true };
};

const handleChatwootListarInboxes = async (payload, creds = null) => {
  const base = creds?.base || CHATWOOT_BASE;
  const token = creds?.token || CHATWOOT_TOKEN;
  const acctId = String(payload?.account_id || "1");
  const res = await fetchConTimeout(`${base}/api/v1/accounts/${acctId}/inboxes`, {
    headers: { api_access_token: token },
  });
  const data = await readProxyJsonResponse(res, "Chatwoot listar inboxes");
  const inboxes = (data?.payload || []).map((i) => ({ id: i.id, nombre: i.name, canal: i.channel_type || null }));
  return { inboxes };
};

// Lista las conversaciones de un inbox (por inbox_id) -- no existia antes,
// solo se podia pedir mensajes de una conversacion YA conocida
// (GetChatwootMessages). Usado para scripts de backfill (ej. copiar el
// historial de Chatwoot a la memoria propia de un bot para conversaciones
// que ya existian antes de que ese bot empezara a registrar su propia
// memoria). Pagina hasta agotar resultados (Chatwoot pagina de a 25).
const handleChatwootListarConversaciones = async (payload, creds = null) => {
  const base = creds?.base || CHATWOOT_BASE;
  const token = creds?.token || CHATWOOT_TOKEN;
  const acctId = String(payload?.account_id || "1");
  const inboxId = payload?.inbox_id;
  if (!inboxId) throw new Error("inbox_id requerido");
  const status = payload?.status || "all";
  let todas = [];
  for (let p = 1; p <= 20; p++) {
    const res = await fetchConTimeout(
      `${base}/api/v1/accounts/${acctId}/conversations?inbox_id=${inboxId}&status=${status}&page=${p}`,
      { headers: { api_access_token: token } }
    );
    const data = await readProxyJsonResponse(res, "Chatwoot listar conversaciones");
    const pagina = data?.data?.payload || data?.payload || [];
    if (!pagina.length) break;
    todas = todas.concat(
      pagina.map((c) => ({
        id: c.id,
        status: c.status,
        last_activity_at: c.last_activity_at || c.timestamp || null,
        phone: c.meta?.sender?.phone_number || null,
      }))
    );
    if (pagina.length < 25) break;
  }
  return { conversaciones: todas };
};

const handleGetChatwootMessages = async (payload, creds = null) => {
  const base = creds?.base || CHATWOOT_BASE;
  const token = creds?.token || CHATWOOT_TOKEN;
  const phone = String(payload?.phone || "").replace(/\D/g, "");
  const dni = String(payload?.dni || "").replace(/\D/g, "");
  const acctId = String(payload?.account_id || "1");
  const directConvId = payload?.conv_id || null;
  if (directConvId) return { messages: await cwFetchAllMessages(directConvId, acctId, creds), convIds: [directConvId] };
  if (!phone && !dni) throw new Error("phone, dni o conv_id requerido");
  const contactId = await cwBuscarContacto(phone, creds, acctId, dni);
  if (!contactId) throw new Error("Contacto no encontrado");
  const cr = await fetchConTimeout(`${base}/api/v1/accounts/${acctId}/contacts/${contactId}/conversations`, {
    headers: { api_access_token: token },
  }).then((r) => r.json()).catch(() => ({}));
  const convs = cr?.payload || [];
  let allMessages = [];
  const convIds = [];
  for (const conv of convs.slice(0, 3)) {
    if (!conv?.id) continue;
    convIds.push(conv.id);
    allMessages = allMessages.concat(await cwFetchAllMessages(conv.id, acctId, creds));
  }
  return { messages: allMessages, convIds };
};

const handleSmartOltSignal = async (sn) => {
  if (!sn) throw new Error("SN requerido");
  const res = await fetchConTimeout(
    `${SMARTOLT_API_BASE}/onu/get_onu_full_status_info/${encodeURIComponent(sn)}`,
    { headers: { "X-Token": SMARTOLT_TOKEN, Accept: "application/json" } },
  );
  return await readProxyJsonResponse(res, "SmartOLT signal");
};

const proxyMikrowispGenerico = async (req) => {
  const rawBody = await readRawBody(req);
  let body = {};
  try { body = rawBody.length ? JSON.parse(rawBody.toString("utf8")) : {}; } catch { body = {}; }
  const accion = body.accion || "";
  try {
    if (accion === "ChatwootMessage") {
      // tenant_id/tenant_token: opcionales, solo los manda un tenant nuevo
      // dado de alta en el CRM (no tiene instancia dedicada propia). Sin
      // ellos, se usa CHATWOOT_BASE/TOKEN de siempre (comportamiento actual
      // de Americanet/DIM/waw, sin cambios).
      const creds = await resolveCredsConOverride(body);
      const data = await handleChatwootMessage(body.payload || {}, creds);
      return { status: 200, json: { ok: true, data } };
    }
    if (accion === "ChatwootResolverConversacion") {
      const creds = await resolveCredsConOverride(body);
      const data = await handleChatwootResolverConversacion(body.payload || {}, creds);
      return { status: 200, json: { ok: true, data } };
    }
    if (accion === "ChatwootAsignarEquipo") {
      const creds = await resolveCredsConOverride(body);
      const data = await handleChatwootAsignarEquipo(body.payload || {}, creds);
      return { status: 200, json: { ok: true, data } };
    }
    if (accion === "ChatwootAsignarAgente") {
      const creds = await resolveCredsConOverride(body);
      const data = await handleChatwootAsignarAgente(body.payload || {}, creds);
      return { status: 200, json: { ok: true, data } };
    }
    if (accion === "ChatwootTyping") {
      const creds = await resolveCredsConOverride(body);
      const data = await handleChatwootTyping(body.payload || {}, creds);
      return { status: 200, json: { ok: true, data } };
    }
    if (accion === "FormularioInstalacionEnviar") {
      const data = await handleFormularioInstalacionEnviar(body.payload || {});
      return { status: 200, json: { ok: true, data } };
    }
    if (accion === "FormularioCoberturaCheck") {
      const data = await handleFormularioCoberturaCheck(body.payload || {});
      return { status: 200, json: { ok: true, data } };
    }
    if (accion === "FormularioInstalacionResolver") {
      const data = await handleFormularioInstalacionResolver(body.payload || {});
      return { status: 200, json: { ok: true, data } };
    }
    if (accion === "FormularioInstalacionLinkManual") {
      const data = await handleFormularioInstalacionLinkManual(body.payload || {});
      return { status: 200, json: { ok: true, data } };
    }
    if (accion === "NotificarPausaJornada") {
      const data = await handleNotificarPausaJornada(body.payload || {});
      return { status: 200, json: { ok: true, data } };
    }
    if (accion === "VpnCrearPeer") {
      const data = await handleVpnCrearPeer(body.payload || {});
      return { status: 200, json: { ok: true, data } };
    }
    if (accion === "VpnListarPeers") {
      const data = await handleVpnListarPeers(body.payload || {});
      return { status: 200, json: { ok: true, data } };
    }
    if (accion === "VpnEliminarPeer") {
      const data = await handleVpnEliminarPeer(body.payload || {});
      return { status: 200, json: { ok: true, data } };
    }
    if (accion === "VpnEditarPeer") {
      const data = await handleVpnEditarPeer(body.payload || {});
      return { status: 200, json: { ok: true, data } };
    }
    if (accion === "VpnVerComentario") {
      const data = await handleVpnVerComentario(body.payload || {});
      return { status: 200, json: { ok: true, data } };
    }
    if (accion === "BotPagosV3EstadoConv") {
      const data = await handleBotPagosV3EstadoConv(body.payload || {});
      return { status: 200, json: { ok: true, data } };
    }
    if (accion === "ChatwootListarInboxes") {
      const creds = await resolveCredsConOverride(body);
      const data = await handleChatwootListarInboxes(body.payload || {}, creds);
      return { status: 200, json: { ok: true, data } };
    }
    if (accion === "ChatwootListarAgentes") {
      const creds = await resolveCredsConOverride(body);
      const data = await handleChatwootListarAgentes(body.payload || {}, creds);
      return { status: 200, json: { ok: true, data } };
    }
    if (accion === "ChatwootCrearAgente") {
      const creds = await resolveCredsConOverride(body);
      const data = await handleChatwootCrearAgente(body.payload || {}, creds);
      return { status: 200, json: { ok: true, data } };
    }
    if (accion === "ChatwootEliminarAgente") {
      const creds = await resolveCredsConOverride(body);
      const data = await handleChatwootEliminarAgente(body.payload || {}, creds);
      return { status: 200, json: { ok: true, data } };
    }
    if (accion === "ChatwootListarConversaciones") {
      const creds = await resolveCredsConOverride(body);
      const data = await handleChatwootListarConversaciones(body.payload || {}, creds);
      return { status: 200, json: { ok: true, data } };
    }
    if (accion === "GetChatwootMessages") {
      const creds = await resolveCredsConOverride(body);
      const data = await handleGetChatwootMessages(body.payload || {}, creds);
      return { status: 200, json: { ok: true, ...data } };
    }
    if (accion === "SmartOltSignal") {
      const data = await handleSmartOltSignal(body.sn || "");
      return { status: 200, json: { ok: true, data } };
    }
    const data = await handleMkwProxyAccion(accion, body.nodo, body.payload, body.token, body.apiBase, body.esDim);
    return { status: 200, json: { ok: true, data } };
  } catch (e) {
    return { status: 200, json: { ok: false, error: e.message } };
  }
};

// ── Actualizar contacto de Chatwoot (para DIM -- reemplazo del flujo n8n que
// usa Americanet, que queda intacto y aparte). DIM no quiere depender de n8n
// para esto, y pidió explicitamente que Mikrowisp/Chatwoot queden
// configurables desde el navegador en vez de fijos por variable de entorno
// del servicio -- por eso ambos se leen de la tabla "tenant_config" (misma
// tabla que ya usan xtream_proxy_url/maxplayer_token para DIM) en vez de
// las constantes MIKROWISP_*/CHATWOOT_* de mas arriba (esas son especificas
// de Americanet y quedan sin tocar). El router Mikrotik SI reusa
// queryRouter()/resolveRouterByNodo() tal cual, porque esas tablas
// (mikrotik_routers/mikrotik_nodo_router) ya son editables desde Supabase
// por nodo -- no hace falta otro mecanismo de configuracion para eso.
const normalizarTelefono = (s) => String(s || "").replace(/\D/g, "");
// Esta tabla tenant_config solo tiene la fila "americanet" (la de DIM vive
// en otro proyecto Supabase, via resolveTenantChatwootCreds). El webhook de
// Chatwoot nunca manda tenant_id en el body, asi que cualquier llamada real
// caia siempre en el default -- si el default es "dim" (que no existe aca),
// falla siempre con "Falta mikrowisp_url/mikrowisp_token en tenant_config"
// y el nombre del contacto nunca se actualiza.
const DEFAULT_TENANT_ID = String(process.env.TENANT_ID || "americanet").trim();

let _tenantConfigCache = null; // { data, en: ms }
const TENANT_CONFIG_TTL_MS = 60_000;

const cargarTenantConfig = async (tenantId) => {
  if (_tenantConfigCache && Date.now() - _tenantConfigCache.en < TENANT_CONFIG_TTL_MS) {
    return _tenantConfigCache.data;
  }
  const rows = await fetchSupabaseRows(
    "tenant_config",
    `select=tenant_id,mikrowisp_url,mikrowisp_token,chatwoot_base_url,chatwoot_token,evolution_base_url,evolution_api_key&tenant_id=eq.${encodeURIComponent(tenantId)}&limit=1`
  );
  const cfg = Array.isArray(rows) && rows[0] ? rows[0] : null;
  _tenantConfigCache = { data: cfg, en: Date.now() };
  return cfg;
};

// order=id.asc explicito: un mismo DNI/telefono puede tener mas de un
// servicio (instalaciones en distintas direcciones/nodos) -- el criterio
// acordado es que el PRIMER servicio (el mas viejo) es el que manda en el
// contacto de Chatwoot, y nunca se pisa por uno nuevo que se pida despues.
// Sin este order explicito, Postgrest no garantiza cual fila devuelve primero.
const buscarPorTelefonoMikrowisp = async (telefono) => {
  const tel = normalizarTelefono(telefono);
  if (!tel) return null;
  // Probar el numero completo y los ultimos 9 digitos (sin codigo de pais) -- el
  // campo "telefonos" en la base no tiene un formato 100% consistente.
  const candidatos = [...new Set([tel, tel.slice(-9)])].filter(Boolean);
  for (const cand of candidatos) {
    const rows = await fetchSupabaseRows(
      "mikrowisp_clientes",
      `select=mikrowisp_id,cedula,nombre,nodo,telefonos&telefonos=ilike.*${encodeURIComponent(cand)}*&order=id.asc&limit=1`
    ).catch(() => []);
    if (Array.isArray(rows) && rows[0]) return rows[0];
  }
  return null;
};

// Plan C: el telefono no esta ni en mikrowisp_clientes ni en clientes --
// antes de marcarlo generico "SIN REGISTRO", buscar si ya tiene una orden
// creada (instalacion agendada/en curso, o liquidada pero que por algun
// motivo todavia no termino de sincronizar a "clientes"). Mismo criterio de
// "el mas viejo gana": si tiene 2 ordenes, se usa la primera.
const buscarOrdenPorTelefono = async (telefono) => {
  const tel = normalizarTelefono(telefono);
  if (!tel) return null;
  const candidatos = [...new Set([tel, tel.slice(-9)])].filter(Boolean);
  for (const cand of candidatos) {
    const rows = await fetchSupabaseRows(
      "ordenes",
      `select=codigo,nombre,dni,nodo,estado,tipo_actuacion,fecha_actuacion,atendida_sin_liquidar_en&celular=ilike.*${encodeURIComponent(cand)}*&order=fecha_creacion.asc&limit=1`
    ).catch(() => []);
    if (Array.isArray(rows) && rows[0]) return rows[0];
  }
  return null;
};

// ── Proxy Evolution API (WhatsApp) -- la API key global de Evolution NUNCA
// debe viajar al navegador (mismo criterio que OpenAI/Huawei/VSOL de mas
// arriba), asi que el panel de DIM le pega a este proxy en vez de hablarle
// directo al servidor de Evolution. URL/key salen de tenant_config (igual
// patron que Mikrowisp/Chatwoot) -- configurable desde el navegador, no fijo
// por variable de entorno del servicio.
const handleEvolutionProxyAccion = async (accion, payload, tenantId) => {
  const cfg = await cargarTenantConfig(tenantId || DEFAULT_TENANT_ID);
  if (!cfg?.evolution_base_url || !cfg?.evolution_api_key) {
    throw new Error("Falta evolution_base_url/evolution_api_key en tenant_config.");
  }
  const base = cfg.evolution_base_url.replace(/\/+$/, "");
  const headers = { "Content-Type": "application/json", apikey: cfg.evolution_api_key };
  const nombre = encodeURIComponent(payload?.instanceName || "");

  let url, method, body;
  if (accion === "FetchInstances") { url = `${base}/instance/fetchInstances`; method = "GET"; }
  else if (accion === "CreateInstance") {
    url = `${base}/instance/create`; method = "POST";
    body = JSON.stringify({ instanceName: payload.instanceName, integration: "WHATSAPP-BAILEYS", qrcode: true, number: payload.number || undefined });
  }
  else if (accion === "Connect") { url = `${base}/instance/connect/${nombre}`; method = "GET"; }
  else if (accion === "ConnectionState") { url = `${base}/instance/connectionState/${nombre}`; method = "GET"; }
  else if (accion === "Logout") { url = `${base}/instance/logout/${nombre}`; method = "DELETE"; }
  else if (accion === "Delete") { url = `${base}/instance/delete/${nombre}`; method = "DELETE"; }
  else if (accion === "SetChatwoot") {
    // Conecta la instancia al Chatwoot del MISMO tenant (tenant_config) -- se
    // saca el accountId real pidiendole el perfil a Chatwoot con el token ya
    // guardado, asi no hace falta otro campo de configuracion a mano.
    if (!cfg.chatwoot_base_url || !cfg.chatwoot_token) throw new Error("Falta chatwoot_base_url/chatwoot_token en tenant_config.");
    const perfilRes = await fetchConTimeout(`${cfg.chatwoot_base_url.replace(/\/+$/, "")}/api/v1/profile`, { headers: { api_access_token: cfg.chatwoot_token } }, 10000);
    const perfil = await perfilRes.json().catch(() => ({}));
    const accountId = perfil?.account_id || perfil?.accounts?.[0]?.id;
    if (!accountId) throw new Error("No se pudo resolver el account_id de Chatwoot con el token guardado.");
    url = `${base}/chatwoot/set/${nombre}`; method = "POST";
    body = JSON.stringify({
      enabled: true,
      accountId: String(accountId),
      token: cfg.chatwoot_token,
      url: cfg.chatwoot_base_url.replace(/\/+$/, ""),
      nameInbox: payload.instanceName,
      autoCreate: true,
      signMsg: false,
      reopenConversation: true,
      conversationPending: false,
      importContacts: false,
      importMessages: false,
    });
  }
  else throw new Error(`Accion no permitida: ${accion}`);

  const res = await fetchConTimeout(url, { method, headers, body }, 20000);
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Evolution API HTTP ${res.status}: ${JSON.stringify(json).slice(0, 300)}`);
  return json;
};

// Cooldown por contacto: si una conversacion tiene varios mensajes seguidos
// en poco tiempo (de cualquiera de los dos lados), no tiene sentido repetir
// Mikrowisp/Mikrotik/señal en cada uno -- se actualiza una vez y se ignoran
// los que lleguen dentro de la ventana. En memoria nomas (si el servicio se
// reinicia, se resetea solo, no hace falta limpiar nada a mano).
const _cooldownPorContacto = new Map(); // "accountId:contactId" -> ms
const COOLDOWN_MS = 45_000;
// Cola de reintento (debounce de cola): si un mensaje llega bloqueado por el
// cooldown, no se descarta -- se guarda el ultimo body recibido y se vuelve a
// ejecutar justo cuando el cooldown termina. Sin esto, un pago validado que
// cae dentro de la ventana de cooldown de una consulta anterior se perdia
// para siempre (el contacto quedaba con el nombre/estado viejo hasta que
// llegara otro mensaje nuevo, lo que podia tardar horas o no pasar nunca).
const _cooldownReintento = new Map(); // cooldownKey -> { body, timer }

const handleActualizarContactoChatwoot = async (body) => {
  // "message_created" se dispara para los dos lados (cliente Y agente) --
  // a pedido explicito se actualiza en ambos casos, sin filtrar por
  // message_type.
  const accountId = body?.account?.id ?? body?.account ?? null;
  const contactId = body?.conversation?.contact_inbox?.contact_id ?? null;
  const phone = body?.conversation?.meta?.sender?.phone_number || body?.sender?.phone_number || body?.phone || "";
  if (!body?.dry_run && (!accountId || !contactId)) {
    return { ok: false, motivo: "Webhook sin account_id/contact_id (no es un evento de conversacion)." };
  }

  const cooldownKey = `${accountId}:${contactId}`;
  if (!body?.dry_run) {
    const ultima = _cooldownPorContacto.get(cooldownKey);
    if (ultima && Date.now() - ultima < COOLDOWN_MS) {
      const restante = COOLDOWN_MS - (Date.now() - ultima);
      const pendiente = _cooldownReintento.get(cooldownKey);
      if (pendiente) clearTimeout(pendiente.timer);
      const timer = setTimeout(() => {
        _cooldownReintento.delete(cooldownKey);
        handleActualizarContactoChatwoot(body)
          .then((r) => console.log(`[actualizar-contacto] reintento tras cooldown:`, JSON.stringify(r).slice(0, 500)))
          .catch((e) => console.log(`[actualizar-contacto] reintento tras cooldown ERROR: ${e.message}`));
      }, restante + 200);
      _cooldownReintento.set(cooldownKey, { body, timer });
      return { ok: false, motivo: `Cooldown activo (actualizado hace ${Math.round((Date.now() - ultima) / 1000)}s, se ignora hasta los ${COOLDOWN_MS / 1000}s). Reintento programado.` };
    }
  }

  const tenantCfg = await cargarTenantConfig(body?.tenant_id || DEFAULT_TENANT_ID);
  if (!tenantCfg?.mikrowisp_url || !tenantCfg?.mikrowisp_token) {
    return { ok: false, motivo: "Falta mikrowisp_url/mikrowisp_token en tenant_config." };
  }
  if (!body?.dry_run && (!tenantCfg?.chatwoot_base_url || !tenantCfg?.chatwoot_token)) {
    return { ok: false, motivo: "Falta chatwoot_base_url/chatwoot_token en tenant_config." };
  }

  const mkw = await buscarPorTelefonoMikrowisp(phone);

  // Plan B: si no esta en mikrowisp_clientes (cliente recien instalado, o un
  // desfase de sincronizacion), buscar directo en "clientes" por celular en
  // vez de no hacer nada. No hay mikrowisp_id en este caso, asi que no se
  // puede traer facturacion en vivo -- pero al menos sale nombre, direccion,
  // nodo y conexion Mikrotik real, en vez de dejar el contacto sin tocar.
  let clientePorTelefono = null;
  if (!mkw) {
    const tel = normalizarTelefono(phone);
    const candidatos = [...new Set([tel, tel.slice(-9)])].filter(Boolean);
    for (const cand of candidatos) {
      const rows = await fetchSupabaseRows(
        "clientes",
        `select=nombre,direccion,nodo,usuario_nodo,velocidad,sn_onu,dni&celular=ilike.*${encodeURIComponent(cand)}*&order=id.asc&limit=1`
      ).catch(() => []);
      if (Array.isArray(rows) && rows[0]) { clientePorTelefono = rows[0]; break; }
    }
    if (!clientePorTelefono) {
      // Plan C: tampoco esta en "clientes" -- ver si ya tiene una orden
      // (instalacion agendada/atendida/liquidada-sin-sincronizar) antes de
      // marcarlo generico "sin registro".
      const orden = await buscarOrdenPorTelefono(phone);
      if (orden) {
        const codigoOrden = orden.codigo || "";
        const nombreOrden = orden.nombre || "";
        const estaLiquidada = String(orden.estado || "").trim().toLowerCase() === "liquidada";
        const estaAtendida = !!orden.atendida_sin_liquidar_en;
        const { icono, estadoCliente } = estaLiquidada
          ? { icono: "⚠️", estadoCliente: "Liquidada sin sincronizar" }
          : estaAtendida
            ? { icono: "🛠️", estadoCliente: "Atendida, falta liquidar" }
            : { icono: "📋", estadoCliente: "Orden pendiente" };
        const nombreContacto = [icono, nombreOrden, codigoOrden].filter(Boolean).join(" · ");
        const attrsOrden = {
          estado_cliente: estadoCliente,
          orden_codigo: codigoOrden,
          orden_tipo_actuacion: orden.tipo_actuacion || "",
          orden_estado: orden.estado || "",
          orden_fecha: orden.fecha_actuacion || "",
        };
        if (body?.dry_run) {
          return { ok: true, dry_run: true, orden: true, phone, nombre: nombreContacto, custom_attributes: attrsOrden };
        }
        const putResOrden = await fetchConTimeout(`${tenantCfg.chatwoot_base_url.replace(/\/+$/, "")}/api/v1/accounts/${accountId}/contacts/${contactId}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json", api_access_token: tenantCfg.chatwoot_token },
          body: JSON.stringify({ name: nombreContacto, custom_attributes: attrsOrden }),
        }).catch((e) => { console.warn("[actualizar-contacto] PUT orden error:", e.message); return null; });
        if (putResOrden && !putResOrden.ok) console.warn(`[actualizar-contacto] PUT orden HTTP ${putResOrden.status}`);
        _cooldownPorContacto.set(cooldownKey, Date.now());
        return { ok: true, orden: true, phone, nombre: nombreContacto };
      }
      // No es cliente en ningun lado -- en vez de dejar el contacto sin
      // tocar (confunde: no se sabe si fallo algo o si de verdad no es
      // cliente), se marca explicito para que se note de un vistazo. Puede
      // ser un lead nuevo de Ventas, o un cliente real escribiendo desde un
      // numero distinto al del titular -- en ambos casos el agente necesita
      // saber que la busqueda automatica no encontro nada.
      const nombreSinRegistro = "❓SIN REGISTRO";
      if (body?.dry_run) {
        return { ok: true, dry_run: true, sin_registro: true, phone, nombre: nombreSinRegistro };
      }
      const putRes = await fetchConTimeout(`${tenantCfg.chatwoot_base_url.replace(/\/+$/, "")}/api/v1/accounts/${accountId}/contacts/${contactId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", api_access_token: tenantCfg.chatwoot_token },
        body: JSON.stringify({ name: nombreSinRegistro, custom_attributes: { estado_cliente: "No encontrado" } }),
      }).catch((e) => { console.warn("[actualizar-contacto] PUT sin-registro error:", e.message); return null; });
      if (putRes && !putRes.ok) console.warn(`[actualizar-contacto] PUT sin-registro HTTP ${putRes.status}`);
      _cooldownPorContacto.set(cooldownKey, Date.now());
      return { ok: true, sin_registro: true, phone, nombre: nombreSinRegistro };
    }
  }

  // mikrowisp_clientes.nodo es el id de ROUTER de Mikrowisp (no "Nod_XX"), y
  // los routers 4/5/11 (ver MKW_PROXY_NODOS_DIM) viven en la instancia de
  // Mikrowisp de DIM (dimfiber.com), no en la de Americanet (tenantCfg.
  // mikrowisp_url). Antes esto SIEMPRE consultaba la instancia de Americanet
  // sin importar el nodo -- para un cliente de Nod_04 el idcliente no
  // existia ahi (o coincidia con otro cliente distinto), asi que el chequeo
  // de seguridad de telefono (mas abajo) descartaba la respuesta y el
  // contacto se quedaba sin datos reales de facturacion/servicio -- el
  // "nombre" compacto completo nunca terminaba de actualizarse bien para
  // esos clientes. Bug real reportado: contactos de Nod_04 sin actualizar.
  const getClientsDetails = async (idcliente, routerNodo) => {
    const esDim = MKW_PROXY_NODOS_DIM.has(Number(routerNodo || 0));
    const base = esDim ? MIKROWISP_NOD04_API_BASE : tenantCfg.mikrowisp_url;
    const token = esDim ? MKW_PROXY_DEFAULT_TOKEN_DIM : tenantCfg.mikrowisp_token;
    const url = buildAbsoluteApiUrl(base, "/GetClientsDetails");
    const res = await fetchConTimeout(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ token, idcliente }),
    });
    return readProxyJsonResponse(res, "Mikrowisp GetClientsDetails");
  };

  const detalle = mkw ? await getClientsDetails(mkw.mikrowisp_id, mkw.nodo).catch((e) => {
    console.warn("[actualizar-contacto] GetClientsDetails error:", e.message);
    return null;
  }) : null;
  let datosPrevio = detalle?.datos?.[0] || detalle?.data?.datos?.[0] || null;

  // Verificacion de seguridad: mikrowisp_clientes es un espejo que puede
  // quedar desactualizado -- visto en vivo un caso real donde el
  // mikrowisp_id guardado localmente para un telefono ya pertenece a OTRO
  // cliente en el Mikrowisp real (el id se reasigno). Sin este chequeo,
  // se terminaria mostrando la deuda/direccion de un cliente distinto bajo
  // la conversacion de otro -- no es solo un dato mal mostrado, es un
  // problema de privacidad. Si el telefono que devuelve Mikrowisp para
  // este idcliente no contiene el telefono que buscamos, se descarta la
  // respuesta por completo.
  if (datosPrevio) {
    const telDevuelto = normalizarTelefono(datosPrevio.movil || datosPrevio.telefono || "");
    const telBuscado = normalizarTelefono(phone);
    const coincide = telDevuelto && telBuscado && (telDevuelto.endsWith(telBuscado.slice(-9)) || telBuscado.endsWith(telDevuelto.slice(-9)));
    if (!coincide) {
      console.warn(`[actualizar-contacto] mikrowisp_id ${mkw.mikrowisp_id} desactualizado: telefono buscado ${telBuscado} no coincide con el que devuelve Mikrowisp (${telDevuelto}, cliente "${datosPrevio.nombre}"). Se descarta.`);
      datosPrevio = null;
    }
  }

  let cliente;
  let cedulaParaCruce;
  if (mkw) {
    // mikrowisp_clientes es un espejo que puede quedar desactualizado (visto
    // en vivo: una cedula guardada ahi no coincidia con la que Mikrowisp
    // devuelve HOY para el mismo mikrowisp_id) -- preferir siempre la cedula
    // fresca de la respuesta real de Mikrowisp para cruzar contra "clientes".
    cedulaParaCruce = datosPrevio?.cedula || mkw.cedula;
    const clienteRows = await fetchSupabaseRows("clientes", `select=nombre,direccion,nodo,usuario_nodo,velocidad,sn_onu&dni=eq.${encodeURIComponent(cedulaParaCruce)}&order=id.asc&limit=1`).catch(() => []);
    cliente = Array.isArray(clienteRows) && clienteRows[0] ? clienteRows[0] : null;
  } else {
    // Plan B: ya tenemos la fila de "clientes" encontrada por telefono, no
    // hace falta volver a buscarla.
    cliente = clientePorTelefono;
    cedulaParaCruce = clientePorTelefono.dni || null;
  }
  const datos = datosPrevio;
  const servicio = datos?.servicios?.[0] || null;
  const factBlock = datos?.facturacion || {};
  const facturasNoPagadas = Number(factBlock.facturas_nopagadas ?? factBlock.facturas_no_pagadas ?? 0);
  const totalFacturas = Number(factBlock.total_facturas ?? 0);
  const deudaResumen = totalFacturas > 0
    ? `Deuda: S/ ${totalFacturas.toFixed(2)} (${facturasNoPagadas} sin pagar)`
    : "Sin deudas";

  const nodoCliente = cliente?.nodo || null; // "Nod_XX"
  const userPppoe = servicio?.pppuser || cliente?.usuario_nodo || null;

  // Mikrotik (conectado/uptime) y señal óptica (olt-signal-dim, 1 sola
  // consulta SNMP por dentro) se piden en paralelo -- son independientes
  // entre si, no hace falta esperar uno para pedir el otro.
  const [mikrotikInfo, senalInfo] = await Promise.all([
    (nodoCliente && userPppoe)
      ? queryRouter({ nodo: nodoCliente, userPppoe }).catch((e) => {
          console.warn("[actualizar-contacto] queryRouter error:", e.message);
          return null;
        })
      : Promise.resolve(null),
    cliente?.sn_onu
      ? fetchConTimeout(
          proveedorSenalPorNodo(nodoCliente) === "huawei"
            ? `${HUAWEI_OLT_SNMP_API}/onu-info?sn=${encodeURIComponent(cliente.sn_onu)}`
            : `${OLT_SSH_API}/signal?sn=${encodeURIComponent(cliente.sn_onu)}&nodo=${encodeURIComponent(nodoCliente || "")}`,
          {},
          8000
        )
          .then((r) => r.json())
          .then((j) => (j?.ok ? j : null))
          .catch((e) => {
            console.warn("[actualizar-contacto] signal error:", e.message);
            return null;
          })
      : Promise.resolve(null),
  ]);

  // Si esta desconectado, buscar el ULTIMO evento real de su ONU (olt-signal-
  // dim ya los guarda via traps SNMP) para distinguir corte de luz (power_down,
  // "ONU Dying Gasp") de perdida de señal/fibra cortada (los_down, "ONU Port
  // Los") -- mucho mas util para el agente que un generico "desconectado".
  let ultimoEventoOnu = null;
  if (cliente?.sn_onu && mikrotikInfo && mikrotikInfo.estado !== "conectado") {
    const eventoRows = await fetchSupabaseRows(
      "onu_eventos",
      `select=tipo,causa_texto,ocurrido_en&sn=eq.${encodeURIComponent(cliente.sn_onu)}&order=ocurrido_en.desc&limit=1`
    ).catch(() => []);
    ultimoEventoOnu = Array.isArray(eventoRows) && eventoRows[0] ? eventoRows[0] : null;
  }

  const nombreReal = cliente?.nombre || mkw?.nombre || "";

  // El "name" del contacto es lo UNICO siempre visible sin abrir nada (lista
  // de conversaciones, notificaciones, apps moviles que no muestran bien los
  // custom_attributes) -- el detalle completo ya lo resuelve el sidebar, asi
  // que aca solo van las 3 señales que sirven para decidir algo de un
  // vistazo: nodo (para detectar averia de zona si escriben varios juntos),
  // suspendido (explica "no tengo internet" sin entrar a nada), y
  // conexion/deuda cuando NO esta suspendido.
  const estaSuspendido = String(datos?.estado || "").trim().toUpperCase() === "SUSPENDIDO";
  const NOMBRE_MAX = 20;
  const nombreCorto = nombreReal.length > NOMBRE_MAX ? `${nombreReal.slice(0, NOMBRE_MAX)}…` : nombreReal;
  const etiquetaDeuda = totalFacturas > 0 ? `💸DEU S/${totalFacturas.toFixed(0)}` : null;
  // Solo se marca lo que importa: conectado (ON) es el estado esperado, no
  // aporta mostrarlo -- unicamente se señala cuando esta desconectado, y si
  // hay un evento real de la ONU se distingue sin luz de sin señal (fibra/
  // equipo) en vez de un generico "desconectado".
  const etiquetaOffline = ultimoEventoOnu?.tipo === "power_down" ? "🔌SIN ENERGÍA"
    : ultimoEventoOnu?.tipo === "los_down" ? "📡SIN SEÑAL"
    : "🔴OFFLINE";
  const etiquetaEstado = estaSuspendido
    ? "⛔SUSPENDIDO"
    : (mikrotikInfo && mikrotikInfo.estado !== "conectado" ? etiquetaOffline : "✅");
  // DNI, usuario PPPoE y deuda van SIEMPRE en su lugar de siempre (al final)
  // -- la deuda no es urgente, el cliente no necesariamente escribe por eso.
  // Lo que SI va pegado al nodo, al principio, es solo el ESTADO (sin
  // energia/sin señal/suspendido/offline): son los casos en los que el
  // cliente llama o escribe igual, asi que tienen que verse aunque la lista
  // angosta trunque el resto del texto. Si esta todo bien, el "✅" queda al
  // final, discreto.
  // Señal debil (peor que -26dBm, mas negativo) tambien es una alerta real --
  // explica cortes intermitentes aunque el PPPoE este conectado -- asi que va
  // pegada al nodo igual que el estado, no atras con DNI/PPPoE.
  const SENAL_MINIMA_DBM = -26;
  const senalEsDebil = senalInfo?.rxPower != null && senalInfo.rxPower < SENAL_MINIMA_DBM;
  // Icono distinto segun si la señal esta bien o no -- el rojo llama la
  // atencion de verdad cuando el parametro esta alto (señal debil), en vez
  // de usar el mismo icono neutro de siempre.
  const etiquetaSenal = senalInfo?.rxPower != null
    ? (senalEsDebil ? `🔴📶${senalInfo.rxPower}dBm` : `📶${senalInfo.rxPower}dBm`)
    : null;
  const estadoEsNegativo = etiquetaEstado !== "✅";
  const alertasFrente = [estadoEsNegativo ? etiquetaEstado : null, senalEsDebil ? etiquetaSenal : null].filter(Boolean);
  const nombreCompacto = alertasFrente.length
    ? [nodoCliente, ...alertasFrente, nombreCorto, cedulaParaCruce, userPppoe, (senalEsDebil ? null : etiquetaSenal), etiquetaDeuda].filter(Boolean).join(" · ")
    : [nodoCliente, nombreCorto, cedulaParaCruce, userPppoe, etiquetaSenal, etiquetaDeuda, "✅"].filter(Boolean).join(" · ");

  const customAttrs = {
    dni: cedulaParaCruce || "",
    usuario_pppoe: userPppoe || "",
    direccion: cliente?.direccion || "",
    estado_mikrowisp: datos?.estado || "",
    deuda: deudaResumen,
    plan: servicio?.perfil || servicio?.plan || cliente?.velocidad || "",
    conexion: mikrotikInfo ? (mikrotikInfo.estado === "conectado" ? "En línea" : "Fuera de línea") : "Desconocido",
    uptime: mikrotikInfo?.uptime || "",
    ultima_desconexion: mikrotikInfo?.lastLoggedOut || "",
    ultimo_evento_olt: ultimoEventoOnu
      ? `${ultimoEventoOnu.causa_texto || ultimoEventoOnu.tipo} (${new Date(ultimoEventoOnu.ocurrido_en).toLocaleString("es-PE")})`
      : "",
    senal_rx: etiquetaSenal || "",
  };

  // dry_run: arma todo pero NO escribe en Chatwoot -- para probar el cruce de
  // datos contra clientes reales sin tocar un contacto en produccion.
  if (body?.dry_run) {
    return { ok: true, dry_run: true, mikrowisp: mkw, cliente, mikrotikInfo, nombreReal, nombreCompacto, custom_attributes: customAttrs };
  }

  const putRes = await fetchConTimeout(`${tenantCfg.chatwoot_base_url.replace(/\/+$/, "")}/api/v1/accounts/${accountId}/contacts/${contactId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", api_access_token: tenantCfg.chatwoot_token },
    body: JSON.stringify({ ...(nombreCompacto ? { name: nombreCompacto } : {}), custom_attributes: customAttrs }),
  });
  const putJson = await putRes.json().catch(() => ({}));
  if (!putRes.ok) {
    throw new Error(`Chatwoot PUT HTTP ${putRes.status}: ${JSON.stringify(putJson).slice(0, 300)}`);
  }

  _cooldownPorContacto.set(cooldownKey, Date.now());
  return { ok: true, dni: cedulaParaCruce, nombre: nombreCompacto, custom_attributes: customAttrs };
};

const proxySmartOltRequest = async (req) => {
  const url = new URL(req.url || "", "http://localhost");
  const targetPath = url.pathname.replace(/^\/api\/smartolt/, "");
  // x-smartolt-base: permite que un cliente (via CRM/tenant_config) mande su
  // propia URL base de SmartOLT -- igual que el token, sin que el servidor
  // tenga que conocer de antemano el dominio de cada tenant nuevo.
  const incomingBase = String(req.headers["x-smartolt-base"] || "").trim();
  const targetUrl = buildAbsoluteApiUrl(incomingBase || SMARTOLT_API_BASE, targetPath);
  const rawBody = await readRawBody(req);
  const incomingType = String(req.headers["content-type"] || "").trim();
  const incomingToken = String(req.headers["x-token"] || req.headers.token || "").trim();

  const headers = {
    Accept: "application/json",
    "X-Token": incomingToken || SMARTOLT_TOKEN,
  };
  if (incomingType) headers["Content-Type"] = incomingType;

  console.log(`[SmartOLT proxy] ${req.method} ${targetUrl}`);
  const response = await fetch(targetUrl, {
    method: req.method || "GET",
    headers,
    body: rawBody.length ? rawBody : undefined,
  });
  console.log(`[SmartOLT proxy] response ${response.status}`);
  const json = await readProxyJsonResponse(response, `Smart OLT ${targetPath || "/"}`);
  if (!response.ok) json._proxyTargetUrl = targetUrl;
  return { status: response.status, json };
};

// Proxy hacia OpenAI para los paneles de "Analisis con IA" (Tecnicos,
// Gestoras, Instalaciones, Ordenes) -- solo reenvia model/messages/max_tokens,
// la Authorization real con la key de OpenAI se agrega aca, nunca en el
// navegador.
// Audio -> texto (notas de voz de clientes que se copian al chat de la orden,
// las manda bot-pagos-comprobante). Recibe la URL publica del audio (Chatwoot).
const proxyOpenAiTranscribir = async (req) => {
  if (!OPENAI_API_KEY) return { status: 500, json: { error: 'OPENAI_API_KEY no configurado en el servidor.' } };
  const body = await readJsonBody(req);
  const url = String(body?.url || '').trim();
  if (!/^https?:\/\//i.test(url)) return { status: 400, json: { error: 'url requerida' } };
  const aud = await fetchConTimeout(url, {}, 30000);
  if (!aud.ok) return { status: 400, json: { error: 'No se pudo descargar el audio: HTTP ' + aud.status } };
  const buf = Buffer.from(await aud.arrayBuffer());
  if (buf.length > 24 * 1024 * 1024) return { status: 400, json: { error: 'Audio muy grande' } };
  const tipo = aud.headers.get('content-type') || 'audio/ogg';
  const ext = /mpeg|mp3/.test(tipo) ? 'mp3' : /mp4|m4a|aac/.test(tipo) ? 'm4a' : /wav/.test(tipo) ? 'wav' : /webm/.test(tipo) ? 'webm' : 'ogg';
  const fd = new FormData();
  fd.append('file', new Blob([buf], { type: tipo }), 'audio.' + ext);
  fd.append('model', 'whisper-1');
  fd.append('language', 'es');
  const r = await fetchConTimeout('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST', headers: { Authorization: 'Bearer ' + OPENAI_API_KEY }, body: fd,
  }, 60000);
  const json = await r.json().catch(() => ({}));
  if (!r.ok) return { status: r.status, json: { error: json?.error?.message || 'Error OpenAI' } };
  return { status: 200, json: { ok: true, text: String(json?.text || '').trim() } };
};

const proxyOpenAiChat = async (req) => {
  if (!OPENAI_API_KEY) {
    return { status: 500, json: { error: { message: "OPENAI_API_KEY no configurado en el servidor." } } };
  }
  const body = await readJsonBody(req);
  const response = await fetchConTimeout("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${OPENAI_API_KEY}` },
    body: JSON.stringify({
      model: body?.model || "gpt-4o-mini",
      messages: Array.isArray(body?.messages) ? body.messages : [],
      max_tokens: Number(body?.max_tokens) || 900,
      ...(Number.isFinite(Number(body?.temperature)) ? { temperature: Number(body.temperature) } : {}),
      // tools/tool_choice: soporte de function-calling (usado por
      // bot-pagos-comprobante en su "modo IA básico") -- opcional, no
      // afecta a ningún llamador existente que no los mande.
      ...(Array.isArray(body?.tools) && body.tools.length ? { tools: body.tools, tool_choice: body.tool_choice || "auto" } : {}),
    }),
  }, 60000);
  const json = await response.json().catch(() => ({}));
  return { status: response.status, json };
};

// Cruce de nombres: MAC WAN de cada ONU Huawei (SNMP + fallback Telnet por
// puerto) contra los PPP secrets de MikroTik Tiabaya (last-caller-id).
// Usado tanto por la vista previa (/api/cruce-mac-preview, solo lectura)
// como por la aplicacion real (/api/cruce-mac-aplicar, escribe en la OLT).
// Cache en memoria del resultado completo (incluye las ~49 llamadas Telnet
// por puerto PON, cada una puede tardar hasta 30s si el OLT esta en
// bloqueo temporal) -- sin esto, cada llamada a preview/aplicar (incluso
// para aplicar 1 sola ONU) recalculaba TODO de nuevo, llegando a tardar
// 10+ minutos y arriesgando otro bloqueo por exceso de conexiones Telnet
// seguidas. TTL 15 min: suficiente para poder correr preview y luego
// aplicar sobre el mismo calculo sin recalcular, sin quedar demasiado
// desactualizado si alguien cambia algo en el medio.
let cruceMacCache = { datos: null, generadoEn: 0 };
const CRUCE_MAC_CACHE_MS = 15 * 60 * 1000;

async function calcularCruceMac({ forzar = false } = {}) {
  if (!forzar && cruceMacCache.datos && (Date.now() - cruceMacCache.generadoEn) < CRUCE_MAC_CACHE_MS) {
    return cruceMacCache.datos;
  }
  const datos = await calcularCruceMacInterno();
  cruceMacCache = { datos, generadoEn: Date.now() };
  return datos;
}

async function calcularCruceMacInterno() {
  let connection = null;
  try {
    // 1. Traer TODAS las ONUs del Huawei (paginado, hasta 20 paginas de
    // 200 = 4000, mas que de sobra para las 1684 actuales).
    let todasOnus = [];
    for (let page = 1; page <= 20; page++) {
      const r = await fetch(`${HUAWEI_OLT_SNMP_API}/onu-list?pageSize=200&page=${page}`).then((r) => r.json());
      if (!r.ok || !Array.isArray(r.onus) || r.onus.length === 0) break;
      todasOnus = todasOnus.concat(r.onus);
      if (todasOnus.length >= (r.total || 0)) break;
    }

    // 2. Traer los secrets de MikroTik Tiabaya (name, caller-id, comment).
    connection = await connectRouterByKey("tiabaya");
    const secrets = await withTimeout(connection.api.write("/ppp/secret/print", []), 25000, "Listar PPP Secret en Tiabaya");
    await closeRouterApiSafe(connection.api);
    connection = null;

    const normMac = (m) => String(m || "").toLowerCase().replace(/[^0-9a-f]/g, "");
    const secretPorMac = new Map();
    for (const s of secrets) {
      // last-caller-id (auto-registrado por RouterOS en cada conexion)
      // esta poblado en 1689 de 2106 secrets -- caller-id (candado
      // manual) casi nunca se usa (confirmado: solo 1 de 2106).
      const mac = normMac(s["last-caller-id"] || s["caller-id"] || s.callerid);
      if (mac && mac.length === 12) secretPorMac.set(mac, s);
    }

    // 3. Para las ONUs SIN wanMac por SNMP (PPPoE configurado manual en
    // el equipo, no via OMCI), rellenar el MAC con la tabla L2 completa
    // del puerto PON (1 llamada Telnet por puerto, no por ONU -- ver
    // obtenerMacsPorPuerto en huawei-olt-signal). Solo 49 puertos unicos
    // en todo el inventario vs. ~1170 ONUs sin wanMac, ~24x menos
    // llamadas. Se hace secuencial (no en paralelo) para no saturar el
    // limite de conexiones Telnet/SSH del OLT.
    const macDesdeTelnet = new Map(); // "board-port-ontId" -> mac
    const puertosPendientes = new Set();
    for (const o of todasOnus) {
      if (normMac(o.wanMac)) continue;
      if (o.board == null || o.port == null) continue;
      puertosPendientes.add(`${o.board}-${o.port}`);
    }
    for (const clave of puertosPendientes) {
      const [board, port] = clave.split("-");
      try {
        const r = await fetch(`${HUAWEI_OLT_SNMP_API}/onu-macs-puerto?board=${board}&port=${port}`).then((r) => r.json());
        if (r.ok && Array.isArray(r.entradas)) {
          for (const e of r.entradas) {
            macDesdeTelnet.set(`${e.board}-${e.port}-${e.ontId}`, e.mac);
          }
        }
      } catch (_) {
        // si un puerto falla (ej. bloqueo temporal del OLT), seguir con los demas
      }
    }

    // Guardar TODO lo recien descubierto por Telnet, atado al SN, para
    // que la proxima corrida de este mismo cruce (o la ficha individual
    // de esa ONU) no tenga que volver a leer el puerto entero por Telnet.
    if (macDesdeTelnet.size && HUAWEI_ACCION_TOKEN) {
      const pares = [];
      for (const o of todasOnus) {
        if (normMac(o.wanMac)) continue;
        const mac = macDesdeTelnet.get(`${o.board}-${o.port}-${o.onuId}`);
        if (mac) pares.push({ sn: o.sn, mac });
      }
      if (pares.length) {
        fetch(`${HUAWEI_OLT_SNMP_API}/onu-mac-guardar-lote`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-debug-token": HUAWEI_ACCION_TOKEN },
          body: JSON.stringify({ pares }),
        }).catch(() => {}); // fire-and-forget
      }
    }

    // "Generico" = no es un nombre de persona real, es un id de sistema
    // (nod_, pon N, usuario_N, o el propio username PPPoE tipo
    // "0459@americanet" / "user132@fiber" / un DNI/numero puro) -- en
    // estos casos NO tiene sentido pegar el usuario de Mikrotik al
    // final (quedaria "0459@americanet — 0459@americanet", duplicado
    // inutil, encontrado en 132/891 casos de la primera vista previa).
    const esGenerico = (nombre) => {
      const n = String(nombre || "").trim();
      if (!n) return true;
      if (/^(nod_|pon\s*0*\d|usuario_?\d*$)/i.test(n)) return true;
      if (/^user\d+(@|$)/i.test(n)) return true;
      if (/@(americanet|fiber)$/i.test(n)) return true;
      if (/^\d+$/.test(n)) return true;
      return false;
    };

    // Comentarios placeholder tipo "-----", "----", "n/a" no traen info
    // real -- encontrados en 209/891 casos, producian nombres basura como
    // "usuario_554 — -----". Y comentarios que son NOTAS OPERATIVAS del
    // staff (no un nombre de cliente) -- encontrados 3 casos reales
    // ("... verificar ya q se encontro con el user667...", "antes user
    // 667- ..._ACTIVO") -- se excluyen por completo, no hay forma segura
    // de "limpiarlos", solo de detectarlos y saltarlos.
    const comentarioUtil = (c) => {
      const s = String(c || "").trim();
      if (!s) return false;
      if (/^[-_.\s]+$/.test(s)) return false;
      if (/^n\/?a$/i.test(s)) return false;
      if (/verificar|_activo$|antes user|duplicado|revisar|pendiente|encontro con/i.test(s)) return false;
      return true;
    };

    const soloAlfanum = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");

    const resultados = [];
    for (const o of todasOnus) {
      // Algunas ONUs (encontradas 69/459 en la primera corrida real,
      // 2026-09-27) ya tienen el campo "desc" de la OLT TRUNCADO por el
      // limite de longitud del propio equipo -- el parseo de zona/
      // comentario/fecha falla y "nombre" termina siendo el string crudo
      // completo (con "_zone_", "_descr_", "_authd_" todavia adentro).
      // Pegarle algo mas a ese string ya roto solo lo empeora -- se
      // excluyen del cruce por completo, quedan para revision manual
      // aparte (acortar la descripcion original antes de tocarlas).
      if (/_zone_|_descr_|_authd_/.test(o.nombre || "")) continue;
      const mac = normMac(o.wanMac) || normMac(macDesdeTelnet.get(`${o.board}-${o.port}-${o.onuId}`));
      if (!mac) continue;
      const secret = secretPorMac.get(mac);
      if (!secret) continue;
      const usuarioMk = String(secret.name || "").trim();
      const comentarioMk = String(secret.comment || "").trim();
      if (!usuarioMk) continue;

      // Cubre tanto "nombreActual === usuarioMk" exacto como el caso de
      // "0443@americanet - SALDANA CHUQUIRUNA, PASCUAL" (ya trae el
      // usuario pegado a mano con otro separador) -- comparando solo
      // alfanumerico para no fallar por espacios/guiones/mayusculas.
      const nombreYaTraeUsuario =
        String(o.nombre || "").trim().toLowerCase() === usuarioMk.toLowerCase() ||
        soloAlfanum(o.nombre).includes(soloAlfanum(usuarioMk));

      // Separador " - " (guion ASCII), NO em-dash "—" -- confirmado en
      // vivo 2026-09-27 que el em-dash se pierde al pasar por el "ont
      // modify ... desc" via Telnet (queda como doble espacio, sin
      // separador visible: "dd  usuario_643" en vez de "dd — usuario_643").
      let nombreNuevo;
      if (!esGenerico(o.nombre) && !nombreYaTraeUsuario) {
        nombreNuevo = `${o.nombre} - ${usuarioMk}`;
      } else {
        if (!comentarioUtil(comentarioMk)) continue; // MikroTik tampoco trae info util, no reemplazar
        nombreNuevo = `${usuarioMk} - ${comentarioMk}`;
      }
      if (nombreNuevo === o.nombre) continue;

      resultados.push({
        sn: o.sn, board: o.board, port: o.port, mac,
        nombreActual: o.nombre || null,
        usuarioMikrotik: usuarioMk,
        comentarioMikrotik: comentarioMk || null,
        nombreNuevo,
      });
    }

    return { todasOnus, secrets, resultados };
  } finally {
    if (connection?.api) await closeRouterApiSafe(connection.api);
  }
}

// lineas PPPoE midiendose ahora mismo (trafico en vivo del CRM)
const TRAFICO_VIVO_ACTIVOS = new Set();

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === "OPTIONS") {
      writeJson(res, 204, {});
      return;
    }

    if (requiereAuthInterna(req)) {
      if (!INTERNAL_API_TOKEN) {
        writeJson(res, 500, { ok: false, error: "DIAGNOSTICO_INTERNAL_TOKEN no configurado en el servidor." });
        return;
      }
      if (!tieneTokenInternoValido(req)) {
        writeJson(res, 401, { ok: false, error: "No autorizado." });
        return;
      }
    }

    // GET /api/diagnostico-servicio/trafico-vivo?nodo=Nod_01&user=xxx&seg=60 (15-dic, CRM)
    // Trafico en vivo de la sesion PPPoE del cliente, 1 dato por segundo, como stream SSE.
    // Solo lectura: /interface/monitor-traffic sobre <pppoe-usuario> del router donde esta conectado.
    // En el servidor PPPoE: tx = lo que BAJA el cliente, rx = lo que SUBE. Se corta solo a los "seg"
    // (max 120) o cuando el que mira cierra. Maximo 1 stream por usuario y 8 en total.
    if (req.method === "GET" && String(req.url || "").split("?")[0] === "/api/diagnostico-servicio/trafico-vivo") {
      const q = new URL(req.url, "http://localhost").searchParams;
      const nodo = String(q.get("nodo") || "").trim();
      const userPppoe = String(q.get("user") || "").trim();
      const seg = Math.min(120, Math.max(5, Number(q.get("seg")) || 60));
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
        "Access-Control-Allow-Origin": "*",
      });
      const enviar = (evento, datos) => { try { res.write(`event: ${evento}\ndata: ${JSON.stringify(datos)}\n\n`); } catch { /* cerrado */ } };
      const clave = userPppoe.toLowerCase();
      if (!nodo || !userPppoe || !/^[A-Za-z0-9_@.\-]{1,64}$/.test(userPppoe)) { enviar("error", { error: "Falta nodo o usuario PPPoE válido." }); res.end(); return; }
      if (TRAFICO_VIVO_ACTIVOS.has(clave) || TRAFICO_VIVO_ACTIVOS.size >= 8) { enviar("error", { error: TRAFICO_VIVO_ACTIVOS.has(clave) ? "Ya se está midiendo esta línea en otra pantalla." : "Hay muchas mediciones abiertas, intenta en un momento." }); res.end(); return; }
      TRAFICO_VIVO_ACTIVOS.add(clave);
      let connection = null;
      let stream = null;
      let terminado = false;
      let reloj = null;
      const terminar = async (motivo) => {
        if (terminado) return;
        terminado = true;
        clearTimeout(reloj);
        TRAFICO_VIVO_ACTIVOS.delete(clave);
        if (stream) await stream.stop().catch(() => {});
        if (connection?.api) await closeRouterApiSafe(connection.api);
        if (motivo) enviar("fin", { motivo });
        try { res.end(); } catch { /* noop */ }
      };
      res.on("close", () => { terminar(null); });
      try {
        const estado = await queryRouter({ nodo, userPppoe });
        if (estado?.estado !== "conectado") {
          enviar("error", { error: "El cliente no está conectado ahora: no hay tráfico que medir.", estado: estado?.estado || null, ultima_desconexion: estado?.lastLoggedOut || null });
          await terminar(null);
          return;
        }
        const routers = (await loadRoutersConfigFromSupabase()) || buildEnvRouters();
        const router = Object.values(routers).find((r) => r.id === estado.router?.id && r.host === estado.router?.host)
          || Object.values(routers).find((r) => r.host === estado.router?.host && Number(r.port) === Number(estado.router?.port));
        if (!router) throw new Error("No se encontró el router de la sesión.");
        if (terminado) return;
        connection = await connectToRouter(router);
        if (terminado) { await closeRouterApiSafe(connection.api); return; }
        enviar("info", { router: router.nombre, ip: estado.ip || null, uptime: estado.uptime || null, perfil: estado.profile || null, segundos: seg });
        const num = (v) => Number(v) || 0;
        stream = connection.api.stream(["/interface/monitor-traffic", `=interface=<pppoe-${userPppoe}>`], (err, p) => {
          if (terminado) return;
          if (err) { enviar("error", { error: `El router no pudo medir: ${formatErrorDetail(err)}` }); terminar(null); return; }
          if (!p) return;
          const fila = Array.isArray(p) ? p[0] : p;
          if (!fila) return;
          enviar("dato", {
            t: Date.now(),
            bajada: num(fila["tx-bits-per-second"]),
            subida: num(fila["rx-bits-per-second"]),
            pkt_bajada: num(fila["tx-packets-per-second"]),
            pkt_subida: num(fila["rx-packets-per-second"]),
          });
        });
        reloj = setTimeout(() => terminar("tiempo"), seg * 1000);
      } catch (error) {
        enviar("error", { error: formatErrorDetail(error) });
        await terminar(null);
      }
      return;
    }

    // GET /api/cruce-mac-debug -- DEBUG TEMPORAL: muestra una muestra cruda
    // de secrets (name/caller-id/comment) para confirmar si el campo
    // caller-id realmente esta poblado. Quitar cuando se confirme.
    // GET /api/cliente-debug?dni=XXXXXXXX -- DEBUG TEMPORAL: muestra la fila
    // cruda de "clientes" para un DNI, para diagnosticar por que el bot de
    // pagos no encuentra a un cliente por telefono (celular vacio/mal
    // formateado vs lo que si tiene mikrowisp_clientes.telefonos).
    if (req.method === "GET" && String(req.url || "").split("?")[0] === "/api/cliente-debug") {
      const dni = new URL(req.url, "http://localhost").searchParams.get("dni");
      if (!dni) { writeJson(res, 400, { ok: false, error: "Falta dni" }); return; }
      const clientes = await fetchSupabaseRows("clientes", `dni=eq.${encodeURIComponent(dni)}&select=id,nombre,dni,celular,nodo`);
      const mikrowisp = await fetchSupabaseRows("mikrowisp_clientes", `cedula=eq.${encodeURIComponent(dni)}&select=mikrowisp_id,cedula,nombre,telefonos`);
      writeJson(res, 200, { ok: true, clientes, mikrowisp_clientes: mikrowisp });
      return;
    }

    if (req.method === "GET" && String(req.url || "").split("?")[0] === "/api/cruce-mac-debug") {
      let connection = null;
      try {
        const qUrl = new URL(req.url, "http://localhost");
        const routerKey = (qUrl.searchParams.get("router") || "tiabaya").trim();
        const q = (qUrl.searchParams.get("q") || "").trim().toLowerCase();
        connection = await connectRouterByKey(routerKey);
        const secrets = await withTimeout(connection.api.write("/ppp/secret/print", []), 25000, `Listar PPP Secret en ${routerKey} (debug)`);
        await closeRouterApiSafe(connection.api);
        connection = null;
        const conCallerId = secrets.filter((s) => (s["caller-id"] || s.callerid || "").trim()).length;
        const conLastCallerId = secrets.filter((s) => (s["last-caller-id"] || "").trim()).length;
        const encontrados = q
          ? secrets.filter((s) => String(s.name || "").toLowerCase().includes(q) || String(s.comment || "").toLowerCase().includes(q))
          : [];
        writeJson(res, 200, {
          ok: true,
          router: routerKey,
          total: secrets.length,
          conCallerId,
          conLastCallerId,
          encontrados: encontrados.map((s) => ({ name: s.name, callerId: s["caller-id"], lastCallerId: s["last-caller-id"], comment: s.comment, disabled: s.disabled })),
          muestra: q ? undefined : secrets.slice(0, 10).map((s) => ({ name: s.name, callerId: s["caller-id"], lastCallerId: s["last-caller-id"], comment: s.comment })),
        });
      } catch (e) {
        writeJson(res, 200, { ok: false, error: e.message || String(e) });
      } finally {
        if (connection?.api) await closeRouterApiSafe(connection.api);
      }
      return;
    }

    // POST /api/onu-barrido-puerto { board, port } -- Etiquetado de ONUs lo
    // llama apenas carga una caja cuyo PON ya se conoce (consenso de 2+
    // clientes ya confirmados en esa caja), ANTES de que el tecnico
    // desconecte ningun borne. Sin esto, el barrido de MACs solo se
    // disparaba DESPUES de cada desconexion (ver mas abajo, dentro de
    // onu-diagnostico-completo) -- eso barre el RESTO de ONUs que siguen
    // conectadas, pero nunca alcanza a capturar la MAC de la ONU que
    // justo se acaba de desconectar, y si es la primera caja que se
    // etiqueta en el dia (nadie disparo un barrido antes), esa primera
    // ONU desconectada siempre fallaba con "no se pudo obtener la MAC"
    // (bug real reportado en vivo, 2026-10-30). Proxea a huawei-olt-snmp
    // con el token server-side -- el movil nunca tiene ese token.
    if (req.method === "POST" && req.url === "/api/onu-barrido-puerto") {
      if (!HUAWEI_ACCION_TOKEN) { writeJson(res, 200, { ok: false, error: "HUAWEI_ACCION_TOKEN no configurado." }); return; }
      const body = await readJsonBody(req).catch(() => ({}));
      const board = String(body?.board ?? "").trim();
      const port = String(body?.port ?? "").trim();
      if (!board || !port) { writeJson(res, 400, { ok: false, error: "Falta board o port" }); return; }
      try {
        const r = await fetch(`${HUAWEI_OLT_SNMP_API}/barrido-macs-puerto`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-debug-token": HUAWEI_ACCION_TOKEN },
          body: JSON.stringify({ board, port }),
        }).then((rr) => rr.json()).catch((e) => ({ ok: false, error: e.message }));
        writeJson(res, 200, r);
      } catch (e) {
        writeJson(res, 200, { ok: false, error: e.message || String(e) });
      }
      return;
    }

    // GET /api/ppp-activos?nodo=Nod_07 -- 17-dic: lista de sesiones PPPoE
    // conectadas AHORA en el MikroTik del nodo, para el etiquetado de ONUs
    // por MikroTik (nodos sin OLT dada de alta, ej. Nod_07). Solo lectura;
    // devuelve solo usuario + uptime. Cache de 2 s por nodo y una sola
    // consulta en vuelo, para que varios tecnicos a la vez no saturen el router.
    if (req.method === "GET" && String(req.url || "").split("?")[0] === "/api/ppp-activos") {
      const nodo = String(new URL(req.url, "http://localhost").searchParams.get("nodo") || "").trim();
      if (!nodo) { writeJson(res, 400, { ok: false, error: "Falta nodo" }); return; }
      try {
        const data = await leerPppActivos(nodo);
        writeJson(res, 200, { ok: true, nodo, ...data });
      } catch (e) {
        writeJson(res, 200, { ok: false, error: e.message || String(e) });
      }
      return;
    }

    // GET /api/onu-diagnostico-completo?sn=XXXX -- cadena completa pedida
    // por el usuario: SN de ONU -> MAC (SNMP, con fallback a Telnet-por-
    // puerto si esa ONU no tiene wanMac por SNMP) -> secret de MikroTik
    // Tiabaya que tenga esa MAC en last-caller-id (da usuario+comentario)
    // -> estado real ppp/active (conectado ahora + uptime, o last-logged-
    // out si no) -> cliente en Supabase (tabla "clientes", columna
    // usuario_nodo) con todos sus datos -- todo junto con la ficha de la
    // ONU (señal/estado/etc, ya disponible via huawei-olt-snmp).
    if (req.method === "GET" && String(req.url || "").split("?")[0] === "/api/onu-diagnostico-completo") {
      const sn = new URL(req.url, "http://localhost").searchParams.get("sn");
      if (!sn) { writeJson(res, 400, { ok: false, error: "Falta sn" }); return; }

      // VSOL (DIM) -- mismo principio que Huawei (SN -> MAC real -> secret
      // de MikroTik por esa MAC -> usuario PPPoE -> cliente), pero el cruce
      // SN->MAC ya esta resuelto del lado de olt-signal-dim, no aca: ese
      // servicio expone /identificar-por-sn, que localiza la ONU por SNMP,
      // lee la tabla de direcciones MAC real de la OLT por SSH, y cruza
      // contra los PPP secrets del MikroTik de esa OLT especifica (ya
      // confirmado en produccion con 2 clientes reales). No se confia en
      // clientes.sn_onu -- si esa columna estuviera mal cargada daria el
      // cliente equivocado sin ningun aviso; este camino nunca depende de
      // lo que haya quedado guardado, solo de la red en vivo, igual de
      // estricto que el camino Huawei.
      if (OLT_SIGNAL_PROVIDER === "vsol") {
        try {
          const ident = await fetch(`${OLT_SSH_API}/identificar-por-sn?sn=${encodeURIComponent(sn)}`).then((r) => r.json());
          if (!ident?.ok) {
            writeJson(res, 200, { ok: false, error: ident?.error || "No se pudo identificar la ONU en la OLT VSOL." });
            return;
          }
          if (!ident.usuario) {
            writeJson(res, 200, { ok: false, error: ident.aviso || "Se encontró la MAC de la ONU pero no coincide con ningún PPP secret del MikroTik." });
            return;
          }
          const filas = await fetchSupabaseRows("clientes", `usuario_nodo=eq.${encodeURIComponent(ident.usuario)}&select=id,nombre,dni,direccion,celular,email,nodo,codigo_cliente,codigo_abonado,estado_servicio,sn_onu,caja_nap,puerto_nap,puerto_sub,precinto_codigo,ubicacion,foto_fachada,fotos_liquidacion`);
          const cliente = filas?.[0] || null;
          if (!cliente) {
            writeJson(res, 200, { ok: false, error: `Se identificó el usuario PPPoE "${ident.usuario}" pero no hay ningún cliente con ese usuario_nodo registrado.` });
            return;
          }
          const ficha = { board: null, port: ident.port ?? null, onuId: ident.onuId ?? null, oltName: ident.oltName || null };
          const mikrotik = { usuario: ident.usuario, comentario: ident.comentario || null, macAproximada: !!ident.macAproximada };
          writeJson(res, 200, { ok: true, sn, mac: ident.mac || null, ficha, mikrotik, cliente });
        } catch (e) {
          writeJson(res, 200, { ok: false, error: e.message || String(e) });
        }
        return;
      }

      let connection = null;
      try {
        const ficha = await fetch(`${HUAWEI_OLT_SNMP_API}/onu-info?sn=${encodeURIComponent(sn)}`).then((r) => r.json());
        if (!ficha?.ok) { writeJson(res, 200, { ok: false, error: ficha?.error || "No se encontró la ONU en la OLT." }); return; }

        // Etiquetado de ONUs llama aca justo despues de desconectar un borne:
        // el resto de la caja (mismo PON) sigue en linea, asi que es el
        // momento de guardar sus MACs -- cuando desconecten el siguiente
        // borne ya no se podrian leer. Fire-and-forget; huawei-olt-signal
        // limita a 1 barrido cada 10 min por PON.
        if (HUAWEI_ACCION_TOKEN && ficha.board != null && ficha.port != null) {
          fetch(`${HUAWEI_OLT_SNMP_API}/barrido-macs-puerto`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-debug-token": HUAWEI_ACCION_TOKEN },
            body: JSON.stringify({ board: ficha.board, port: ficha.port }),
          }).catch(() => {});
        }

        const normMac = (m) => String(m || "").toLowerCase().replace(/[^0-9a-f]/g, "");
        // ficha.wanMac ya viene con respaldo del propio huawei-olt-signal
        // (SNMP, o lo ya guardado antes en onu_mac_wan) -- si sigue sin
        // nada, es una ONU que nunca se resolvio, hay que ir a Telnet-por-
        // puerto (lento) como ultimo recurso, y GUARDARLA para que esto no
        // se repita.
        let mac = normMac(ficha.wanMac);
        if (!mac && ficha.board != null && ficha.port != null) {
          const puerto = await fetch(`${HUAWEI_OLT_SNMP_API}/onu-macs-puerto?board=${ficha.board}&port=${ficha.port}`).then((r) => r.json()).catch(() => null);
          const entrada = puerto?.ok ? (puerto.entradas || []).find((e) => String(e.ontId) === String(ficha.onuId)) : null;
          if (entrada) {
            mac = normMac(entrada.mac);
            if (HUAWEI_ACCION_TOKEN) {
              fetch(`${HUAWEI_OLT_SNMP_API}/onu-mac-guardar-lote`, {
                method: "POST",
                headers: { "Content-Type": "application/json", "x-debug-token": HUAWEI_ACCION_TOKEN },
                body: JSON.stringify({ pares: [{ sn, mac }] }),
              }).catch(() => {}); // fire-and-forget
            }
          }
        }

        let mikrotik = null;
        let cliente = null;
        if (mac) {
          // Antes esto solo miraba "tiabaya" -- un cliente Huawei (Nod_01/02/
          // 03) migrado a VLAN 102 vive en el Mikrotik nuevo, no en Tiabaya,
          // asi que su secret nunca aparecia aca y el tecnico siempre veia
          // "no se encontro ningun cliente" aunque la ONU estuviera conectada
          // de verdad. Mismo fix que queryRouter (a091cee): probar Tiabaya
          // primero y, si no aparece el secret con esa MAC, probar tambien el
          // router VLAN 102 antes de rendirse.
          const routersCandidatos = (await loadRoutersConfigFromSupabase()) || buildEnvRouters();
          const ordenRouters = [routersCandidatos.tiabaya, routersCandidatos[ROUTER_KEY_VLAN102]].filter(Boolean);
          // Algunos equipos tienen la MAC de WAN y la de LAN/gestion
          // consecutivas de fabrica (difieren solo en el ultimo digito hex).
          // La OLT reporta una, el MikroTik a veces guardo la otra en su
          // ultimo login -- sin esto, un desfase de 1 digito hacia que el
          // tecnico nunca encontrara el cliente aunque todo lo demas calzara.
          const macCercana = (a, b) => {
            if (a.length !== 12 || b.length !== 12 || a.slice(0, 10) !== b.slice(0, 10)) return false;
            return Math.abs(parseInt(a.slice(10), 16) - parseInt(b.slice(10), 16)) === 1;
          };
          let secret = null, activos = [], routerUsado = null, macAproximada = false;
          for (const soloExacta of [true, false]) {
            if (secret) break;
            for (const router of ordenRouters) {
              if (buildRouterConfigError(router)) continue;
              let conn = null;
              try {
                conn = await connectToRouter(router);
                const [secretsRouter, activosRouter] = await Promise.all([
                  withTimeout(conn.api.write("/ppp/secret/print", []), 20000, `Listar PPP Secret en ${router.nombre}`),
                  withTimeout(conn.api.write("/ppp/active/print", []), 15000, `Listar PPP Active en ${router.nombre}`).catch(() => []),
                ]);
                const encontrado = secretsRouter.find((s) => {
                  const macSecret = normMac(s["last-caller-id"] || s["caller-id"] || s.callerid);
                  if (!macSecret) return false;
                  return soloExacta ? macSecret === mac : macCercana(macSecret, mac);
                });
                if (encontrado) {
                  secret = encontrado; activos = activosRouter; routerUsado = router;
                  macAproximada = !soloExacta;
                  break;
                }
              } catch (e) {
                console.warn(`[onu-diagnostico-completo] ${router.nombre} no respondio:`, e.message);
              } finally {
                if (conn?.api) await closeRouterApiSafe(conn.api);
              }
            }
          }

          if (secret) {
            const usuario = String(secret.name || "").trim();
            const activo = activos.find((a) => String(a.name || "").trim() === usuario);
            mikrotik = {
              usuario,
              comentario: secret.comment || null,
              conectadoAhora: !!activo,
              ip: activo ? activo.address : (secret["remote-address"] || null),
              uptime: activo ? activo.uptime : null,
              ultimaDesconexion: secret["last-logged-out"] || null,
              perfil: (activo ? activo.profile : secret.profile) || null,
              router: routerUsado?.nombre || null,
              macAproximada,
            };

            if (usuario) {
              // precinto_codigo/puerto_sub se agregan al select: sin esto, el
              // tecnico siempre veia el campo de precinto en blanco al escanear
              // un cliente YA etiquetado antes (el endpoint nunca devolvia ese
              // dato), lo que lo hacia re-escribir un numero nuevo/vacio sobre
              // un precinto que ya estaba bien confirmado -- bug real: precintos
              // que "se borraban solos" al volver a escanear la misma caja.
              const filas = await fetchSupabaseRows("clientes", `usuario_nodo=eq.${encodeURIComponent(usuario)}&select=id,nombre,dni,direccion,celular,email,nodo,codigo_cliente,codigo_abonado,estado_servicio,sn_onu,caja_nap,puerto_nap,puerto_sub,precinto_codigo,ubicacion,foto_fachada,fotos_liquidacion`);
              cliente = filas?.[0] || null;
            }
          }
        }

        writeJson(res, 200, { ok: true, sn, mac: mac || null, ficha, mikrotik, cliente });
      } catch (e) {
        writeJson(res, 200, { ok: false, error: e.message || String(e) });
      } finally {
        if (connection?.api) await closeRouterApiSafe(connection.api);
      }
      return;
    }

    // GET /api/cruce-mac-preview -- vista previa (NO escribe nada) del cruce
    // entre el MAC WAN de cada ONU (Huawei, via SNMP) y el caller-id de los
    // PPP secrets de MikroTik Tiabaya. Sirve para revisar los nombres
    // propuestos antes de aplicar nada al OLT.
    if (req.method === "GET" && String(req.url || "").split("?")[0] === "/api/cruce-mac-preview") {
      try {
        const forzar = new URL(req.url, "http://localhost").searchParams.get("refresh") === "1";
        const { todasOnus, secrets, resultados } = await calcularCruceMac({ forzar });
        writeJson(res, 200, { ok: true, totalOnus: todasOnus.length, totalSecrets: secrets.length, coincidencias: resultados.length, resultados });
      } catch (e) {
        writeJson(res, 200, { ok: false, error: e.message || String(e) });
      }
      return;
    }

    // POST /api/cruce-mac-aplicar { confirmar: true, limite?, sns? } --
    // aplica de verdad los nombres propuestos por el cruce a la OLT (ont
    // modify ... desc), preservando zona/comentario/fecha ya existentes de
    // cada ONU (editarDatosOnu reescribe el campo desc completo, por eso
    // hay que leerlos primero via /onu-info antes de editar). Secuencial,
    // no en paralelo -- 1 sesion SSH por ONU, mismo limite de conexiones
    // del OLT que el resto de acciones reales.
    if (req.method === "POST" && req.url === "/api/cruce-mac-aplicar") {
      const body = await readJsonBody(req).catch(() => ({}));
      if (body?.confirmar !== true) {
        writeJson(res, 400, { ok: false, error: "Falta confirmar:true en el body -- esto escribe de verdad en la OLT." });
        return;
      }
      if (!HUAWEI_ACCION_TOKEN) {
        writeJson(res, 500, { ok: false, error: "HUAWEI_ACCION_TOKEN no configurado en el servidor." });
        return;
      }
      try {
        const { resultados } = await calcularCruceMac({ forzar: body?.forzarRecalculo === true });
        let pendientes = resultados;
        if (Array.isArray(body.sns) && body.sns.length) {
          const set = new Set(body.sns.map((s) => String(s).toUpperCase()));
          pendientes = pendientes.filter((r) => set.has(String(r.sn).toUpperCase()));
        }
        if (Number.isFinite(body.limite) && body.limite > 0) {
          pendientes = pendientes.slice(0, body.limite);
        }

        // 1. Leer la ficha actual de cada ONU (SNMP, rapido -- en paralelo
        // de a 20 para no saturar el equipo) para preservar zona/
        // comentario/fecha ya existentes (editarDatosOnuLote reescribe el
        // campo desc completo).
        const fichas = new Map(); // sn -> ficha
        const erroresFicha = [];
        for (let i = 0; i < pendientes.length; i += 20) {
          const grupo = pendientes.slice(i, i + 20);
          const respuestas = await Promise.all(grupo.map((r) =>
            fetch(`${HUAWEI_OLT_SNMP_API}/onu-info?sn=${encodeURIComponent(r.sn)}`).then((x) => x.json()).catch((e) => ({ ok: false, error: e.message }))
          ));
          grupo.forEach((r, j) => {
            if (respuestas[j]?.ok) fichas.set(r.sn, respuestas[j]);
            else erroresFicha.push({ sn: r.sn, ok: false, error: respuestas[j]?.error || "No se pudo leer la ficha actual." });
          });
        }

        // 2. Editar en LOTES de 25 (1 sola sesion SSH por lote, no 1 por
        // ONU) -- el login/config de cada sesion es lo mas lento, agrupar
        // baja el tiempo total varias veces (ver editarDatosOnuLote en
        // huawei-olt-signal).
        const conFicha = pendientes.filter((r) => fichas.has(r.sn));
        const TAMANO_LOTE = 25;
        const aplicados = [...erroresFicha];
        for (let i = 0; i < conFicha.length; i += TAMANO_LOTE) {
          const lote = conFicha.slice(i, i + TAMANO_LOTE);
          const cambios = lote.map((r) => {
            const ficha = fichas.get(r.sn);
            return { board: r.board, port: r.port, ontId: ficha.onuId, nombre: r.nombreNuevo, zona: ficha.zona, comentario: ficha.comentario, fechaAutorizacionISO: ficha.fechaAutorizacionISO };
          });
          try {
            const resp = await fetch(`${HUAWEI_OLT_SNMP_API}/onu-editar-lote`, {
              method: "POST",
              headers: { "Content-Type": "application/json", "x-debug-token": HUAWEI_ACCION_TOKEN },
              body: JSON.stringify({ cambios }),
            }).then((x) => x.json());
            if (resp?.ok && Array.isArray(resp.resultados)) {
              lote.forEach((r, j) => aplicados.push({ sn: r.sn, ok: !!resp.resultados[j]?.ok, error: resp.resultados[j]?.ok ? undefined : (resp.resultados[j]?.error || "Fallo desconocido") }));
            } else {
              lote.forEach((r) => aplicados.push({ sn: r.sn, ok: false, error: resp?.error || "Fallo desconocido en el lote" }));
            }
          } catch (e) {
            lote.forEach((r) => aplicados.push({ sn: r.sn, ok: false, error: e.message || String(e) }));
          }
        }

        const exitos = aplicados.filter((a) => a.ok).length;
        writeJson(res, 200, { ok: true, total: aplicados.length, exitos, fallos: aplicados.length - exitos, detalle: aplicados });
      } catch (e) {
        writeJson(res, 200, { ok: false, error: e.message || String(e) });
      }
      return;
    }

    // Usuarios PPPoE ya usados en el sistema DIM (nodos de DIM) -- el panel
    // web y el sidebar de Americanet los suman a sus "usados" al sugerir el
    // siguiente usuario, para no repartir uno que DIM ya asigno (Americanet
    // iba atrasado en todos los nodos DIM, 2026-11-10). Ver traspaso-dim.
    if (req.method === "GET" && req.url.split("?")[0] === "/api/dim/usuarios-usados") {
      try {
        // Sin DNI: el endpoint es publico (solo usuario + nodo).
        const usuarios = (await usuariosUsadosEnDim()).map(({ usuario, nodo }) => ({ usuario, nodo }));
        writeJson(res, 200, { ok: true, usuarios });
      } catch (e) {
        writeJson(res, 200, { ok: false, error: e.message || String(e), usuarios: [] });
      }
      return;
    }

    if (req.method === "GET" && req.url === "/api/diagnostico-servicio/health") {
      const supabaseRouters = await loadRoutersConfigFromSupabase();
      const currentRouters = supabaseRouters || buildEnvRouters();
      writeJson(res, 200, {
        ok: true,
        service: "diagnostico-servicio",
        build: "2026-12-04 pausa-portal",
        source: supabaseRouters ? "supabase" : "env",
        addressList: MOROSOS_ADDRESS_LIST,
        mikrowisp: {
          apiBase: MIKROWISP_API_BASE,
          configured: Boolean(MIKROWISP_API_BASE && MIKROWISP_TOKEN),
        },
        smartolt: {
          apiBase: SMARTOLT_API_BASE,
          configured: Boolean(SMARTOLT_API_BASE && SMARTOLT_TOKEN),
        },
        routers: Object.values(currentRouters).map((router) => ({
          id: router.id,
          nombre: router.nombre,
          host: router.host,
          port: router.port,
          nodos: router.nodos,
          configured: !buildRouterConfigError(router),
        })),
      });
      return;
    }

    if (req.method === "POST" && req.url === "/api/mikrowisp/GetClientsDetails") {
      const result = await proxyMikrowispGetClientDetails(req);
      writeJson(res, result.status, result.json);
      return;
    }

    if (req.method === "POST" && req.url === "/api/mikrowisp-nod04/GetClientsDetails") {
      const result = await proxyMikrowispNod04GetClientDetails(req);
      writeJson(res, result.status, result.json);
      return;
    }

    if (req.method === "POST" && req.url === "/api/mikrowisp/NewUser") {
      const result = await proxyMikrowispNewUser(req);
      writeJson(res, result.status, result.json);
      return;
    }

    if (req.method === "POST" && req.url === "/api/mikrowisp-nod04/NewUser") {
      const result = await proxyMikrowispNod04NewUser(req);
      writeJson(res, result.status, result.json);
      return;
    }

    if (req.method === "POST" && req.url === "/api/openai/transcribir") {
      const result = await proxyOpenAiTranscribir(req).catch((e) => ({ status: 500, json: { error: e.message || String(e) } }));
      writeJson(res, result.status, result.json);
      return;
    }

    if (req.method === "POST" && req.url === "/api/openai/chat") {
      const result = await proxyOpenAiChat(req);
      writeJson(res, result.status, result.json);
      return;
    }

    if (req.method === "POST" && req.url === "/api/mikrowisp-proxy") {
      const result = await proxyMikrowispGenerico(req);
      writeJson(res, result.status, result.json);
      return;
    }

    if (req.method === "POST" && req.url === "/api/evolution-proxy") {
      try {
        const body = await readJsonBody(req);
        const data = await handleEvolutionProxyAccion(body?.accion, body?.payload || {}, body?.tenant_id);
        writeJson(res, 200, { ok: true, data });
      } catch (e) {
        writeJson(res, 200, { ok: false, error: e.message || String(e) });
      }
      return;
    }

    // Reemplazo del webhook "actuaaaaa" de n8n -- apuntar la automatizacion de
    // Chatwoot (o el webhook de n8n, como paso intermedio) a este endpoint.
    if (req.method === "POST" && req.url === "/api/chatwoot/actualizar-contacto") {
      try {
        const body = await readJsonBody(req);
        console.log(`[actualizar-contacto] llamada recibida: event=${body?.event} message_type=${body?.message_type} phone=${body?.conversation?.meta?.sender?.phone_number || body?.phone || "-"}`);
        const data = await handleActualizarContactoChatwoot(body);
        console.log(`[actualizar-contacto] resultado:`, JSON.stringify(data).slice(0, 500));
        writeJson(res, 200, data);
      } catch (e) {
        console.log(`[actualizar-contacto] ERROR: ${e.message}`);
        writeJson(res, 200, { ok: false, error: e.message || String(e) });
      }
      return;
    }

    // ── Proxy WisPro (evita CORS desde el browser) ──────────────
    if (String(req.url || "").startsWith("/api/wispro/")) {
      const wisproPath = req.url.replace("/api/wispro", "");
      const wisproUrl  = `${WISPRO_BASE}${wisproPath}`;
      // Extraer token limpio — el cliente puede mandar "Token xxx" o "Bearer xxx" o solo el token
      const rawAuth  = req.headers["authorization"] || "";
      const tokenVal = rawAuth.replace(/^(Token|Bearer)\s+/i, "").trim();
      const body = req.method !== "GET" ? await readRawBody(req).then(b => b.length ? b : undefined) : undefined;

      // Intentar primero con "Token xxx" (formato WisPro estándar)
      let wisproRes = await fetch(wisproUrl, {
        method: req.method || "GET",
        headers: { "Authorization": `Token ${tokenVal}`, "Content-Type": "application/json", "Accept": "application/json" },
        body,
      });
      let wisproJson = await wisproRes.json().catch(() => ({}));

      // Si falla con 401, intentar con solo el token (sin prefijo)
      if ((wisproRes.status === 401 || wisproJson?.status === 401 || wisproJson?.message === "Unauthorized") && tokenVal) {
        wisproRes  = await fetch(wisproUrl, {
          method: req.method || "GET",
          headers: { "Authorization": tokenVal, "Content-Type": "application/json", "Accept": "application/json" },
          body,
        });
        wisproJson = await wisproRes.json().catch(() => ({}));
      }

      writeJson(res, wisproRes.status, wisproJson);
      return;
    }

    if (String(req.url || "").startsWith("/api/smartolt/")) {
      const result = await proxySmartOltRequest(req);
      writeJson(res, result.status, result.json);
      return;
    }

    if (req.method === "POST" && req.url === "/api/diagnostico-servicio") {
      const body = await readJsonBody(req);
      const dni = String(body?.dni || "").replace(/\D/g, "");
      const nodo = String(body?.nodo || "").trim();
      const userPppoe = String(body?.userPppoe || "").trim();
      const cliente = String(body?.cliente || "").trim();

      if (!nodo) {
        writeJson(res, 400, { ok: false, error: "No se encontro nodo para este abonado." });
        return;
      }
      if (!userPppoe) {
        writeJson(res, 400, { ok: false, error: "No se encontro user PPPoE para este abonado." });
        return;
      }

      // Camino rapido (solo cuando el caller pide soloIp:true, ej. al crear
      // una orden y solo se necesita una IP fija estable): si ya hay un sync
      // reciente de este router en cache, responder al instante sin conectar
      // al Mikrotik. El widget de diagnostico en vivo (conectado/desconectado
      // + uptime, del panel de cliente) NO debe usar este camino -- la cache
      // solo tiene la foto del ultimo sync (hasta 30 min de antiguedad) y no
      // sirve para saber el estado real de conexion ahora mismo.
      let mikrotik = null;
      if (body?.soloIp === true) try {
        const router = await resolveRouterByNodo(nodo, userPppoe);
        const cached = await lookupIpCache(router.id, userPppoe);
        if (cached?.ip) {
          mikrotik = {
            router: buildRouterInfo(router),
            estado: "cache",
            origen: `cache:${cached.origen || "?"}`,
            userPppoe,
            ip: cached.ip,
            uptime: "",
            lastLoggedOut: "",
            disabled: "",
            profile: cached.profile || "",
            callerId: "",
            actualizadoEn: cached.actualizado_en || "",
          };
        }
      } catch (_) {
        // si falla la resolucion/lectura de cache, seguir al camino en vivo
      }
      if (!mikrotik) {
        mikrotik = await queryRouter({ nodo, userPppoe });
        // Alimentar la cache con lo que se encontro en vivo, para que la
        // proxima busqueda de este mismo usuario ya sea instantanea.
        if (mikrotik?.ip && mikrotik?.router?.id) {
          upsertIpCacheRows(mikrotik.router.id, [
            { usuario_pppoe: userPppoe, ip: mikrotik.ip, origen: mikrotik.origen || "", profile: mikrotik.profile || "" },
          ]).catch(() => {});
        }
      }
      writeJson(res, 200, {
        ok: true,
        dni,
        cliente,
        nodo,
        userPppoe,
        mikrotik,
      });
      return;
    }

    if (req.method === "POST" && req.url === "/api/diagnostico-servicio/sync-router") {
      const body = await readJsonBody(req);
      const routerKey = String(body?.routerKey || "").trim();
      if (!routerKey) {
        writeJson(res, 400, { ok: false, error: "Falta routerKey." });
        return;
      }
      const result = await syncRouterIpCache(routerKey);
      writeJson(res, 200, { ok: true, result });
      return;
    }

    // Prueba de conexion pura -- a diferencia de sync-router, no trae ni
    // guarda nada, solo confirma que se puede conectar y autenticar contra
    // el Mikrotik (usado por el boton "Probar conexion" del panel, para no
    // depender del conteo de /ppp/secret como unica senal de "funciona").
    if (req.method === "POST" && req.url === "/api/diagnostico-servicio/test-router") {
      const body = await readJsonBody(req);
      const routerKey = String(body?.routerKey || "").trim();
      if (!routerKey) {
        writeJson(res, 400, { ok: false, error: "Falta routerKey." });
        return;
      }
      let connection = null;
      try {
        connection = await connectRouterByKey(routerKey);
        const identity = await withTimeout(
          connection.api.write("/system/identity/print", []),
          10000,
          "Probar conexion"
        );
        writeJson(res, 200, {
          ok: true,
          identity: Array.isArray(identity) && identity[0] ? identity[0].name : null,
          router: buildRouterInfo(connection.router),
        });
      } catch (error) {
        writeJson(res, 200, { ok: false, error: formatErrorDetail(connection?.getSocketError?.() || error) });
      } finally {
        if (connection?.api) await closeRouterApiSafe(connection.api);
      }
      return;
    }

    // Estado del MikroTik de un nodo (17-nov-2026, panel de Cobranza). SOLO LECTURA:
    // identidad, recursos, PPPoE conectados, secrets (y deshabilitados) y entradas en morosos.
    if (req.method === "POST" && req.url === "/api/diagnostico-servicio/estado-nodo") {
      const body = await readJsonBody(req);
      const nodo = String(body?.nodo || "").trim();
      if (!nodo) { writeJson(res, 400, { ok: false, error: "Falta nodo." }); return; }
      const t0 = Date.now();
      let connection = null;
      try {
        connection = await connectRouterByNodo(nodo, "");
        const { api, router } = connection;
        const ms = Date.now() - t0;
        const leer = async (ruta, args = []) => {
          try { const r = await withTimeout(api.write(ruta, args), 15000, ruta); return Array.isArray(r) ? r : []; }
          catch (error) {
            const reply = String(error?.reply || error?.error?.reply || "").toLowerCase(), detail = formatErrorDetail(error).toLowerCase();
            if (reply.includes("!empty") || detail.includes("!empty")) return [];
            throw error;
          }
        };
        // una consulta a la vez (en paralelo algunos routers no contestan y vence el timeout);
        // si una falla, las demas siguen y se informa cual fallo
        const fallos = [];
        const paso = async (nombre, ruta, args) => { try { return await leer(ruta, args); } catch (e) { fallos.push(`${nombre}: ${formatErrorDetail(e)}`); return null; } };
        const identity = (await paso("identidad", "/system/identity/print")) || [];
        const recurso = (await paso("recursos", "/system/resource/print")) || [];
        const activos = await paso("pppoe activos", "/ppp/active/print", ["=.proplist=.id"]);
        const secrets = await paso("secrets", "/ppp/secret/print", ["=.proplist=disabled"]);
        // con la lista vacia el router contesta "!empty" y la libreria se queda esperando: plan B = leer todas
        // las listas (solo nombre y comentario) y filtrar aqui
        // primero un conteo (el router contesta "=ret=N" aunque no haya nada): si es 0 no se pide la lista,
        // que con la lista vacia se queda colgada
        let morosos = null, totalListas = null;
        try {
          const c = await withTimeout(api.write("/ip/firewall/address-list/print", ["=count-only=", `?list=${MOROSOS_ADDRESS_LIST}`]), 8000, "conteo morosos");
          const ret = Array.isArray(c) ? (c[0]?.ret ?? c.ret) : c?.ret;
          if (ret != null) totalListas = Number(ret);
        } catch { /* sin conteo: se intenta igual la lista */ }
        // reglas del firewall que usan la lista de morosos: sin ellas, meter una IP en la lista NO corta nada
        const contarReglas = async (ruta) => {
          try {
            const c = await withTimeout(api.write(ruta, ["=count-only=", `?src-address-list=${MOROSOS_ADDRESS_LIST}`]), 8000, ruta);
            const ret = Array.isArray(c) ? (c[0]?.ret ?? c.ret) : c?.ret;
            return ret != null ? Number(ret) : null;
          } catch { return null; }
        };
        const reglasFilter = await contarReglas("/ip/firewall/filter/print");
        const reglasNat = await contarReglas("/ip/firewall/nat/print");
        var reglasMorosos = reglasFilter == null && reglasNat == null ? null : (reglasFilter || 0) + (reglasNat || 0);
        if (totalListas === 0) morosos = [];
        else morosos = await paso("morosos", "/ip/firewall/address-list/print", [`?list=${MOROSOS_ADDRESS_LIST}`, "=.proplist=comment"]);
        const r0 = recurso[0] || {};
        writeJson(res, 200, {
          ok: true, nodo, ms, router: buildRouterInfo(router),
          identidad: identity[0]?.name || null,
          modelo: r0["board-name"] || null, version: r0.version || null, uptime: r0.uptime || null,
          cpu: r0["cpu-load"] != null ? Number(r0["cpu-load"]) : null,
          memoria_libre: r0["free-memory"] != null ? Number(r0["free-memory"]) : null, memoria_total: r0["total-memory"] != null ? Number(r0["total-memory"]) : null,
          pppoe_conectados: activos ? activos.length : null,
          secrets: secrets ? secrets.length : null,
          secrets_deshabilitados: secrets ? secrets.filter((s) => ["true", "yes"].includes(String(s.disabled || "").toLowerCase())).length : null,
          morosos: morosos ? morosos.length : null,
          morosos_mikrowisp: morosos ? morosos.filter((m) => /^corte_servicio_/i.test(String(m.comment || ""))).length : null,
          reglas_morosos: reglasMorosos,
          fallos,
        });
      } catch (error) {
        writeJson(res, 200, { ok: false, nodo, ms: Date.now() - t0, error: formatErrorDetail(connection?.getSocketError?.() || error) });
      } finally {
        if (connection?.api) await closeRouterApiSafe(connection.api);
      }
      return;
    }

    // Inventario de usuarios/red de un nodo (17-nov-2026, panel de Cobranza "Usuarios y red"). SOLO LECTURA.
    if (req.method === "POST" && req.url === "/api/diagnostico-servicio/inventario-nodo") {
      const body = await readJsonBody(req);
      const nodo = String(body?.nodo || "").trim();
      if (!nodo) { writeJson(res, 400, { ok: false, error: "Falta nodo." }); return; }
      let connection = null;
      try {
        connection = await connectRouterByNodo(nodo, "");
        const { api, router } = connection;
        const leer = async (ruta, args = []) => {
          try { const r = await withTimeout(api.write(ruta, args), 20000, ruta); return Array.isArray(r) ? r : []; }
          catch (error) {
            const reply = String(error?.reply || error?.error?.reply || "").toLowerCase(), detail = formatErrorDetail(error).toLowerCase();
            if (reply.includes("!empty") || detail.includes("!empty")) return [];
            throw error;
          }
        };
        const secrets = await leer("/ppp/secret/print", ["=.proplist=name,remote-address,disabled,profile,comment"]);
        const direcciones = await leer("/ip/address/print", ["=.proplist=address,interface,disabled"]);
        const perfiles = await leer("/ppp/profile/print", ["=.proplist=name,local-address,remote-address"]);
        const nat = await leer("/ip/firewall/nat/print", ["=.proplist=chain,action,src-address,src-address-list,out-interface,disabled"]);
        const si = (v) => ["true", "yes"].includes(String(v || "").toLowerCase());
        writeJson(res, 200, {
          ok: true, nodo, router: { id: router.id, nombre: router.nombre },
          clave_nodo: NODO_PASSWORD_RULES[normalizeNodo(nodo)] ? true : false,
          secrets: secrets.map((s) => ({ usuario: pickFirst(s.name), ip: resolveSecretRemoteAddress(s, null) || null, deshabilitado: si(s.disabled), perfil: pickFirst(s.profile) || null, comentario: pickFirst(s.comment) || null })),
          direcciones: direcciones.filter((d) => !si(d.disabled)).map((d) => ({ direccion: pickFirst(d.address), interfaz: pickFirst(d.interface) })),
          perfiles: perfiles.map((p) => ({ nombre: pickFirst(p.name), local: pickFirst(p["local-address"]) || null, remoto: pickFirst(p["remote-address"]) || null })),
          nat: nat.filter((n) => pickFirst(n.chain) === "srcnat" && !si(n.disabled)).map((n) => ({ accion: pickFirst(n.action), origen: pickFirst(n["src-address"]) || null, lista: pickFirst(n["src-address-list"]) || null, salida: pickFirst(n["out-interface"]) || null })),
        });
      } catch (error) {
        writeJson(res, 200, { ok: false, nodo, error: formatErrorDetail(connection?.getSocketError?.() || error) });
      } finally {
        if (connection?.api) await closeRouterApiSafe(connection.api);
      }
      return;
    }

    // Crear una lista EXACTA de secrets {usuario, ip} (la arma Cobranza: siguiente numero + IPs libres).
    // dryRun (por defecto) solo valida contra el router. La clave sale de la regla del nodo; el perfil lo indica Cobranza.
    if (req.method === "POST" && req.url === "/api/diagnostico-servicio/crear-secrets-lista") {
      const body = await readJsonBody(req);
      const nodo = String(body?.nodo || "").trim();
      const profile = String(body?.profile || "").trim();
      const dryRun = body?.dryRun !== false;
      const lista = Array.isArray(body?.lote) ? body.lote : [];
      try {
        if (!nodo || !profile || !lista.length) throw new Error("Faltan nodo, profile o lote.");
        if (lista.length > 100) throw new Error("Máximo 100 usuarios por vez.");
        const pass = NODO_PASSWORD_RULES[normalizeNodo(nodo)] || "";
        if (!pass) throw new Error(`No hay clave por defecto configurada para ${nodo}.`);
        const lote = lista.map((x) => {
          const usuario = String(x?.usuario || "").trim(), ip = String(x?.ip || "").trim();
          if (!/^[A-Za-z0-9_.@-]{2,64}$/.test(usuario)) throw new Error(`Usuario no válido: ${usuario}`);
          if (ipv4ANumero(ip) == null) throw new Error(`IP no válida: ${ip}`);
          return { usuario, ip, password: pass, profile, localAddress: "" };
        });
        const router = await resolveRouterByNodo(nodo, "");
        if (dryRun) {
          let connection = null;
          try {
            connection = await connectToRouter(router);
            const rows = await withTimeout(connection.api.write("/ppp/secret/print", ["=.proplist=name,remote-address"]), 20000, "Listar secrets");
            const nombres = new Set((rows || []).map((s) => pickFirst(s?.name).toLowerCase()));
            const ips = new Set((rows || []).map((s) => resolveSecretRemoteAddress(s, null)).filter(Boolean));
            writeJson(res, 200, { ok: true, dryRun: true, lote: lote.map(({ password, ...x }) => ({ ...x, conflicto: nombres.has(x.usuario.toLowerCase()) ? "usuario ya existe" : ips.has(x.ip) ? "IP ya usada" : null })) });
          } finally { if (connection?.api) await closeRouterApiSafe(connection.api); }
          return;
        }
        const { resultados } = await crearSecretsLote({ routerKey: router.id, lote });
        writeJson(res, 200, { ok: true, dryRun: false, creados: resultados.filter((r) => r.ok).length, omitidos: resultados.filter((r) => !r.ok).length, resultados: resultados.map(({ password, ...x }) => x) });
      } catch (error) {
        writeJson(res, 400, { ok: false, error: formatErrorDetail(error), resultadosParciales: (error?.resultadosParciales || []).map(({ password, ...x }) => x) });
      }
      return;
    }

    if (req.method === "POST" && req.url === "/api/diagnostico-servicio/sync-all") {
      const resultados = await syncAllRoutersIpCache();
      writeJson(res, 200, { ok: true, resultados });
      return;
    }

    // Disparo manual del mismo job que corre solo todas las noches (ver
    // scheduler al final del archivo) -- para forzar un refresh puntual sin
    // esperar a las 3 AM. Protegido con DIAGNOSTICO_INTERNAL_TOKEN porque
    // escribe en Supabase (estado_servicio de potencialmente ~1700 filas).
    if (req.method === "POST" && req.url === "/api/clientes/sincronizar-estados-mikrowisp") {
      try {
        const resumen = await sincronizarEstadosMikrowisp();
        writeJson(res, 200, { ok: true, resumen });
      } catch (e) {
        writeJson(res, 200, { ok: false, error: e.message || String(e) });
      }
      return;
    }

    // Disparo manual del job de prorrateos vencidos (ver scheduler al final
    // del archivo) -- para probarlo sin esperar a las 4 AM.
    if (req.method === "POST" && req.url === "/api/clientes/revisar-prorrateos-vencidos") {
      try {
        const resumen = await revisarProrrateosVencidos();
        writeJson(res, 200, { ok: true, resumen });
      } catch (e) {
        writeJson(res, 200, { ok: false, error: e.message || String(e) });
      }
      return;
    }

    // Creacion masiva y correlativa de PPP secrets dentro de un rango de IP
    // ya existente (el pool en si se crea a mano en Mikrotik). Por defecto
    // es solo vista previa (dryRun) -- hay que mandar dryRun:false explicito
    // para que efectivamente escriba en el Mikrotik.
    if (req.method === "POST" && req.url === "/api/diagnostico-servicio/crear-secrets-lote") {
      const body = await readJsonBody(req);
      const { routerKey, nodo, ipInicio, ipFin, numeroInicio, password, profile, localAddress } = body || {};
      const dryRun = body?.dryRun !== false;
      if (!routerKey || !nodo || !ipInicio || !ipFin || numeroInicio == null) {
        writeJson(res, 400, { ok: false, error: "Faltan datos: routerKey, nodo, ipInicio, ipFin, numeroInicio son obligatorios." });
        return;
      }
      try {
        const lote = buildLotePreview({ nodo, ipInicio, ipFin, numeroInicio, password, profile, localAddress });
        if (dryRun) {
          writeJson(res, 200, { ok: true, dryRun: true, total: lote.length, lote });
          return;
        }
        const { router, resultados } = await crearSecretsLote({ routerKey, lote });
        const creados = resultados.filter((r) => r.ok).length;
        const omitidos = resultados.filter((r) => !r.ok).length;
        writeJson(res, 200, { ok: true, dryRun: false, router, creados, omitidos, resultados });
      } catch (error) {
        writeJson(res, 400, { ok: false, error: formatErrorDetail(error), resultadosParciales: error?.resultadosParciales || [] });
      }
      return;
    }

    // GET /api/core/salida?ip=192.168.x.x&nodo=Nod_01 -- por que linea sale
    // a internet ese cliente segun el core (Balanceo / Misticom / Movistar).
    if (req.method === "GET" && String(req.url || "").split("?")[0] === "/api/core/salida") {
      const params = new URL(req.url, "http://localhost").searchParams;
      const ip = String(params.get("ip") || "").trim();
      const nodo = String(params.get("nodo") || "").trim();
      if (ipv4ANumero(ip) == null) { writeJson(res, 400, { ok: false, error: "IP no valida." }); return; }
      if (nodo && !CORE_NODOS.has(nodo)) { writeJson(res, 200, { ok: false, noAplica: true, error: `${nodo} no sale por este core.` }); return; }
      try {
        writeJson(res, 200, { ok: true, salida: await consultarSalidaCore(ip) });
      } catch (e) {
        writeJson(res, 200, { ok: false, error: formatErrorDetail(e) });
      }
      return;
    }

    // POST /api/core/salida { ip, nodo, linea: balanceo|misticom|movistar,
    // duracion: 24h|7d|permanente, usuario, cliente } -- cambia la linea.
    if (req.method === "POST" && req.url === "/api/core/salida") {
      const body = await readJsonBody(req);
      const ip = String(body?.ip || "").trim();
      const nodo = String(body?.nodo || "").trim();
      if (ipv4ANumero(ip) == null) { writeJson(res, 400, { ok: false, error: "IP no valida." }); return; }
      if (nodo && !CORE_NODOS.has(nodo)) { writeJson(res, 400, { ok: false, error: `${nodo} no sale por este core.` }); return; }
      try {
        const r = await cambiarSalidaCore({
          ip,
          linea: String(body?.linea || "").trim(),
          duracion: String(body?.duracion || "permanente").trim(),
          usuario: String(body?.usuario || "").trim(),
          cliente: String(body?.cliente || "").trim(),
        });
        writeJson(res, 200, r);
      } catch (e) {
        writeJson(res, 200, { ok: false, error: formatErrorDetail(e) });
      }
      return;
    }

    if (req.method === "POST" && req.url === "/api/diagnostico-servicio/suspender") {
      const body = await readJsonBody(req);
      const nodo = String(body?.nodo || "").trim();
      const userPppoe = String(body?.userPppoe || "").trim();

      if (!nodo) {
        writeJson(res, 400, { ok: false, error: "No se encontro nodo para este abonado." });
        return;
      }
      if (!userPppoe) {
        writeJson(res, 400, { ok: false, error: "No se encontro user PPPoE para este abonado." });
        return;
      }

      const result = await suspenderRouter({ nodo, userPppoe, comentario: String(body?.comentario || "").trim() });
      writeJson(res, 200, { ok: true, action: "suspender", nodo, userPppoe, result });
      return;
    }

    if (req.method === "POST" && req.url === "/api/diagnostico-servicio/habilitar-secret") {
      const body = await readJsonBody(req);
      const nodo = String(body?.nodo || "").trim();
      const userPppoe = String(body?.userPppoe || "").trim();
      if (!nodo || !userPppoe) {
        writeJson(res, 400, { ok: false, error: "Falta nodo o user PPPoE." });
        return;
      }
      try {
        const result = await habilitarSecretRouter({ nodo, userPppoe, routerKey: String(body?.routerKey || "").trim() });
        writeJson(res, 200, { ok: true, action: "habilitar-secret", nodo, userPppoe, result });
      } catch (e) {
        writeJson(res, 502, { ok: false, error: e?.message || String(e) });
      }
      return;
    }

    if (req.method === "POST" && req.url === "/api/diagnostico-servicio/cambiar-perfil") {
      const body = await readJsonBody(req);
      const nodo = String(body?.nodo || "").trim();
      const userPppoe = String(body?.userPppoe || "").trim();
      const profile = String(body?.profile || "").trim();
      if (!nodo || !userPppoe || !profile) {
        writeJson(res, 400, { ok: false, error: "Falta nodo, user PPPoE o perfil." });
        return;
      }
      try {
        const result = await cambiarPerfilRouter({ nodo, userPppoe, profile, reconectar: body?.reconectar !== false });
        writeJson(res, 200, { ok: true, action: "cambiar-perfil", nodo, userPppoe, result });
      } catch (e) {
        writeJson(res, 502, { ok: false, error: e?.message || String(e) });
      }
      return;
    }

    if (req.method === "POST" && req.url === "/api/diagnostico-servicio/pausa") {
      const body = await readJsonBody(req);
      const nodo = String(body?.nodo || "").trim();
      const userPppoe = String(body?.userPppoe || "").trim();
      const accion = String(body?.accion || "").trim();
      if (!nodo || !userPppoe || !["pausar", "reanudar", "estado"].includes(accion)) {
        writeJson(res, 400, { ok: false, error: "nodo, userPppoe y accion (pausar/reanudar/estado) son requeridos." });
        return;
      }
      try {
        const result = await pausaRouter({ nodo, userPppoe, accion, segundos: body?.segundos });
        writeJson(res, 200, { ok: true, accion, nodo, userPppoe, result });
      } catch (e) {
        writeJson(res, 200, { ok: false, error: e.message || String(e) });
      }
      return;
    }

    if (req.method === "POST" && req.url === "/api/diagnostico-servicio/activar") {
      const body = await readJsonBody(req);
      const nodo = String(body?.nodo || "").trim();
      const userPppoe = String(body?.userPppoe || "").trim();
      const ip = String(body?.ip || "").trim();
      const mikrowispId = String(body?.mikrowispId || "").trim();

      if (!nodo) {
        writeJson(res, 400, { ok: false, error: "No se encontro nodo para este abonado." });
        return;
      }
      if (!userPppoe) {
        writeJson(res, 400, { ok: false, error: "No se encontro user PPPoE para este abonado." });
        return;
      }

      const result = await activarRouter({ nodo, userPppoe, ip, mikrowispId });
      writeJson(res, 200, { ok: true, action: "activar", nodo, userPppoe, result });
      return;
    }

    // POST /api/diagnostico-servicio/morosos-reconciliar -- fuerza una
    // pasada manual del barrido automatico (el mismo que corre solo cada
    // RECONCILIAR_MOROSOS_MINUTOS), util para probar sin esperar el timer.
    if (req.method === "POST" && req.url === "/api/diagnostico-servicio/morosos-reconciliar") {
      // Siempre en modo INFORME desde este endpoint: devuelve a quien sacaria
      // (Mikrowisp en vivo = ACTIVO y la IP coincide) sin tocar el router.
      // Sacar de verdad queda solo para el barrido automatico con
      // RECONCILIAR_MOROSOS_APLICAR=1 -- un POST suelto nunca descorta a nadie.
      if (reconciliarMorososEnCurso) {
        writeJson(res, 200, { ok: false, error: "Ya hay una pasada de reconciliacion en curso, intenta en unos minutos." });
        return;
      }
      reconciliarMorososEnCurso = true;
      let resumen;
      try {
        resumen = await reconciliarMorosos({ aplicar: false });
      } finally {
        reconciliarMorososEnCurso = false;
      }
      writeJson(res, 200, { ok: true, resumen });
      return;
    }

    // GET /api/diagnostico-servicio/morosos-estado -- consulta EN VIVO (sin
    // modificar nada) si la IP/usuario de un cliente puntual sigue en la
    // lista "morosos" del Mikrotik. Pensado para el sidebar: cuando un
    // cliente reclama que no tiene servicio, permite descartar/confirmar
    // en segundos si el motivo es que quedo bloqueado ahi por un pago que
    // Mikrowisp no termino de sincronizar.
    if (req.method === "GET" && String(req.url || "").split("?")[0] === "/api/diagnostico-servicio/morosos-estado") {
      const q = new URL(req.url, "http://localhost").searchParams;
      const nodo = String(q.get("nodo") || "").trim();
      const userPppoe = String(q.get("userPppoe") || "").trim();
      const ip = String(q.get("ip") || "").trim();
      const mikrowispId = String(q.get("mikrowispId") || "").trim();
      if (!nodo || !userPppoe) {
        writeJson(res, 400, { ok: false, error: "nodo y userPppoe son requeridos." });
        return;
      }
      let connection = null;
      try {
        connection = await connectRouterByNodo(nodo, userPppoe);
        const { api, router } = connection;
        // corte por perfil (Nod_07): cortado = el secret esta en el perfil de corte
        const perfilCorte = perfilCorteDe(router);
        if (perfilCorte) {
          const secret = await loadSecretOnly({ api, router, userPppoe });
          if (!secret) throw new Error(`No existe PPP Secret para ${userPppoe} en ${router.nombre}.`);
          const cortado = String(pickFirst(secret.profile) || "") === perfilCorte;
          writeJson(res, 200, { ok: true, ip: null, enMorosos: cortado, router: buildRouterInfo(router), origen: "perfil",
            entradas: cortado ? [{ ip: null, comment: `perfil ${perfilCorte} (antes ${perfilAntesDe(secret.comment) || "?"})`, creado: null }] : [] });
          return;
        }
        // 17-nov-2026: sin IP en la consulta, se toma la del secret (igual que /activar). Antes solo
        // buscaba por comentario con el usuario PPPoE, y un corte "Corte_Servicio_<id>" (Mikrowisp /
        // Cobranza) no lo trae -> decia "no esta en morosos" aunque si estaba.
        let ipBuscar = ip;
        if (!ipBuscar) {
          const secret = await loadSecretOnly({ api, router, userPppoe }).catch(() => null);
          ipBuscar = secret ? resolveSecretRemoteAddress(secret, null) : "";
        }
        // lista vacia: el router contesta "!empty" y la libreria puede colgarse -> contar primero
        let total = null;
        try {
          const c = await withTimeout(api.write("/ip/firewall/address-list/print", ["=count-only=", `?list=${MOROSOS_ADDRESS_LIST}`]), 8000, "conteo morosos");
          const ret = Array.isArray(c) ? (c[0]?.ret ?? c.ret) : c?.ret;
          if (ret != null) total = Number(ret);
        } catch { /* sin conteo: se busca igual */ }
        const entries = total === 0 ? [] : await findMorosoEntries({ api, userPppoe, ip: ipBuscar, mikrowispId });
        writeJson(res, 200, {
          ok: true,
          ip: ipBuscar || null,
          enMorosos: entries.length > 0,
          router: buildRouterInfo(router),
          // creado: "creation-time" del Mikrotik (ej. "2026-11-05 18:02:05"),
          // para poder ver que cortes se pusieron hoy sin entrar a WinBox.
          entradas: entries.map((e) => ({ ip: pickFirst(e?.address), comment: pickFirst(e?.comment) || "", creado: pickFirst(e?.["creation-time"]) || null })),
        });
      } catch (e) {
        writeJson(res, 200, { ok: false, error: e.message || String(e) });
      } finally {
        if (connection?.api) await closeRouterApiSafe(connection.api);
      }
      return;
    }

    // Proxy de acciones reales sobre ONUs Huawei (reiniciar/eliminar/cambiar
    // velocidad/autorizar/wan-pppoe/acceso-remoto/autofind) -- el frontend
    // le pega ACA, no directo a huawei-olt-signal, para que el token de
    // accion nunca viaje al navegador.
    const HUAWEI_ONU_RUTAS = {
      reiniciar: "/onu-reiniciar",
      eliminar: "/onu-eliminar",
      velocidad: "/onu-velocidad",
      autorizar: "/onu-autorizar",
      mover: "/onu-mover",
      wan: "/onu-wan",
      "acceso-remoto": "/onu-acceso-remoto",
      editar: "/onu-editar",
      "vlan-nativa": "/onu-vlan-nativa",
      "averia-config": "/averia-config",
      tr069: "/onu-tr069",
      "tr069-estado": "/onu-tr069-estado",
    };
    if (req.method === "POST" && String(req.url || "").startsWith("/api/huawei-onu/") && HUAWEI_ONU_RUTAS[req.url.split("/").pop()]) {
      if (!HUAWEI_ACCION_TOKEN) return writeJson(res, 500, { ok: false, error: "HUAWEI_ACCION_TOKEN no configurado en el servidor." });
      const rutaDestino = HUAWEI_ONU_RUTAS[req.url.split("/").pop()];
      try {
        const body = await readJsonBody(req);
        const upstream = await fetch(`${HUAWEI_OLT_SNMP_API}${rutaDestino}`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-debug-token": HUAWEI_ACCION_TOKEN },
          body: JSON.stringify(body || {}),
        });
        const data = await upstream.json().catch(() => ({ ok: false, error: "Respuesta invalida del servicio Huawei." }));
        return writeJson(res, upstream.status, data);
      } catch (e) {
        return writeJson(res, 200, { ok: false, error: e.message || String(e) });
      }
    }

    // Mismo proxy que arriba, pero para VSOL (olt-signal) -- por ahora solo
    // "averia-config", el resto de acciones (reiniciar/eliminar/etc) todavia
    // no existen del lado de VSOL.
    const VSOL_ONU_RUTAS = {
      "averia-config": "/averia-config",
    };
    if (req.method === "POST" && String(req.url || "").startsWith("/api/vsol-onu/") && VSOL_ONU_RUTAS[req.url.split("/").pop()]) {
      if (!VSOL_ACCION_TOKEN) return writeJson(res, 500, { ok: false, error: "VSOL_ACCION_TOKEN no configurado en el servidor." });
      const rutaDestino = VSOL_ONU_RUTAS[req.url.split("/").pop()];
      try {
        const body = await readJsonBody(req);
        const upstream = await fetch(`${OLT_SSH_API}${rutaDestino}`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-debug-token": VSOL_ACCION_TOKEN },
          body: JSON.stringify(body || {}),
        });
        const data = await upstream.json().catch(() => ({ ok: false, error: "Respuesta invalida del servicio VSOL." }));
        return writeJson(res, upstream.status, data);
      } catch (e) {
        return writeJson(res, 200, { ok: false, error: e.message || String(e) });
      }
    }

    // GET /api/huawei-onu/autofind[?refresh=1] -- lista ONUs detectadas sin
    // autorizar. OJO: comparar req.url exacto rompe con el query string del
    // refresh -- hay que matchear solo el pathname.
    if (req.method === "GET" && String(req.url || "").split("?")[0] === "/api/huawei-onu/autofind") {
      if (!HUAWEI_ACCION_TOKEN) return writeJson(res, 500, { ok: false, error: "HUAWEI_ACCION_TOKEN no configurado en el servidor." });
      const qs = String(req.url || "").split("?")[1] || "";
      try {
        const upstream = await fetch(`${HUAWEI_OLT_SNMP_API}/onu-autofind${qs ? "?" + qs : ""}`, { headers: { "x-debug-token": HUAWEI_ACCION_TOKEN } });
        const data = await upstream.json().catch(() => ({ ok: false, error: "Respuesta invalida del servicio Huawei." }));
        return writeJson(res, upstream.status, data);
      } catch (e) {
        return writeJson(res, 200, { ok: false, error: e.message || String(e) });
      }
    }

    writeJson(res, 404, { ok: false, error: "Ruta no encontrada." });
  } catch (error) {
    console.error("Diagnostico servicio error:", error);
    writeJson(res, 500, {
      ok: false,
      error: formatErrorDetail(error) || "Error interno consultando diagnostico de servicio.",
    });
  }
});

process.on("uncaughtException", (error) => {
  console.error("Diagnostico servicio uncaughtException:", error);
});

process.on("unhandledRejection", (reason) => {
  console.error("Diagnostico servicio unhandledRejection:", reason);
});

server.listen(SERVER_PORT, SERVER_HOST, () => {
  console.log(`Diagnostico servicio API escuchando en http://${SERVER_HOST}:${SERVER_PORT}`);
});

// Sync automatico de la cache de IPs: una vez poco despues de arrancar (para
// no competir con el arranque del proceso) y luego cada 30 minutos.
const IP_CACHE_SYNC_INTERVAL_MS = Number(process.env.MIKROTIK_IP_CACHE_SYNC_MINUTES || 30) * 60 * 1000;
setTimeout(() => {
  syncAllRoutersIpCache()
    .then((r) => console.log("Sync inicial de cache de IPs:", JSON.stringify(r.map((x) => ({ router: x.router?.id, ok: x.ok, total: x.total })))))
    .catch((e) => console.error("Sync inicial de cache de IPs fallo:", e));
  setInterval(() => {
    syncAllRoutersIpCache()
      .then((r) => console.log("Sync periodico de cache de IPs:", JSON.stringify(r.map((x) => ({ router: x.router?.id, ok: x.ok, total: x.total })))))
      .catch((e) => console.error("Sync periodico de cache de IPs fallo:", e));
  }, IP_CACHE_SYNC_INTERVAL_MS);
}, 15000);

// Sync diaria de estado_servicio (ACTIVO/SUSPENDIDO) contra Mikrowisp, a las
// 3:00 AM hora de Lima (UTC-5, Peru no usa horario de verano, asi que el
// offset es fijo todo el año) -- horario de bajo trafico, pedido explicito
// del usuario. No depende de la zona horaria del contenedor: se calcula
// comparando contra la hora UTC directamente.
const ESTADO_SYNC_HORA_LIMA = Number(process.env.ESTADO_SYNC_HORA_LIMA || 3); // 0-23
function msHastaProximaHoraLima(horaObjetivo) {
  const ahoraUtc = new Date();
  const horaLimaActual = (ahoraUtc.getUTCHours() + 24 - 5) % 24; // UTC-5
  let proxima = new Date(ahoraUtc);
  proxima.setUTCMinutes(0, 0, 0);
  let horasAAgregar = (horaObjetivo - horaLimaActual + 24) % 24;
  if (horasAAgregar === 0 && ahoraUtc.getUTCMinutes() > 0) horasAAgregar = 24; // ya paso la hora en punto de hoy
  proxima.setUTCHours(ahoraUtc.getUTCHours() + horasAAgregar);
  return proxima.getTime() - ahoraUtc.getTime();
}
const DIA_EN_MS = 24 * 60 * 60 * 1000;
setTimeout(function ejecutarYProgramarSyncEstados() {
  sincronizarEstadosMikrowisp()
    .then((r) => console.log("Sync diaria de estados Mikrowisp:", JSON.stringify(r)))
    .catch((e) => console.error("Sync diaria de estados Mikrowisp fallo:", e.message || e));
  setTimeout(ejecutarYProgramarSyncEstados, DIA_EN_MS);
}, msHastaProximaHoraLima(ESTADO_SYNC_HORA_LIMA));

// Revision diaria de prorrateos vencidos (aviso dia 9, corte dia 10) -- a
// una hora distinta de la sync de estados de arriba, para no competir por
// la misma ventana de bajo trafico.
const PRORRATEO_SYNC_HORA_LIMA = Number(process.env.PRORRATEO_SYNC_HORA_LIMA || 4); // 0-23
setTimeout(function ejecutarYProgramarRevisionProrrateos() {
  revisarProrrateosVencidos()
    .then((r) => console.log("Revision diaria de prorrateos vencidos:", JSON.stringify(r)))
    .catch((e) => console.error("Revision diaria de prorrateos vencidos fallo:", e.message || e));
  setTimeout(ejecutarYProgramarRevisionProrrateos, DIA_EN_MS);
}, msHastaProximaHoraLima(PRORRATEO_SYNC_HORA_LIMA));

// Revision diaria de la promo 1000 Mbps (piloto DIM) -- hora propia, media
// hora despues de la de prorrateo, para no competir por la misma ventana.
const PROMO1000_SYNC_HORA_LIMA = Number(process.env.PROMO1000_SYNC_HORA_LIMA || 4);
setTimeout(function ejecutarYProgramarRevisionPromo1000() {
  procesarPromos1000()
    .then((r) => console.log("Revision diaria de promo 1000 Mbps:", JSON.stringify(r)))
    .catch((e) => console.error("Revision diaria de promo 1000 Mbps fallo:", e.message || e));
  setTimeout(ejecutarYProgramarRevisionPromo1000, DIA_EN_MS);
}, msHastaProximaHoraLima(PROMO1000_SYNC_HORA_LIMA));

// ─── Monitor de instancias de Evolution API (WhatsApp) ───────────────────
// Pedido explicito del usuario (2026-10-25): un cliente le mando 2 fotos +
// una pregunta por WhatsApp a la instancia "Persoal" (inbox "Privado-01")
// y NUNCA llegaron -- ni siquiera a la base propia de Evolution API (se
// confirmo consultando /chat/findMessages directo, el mensaje no existe
// ahi). La sesion de WhatsApp se habia desconectado/perdido sync sin que
// nadie se diera cuenta hasta dias despues. Este chequeo periodico avisa
// al grupo de WhatsApp del equipo apenas detecta que CUALQUIER instancia
// se cae (no solo "Persoal"), para que alguien reconecte el celular
// rapido en vez de perder mensajes en silencio.
const EVOLUTION_API_BASE = String(process.env.EVOLUTION_API_BASE || "https://api.americanet.space").trim().replace(/\/+$/, "");
const EVOLUTION_API_KEY = String(process.env.EVOLUTION_API_KEY || "").trim();
const MONITOR_INSTANCIAS_EVOLUTION_MS = Number(process.env.MONITOR_INSTANCIAS_EVOLUTION_MINUTOS || 5) * 60000;
const estadoPrevioInstanciasEvolution = new Map(); // nombre de instancia -> "open" | "down"

async function avisarGrupoWA(texto) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/bot_config?id=eq.1&select=notif_grupo_principal`, {
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
  });
  const rows = await res.json().catch(() => []);
  const numero = rows?.[0]?.notif_grupo_principal;
  if (!numero) throw new Error("bot_config.notif_grupo_principal no configurado");
  const waRes = await fetchConTimeout(WA_GRUPO_API, {
    method: "POST",
    headers: { apikey: WA_GRUPO_APIKEY, "Content-Type": "application/json" },
    body: JSON.stringify({ number: numero, text: texto }),
  });
  return await readProxyJsonResponse(waRes, "Aviso grupo WA (monitor instancias)");
}

async function monitorearInstanciasEvolution() {
  if (!EVOLUTION_API_KEY) return; // sin API key configurada, no se puede consultar -- se omite en silencio
  const res = await fetchConTimeout(`${EVOLUTION_API_BASE}/instance/fetchInstances`, {
    headers: { apikey: EVOLUTION_API_KEY },
  });
  const instancias = await readProxyJsonResponse(res, "Evolution fetchInstances (monitor)");
  if (!Array.isArray(instancias)) return;
  for (const inst of instancias) {
    const nombre = inst?.name;
    if (!nombre) continue;
    const inbox = inst?.Chatwoot?.nameInbox || "";
    const estaAbierta = inst?.connectionStatus === "open";
    const estadoAnterior = estadoPrevioInstanciasEvolution.get(nombre);
    estadoPrevioInstanciasEvolution.set(nombre, estaAbierta ? "open" : "down");
    // Primera vez que se ve esta instancia (recien arranco el proceso) --
    // no alertar sobre el estado inicial, solo sobre CAMBIOS de estado a
    // partir de ahora, para no spamear "caida" en cada reinicio del
    // servicio si una instancia ya estaba caida de antes.
    if (estadoAnterior === undefined) continue;
    if (estadoAnterior === "open" && !estaAbierta) {
      await avisarGrupoWA(
        `⚠️ *WhatsApp desconectado*\n\nLa instancia "${nombre}"${inbox ? ` (bandeja "${inbox}")` : ""} se desconectó -- revisar el celular/sesión lo antes posible, los mensajes que lleguen mientras tanto se pueden perder.`
      ).catch((e) => console.error("[monitor-evolution] no se pudo avisar caida:", e.message));
    } else if (estadoAnterior === "down" && estaAbierta) {
      await avisarGrupoWA(`✅ La instancia "${nombre}"${inbox ? ` (bandeja "${inbox}")` : ""} volvió a conectarse.`).catch((e) =>
        console.error("[monitor-evolution] no se pudo avisar reconexion:", e.message)
      );
    }
  }
}
setInterval(() => {
  monitorearInstanciasEvolution().catch((e) => console.error("[monitor-evolution] fallo el chequeo:", e.message));
}, MONITOR_INSTANCIAS_EVOLUTION_MS);

// ── Traspaso automatico de ordenes de nodos DIM al sistema DIM ──────────────
// Pedido del usuario (2026-11-10): toda orden creada en Americanet para un
// nodo de DIM (nodos_config.es_dim: Nod_04/05/06/07) pasa sola al sistema de
// DIM y sale de Americanet. Antes las gestoras la creaban en Americanet, la
// volvian a crear a mano en DIM y cancelaban la de Americanet (visto en datos
// reales 02..09-nov).
// - Barrido cada minuto (no trigger de BD): cubre panel web, sidebar, app
//   movil y bot sin tocar ninguno, y no necesita SQL.
// - Espera TRANSFER_DIM_ESPERA_MIN (2) desde la creacion: la automatizacion
//   Mikrowisp del panel (Nod_04/05/06) completa mikrowisp_* en la orden
//   recien despues de insertarla; si se moviera antes, esos datos se perderian.
// - Solo ordenes Pendiente/En Proceso creadas desde TRANSFER_DIM_DESDE (las
//   historicas no se tocan).
// - En DIM se crea con codigo ORD propio de DIM (rpc generar_codigo_orden).
// - En Americanet NO se borra: queda Cancelada con motivo "Pasada al sistema
//   DIM como ORD-xxxx" (no se pierden fotos/historial y es reversible).
// - Idempotente: si en DIM ya hay una orden del mismo DNI y tipo desde la
//   creacion (ej. alguien la creo a mano, o un corte entre insertar y
//   cancelar), no se duplica -- solo se cancela la de Americanet.
// Solo corre donde TRANSFER_DIM_ACTIVO=1 (este archivo tambien corre como
// diagno de DIM, ahi NO debe activarse).
const TRANSFER_DIM_ACTIVO = String(process.env.TRANSFER_DIM_ACTIVO || "").trim() === "1";
const DIM_SUPABASE_URL = String(process.env.DIM_SUPABASE_URL || "").trim().replace(/\/+$/, "");
const DIM_SUPABASE_KEY = String(process.env.DIM_SUPABASE_KEY || "").trim();
const TRANSFER_DIM_DESDE = String(process.env.TRANSFER_DIM_DESDE || new Date().toISOString()).trim();
const TRANSFER_DIM_ESPERA_MIN = Number(process.env.TRANSFER_DIM_ESPERA_MIN || 2);
const TRANSFER_DIM_CAMPOS_EXCLUIDOS = new Set(["id", "codigo"]);
const NODO_POR_ROUTER_TRANSFER = { "5": "Nod_04", "6": "Nod_04", "11": "Nod_05" };
let transferDimCorriendo = false;
let transferDimNodosCache = { at: 0, set: null };

const sbRest = async (base, key, path, { method = "GET", body, prefer } = {}) => {
  const res = await fetch(`${base}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json",
      ...(prefer ? { Prefer: prefer } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  if (!res.ok) {
    const err = new Error(`${method} ${path.split("?")[0]} -> HTTP ${res.status}: ${typeof json === "string" ? json : JSON.stringify(json)}`);
    err.code = json?.code;
    throw err;
  }
  return json;
};

const nodosDimTransfer = async () => {
  if (transferDimNodosCache.set && Date.now() - transferDimNodosCache.at < 10 * 60000) return transferDimNodosCache.set;
  const rows = await sbRest(SUPABASE_URL, SUPABASE_ANON_KEY, "nodos_config?select=nodo,es_dim");
  const set = new Set((rows || []).filter((r) => r.es_dim).map((r) => String(r.nodo).toLowerCase()));
  if (set.size) transferDimNodosCache = { at: Date.now(), set };
  return transferDimNodosCache.set || new Set(["nod_04", "nod_05", "nod_06", "nod_07"]);
};

const etiquetaNodoTransfer = (nodo) => {
  const raw = String(nodo || "").trim();
  return (NODO_POR_ROUTER_TRANSFER[raw] || raw).toLowerCase();
};

// Ordenes de Americanet ya creadas en DIM por este proceso (id AM -> codigo
// DIM). Si la cancelacion en Americanet falla (red, etc.), el siguiente
// barrido NO vuelve a crearla en DIM: solo reintenta cancelar.
const transferDimHechas = new Map();

// Aviso al cliente de su orden con el numero de DIM. El panel web y el
// sidebar ya NO le mandan el aviso al crear una orden de nodo DIM (tendria
// el numero de Americanet, que no existe en DIM): se lo manda el traspaso,
// con el mismo texto del sidebar y el numero de DIM. Va por la conversacion
// de Chatwoot del cliente (como el sidebar); si no tiene conversacion, por
// WhatsApp directo con la instancia de whatsapp_config "DIM". Se apaga con
// TRANSFER_DIM_AVISO_CLIENTE=0.
const TRANSFER_DIM_AVISO_CLIENTE = String(process.env.TRANSFER_DIM_AVISO_CLIENTE ?? "1").trim() !== "0";
const avisarClienteCodigoDim = async (orden, codigoDim) => {
  let phone = String(orden.celular || "").split(",")[0].replace(/[^\d]/g, "");
  if (!phone) return;
  if (/^9\d{8}$/.test(phone)) phone = "51" + phone;
  const primerNombre = String(orden.nombre || "").split(",")[0].trim().split(" ")[0];
  const nombreFmt = primerNombre ? primerNombre.charAt(0).toUpperCase() + primerNombre.slice(1).toLowerCase() : "cliente";
  const m = String(orden.fecha_actuacion || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  const fecha = m ? `${m[3]}/${m[2]}/${m[1]}` : "";
  const texto = /instal/i.test(orden.tipo_actuacion || "")
    ? `📋 *NUEVA ORDEN DE SERVICIO*

Hola ${nombreFmt}, se ha generado una orden para la instalación de tu servicio.

*Código:* ${codigoDim}
*Tipo:* ${orden.tipo_actuacion}
*Técnico:* ${orden.tecnico || "-"}
*Fecha:* ${fecha}

Gracias por confiar en nosotros. 💙`
    : `🔧 *ORDEN DE INCIDENCIA*

Hola ${nombreFmt}, hemos registrado una orden de atención para tu servicio.

*Código:* ${codigoDim}
*Tipo:* ${orden.tipo_actuacion}
*Técnico:* ${orden.tecnico || "-"}
*Fecha:* ${fecha}

Nos comunicaremos contigo a la brevedad. 💙`;
  try {
    await handleChatwootMessage({ phone, message: texto, account_id: "1" });
    console.log(`[traspaso-dim] ${orden.codigo}: cliente avisado (Chatwoot) con numero DIM ${codigoDim}`);
    return;
  } catch (e) {
    console.warn(`[traspaso-dim] ${orden.codigo}: sin conversacion Chatwoot (${e.message}), se intenta WhatsApp directo`);
  }
  const cfg = (await sbRest(SUPABASE_URL, SUPABASE_ANON_KEY, "whatsapp_config?select=*&empresa=eq.DIM&limit=1"))?.[0];
  if (!cfg?.base_url || !cfg.api_key || !cfg.instance_name) return;
  const res = await fetch(`${String(cfg.base_url).replace(/\/$/, "")}/message/sendText/${encodeURIComponent(cfg.instance_name)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: cfg.api_key },
    body: JSON.stringify({ number: phone, text: texto }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  console.log(`[traspaso-dim] ${orden.codigo}: cliente avisado (WhatsApp) con numero DIM ${codigoDim}`);
};

// Siguiente usuario PPPoE libre del nodo de la orden: mismo formato que el
// usuario original ("080@dim" -> "110@dim"), max+1 entre lo usado en DIM
// (usadosDim) y en Americanet (ordenes no liberadas + clientes del nodo).
const siguienteUsuarioLibreDim = async (orden, usadosDim) => {
  const m = String(orden.usuario_nodo || "").trim().match(/^(\d+)(.*)$/);
  if (!m) return null; // formato no numerico: no se adivina
  const sufijo = m[2].toLowerCase();
  const ancho = m[1].length;
  const nodoKey = etiquetaNodoTransfer(orden.nodo);
  const etiquetas = ["Nod_0" + nodoKey.slice(-1), ...Object.entries(NODO_POR_ROUTER_TRANSFER).filter(([, n]) => n.toLowerCase() === nodoKey).map(([r]) => r)];
  const enLista = `in.(${etiquetas.map(encodeURIComponent).join(",")})`;
  const [ordAm, cliAm] = await Promise.all([
    sbRestTodo(SUPABASE_URL, SUPABASE_ANON_KEY, `ordenes?select=usuario_nodo,usuario_nodo_liberado&nodo=${enLista}&usuario_nodo=not.is.null&order=id.asc`),
    sbRestTodo(SUPABASE_URL, SUPABASE_ANON_KEY, `clientes?select=usuario_nodo&nodo=${enLista}&usuario_nodo=not.is.null&order=id.asc`),
  ]);
  const usados = [
    ...usadosDim.filter((u) => etiquetaNodoTransfer(u.nodo) === nodoKey).map((u) => u.usuario),
    ...ordAm.filter((o) => o.usuario_nodo_liberado !== true).map((o) => o.usuario_nodo),
    ...cliAm.map((c) => c.usuario_nodo),
  ];
  let max = 0;
  for (const u of usados) {
    const mm = String(u || "").trim().toLowerCase().match(/^(\d+)(.*)$/);
    if (mm && mm[2] === sufijo) max = Math.max(max, Number(mm[1]));
  }
  if (!max) return null;
  return String(max + 1).padStart(ancho, "0") + m[2];
};
const transferDimAvisadas = new Set();

const transferirOrdenADim = async (orden) => {
  const dni = String(orden.dni || "").trim();
  // 1) Ya existe en DIM? (mismo DNI -- o mismo celular si no hay DNI -- y
  // tipo, creada desde 1h antes) -> no duplicar.
  let existente = transferDimHechas.has(orden.id) ? { codigo: transferDimHechas.get(orden.id) } : null;
  const celular = String(orden.celular || "").trim();
  if (!existente && (dni || celular)) {
    const desde = new Date(new Date(orden.fecha_creacion).getTime() - 3600000).toISOString();
    const filtro = dni ? `dni=eq.${encodeURIComponent(dni)}` : `celular=eq.${encodeURIComponent(celular)}`;
    const q = `ordenes?select=id,codigo&${filtro}&orden_tipo=eq.${encodeURIComponent(orden.orden_tipo || "")}&fecha_creacion=gte.${encodeURIComponent(desde)}&order=fecha_creacion.asc&limit=1`;
    existente = (await sbRest(DIM_SUPABASE_URL, DIM_SUPABASE_KEY, q))?.[0] || null;
  }
  let codigoDim = existente?.codigo || "";
  if (!existente) {
    // 2) Crear en DIM con codigo ORD de DIM.
    const payload = {};
    for (const [k, v] of Object.entries(orden)) if (!TRANSFER_DIM_CAMPOS_EXCLUIDOS.has(k)) payload[k] = v;
    payload.empresa = "DIM";
    // El horario ya se valido al crearla en Americanet: que el bloqueo de choque
    // de horario de DIM (trigger ordenes_validar_horario) no trabe el traspaso.
    if (payload.tecnico && payload.hora) payload.forzar_horario_motivo = `Traspaso desde Americanet (${orden.codigo})`;
    // Control de choque de usuario PPPoE: si en DIM ese usuario ya lo tiene
    // OTRO cliente (otro DNI), se le asigna solo el siguiente libre del nodo
    // (max+1 entre lo usado en DIM y en Americanet) y se deja anotado en la
    // descripcion. Si no se puede calcular, pasa igual con aviso para que la
    // gestora de DIM lo corrija antes de instalar.
    const usuarioOrden = String(orden.usuario_nodo || "").trim().toLowerCase();
    if (usuarioOrden) {
      try {
        const usadosDim = await usuariosUsadosEnDim();
        const usado = usadosDim.find((u) => u.usuario.toLowerCase() === usuarioOrden);
        const dniOrden = dni.replace(/\D/g, "");
        if (usado && usado.dni && dniOrden && usado.dni !== dniOrden) {
          const nuevo = await siguienteUsuarioLibreDim(orden, usadosDim).catch((e) => {
            console.error(`[traspaso-dim] ${orden.codigo}: no se pudo calcular usuario libre:`, e.message);
            return null;
          });
          if (nuevo) {
            payload.usuario_nodo = nuevo;
            payload.descripcion = `🔄 Usuario PPPoE cambiado de ${orden.usuario_nodo} a ${nuevo} al pasar a DIM (${orden.usuario_nodo} ya lo usaba otro cliente).\n\n${orden.descripcion || ""}`.trim();
            usadosDim.push({ usuario: nuevo, nodo: usado.nodo, dni: dniOrden }); // que el siguiente traspaso del mismo barrido no lo repita
            console.warn(`[traspaso-dim] ${orden.codigo}: usuario ${orden.usuario_nodo} repetido en DIM -> ${nuevo}`);
          } else {
            payload.descripcion = `⚠️ REVISAR USUARIO PPPoE: ${orden.usuario_nodo} ya lo usa otro cliente en DIM -- asignar otro antes de instalar.\n\n${orden.descripcion || ""}`.trim();
            console.warn(`[traspaso-dim] ${orden.codigo}: usuario ${orden.usuario_nodo} repetido en DIM (otro DNI)`);
          }
        }
      } catch (e) {
        console.error(`[traspaso-dim] ${orden.codigo}: no se pudo verificar usuario PPPoE en DIM:`, e.message);
      }
    }
    // Numero de orden: SIEMPRE la numeracion de DIM (pedido del usuario
    // 10-nov). Como el cliente ya recibio el numero de Americanet por
    // WhatsApp al crearse, despues se le avisa el numero nuevo (abajo).
    for (let intento = 0; intento < 3; intento++) {
      codigoDim = String(await sbRest(DIM_SUPABASE_URL, DIM_SUPABASE_KEY, "rpc/generar_codigo_orden", { method: "POST", body: {} }) || "");
      if (!codigoDim) throw new Error("DIM no devolvio codigo de orden");
      payload.codigo = codigoDim;
      try {
        await sbRest(DIM_SUPABASE_URL, DIM_SUPABASE_KEY, "ordenes", { method: "POST", body: [payload], prefer: "return=minimal" });
        transferDimHechas.set(orden.id, codigoDim);
        break;
      } catch (e) {
        if (e.code === "23505" && intento < 2) continue; // codigo repetido -> pedir otro
        throw e;
      }
    }
    if (TRANSFER_DIM_AVISO_CLIENTE) {
      await avisarClienteCodigoDim(orden, codigoDim).catch((e) =>
        console.error(`[traspaso-dim] ${orden.codigo}: no se pudo avisar al cliente el numero DIM:`, e.message)
      );
    }
  }
  // 2b) Cuenta IPTV MaxPlayer: si la orden la creo en Americanet ("Incluir
  // IPTV" al crear la orden), el registro quedo en iptv_clientes de
  // Americanet -- sin copiarlo, el panel de DIM no la ve (Cuentas MaxPlayer)
  // y al liquidar en DIM no se le asigna al cliente. Se copia por DNI (no se
  // borra de Americanet: la cuenta real sigue existiendo igual en MaxPlayer).
  if (dni && String(orden.descripcion || "").includes("Cuenta IPTV MaxPlayer")) {
    try {
      const filaIptv = (await sbRest(SUPABASE_URL, SUPABASE_ANON_KEY, `iptv_clientes?select=*&dni=eq.${encodeURIComponent(dni.replace(/\D/g, ""))}&limit=1`))?.[0];
      if (filaIptv) {
        const yaEnDim = (await sbRest(DIM_SUPABASE_URL, DIM_SUPABASE_KEY, `iptv_clientes?select=id&dni=eq.${encodeURIComponent(filaIptv.dni)}&limit=1`))?.[0];
        if (!yaEnDim) {
          const { id: _omit, ...copia } = filaIptv;
          await sbRest(DIM_SUPABASE_URL, DIM_SUPABASE_KEY, "iptv_clientes", { method: "POST", body: [copia], prefer: "return=minimal" });
          console.log(`[traspaso-dim] ${orden.codigo}: cuenta IPTV ${filaIptv.iptv_usuario} copiada a DIM`);
        }
      }
    } catch (e) {
      // No bloquea el traspaso: la orden ya esta en DIM con las credenciales
      // en la descripcion; solo queda avisado en el log para revisarla.
      console.error(`[traspaso-dim] ${orden.codigo}: no se pudo copiar la cuenta IPTV a DIM:`, e.message);
    }
  }
  // 2c) Cliente Mikrowisp: la automatizacion del panel de Americanet crea el
  // cliente en el Mikrowisp de DIM (correcto), pero la fila de busqueda
  // rapida mikrowisp_clientes la guarda en la base de Americanet -- sin
  // copiarla, el bot/sidebar de DIM no encuentra al cliente por telefono.
  const cedula = dni.replace(/\D/g, "");
  if (cedula) {
    try {
      const filasMkw = await sbRest(SUPABASE_URL, SUPABASE_ANON_KEY, `mikrowisp_clientes?select=*&cedula=eq.${encodeURIComponent(cedula)}`);
      for (const fila of filasMkw || []) {
        const yaEnDim = (await sbRest(DIM_SUPABASE_URL, DIM_SUPABASE_KEY, `mikrowisp_clientes?select=id&mikrowisp_id=eq.${encodeURIComponent(fila.mikrowisp_id)}&nodo=eq.${encodeURIComponent(fila.nodo)}&limit=1`))?.[0];
        if (yaEnDim) continue;
        const { id: _omitMkw, ...copiaMkw } = fila;
        await sbRest(DIM_SUPABASE_URL, DIM_SUPABASE_KEY, "mikrowisp_clientes", { method: "POST", body: [copiaMkw], prefer: "return=minimal" });
      }
    } catch (e) {
      console.error(`[traspaso-dim] ${orden.codigo}: no se pudo copiar mikrowisp_clientes a DIM:`, e.message);
    }
  }
  // 3) Sacarla de Americanet: Cancelada con el motivo (condicionado al estado
  // leido, por si alguien la toco en el medio).
  const motivo = existente
    ? `Ya existe en el sistema DIM como ${codigoDim} (traspaso automático)`
    : `Pasada al sistema DIM como ${codigoDim} (traspaso automático)`;
  await sbRest(
    SUPABASE_URL, SUPABASE_ANON_KEY,
    `ordenes?id=eq.${orden.id}&estado=eq.${encodeURIComponent(orden.estado)}`,
    { method: "PATCH", body: { estado: "Cancelada", motivo_cancelacion: motivo, cancelado_por: "Sistema (traspaso a DIM)", fecha_cancelacion: new Date().toISOString() }, prefer: "return=minimal" }
  );
  console.log(`[traspaso-dim] ${orden.codigo} (${orden.nodo}) -> DIM ${codigoDim}${existente ? " (ya existia, solo se cancelo en AM)" : ""}`);
};

// Lista de usuarios PPPoE usados en DIM (ordenes no liberadas + clientes) de
// los nodos DIM, con cache de 60s. La usan /api/dim/usuarios-usados y el
// control de choque del traspaso.
let usuariosDimCache = { at: 0, lista: null };
const sbRestTodo = async (base, key, path) => {
  let out = [];
  for (let off = 0; off < 50000; off += 1000) {
    const res = await fetch(`${base}/rest/v1/${path}`, {
      headers: { apikey: key, Authorization: `Bearer ${key}`, Range: `${off}-${off + 999}` },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new Error(`GET ${path.split("?")[0]} -> HTTP ${res.status}`);
    const rows = await res.json();
    out = out.concat(rows);
    if (rows.length < 1000) break;
  }
  return out;
};
const usuariosUsadosEnDim = async () => {
  if (!DIM_SUPABASE_URL || !DIM_SUPABASE_KEY) throw new Error("DIM_SUPABASE_URL/DIM_SUPABASE_KEY no configurados");
  if (usuariosDimCache.lista && Date.now() - usuariosDimCache.at < 60000) return usuariosDimCache.lista;
  const nodosDim = await nodosDimTransfer();
  const [ordenes, clientes] = await Promise.all([
    sbRestTodo(DIM_SUPABASE_URL, DIM_SUPABASE_KEY, "ordenes?select=usuario_nodo,nodo,dni,usuario_nodo_liberado&usuario_nodo=not.is.null&order=id.asc"),
    sbRestTodo(DIM_SUPABASE_URL, DIM_SUPABASE_KEY, "clientes?select=usuario_nodo,nodo,dni&usuario_nodo=not.is.null&order=id.asc"),
  ]);
  const vistos = new Map();
  for (const r of [...ordenes.filter((o) => o.usuario_nodo_liberado !== true), ...clientes]) {
    const usuario = String(r.usuario_nodo || "").trim();
    const nodoKey = etiquetaNodoTransfer(r.nodo);
    if (!usuario || !nodosDim.has(nodoKey)) continue;
    const k = usuario.toLowerCase();
    if (!vistos.has(k)) vistos.set(k, { usuario, nodo: nodoKey.replace(/^nod_/, "Nod_"), dni: String(r.dni || "").replace(/\D/g, "") });
  }
  usuariosDimCache = { at: Date.now(), lista: [...vistos.values()] };
  return usuariosDimCache.lista;
};

const barrerOrdenesParaDim = async () => {
  if (transferDimCorriendo) return;
  transferDimCorriendo = true;
  try {
    const nodosDim = await nodosDimTransfer();
    const hasta = new Date(Date.now() - TRANSFER_DIM_ESPERA_MIN * 60000).toISOString();
    const q = `ordenes?select=*&estado=in.(Pendiente,"En Proceso")&fecha_creacion=gte.${encodeURIComponent(TRANSFER_DIM_DESDE)}&fecha_creacion=lte.${encodeURIComponent(hasta)}&order=fecha_creacion.asc&limit=50`;
    const candidatas = (await sbRest(SUPABASE_URL, SUPABASE_ANON_KEY, q) || []).filter((o) => nodosDim.has(etiquetaNodoTransfer(o.nodo)));
    for (const orden of candidatas) {
      await transferirOrdenADim(orden).catch((e) => {
        console.error(`[traspaso-dim] ${orden.codigo} fallo:`, e.message);
        // Aviso al grupo una sola vez por orden (se reintenta cada minuto
        // igual), para que no quede una orden DIM atascada en Americanet sin
        // que nadie se entere.
        if (!transferDimAvisadas.has(orden.id)) {
          transferDimAvisadas.add(orden.id);
          avisarGrupoWA(`⚠️ *Traspaso a DIM fallando*\n\nLa orden ${orden.codigo} (${orden.nodo}, ${orden.nombre || "sin nombre"}) no se pudo pasar al sistema DIM. Se sigue reintentando cada minuto; si no pasa, crearla a mano en DIM.\n\nError: ${String(e.message || e).slice(0, 200)}`)
            .catch((err) => console.error("[traspaso-dim] no se pudo avisar al grupo:", err.message));
        }
      });
    }
  } catch (e) {
    console.error("[traspaso-dim] fallo el barrido:", e.message);
  } finally {
    transferDimCorriendo = false;
  }
};

if (TRANSFER_DIM_ACTIVO) {
  if (!DIM_SUPABASE_URL || !DIM_SUPABASE_KEY) {
    console.error("[traspaso-dim] TRANSFER_DIM_ACTIVO=1 pero faltan DIM_SUPABASE_URL/DIM_SUPABASE_KEY -- no se activa.");
  } else {
    console.log(`[traspaso-dim] activo: ordenes de nodos DIM creadas desde ${TRANSFER_DIM_DESDE} pasan a DIM (espera ${TRANSFER_DIM_ESPERA_MIN} min).`);
    setTimeout(() => { void barrerOrdenesParaDim(); }, 15000);
    setInterval(() => { void barrerOrdenesParaDim(); }, 60000);
  }
}
