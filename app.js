const MIN_WEEK_OFFSET = -8;
const MAX_WEEK_OFFSET = 8;
const TOTAL_WEEKS = MAX_WEEK_OFFSET - MIN_WEEK_OFFSET + 1; // 17 semanas continuas
const DEFAULT_WINDOW_START = -1; // 1 semana atrás + semana actual + 4 adelante = 6 columnas

const MONTHS_ES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

const FALLBACK_WEEK_DATES = {
  S1: { start: "2026-11-30", end: "2026-12-06" },
  S2: { start: "2026-12-07", end: "2026-12-13" },
  S3: { start: "2026-12-14", end: "2026-12-20" },
  S4: { start: "2026-12-21", end: "2026-12-27" },
  S5: { start: "2026-12-28", end: "2027-01-03" },
};

const state = {
  data: null,
  allWeeks: [],
  activeView: "overview",
  focusFilter: "all", // all | in-progress | decisions
  horizonWeeks: 6,
  windowStartOffset: DEFAULT_WINDOW_START,
  selectedItemId: "virgo-s2",
  drawerOpen: true,
  drawerEditing: false,
  drawerSaving: false,
  drawerStatusMsg: null,
  presenting: false,
  overviewMounted: false,
};

const STATUS_META = {
  Completado: { cls: "completed", icon: "✓" },
  "En curso": { cls: "in-progress", icon: "▶" },
  Planificado: { cls: "planned", icon: "📅" },
  Bloqueado: { cls: "blocked", icon: "⛔" },
  Estimado: { cls: "estimated", icon: "◦" },
  "Por definir": { cls: "estimated", icon: "◦" },
};

function getMondayOfDate(d) {
  const dt = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = dt.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  dt.setUTCDate(dt.getUTCDate() + diff);
  return dt;
}

function addDaysUTC(dateObj, days) {
  const d = new Date(dateObj.getTime());
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

function toIsoDate(d) {
  return d.toISOString().slice(0, 10);
}

function formatShortRange(startDate, endDate) {
  const sDay = String(startDate.getUTCDate()).padStart(2, "0");
  const eDay = String(endDate.getUTCDate()).padStart(2, "0");
  const sMon = MONTHS_ES[startDate.getUTCMonth()];
  const eMon = MONTHS_ES[endDate.getUTCMonth()];
  return sMon === eMon ? `${sDay}–${eDay} ${sMon}` : `${sDay} ${sMon}–${eDay} ${eMon}`;
}

function buildCalendarWeeks() {
  const baseMonday = getMondayOfDate(new Date());
  const weeks = [];
  for (let offset = MIN_WEEK_OFFSET; offset <= MAX_WEEK_OFFSET; offset++) {
    const start = addDaysUTC(baseMonday, offset * 7);
    const end = addDaysUTC(start, 6);
    weeks.push({
      offset,
      index: offset - MIN_WEEK_OFFSET,
      key: `W${offset >= 0 ? "+" : ""}${offset}`,
      label: offset === 0 ? "Actual" : offset < 0 ? `S${offset}` : `S+${offset}`,
      range: formatShortRange(start, end),
      startIso: toIsoDate(start),
      endIso: toIsoDate(end),
      isCurrent: offset === 0,
    });
  }
  return weeks;
}

function clampWindow() {
  const maxStart = MAX_WEEK_OFFSET - state.horizonWeeks + 1;
  if (state.windowStartOffset < MIN_WEEK_OFFSET) state.windowStartOffset = MIN_WEEK_OFFSET;
  if (state.windowStartOffset > maxStart) state.windowStartOffset = maxStart;
}

function getVisibleWeeks() {
  clampWindow();
  const startIdx = state.windowStartOffset - MIN_WEEK_OFFSET;
  return state.allWeeks.slice(startIdx, startIdx + state.horizonWeeks);
}

function getItemDateRange(item) {
  if (item.startDate) {
    return { start: item.startDate, end: item.endDate || item.startDate };
  }
  if (item.week && FALLBACK_WEEK_DATES[item.week]) {
    return FALLBACK_WEEK_DATES[item.week];
  }
  return null;
}

function findItemForProjectWeek(data, proj, weekObj) {
  const projNameLower = proj.name.toLowerCase();
  const candidates = [];

  for (const item of Object.values(data.items)) {
    if ((item.project || "").toLowerCase() !== projNameLower) continue;
    const range = getItemDateRange(item);
    if (!range) continue;
    if (range.start <= weekObj.endIso && range.end >= weekObj.startIso) {
      candidates.push(item);
    }
  }

  if (!candidates.length) return null;

  const typeScore = { Sprint: 3, Hito: 2, Estimado: 1 };
  const statusScore = { "En curso": 5, Bloqueado: 4, Completado: 3, Planificado: 2, Estimado: 1 };
  candidates.sort((a, b) => {
    const td = (typeScore[b.type] || 0) - (typeScore[a.type] || 0);
    if (td !== 0) return td;
    return (statusScore[b.status] || 0) - (statusScore[a.status] || 0);
  });
  return candidates[0];
}

function getStatusMeta(item) {
  if (item.type === "Hito" && item.status === "Planificado") return { cls: "planned", icon: "🚩" };
  if (item.type === "Hito" && item.status === "Bloqueado") return { cls: "blocked", icon: "🚩" };
  if (item.type === "Hito" && item.status === "En curso") return { cls: "in-progress", icon: "🚩" };
  return STATUS_META[item.status] || STATUS_META.Estimado;
}

function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function projectMatchesFilter(proj) {
  if (state.focusFilter === "all") return true;
  if (state.focusFilter === "in-progress") return proj.status === "En curso";
  if (state.focusFilter === "decisions") return Boolean(proj.pendingDecision && proj.pendingDecision.trim());
  return true;
}

function renderHeader(data) {
  const updatedPill = document.getElementById("updated-pill");
  const sourceBadge = document.getElementById("source-badge");
  const notionLink = document.getElementById("open-notion-link");

  updatedPill.textContent = `Última actualización: ${data.updatedAt}`;
  notionLink.href = data.notionPageUrl;

  if (data.source === "notion-live") {
    sourceBadge.textContent = "● Notion en vivo";
    sourceBadge.classList.add("is-live");
  } else {
    sourceBadge.textContent = "Snapshot Notion";
    sourceBadge.classList.remove("is-live");
  }
}

function updateWeekNavAndSlide() {
  clampWindow();
  const visibleWeeks = getVisibleWeeks();
  const prevBtn = document.getElementById("prev-week-btn");
  const nextBtn = document.getElementById("next-week-btn");
  const label = document.getElementById("window-range-label");
  const thumb = document.getElementById("nav-scrubber-thumb");
  const maxStart = MAX_WEEK_OFFSET - state.horizonWeeks + 1;

  if (prevBtn) prevBtn.disabled = state.windowStartOffset <= MIN_WEEK_OFFSET;
  if (nextBtn) nextBtn.disabled = state.windowStartOffset >= maxStart;

  if (label && visibleWeeks.length) {
    const first = visibleWeeks[0].range.split("–")[0].trim();
    const lastParts = visibleWeeks[visibleWeeks.length - 1].range.split("–");
    const last = (lastParts[1] || lastParts[0]).trim();
    label.textContent = `${first} → ${last}`;
  }

  const startIdx = state.windowStartOffset - MIN_WEEK_OFFSET;
  if (thumb) {
    const leftPct = (startIdx / TOTAL_WEEKS) * 100;
    const widthPct = (state.horizonWeeks / TOTAL_WEEKS) * 100;
    thumb.style.left = `${leftPct}%`;
    thumb.style.width = `${widthPct}%`;
  }

  // GPU-accelerated smooth slide of the entire 17-week track!
  const track = document.getElementById("matrix-track");
  if (track) {
    const trackWidthPct = (TOTAL_WEEKS / state.horizonWeeks) * 100;
    const shiftPct = (startIdx / TOTAL_WEEKS) * 100;
    track.style.width = `${trackWidthPct}%`;
    track.style.transform = `translate3d(-${shiftPct}%, 0, 0)`;
  }

  if (state.activeView === "by-project" && state.data) {
    renderByProject(state.data, visibleWeeks);
  }
}

function renderKpis(data) {
  const itemsList = Object.values(data.items);
  const realSprints = itemsList.filter((i) => i.type === "Sprint");
  const completedCount = realSprints.filter((i) => i.status === "Completado").length;
  const activeCount = realSprints.filter((i) => i.status === "En curso").length;
  const upcomingCount = data.upcomingMilestones.length;

  const cards = [
    { tone: "purple", icon: "🎯", label: "Proyectos en seguimiento", value: data.projects.length },
    { tone: "green", icon: "✅", label: "Sprints completados", value: completedCount },
    { tone: "blue", icon: "▶️", label: "Sprints en ejecución", value: activeCount },
    { tone: "amber", icon: "🚩", label: "Próximos hitos", value: upcomingCount },
  ];

  document.getElementById("kpi-grid").innerHTML = cards
    .map(
      (c) => `
      <article class="kpi-card">
        <div class="kpi-icon kpi-icon--${c.tone}">${c.icon}</div>
        <div class="kpi-meta">
          <span>${escapeHtml(c.label)}</span>
          <strong>${c.value}</strong>
        </div>
      </article>
    `
    )
    .join("");
}

function groupConsecutiveItems(weeks, itemsPerWeek) {
  const segments = [];
  let i = 0;
  while (i < weeks.length) {
    const item = itemsPerWeek[i];
    if (!item) {
      segments.push({ startIndex: i, span: 1, item: null, startWeek: weeks[i], endWeek: weeks[i] });
      i += 1;
      continue;
    }
    let span = 1;
    while (i + span < weeks.length && itemsPerWeek[i + span]?.id === item.id) {
      span += 1;
    }
    segments.push({
      startIndex: i,
      span,
      item,
      startWeek: weeks[i],
      endWeek: weeks[i + span - 1],
    });
    i += span;
  }
  return segments;
}

function buildOverviewMatrix(data) {
  const weeks = state.allWeeks;
  const colsTemplate = `repeat(${TOTAL_WEEKS}, minmax(0, 1fr))`;

  const leftRowsHtml = data.projects
    .map((proj) => {
      const progressCls =
        proj.status === "Bloqueado"
          ? "is-blocked"
          : proj.status === "Por definir"
          ? "is-pending"
          : "";
      const dimCls = projectMatchesFilter(proj) ? "" : "is-dimmed";
      const decisionTag = proj.pendingDecision
        ? `<span class="decision-dot" title="${escapeHtml(proj.pendingDecision)}">⚡ Decisión</span>`
        : "";

      return `
        <div class="matrix-row-left ${dimCls}" data-row-project="${escapeHtml(proj.id)}">
          <div class="project-badge-row">
            <div class="project-avatar project-avatar--${proj.color}">${proj.icon}</div>
            <button
              type="button"
              class="project-title-btn"
              data-project-id="${escapeHtml(proj.id)}"
              title="Ver detalle del proyecto"
            >
              <div class="project-title-line">
                <strong>${escapeHtml(proj.name)}</strong>
                ${decisionTag}
              </div>
              <span class="project-sub">${escapeHtml(proj.subtitle)}</span>
            </button>
          </div>
          <div class="progress-cell">
            <strong>${proj.progress}%</strong>
            <div class="progress-track">
              <div class="progress-fill ${progressCls}" style="width: ${proj.progress}%"></div>
            </div>
          </div>
        </div>
      `;
    })
    .join("");

  const headTrackHtml = weeks
    .map(
      (w) => `
      <div class="week-head-cell ${w.isCurrent ? "is-current" : ""}">
        <div>${escapeHtml(w.label)}${w.isCurrent ? '<span class="th-current-badge">HOY</span>' : ""}</div>
        <span class="th-range">${escapeHtml(w.range)}</span>
      </div>
    `
    )
    .join("");

  const trackRowsHtml = data.projects
    .map((proj) => {
      const dimCls = projectMatchesFilter(proj) ? "" : "is-dimmed";
      const itemsPerWeek = weeks.map((w) => findItemForProjectWeek(data, proj, w));
      const segments = groupConsecutiveItems(weeks, itemsPerWeek);

      const bgCells = weeks
        .map(
          (w, idx) =>
            `<div class="week-bg-cell ${w.isCurrent ? "is-current" : ""}" style="grid-column: ${idx + 1}; grid-row: 1"></div>`
        )
        .join("");

      const slots = segments
        .map((seg) => {
          const colStyle = `grid-column: ${seg.startIndex + 1} / span ${seg.span}; grid-row: 1`;
          if (!seg.item) {
            return `<div class="week-slot" style="${colStyle}"><div class="cell-empty-slot">—</div></div>`;
          }
          const item = seg.item;
          const meta = getStatusMeta(item);
          const selectedCls = state.selectedItemId === item.id ? "is-selected" : "";
          const multiCls = seg.span > 1 ? "is-multi-week" : "";
          const spanBadge =
            seg.span > 1
              ? `<span class="sprint-pill__span" title="Abarca ${seg.span} semanas (${escapeHtml(seg.startWeek.range)} → ${escapeHtml(seg.endWeek.range)})">${seg.span} sem</span>`
              : "";

          return `
            <div class="week-slot" style="${colStyle}">
              <button
                type="button"
                class="sprint-pill sprint-pill--${meta.cls} ${multiCls} ${selectedCls}"
                data-item-id="${escapeHtml(item.id)}"
              >
                <span class="sprint-pill__icon">${meta.icon}</span>
                <span class="sprint-pill__text">${escapeHtml(item.shortLabel)}</span>
                ${spanBadge}
              </button>
            </div>
          `;
        })
        .join("");

      return `
        <div class="matrix-row-track ${dimCls}" data-row-project="${escapeHtml(proj.id)}" style="grid-template-columns: ${colsTemplate}">
          ${bgCells}
          ${slots}
        </div>
      `;
    })
    .join("");

  document.getElementById("overview-card").innerHTML = `
    <div class="matrix-shell">
      <div class="matrix-left">
        <div class="matrix-head-left">
          <span>Proyecto</span>
          <span>Avance</span>
        </div>
        ${leftRowsHtml}
      </div>
      <div class="matrix-viewport">
        <div id="matrix-track" class="matrix-track">
          <div class="matrix-head-track" style="grid-template-columns: ${colsTemplate}">
            ${headTrackHtml}
          </div>
          ${trackRowsHtml}
        </div>
      </div>
    </div>
    <div class="roadmap-legend">
      <div class="legend-group">
        <span class="legend-item"><span class="dot dot--completed"></span> Completado</span>
        <span class="legend-item"><span class="dot dot--in-progress"></span> En curso</span>
        <span class="legend-item"><span class="dot dot--planned"></span> Planificado</span>
        <span class="legend-item"><span class="dot dot--blocked"></span> Bloqueado</span>
        <span class="legend-item"><span class="dot dot--estimated"></span> Estimado</span>
        <span class="legend-item">🚩 Hito / Lanzamiento</span>
      </div>
      <span>Deslizá con <b>‹ ›</b> o flechas del teclado</span>
    </div>
  `;

  state.overviewMounted = true;
  updateWeekNavAndSlide();
}

function syncSelectionAndFilterClasses() {
  document.querySelectorAll(".sprint-pill[data-item-id]").forEach((el) => {
    el.classList.toggle("is-selected", el.dataset.itemId === state.selectedItemId);
  });

  if (state.data) {
    state.data.projects.forEach((proj) => {
      const dim = !projectMatchesFilter(proj);
      document
        .querySelectorAll(`[data-row-project="${proj.id}"]`)
        .forEach((row) => row.classList.toggle("is-dimmed", dim));
    });
  }
}

function renderByProject(data, visibleWeeks) {
  const filtered = data.projects.filter(projectMatchesFilter);
  const list = filtered.length ? filtered : data.projects;

  const html = list
    .map((proj) => {
      const itemsPerWeek = visibleWeeks.map((w) => findItemForProjectWeek(data, proj, w));
      const segments = groupConsecutiveItems(visibleWeeks, itemsPerWeek);
      const strip = segments
        .map((seg) => {
          const spanStyle = `grid-column: span ${seg.span}`;
          if (!seg.item) {
            return `<div class="cell-empty-slot" style="${spanStyle}">${escapeHtml(seg.startWeek.range)}</div>`;
          }
          const item = seg.item;
          const meta = getStatusMeta(item);
          const selectedCls = state.selectedItemId === item.id ? "is-selected" : "";
          const multiCls = seg.span > 1 ? "is-multi-week" : "";
          const rangeText =
            seg.span > 1
              ? `${seg.startWeek.range.split("–")[0].trim()} → ${(seg.endWeek.range.split("–")[1] || seg.endWeek.range).trim()}`
              : seg.startWeek.range;
          const spanBadge = seg.span > 1 ? `<span class="sprint-pill__span">${seg.span} sem</span>` : "";

          return `
            <button
              type="button"
              class="sprint-pill sprint-pill--${meta.cls} ${multiCls} ${selectedCls}"
              style="${spanStyle}"
              data-item-id="${escapeHtml(item.id)}"
            >
              <span class="sprint-pill__icon">${meta.icon}</span>
              <span class="sprint-pill__text"><b>${escapeHtml(rangeText)}:</b> ${escapeHtml(item.shortLabel)}</span>
              ${spanBadge}
            </button>
          `;
        })
        .join("");

      const statusMeta = STATUS_META[proj.status] || STATUS_META.Estimado;
      return `
        <article class="project-detail-card">
          <div class="project-detail-head">
            <div class="project-badge-row">
              <div class="project-avatar project-avatar--${proj.color}">${proj.icon}</div>
              <div>
                <strong style="font-size:1rem">${escapeHtml(proj.name)}</strong>
                <div style="font-size:0.78rem;color:var(--text-muted)">${escapeHtml(proj.subtitle)} · ${proj.progress}%</div>
              </div>
            </div>
            <span class="status-badge status-badge--${statusMeta.cls}">${statusMeta.icon} ${escapeHtml(proj.status)}</span>
          </div>
          <div class="project-detail-meta">
            <div class="project-detail-box">
              <span>Último hito confirmado</span>
              ${escapeHtml(proj.lastMilestone)}
            </div>
            <div class="project-detail-box">
              <span>Qué falta</span>
              ${escapeHtml(proj.whatIsMissing)}
            </div>
            <div class="project-detail-box">
              <span>Próxima fecha / decisión</span>
              ${escapeHtml(proj.pendingDecision || proj.nextDate || "Por confirmar")}
            </div>
          </div>
          <div class="project-sprints-strip" style="grid-template-columns: repeat(${visibleWeeks.length}, minmax(0, 1fr))">${strip}</div>
        </article>
      `;
    })
    .join("");

  document.getElementById("by-project-list").innerHTML = html;
}

function renderMilestones(data) {
  document.getElementById("milestones-grid").innerHTML = data.upcomingMilestones
    .map(
      (m) => `
      <button
        type="button"
        class="milestone-card milestone-card--${m.tone}"
        data-item-id="${escapeHtml(m.itemId)}"
      >
        <div class="milestone-card__icon">🚩</div>
        <div>
          <strong>${escapeHtml(m.title)}</strong>
          <span>${escapeHtml(m.dateLabel)}</span>
        </div>
      </button>
    `
    )
    .join("");
}

function renderDrawer(data) {
  const grid = document.querySelector(".workspace-grid");
  const drawer = document.getElementById("detail-drawer");
  if (!state.drawerOpen || !state.selectedItemId) {
    grid.classList.add("is-drawer-closed");
    drawer.classList.add("is-hidden");
    return;
  }

  grid.classList.remove("is-drawer-closed");
  drawer.classList.remove("is-hidden");

  const item = data.items[state.selectedItemId];
  if (!item) return;

  const proj = data.projects.find((p) => p.name.toLowerCase() === (item.project || "").toLowerCase());
  const meta = getStatusMeta(item);
  const canEdit = Boolean(item.notionPageId);
  const statusBanner = state.drawerStatusMsg
    ? `<div class="drawer-feedback drawer-feedback--${state.drawerStatusMsg.type}">${escapeHtml(state.drawerStatusMsg.text)}</div>`
    : "";

  if (state.drawerEditing && canEdit) {
    const statuses = ["En curso", "Completado", "Planificado", "Bloqueado", "Por definir", "Cancelado"];
    const statusOptions = statuses
      .map((st) => `<option value="${escapeHtml(st)}" ${item.status === st ? "selected" : ""}>${escapeHtml(st)}</option>`)
      .join("");
    const doneRaw = item.whatWasDoneRaw ?? (item.whatWasDone || []).join("\n");
    const missingRaw = item.whatIsMissingRaw ?? (item.whatIsMissing || []).join("\n");
    const hasProjectEdit = Boolean(proj?.notionPageId);

    drawer.innerHTML = `
      <form class="drawer-anim drawer-edit-form" id="drawer-edit-form">
        <div class="drawer-top">
          <span class="project-chip">${item.projectIcon || "✨"} ${escapeHtml(item.project)}</span>
          <button type="button" class="drawer-close" id="close-drawer-btn" title="Cerrar panel (Esc)">✕</button>
        </div>
        ${statusBanner}
        <label class="edit-field">
          <span>Título del sprint / hito</span>
          <input type="text" name="title" value="${escapeHtml(item.title)}" required />
        </label>
        <div class="edit-row-2">
          <label class="edit-field">
            <span>Estado</span>
            <select name="status">${statusOptions}</select>
          </label>
          ${
            hasProjectEdit
              ? `
            <label class="edit-field">
              <span>Avance proyecto (%)</span>
              <div class="progress-edit-pair">
                <input type="range" id="edit-progress-range" min="0" max="100" step="5" value="${proj.progress}" />
                <input type="number" id="edit-progress-num" name="projectProgress" min="0" max="100" value="${proj.progress}" />
              </div>
            </label>
          `
              : ""
          }
        </div>
        <div class="edit-row-2">
          <label class="edit-field">
            <span>Fecha inicio</span>
            <input type="date" name="startDate" value="${escapeHtml(item.startDate || "")}" />
          </label>
          <label class="edit-field">
            <span>Fecha fin</span>
            <input type="date" name="endDate" value="${escapeHtml(item.endDate || "")}" />
          </label>
        </div>
        <label class="edit-field">
          <span>✅ Qué se hizo</span>
          <textarea name="whatWasDone" rows="3" placeholder="Un ítem por línea...">${escapeHtml(doneRaw)}</textarea>
        </label>
        <label class="edit-field">
          <span>➡️ Qué falta / próximo paso</span>
          <textarea name="whatIsMissing" rows="3" placeholder="Un ítem por línea...">${escapeHtml(missingRaw)}</textarea>
        </label>
        <label class="edit-field">
          <span>🎯 Objetivo</span>
          <textarea name="objective" rows="2">${escapeHtml(item.objective || "")}</textarea>
        </label>
        ${
          hasProjectEdit
            ? `
          <label class="edit-field">
            <span>⚡ Decisión pendiente (opcional)</span>
            <input type="text" name="pendingDecision" value="${escapeHtml(proj.pendingDecision || "")}" placeholder="Dejar vacío si no hay bloqueo" />
          </label>
        `
            : ""
        }
        <div class="drawer-edit-actions">
          <button type="submit" class="drawer-save-btn" ${state.drawerSaving ? "disabled" : ""}>
            ${state.drawerSaving ? "Guardando en Notion..." : "Guardar en Notion"}
          </button>
          <button type="button" class="drawer-cancel-btn" id="cancel-edit-btn" ${state.drawerSaving ? "disabled" : ""}>
            Cancelar
          </button>
        </div>
      </form>
    `;

    const rangeInput = document.getElementById("edit-progress-range");
    const numInput = document.getElementById("edit-progress-num");
    rangeInput?.addEventListener("input", () => {
      if (numInput) numInput.value = rangeInput.value;
    });
    numInput?.addEventListener("input", () => {
      if (rangeInput) rangeInput.value = numInput.value;
    });

    document.getElementById("cancel-edit-btn")?.addEventListener("click", () => {
      state.drawerEditing = false;
      state.drawerStatusMsg = null;
      renderDrawer(state.data);
    });

    document.getElementById("close-drawer-btn")?.addEventListener("click", () => {
      state.drawerEditing = false;
      state.drawerOpen = false;
      renderDrawer(state.data);
    });

    document.getElementById("drawer-edit-form")?.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const fd = new FormData(ev.currentTarget);
      const payload = {
        notionPageId: item.notionPageId,
        title: String(fd.get("title") || "").trim(),
        status: String(fd.get("status") || ""),
        startDate: String(fd.get("startDate") || ""),
        endDate: String(fd.get("endDate") || ""),
        whatWasDone: String(fd.get("whatWasDone") || ""),
        whatIsMissing: String(fd.get("whatIsMissing") || ""),
        objective: String(fd.get("objective") || ""),
      };
      if (hasProjectEdit) {
        payload.projectPageId = proj.notionPageId;
        payload.projectProgress = Number(fd.get("projectProgress"));
        payload.pendingDecision = String(fd.get("pendingDecision") || "");
      }

      state.drawerSaving = true;
      state.drawerStatusMsg = null;
      renderDrawer(state.data);

      try {
        const resp = await fetch("/api/update-item", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const result = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          throw new Error(result.error || `Error HTTP ${resp.status}`);
        }
        state.drawerSaving = false;
        state.drawerEditing = false;
        state.drawerStatusMsg = { type: "success", text: "✓ Cambios guardados en Notion" };
        await loadRoadmap();
      } catch (err) {
        state.drawerSaving = false;
        state.drawerStatusMsg = { type: "error", text: err.message };
        renderDrawer(state.data);
      }
    });
    return;
  }

  const doneHtml = (item.whatWasDone || []).map((t) => `<li>${escapeHtml(t)}</li>`).join("");
  const missingHtml = (item.whatIsMissing || []).map((t) => `<li>${escapeHtml(t)}</li>`).join("");
  const decisionHtml = proj?.pendingDecision
    ? `<div class="drawer-decision-alert"><strong>⚡ Decisión requerida en Dirección</strong>${escapeHtml(proj.pendingDecision)}</div>`
    : "";

  drawer.innerHTML = `
    <div class="drawer-anim">
      <div class="drawer-top">
        <span class="project-chip">${item.projectIcon || "✨"} ${escapeHtml(item.project)}</span>
        <div class="drawer-top-actions">
          ${
            canEdit
              ? `<button type="button" class="drawer-edit-btn" id="edit-drawer-btn" title="Editar y guardar en Notion">✎ Editar</button>`
              : `<span class="drawer-readonly-tag" title="Ítem estimado local (sin ficha aún en Notion)">Estimado</span>`
          }
          <button type="button" class="drawer-close" id="close-drawer-btn" title="Cerrar panel (Esc)">✕</button>
        </div>
      </div>
      ${statusBanner}
      <h2 class="drawer-title">${escapeHtml(item.title)}</h2>
      <div class="drawer-meta">
        <span class="drawer-date">📅 ${escapeHtml(item.periodLabel)}</span>
        <span class="status-badge status-badge--${meta.cls}">${meta.icon} ${escapeHtml(item.status)}</span>
      </div>
      ${decisionHtml}
      <div class="drawer-section">
        <h3><span style="color:var(--green-main)">✅</span> Qué se hizo en este sprint</h3>
        <ul>${doneHtml || "<li>Sin novedades registradas.</li>"}</ul>
      </div>
      <div class="drawer-section">
        <h3><span style="color:var(--blue-main)">➡️</span> Qué falta / próximo paso</h3>
        <ul>${missingHtml || "<li>Sin pendientes registrados.</li>"}</ul>
      </div>
      <div class="drawer-section">
        <h3><span style="color:var(--purple-main)">🎯</span> Objetivo del sprint</h3>
        <p>${escapeHtml(item.objective || "Por definir")}</p>
      </div>
      <div class="drawer-links">
        ${
          item.notionUrl
            ? `<a class="drawer-link" href="${escapeHtml(item.notionUrl)}" target="_blank" rel="noopener noreferrer">Ficha en Notion ↗</a>`
            : ""
        }
        ${
          item.operativeUrl
            ? `<a class="drawer-link" href="${escapeHtml(item.operativeUrl)}" target="_blank" rel="noopener noreferrer">Operaciones ↗</a>`
            : ""
        }
      </div>
    </div>
  `;

  document.getElementById("edit-drawer-btn")?.addEventListener("click", () => {
    state.drawerEditing = true;
    state.drawerStatusMsg = null;
    renderDrawer(state.data);
  });

  document.getElementById("close-drawer-btn")?.addEventListener("click", () => {
    state.drawerOpen = false;
    state.drawerEditing = false;
    renderDrawer(state.data);
  });
}

function renderAllFull() {
  const data = state.data;
  if (!data) return;

  renderHeader(data);
  renderKpis(data);
  buildOverviewMatrix(data);
  renderByProject(data, getVisibleWeeks());
  renderMilestones(data);
  renderDrawer(data);
  syncViewVisibility();
}

function syncViewVisibility() {
  const overviewEl = document.getElementById("overview-card");
  const byProjEl = document.getElementById("by-project-list");
  overviewEl.classList.toggle("is-hidden", state.activeView !== "overview");
  byProjEl.classList.toggle("is-hidden", state.activeView !== "by-project");

  document.querySelectorAll(".tab-btn").forEach((btn) => {
    const active = btn.dataset.view === state.activeView;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", String(active));
  });

  document.querySelectorAll(".focus-pill").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.filter === state.focusFilter);
  });

  const shell = document.getElementById("app-shell");
  const pBtn = document.getElementById("present-btn");
  shell?.classList.toggle("is-presenting", state.presenting);
  if (pBtn) {
    pBtn.classList.toggle("is-active", state.presenting);
    pBtn.textContent = state.presenting ? "✕ Salir presentación" : "⛶ Presentar";
  }
}

function slideWeeks(delta) {
  const maxStart = MAX_WEEK_OFFSET - state.horizonWeeks + 1;
  const next = Math.max(MIN_WEEK_OFFSET, Math.min(maxStart, state.windowStartOffset + delta));
  if (next !== state.windowStartOffset) {
    state.windowStartOffset = next;
    updateWeekNavAndSlide();
  }
}

document.addEventListener("click", (e) => {
  const tabBtn = e.target.closest(".tab-btn");
  if (tabBtn) {
    state.activeView = tabBtn.dataset.view;
    syncViewVisibility();
    if (state.activeView === "by-project" && state.data) {
      renderByProject(state.data, getVisibleWeeks());
    }
    return;
  }

  const filterBtn = e.target.closest(".focus-pill");
  if (filterBtn) {
    state.focusFilter = filterBtn.dataset.filter;
    syncViewVisibility();
    syncSelectionAndFilterClasses();
    if (state.activeView === "by-project" && state.data) {
      renderByProject(state.data, getVisibleWeeks());
    }
    return;
  }

  const itemBtn = e.target.closest("[data-item-id]");
  if (itemBtn) {
    state.selectedItemId = itemBtn.dataset.itemId;
    state.drawerOpen = true;
    state.drawerEditing = false;
    state.drawerStatusMsg = null;
    syncSelectionAndFilterClasses();
    renderDrawer(state.data);
    return;
  }

  const projBtn = e.target.closest("[data-project-id]");
  if (projBtn && state.data) {
    const proj = state.data.projects.find((p) => p.id === projBtn.dataset.projectId);
    if (proj) {
      const firstReal = Object.values(state.data.items).find(
        (it) => (it.project || "").toLowerCase() === proj.name.toLowerCase()
      );
      if (firstReal) {
        state.selectedItemId = firstReal.id;
        state.drawerOpen = true;
        state.drawerEditing = false;
        state.drawerStatusMsg = null;
        syncSelectionAndFilterClasses();
        renderDrawer(state.data);
      }
    }
  }
});

document.getElementById("prev-week-btn")?.addEventListener("click", () => slideWeeks(-1));
document.getElementById("next-week-btn")?.addEventListener("click", () => slideWeeks(1));
document.getElementById("today-week-btn")?.addEventListener("click", () => {
  state.windowStartOffset = DEFAULT_WINDOW_START;
  updateWeekNavAndSlide();
});

document.getElementById("horizon-select")?.addEventListener("change", (e) => {
  state.horizonWeeks = Number(e.target.value) || 6;
  updateWeekNavAndSlide();
});

document.getElementById("present-btn")?.addEventListener("click", () => {
  state.presenting = !state.presenting;
  syncViewVisibility();
});

// Keyboard shortcuts for smooth live presentation
document.addEventListener("keydown", (e) => {
  if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT" || e.target.tagName === "TEXTAREA") return;
  if (e.key === "ArrowLeft") {
    e.preventDefault();
    slideWeeks(-1);
  } else if (e.key === "ArrowRight") {
    e.preventDefault();
    slideWeeks(1);
  } else if (e.key === "Escape" && state.drawerOpen) {
    state.drawerOpen = false;
    renderDrawer(state.data);
  } else if (e.key.toLowerCase() === "p") {
    state.presenting = !state.presenting;
    syncViewVisibility();
  }
});

async function loadRoadmap() {
  state.allWeeks = buildCalendarWeeks();
  const res = await fetch("/api/roadmap", { cache: "no-store" });
  state.data = await res.json();
  if (!state.data.items?.[state.selectedItemId]) {
    const firstId = Object.keys(state.data.items || {})[0];
    state.selectedItemId = firstId || null;
  }
  renderAllFull();
}

document.getElementById("refresh-btn")?.addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  btn.textContent = "↻ Actualizando...";
  try {
    await loadRoadmap();
  } finally {
    btn.disabled = false;
    btn.textContent = "↻ Actualizar";
  }
});

loadRoadmap();
