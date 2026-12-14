import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 4173);
const ENV_PATH = path.join(__dirname, ".env");
const SNAPSHOT_PATH = path.join(__dirname, "data", "roadmap.json");
const PROJECT_COLORS = ["purple", "blue", "green", "amber", "pink"];
const AUTH_COOKIE_NAME = "astro_roadmap_auth";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
};

function parseEnvFile() {
  const parsed = {};
  if (!fs.existsSync(ENV_PATH)) return parsed;
  const lines = fs.readFileSync(ENV_PATH, "utf-8").split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    parsed[key] = val;
  }
  return parsed;
}

function getConfig() {
  const fileEnv = parseEnvFile();
  return {
    notionToken: process.env.NOTION_TOKEN || fileEnv.NOTION_TOKEN || "",
    databaseId: process.env.NOTION_DATABASE_ID || fileEnv.NOTION_DATABASE_ID || "",
    dataSourceId: process.env.NOTION_DATA_SOURCE_ID || fileEnv.NOTION_DATA_SOURCE_ID || "",
    notionPageUrl: process.env.NOTION_PAGE_URL || fileEnv.NOTION_PAGE_URL || "https://www.notion.so/",
    appPassword: process.env.APP_PASSWORD || fileEnv.APP_PASSWORD || "",
  };
}

function readSnapshot(cfg) {
  if (fs.existsSync(SNAPSHOT_PATH)) {
    const raw = fs.readFileSync(SNAPSHOT_PATH, "utf-8");
    return JSON.parse(raw);
  }
  return {
    updatedAt: "",
    notionPageUrl: cfg?.notionPageUrl || "https://www.notion.so/",
    projects: [],
    items: {},
    upcomingMilestones: [],
  };
}

function computeAuthToken(password) {
  return crypto.createHmac("sha256", `astro-roadmap:${password}`).update("session-v1").digest("hex");
}

function parseCookies(cookieHeader) {
  const map = {};
  if (!cookieHeader) return map;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    map[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return map;
}

function safeEqualStr(a, b) {
  const ba = Buffer.from(String(a || ""), "utf-8");
  const bb = Buffer.from(String(b || ""), "utf-8");
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function isAuthenticated(req, cfg) {
  if (!cfg.appPassword) return true;
  const cookies = parseCookies(req.headers.cookie || "");
  const token = cookies[AUTH_COOKIE_NAME] || "";
  return Boolean(token) && safeEqualStr(token, computeAuthToken(cfg.appPassword));
}

function renderLoginHtml() {
  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Acceso · Roadmap de Proyectos · Astroterapéutica</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet" />
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      font-family: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: radial-gradient(circle at 20% 20%, #4e3494 0%, #271c52 46%, #14112b 100%);
      display: grid;
      place-items: center;
      padding: 20px;
      color: #1b1f35;
    }
    .card {
      width: 100%;
      max-width: 390px;
      background: #ffffff;
      border-radius: 20px;
      padding: 28px 26px 26px;
      box-shadow: 0 24px 60px rgba(10, 8, 28, 0.35);
    }
    .logo-wrap {
      background: linear-gradient(135deg, #33226c, #181336);
      border-radius: 14px;
      padding: 16px;
      display: flex;
      justify-content: center;
      margin-bottom: 18px;
    }
    .logo-wrap img { height: 30px; width: auto; }
    h1 { margin: 0 0 6px; font-size: 1.15rem; font-weight: 800; text-align: center; }
    p { margin: 0 0 18px; font-size: 0.82rem; color: #68708a; text-align: center; }
    label { display: block; font-size: 0.76rem; font-weight: 700; color: #475069; margin-bottom: 6px; }
    input {
      width: 100%;
      padding: 11px 12px;
      border: 1.5px solid #dce0ee;
      border-radius: 11px;
      font-family: inherit;
      font-size: 0.9rem;
      outline: none;
      margin-bottom: 14px;
    }
    input:focus { border-color: #7f63e8; box-shadow: 0 0 0 3px rgba(103,72,217,0.14); }
    button {
      width: 100%;
      padding: 11px 14px;
      border: none;
      border-radius: 11px;
      background: linear-gradient(135deg, #6b4ce6, #573cc7);
      color: #ffffff;
      font-family: inherit;
      font-size: 0.88rem;
      font-weight: 700;
      cursor: pointer;
    }
    button:disabled { opacity: 0.65; cursor: wait; }
    .err {
      display: none;
      margin-bottom: 12px;
      padding: 8px 10px;
      border-radius: 9px;
      background: #feecec;
      color: #991b1b;
      font-size: 0.78rem;
      font-weight: 600;
      text-align: center;
    }
  </style>
</head>
<body>
  <form class="card" id="login-form">
    <div class="logo-wrap">
      <img src="/assets/logo-astroterapeutica.webp" alt="Astroterapéutica" />
    </div>
    <h1>Roadmap de Proyectos</h1>
    <p>Ingresá la clave de Dirección para ver y editar el tablero en vivo.</p>
    <div class="err" id="err-box">Clave incorrecta. Intentá nuevamente.</div>
    <label for="pwd">Clave de acceso</label>
    <input type="password" id="pwd" name="password" placeholder="••••••••" autocomplete="current-password" required autofocus />
    <button type="submit" id="submit-btn">Entrar al tablero</button>
  </form>
  <script>
    document.getElementById("login-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = document.getElementById("submit-btn");
      const err = document.getElementById("err-box");
      err.style.display = "none";
      btn.disabled = true;
      btn.textContent = "Verificando...";
      try {
        const res = await fetch("/api/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ password: document.getElementById("pwd").value })
        });
        if (res.ok) {
          window.location.reload();
        } else {
          err.style.display = "block";
          btn.disabled = false;
          btn.textContent = "Entrar al tablero";
        }
      } catch {
        err.textContent = "Error de conexión.";
        err.style.display = "block";
        btn.disabled = false;
        btn.textContent = "Entrar al tablero";
      }
    });
  </script>
</body>
</html>`;
}

function getPlainText(richTextArr) {
  if (!Array.isArray(richTextArr)) return "";
  return richTextArr.map((t) => t.plain_text || "").join("").trim();
}

function splitBullets(text) {
  if (!text) return [];
  return text
    .split(/\r?\n|;\s*/)
    .map((line) => line.replace(/^[-•✓▶]\s*/, "").trim())
    .filter(Boolean);
}

function mapWeekKey(colName) {
  if (!colName) return "";
  const match = colName.match(/^(S[1-5])\b/i);
  return match ? match[1].toUpperCase() : "";
}

function formatDateRange(startStr, endStr) {
  if (!startStr) return "Por confirmar";
  const months = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
  const fmt = (iso) => {
    const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
    if (!y || !m || !d) return iso;
    return `${String(d).padStart(2, "0")} ${months[m - 1]}`;
  };
  return endStr && endStr !== startStr ? `${fmt(startStr)} – ${fmt(endStr)}` : fmt(startStr);
}

async function queryNotionRows(cfg) {
  const headers = {
    Authorization: `Bearer ${cfg.notionToken}`,
    "Content-Type": "application/json",
  };

  // Try modern data_sources endpoint (2025-09-03) first, then fallback to databases endpoint (2022-06-28)
  const dsResp = await fetch(`https://api.notion.com/v1/data_sources/${cfg.dataSourceId}/query`, {
    method: "POST",
    headers: { ...headers, "Notion-Version": "2025-09-03" },
    body: JSON.stringify({ page_size: 100 }),
  });

  if (dsResp.ok) {
    return await dsResp.json();
  }

  if (dsResp.status === 400 || dsResp.status === 404) {
    const dbResp = await fetch(`https://api.notion.com/v1/databases/${cfg.databaseId}/query`, {
      method: "POST",
      headers: { ...headers, "Notion-Version": "2022-06-28" },
      body: JSON.stringify({ page_size: 100 }),
    });
    if (!dbResp.ok) {
      throw new Error(`Notion API HTTP ${dbResp.status}`);
    }
    return await dbResp.json();
  }

  throw new Error(`Notion API HTTP ${dsResp.status}`);
}

async function fetchLiveFromNotion(snapshot, cfg) {
  const payload = await queryNotionRows(cfg);
  const rows = payload.results || [];
  if (!rows.length) return { ...snapshot, source: "notion-snapshot" };

  const data = structuredClone(snapshot);
  const projectByName = new Map(data.projects.map((p) => [p.name.toLowerCase(), p]));
  const liveUpcomingMilestones = [];

  const sortedRows = [...rows].sort((a, b) => {
    const ta = a.properties?.["Tipo"]?.select?.name === "Proyecto" ? 0 : 1;
    const tb = b.properties?.["Tipo"]?.select?.name === "Proyecto" ? 0 : 1;
    return ta - tb;
  });

  for (const page of sortedRows) {
    const props = page.properties || {};
    const tipo = props["Tipo"]?.select?.name || "";
    const ficha = getPlainText(props["Ficha"]?.title);
    const proyectoName = props["Proyecto"]?.select?.name || "";
    const estado = props["Estado"]?.status?.name || "Por definir";
    const mostrar = props["Mostrar"]?.checkbox;
    const corte = props["Corte"]?.select?.name || "";
    if (mostrar === false || corte === "Histórico") continue;

    const objetivo = getPlainText(props["Objetivo"]?.rich_text);
    const queSeHizo = getPlainText(props["Qué se hizo"]?.rich_text);
    const queFalta = getPlainText(props["Qué falta"]?.rich_text);
    const subtitulo = getPlainText(props["Subtítulo"]?.rich_text);
    const decision = getPlainText(props["Decisión pendiente"]?.rich_text);
    const ultimoHito = getPlainText(props["Último hito"]?.rich_text);
    const avanceRaw = props["Avance"]?.number;
    const colName = props["Columna"]?.select?.name || "";
    const start = props["Periodo"]?.date?.start || "";
    const end = props["Fecha fin"]?.date?.start || props["Periodo"]?.date?.end || "";
    const nextStart = props["Fecha próxima"]?.date?.start || "";
    const pageUrl = page.url || "";

    if (tipo === "Proyecto") {
      let proj = projectByName.get(proyectoName.toLowerCase()) || projectByName.get(ficha.toLowerCase());
      if (!proj && (proyectoName || ficha)) {
        const displayName = proyectoName || ficha;
        const slug = displayName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
        proj = {
          id: slug || `proj-${page.id.slice(-6)}`,
          notionPageId: page.id,
          name: displayName,
          subtitle: subtitulo || "Proyecto activo",
          icon: page.icon?.emoji || "✨",
          color: PROJECT_COLORS[data.projects.length % PROJECT_COLORS.length],
          progress: 0,
          status: estado || "En curso",
          notionUrl: pageUrl,
          operativeUrl: props["Enlace operativo"]?.url || "",
          lastMilestone: ultimoHito || "",
          whatIsMissing: queFalta || "",
          nextDate: nextStart ? formatDateRange(nextStart, "") : "Por confirmar",
          pendingDecision: decision || "",
          cells: {},
        };
        data.projects.push(proj);
        projectByName.set(displayName.toLowerCase(), proj);
      }
      if (proj) {
        proj.notionPageId = page.id;
        if (subtitulo) proj.subtitle = subtitulo;
        if (typeof avanceRaw === "number") proj.progress = Math.round(avanceRaw <= 1 ? avanceRaw * 100 : avanceRaw);
        if (estado) proj.status = estado;
        if (ultimoHito) proj.lastMilestone = ultimoHito;
        if (queFalta) proj.whatIsMissing = queFalta;
        proj.pendingDecision = decision || "";
        if (nextStart) proj.nextDate = formatDateRange(nextStart, "");
        if (pageUrl) proj.notionUrl = pageUrl;
      }
      continue;
    }

    const weekKey = mapWeekKey(colName);
    const normPageId = pageUrl ? pageUrl.replace(/-/g, "").slice(-32) : "";
    let existingItem = Object.values(data.items).find(
      (it) => it.notionUrl && normPageId && it.notionUrl.replace(/-/g, "").slice(-32) === normPageId
    );

    if (existingItem) {
      existingItem.notionPageId = page.id;
      existingItem.title = ficha || existingItem.title;
      existingItem.shortLabel = (ficha || existingItem.title).replace(/^S\d+\s*[·:-]\s*/i, "").slice(0, 32);
      existingItem.status = estado || existingItem.status;
      if (weekKey) existingItem.week = weekKey;
      if (start) {
        existingItem.startDate = start.slice(0, 10);
        existingItem.endDate = (end || start).slice(0, 10);
        existingItem.periodLabel = formatDateRange(start, end);
      }
      existingItem.objective = objetivo;
      existingItem.whatWasDone = splitBullets(queSeHizo);
      existingItem.whatIsMissing = splitBullets(queFalta);
      existingItem.whatWasDoneRaw = queSeHizo;
      existingItem.whatIsMissingRaw = queFalta;
      if (pageUrl) existingItem.notionUrl = pageUrl;
    } else if ((weekKey || start) && proyectoName) {
      const proj = projectByName.get(proyectoName.toLowerCase());
      const newId = `live-${page.id.replace(/-/g, "").slice(-8)}`;
      existingItem = {
        id: newId,
        notionPageId: page.id,
        project: proyectoName,
        projectIcon: proj?.icon || "📌",
        week: weekKey,
        startDate: start ? start.slice(0, 10) : "",
        endDate: (end || start) ? (end || start).slice(0, 10) : "",
        type: tipo || "Sprint",
        title: ficha,
        shortLabel: ficha.replace(/^S\d+\s*[·:-]\s*/i, "").slice(0, 32),
        status: estado,
        periodLabel: formatDateRange(start, end),
        whatWasDone: splitBullets(queSeHizo),
        whatIsMissing: splitBullets(queFalta),
        whatWasDoneRaw: queSeHizo,
        whatIsMissingRaw: queFalta,
        objective: objetivo,
        notionUrl: pageUrl,
        operativeUrl: props["Enlace operativo"]?.url || "",
      };
      data.items[newId] = existingItem;
      if (proj && !proj.cells[weekKey]) {
        proj.cells[weekKey] = newId;
      }
    }

    if (tipo === "Hito" && estado !== "Completado" && existingItem) {
      const proj = projectByName.get(proyectoName.toLowerCase());
      liveUpcomingMilestones.push({
        id: `m-${existingItem.id}`,
        itemId: existingItem.id,
        title: ficha,
        project: proyectoName,
        dateLabel: formatDateRange(start, end),
        tone: proj?.color === "amber" ? "amber" : proj?.color || "blue",
        notionUrl: pageUrl,
      });
    }
  }

  if (liveUpcomingMilestones.length > 0) {
    data.upcomingMilestones = liveUpcomingMilestones.slice(0, 4);
  }

  return {
    ...data,
    source: "notion-live",
    updatedAt: new Date().toLocaleDateString("es-AR", { day: "2-digit", month: "short", year: "numeric" }),
  };
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 1_000_000) {
        reject(new Error("Payload demasiado grande"));
        req.destroy();
      }
    });
    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error("JSON inválido"));
      }
    });
    req.on("error", reject);
  });
}

function toRichText(text) {
  const clean = String(text ?? "").trim();
  if (!clean) return [];
  // Notion rich_text blocks accept up to 2000 chars per chunk
  const chunks = [];
  for (let i = 0; i < clean.length; i += 1900) {
    chunks.push({ type: "text", text: { content: clean.slice(i, i + 1900) } });
  }
  return chunks;
}

async function patchNotionPage(cfg, pageId, properties) {
  const resp = await fetch(`https://api.notion.com/v1/pages/${pageId}`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${cfg.notionToken}`,
      "Content-Type": "application/json",
      "Notion-Version": "2022-06-28",
    },
    body: JSON.stringify({ properties }),
  });

  if (!resp.ok) {
    const errBody = await resp.json().catch(() => ({}));
    const code = errBody.code || "";
    if (resp.status === 403 || code === "restricted_resource") {
      const e = new Error(
        "La integración de Notion está en modo solo lectura. Activá 'Update content' en notion.so/profile/integrations/internal (no hace falta cambiar el token)."
      );
      e.statusCode = 403;
      throw e;
    }
    const e = new Error(errBody.message || `Notion API HTTP ${resp.status}`);
    e.statusCode = resp.status;
    throw e;
  }
  return await resp.json();
}

const server = http.createServer(async (req, res) => {
  const reqPath = (req.url || "/").split("?")[0];
  const cfg = getConfig();

  if (reqPath === "/health") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: true, liveNotionConfigured: Boolean(cfg.notionToken), authProtected: Boolean(cfg.appPassword) }));
    return;
  }

  if (reqPath === "/api/login" && req.method === "POST") {
    try {
      const body = await readJsonBody(req);
      if (!cfg.appPassword || safeEqualStr(body.password || "", cfg.appPassword)) {
        const isHttps = req.headers["x-forwarded-proto"] === "https";
        const cookie = `${AUTH_COOKIE_NAME}=${computeAuthToken(cfg.appPassword)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000${isHttps ? "; Secure" : ""}`;
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Set-Cookie": cookie });
        res.end(JSON.stringify({ ok: true }));
      } else {
        res.writeHead(401, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: "Clave incorrecta" }));
      }
    } catch {
      res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "Solicitud inválida" }));
    }
    return;
  }

  if (reqPath === "/api/logout" && req.method === "POST") {
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Set-Cookie": `${AUTH_COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`,
    });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  // Allow logo asset for login screen
  if (!reqPath.startsWith("/assets/") && !isAuthenticated(req, cfg)) {
    if (reqPath.startsWith("/api/")) {
      res.writeHead(401, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "No autenticado" }));
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    res.end(renderLoginHtml());
    return;
  }

  if (reqPath === "/api/update-item" && req.method === "POST") {
    try {
      if (!cfg.notionToken) {
        res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: "No hay NOTION_TOKEN configurado en .env." }));
        return;
      }

      const body = await readJsonBody(req);
      if (!body.notionPageId) {
        res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: "Este ítem es un estimado local y todavía no tiene ficha en Notion." }));
        return;
      }

      const itemProps = {};
      if (typeof body.title === "string" && body.title.trim()) {
        itemProps["Ficha"] = { title: toRichText(body.title) };
      }
      if (typeof body.status === "string" && body.status.trim()) {
        itemProps["Estado"] = { status: { name: body.status.trim() } };
      }
      if (typeof body.startDate === "string") {
        itemProps["Periodo"] = body.startDate ? { date: { start: body.startDate } } : { date: null };
      }
      if (typeof body.endDate === "string") {
        itemProps["Fecha fin"] = body.endDate ? { date: { start: body.endDate } } : { date: null };
      }
      if (typeof body.whatWasDone === "string") {
        itemProps["Qué se hizo"] = { rich_text: toRichText(body.whatWasDone) };
      }
      if (typeof body.whatIsMissing === "string") {
        itemProps["Qué falta"] = { rich_text: toRichText(body.whatIsMissing) };
      }
      if (typeof body.objective === "string") {
        itemProps["Objetivo"] = { rich_text: toRichText(body.objective) };
      }

      await patchNotionPage(cfg, body.notionPageId, itemProps);

      if (body.projectPageId && (typeof body.projectProgress === "number" || typeof body.pendingDecision === "string")) {
        const projProps = {};
        if (typeof body.projectProgress === "number" && !Number.isNaN(body.projectProgress)) {
          const clamped = Math.max(0, Math.min(100, body.projectProgress));
          projProps["Avance"] = { number: clamped / 100 };
        }
        if (typeof body.pendingDecision === "string") {
          projProps["Decisión pendiente"] = { rich_text: toRichText(body.pendingDecision) };
        }
        if (Object.keys(projProps).length > 0) {
          await patchNotionPage(cfg, body.projectPageId, projProps);
        }
      }

      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      const status = err.statusCode || 500;
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  if (reqPath === "/api/roadmap") {
    try {
      const snapshot = readSnapshot(cfg);
      const payload = cfg.notionToken
        ? await fetchLiveFromNotion(snapshot, cfg).catch((err) => ({
            ...snapshot,
            source: "notion-snapshot",
            liveFallbackReason: err.message,
          }))
        : { ...snapshot, source: "notion-snapshot" };

      if (cfg.notionPageUrl && !payload.notionPageUrl) {
        payload.notionPageUrl = cfg.notionPageUrl;
      }

      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify(payload));
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  const safePath = reqPath === "/" ? "/index.html" : reqPath;
  const fullPath = path.join(__dirname, path.normalize(safePath).replace(/^(\.\.[/\\])+/, ""));

  if (!fullPath.startsWith(__dirname) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
    return;
  }

  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
  fs.createReadStream(fullPath).pipe(res);
});

server.listen(PORT, () => {
  console.log(`Roadmap Astroterapéutica escuchando en http://localhost:${PORT}`);
});
