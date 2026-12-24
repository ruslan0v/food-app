(function () {
  "use strict";

  const M = window.FoodModel;
  const LS_CONFIG = "food_pwa_config_v1";
  const LS_STATE = "food_pwa_state_v1";
  const LS_SHA = "food_pwa_sha_v1";
  const LS_THEME = "food_pwa_theme_v1";
  const LS_PENDING = "food_pwa_pending_v1";
  const DATA_PATH = "data.json";
  const API_VERSION = "2022-11-28";

  const ICON_CHECK = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg>`;
  const ICON_MINUS = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14"/></svg>`;
  const ICON_PLUS = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>`;
  const ICON_X = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>`;
  const ICON_UP = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg>`;
  const ICON_DOWN = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>`;
  const ICON_TRASH = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12"/></svg>`;

  const $ = (id) => document.getElementById(id);

  let config = null;
  let state = null;
  let fileSha = null;
  let activeTab = "today";
  let editMode = false;
  let selectedDate = toIsoDate(new Date());
  let shopFilter = "all"; // all | buy
  let cookExpanded = false;
  let pendingSync = false;
  let syncStatus = "idle"; // idle | syncing | synced | offline | error
  let pushTimer = null;
  let toastTimer = null;
  let toastActionHandler = null;

  // --- Utilities ---
  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function renderMealThumb(meal, index, cls) {
    const src = M.resolveMealImageSrc(meal, index);
    if (!src) return "";
    return `<img class="${cls}" src="${escapeHtml(src)}" alt="" loading="lazy" onerror="this.closest('.meal,.meal-edit-row')?.classList.add('no-img');this.remove();">`;
  }

  function buildImagePickerHtml(selectedId, customUrl) {
    const tiles = M.MEAL_IMAGES.map((img) => `
      <button type="button" class="img-tile ${selectedId === img.id ? "active" : ""}" data-img-pick="${img.id}" title="${escapeHtml(img.label)}" aria-label="${escapeHtml(img.label)}" aria-pressed="${selectedId === img.id}">
        <img src="${escapeHtml(img.src)}" alt="">
      </button>
    `).join("");
    const noneTile = `<button type="button" class="img-tile ${selectedId === "none" ? "active" : ""}" data-img-pick="none" title="Без картинки" aria-label="Без картинки" aria-pressed="${selectedId === "none"}">Без</button>`;
    return `
      <div class="field">
        <span class="field-lbl">Иллюстрация</span>
        <div class="img-picker">${tiles}${noneTile}</div>
        <input id="imgCustomUrl" class="input input-sm input-mono" type="url" value="${escapeHtml(customUrl || "")}" placeholder="Или своя https:// ссылка на фото">
        <span class="img-picker-note">Если не выбирать, подберётся автоматически по названию</span>
      </div>`;
  }

  function bindImagePicker(container, pickerState) {
    const urlInp = container.querySelector("#imgCustomUrl");
    const syncActive = () => {
      container.querySelectorAll("[data-img-pick]").forEach((btn) => {
        const on = btn.dataset.imgPick === pickerState.value;
        btn.classList.toggle("active", on);
        btn.setAttribute("aria-pressed", String(on));
      });
    };
    container.querySelectorAll("[data-img-pick]").forEach((btn) => {
      btn.onclick = () => {
        pickerState.value = btn.dataset.imgPick;
        if (urlInp) urlInp.value = "";
        syncActive();
      };
    });
    if (urlInp) {
      urlInp.addEventListener("input", () => {
        const raw = urlInp.value.trim();
        if (raw) {
          pickerState.value = "";
          syncActive();
        }
      });
    }
  }

  function getPickedImageValue(container, pickerState) {
    const urlInp = container.querySelector("#imgCustomUrl");
    const rawUrl = urlInp ? urlInp.value.trim() : "";
    if (rawUrl) {
      return M.isSafeImageUrl(rawUrl) ? rawUrl : null;
    }
    return pickerState.value || "";
  }

  function toIsoDate(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function parseIsoDate(iso) {
    const [y, m, d] = String(iso || "").split("-").map(Number);
    if (!y || !m || !d) return new Date();
    return new Date(y, m - 1, d);
  }

  function shiftIsoDate(iso, days) {
    const dt = parseIsoDate(iso);
    dt.setDate(dt.getDate() + days);
    return toIsoDate(dt);
  }

  function formatShortDate(iso) {
    const today = toIsoDate(new Date());
    if (iso === today) return "Сегодня";
    if (iso === shiftIsoDate(today, -1)) return "Вчера";
    if (iso === shiftIsoDate(today, 1)) return "Завтра";
    const dt = parseIsoDate(iso);
    const months = ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
    return `${dt.getDate()} ${months[dt.getMonth()]}`;
  }

  function fmtInt(n) {
    return Math.round(Number(n) || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, "\u00A0");
  }

  function utf8ToBase64(text) {
    const bytes = new TextEncoder().encode(text);
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  function base64ToUtf8(b64) {
    const clean = String(b64 || "").replace(/\s+/g, "");
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder("utf-8").decode(bytes);
  }

  function snapshotState() {
    return JSON.stringify(state);
  }

  function showToast(msg, actionLabel, onAction) {
    const el = $("toast");
    const txt = $("toastText");
    const act = $("toastAction");
    if (!el || !txt || !act) return;
    txt.textContent = msg;
    if (actionLabel && typeof onAction === "function") {
      act.textContent = actionLabel;
      act.hidden = false;
      toastActionHandler = onAction;
    } else {
      act.hidden = true;
      toastActionHandler = null;
    }
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
      toastActionHandler = null;
    }, actionLabel ? 4200 : 2600);
  }

  function commitWithUndo(msg, prevSnapshot) {
    commitChange();
    showToast(msg, "Отменить", () => {
      state = M.migrateState(JSON.parse(prevSnapshot));
      commitChange();
    });
  }

  // --- Theme ---
  function applyTheme(mode) {
    const m = mode || localStorage.getItem(LS_THEME) || "auto";
    localStorage.setItem(LS_THEME, m);
    if (m === "light" || m === "dark") {
      document.documentElement.setAttribute("data-theme", m);
    } else {
      document.documentElement.removeAttribute("data-theme");
    }
  }

  // --- Local Storage ---
  function loadLocal() {
    try {
      const cfgRaw = localStorage.getItem(LS_CONFIG);
      config = cfgRaw ? JSON.parse(cfgRaw) : null;
      const stateRaw = localStorage.getItem(LS_STATE);
      state = stateRaw ? M.migrateState(JSON.parse(stateRaw)) : null;
      fileSha = localStorage.getItem(LS_SHA) || null;
      pendingSync = localStorage.getItem(LS_PENDING) === "1";
    } catch {
      config = null;
      state = null;
      fileSha = null;
      pendingSync = false;
    }
  }

  function saveLocal() {
    if (config) localStorage.setItem(LS_CONFIG, JSON.stringify(config));
    if (state) localStorage.setItem(LS_STATE, JSON.stringify(state));
    if (fileSha) localStorage.setItem(LS_SHA, fileSha);
    localStorage.setItem(LS_PENDING, pendingSync ? "1" : "0");
  }

  function clearLocalAndLogout() {
    clearTimeout(pushTimer);
    localStorage.removeItem(LS_CONFIG);
    localStorage.removeItem(LS_STATE);
    localStorage.removeItem(LS_SHA);
    localStorage.removeItem(LS_PENDING);
    config = null;
    state = null;
    fileSha = null;
    editMode = false;
    pendingSync = false;
    syncStatus = "idle";
    closeModal();
    renderRoot();
  }

  // --- GitHub Contents API + Diagnostics ---
  function ghUrl() {
    return `https://api.github.com/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}/contents/${DATA_PATH}`;
  }

  function ghHeaders(extra) {
    return Object.assign({
      "Authorization": `Bearer ${config.token}`,
      "Accept": "application/vnd.github+json",
      "X-GitHub-Api-Version": API_VERSION
    }, extra || {});
  }

  async function diagnoseAccessFailure(statusCode) {
    try {
      const uRes = await fetch("https://api.github.com/user", {
        method: "GET",
        headers: ghHeaders(),
        cache: "no-store"
      });
      if (uRes.status === 401) {
        return "Токен недействителен или скопирован не полностью";
      }
      const uData = uRes.ok ? await uRes.json() : null;
      const loginHint = uData && uData.login ? ` (аккаунт ${uData.login})` : "";

      const rRes = await fetch(
        `https://api.github.com/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}`,
        { method: "GET", headers: ghHeaders(), cache: "no-store" }
      );
      if (rRes.status === 404) {
        return `Токен рабочий${loginHint}, но репозиторий ${config.owner}/${config.repo} не найден или не выбран в настройках токена`;
      }
      if (rRes.status === 403) {
        return `Доступ к ${config.owner}/${config.repo} запрещён — проверьте срок действия и права токена`;
      }
      if (rRes.ok && (statusCode === 403 || statusCode === 404)) {
        return `Репозиторий ${config.owner}/${config.repo} доступен${loginHint}, но нет права Contents: Read and write либо отсутствует файл data.json`;
      }
    } catch {
      // fallback below
    }
    return `Не удалось открыть ${config.owner}/${config.repo}/${DATA_PATH} (код ${statusCode})`;
  }

  async function pullFromGitHub(silent) {
    if (!config) return false;
    if (!navigator.onLine) {
      syncStatus = "offline";
      updateHeaderControls();
      return false;
    }
    syncStatus = "syncing";
    updateHeaderControls();
    try {
      const res = await fetch(`${ghUrl()}?t=${Date.now()}`, {
        method: "GET",
        headers: ghHeaders(),
        cache: "no-store"
      });
      if (!res.ok) {
        const msg = await diagnoseAccessFailure(res.status);
        throw new Error(msg);
      }
      const payload = await res.json();
      const parsed = JSON.parse(base64ToUtf8(payload.content));
      if (!parsed || typeof parsed !== "object" || !parsed.menus || !parsed.shopping) {
        throw new Error("Некорректный формат файла data.json");
      }
      state = M.migrateState(parsed);
      fileSha = payload.sha || null;
      pendingSync = false;
      saveLocal();
      syncStatus = "synced";
      updateHeaderControls();
      renderApp();
      if (!silent) showToast("Данные обновлены");
      return true;
    } catch (err) {
      syncStatus = navigator.onLine ? "error" : "offline";
      updateHeaderControls();
      if (!silent) showToast(err.message || "Не удалось загрузить данные");
      throw err;
    }
  }

  async function pushToGitHub(isRetry) {
    if (!config || !state) return false;
    if (!navigator.onLine) {
      pendingSync = true;
      syncStatus = "offline";
      saveLocal();
      updateHeaderControls();
      return false;
    }
    syncStatus = "syncing";
    updateHeaderControls();
    state.updatedAt = new Date().toISOString();
    saveLocal();
    const contentB64 = utf8ToBase64(JSON.stringify(state, null, 2) + "\n");
    try {
      const body = {
        message: "sync: update nutrition data",
        content: contentB64
      };
      if (fileSha) body.sha = fileSha;
      const res = await fetch(ghUrl(), {
        method: "PUT",
        headers: ghHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(body)
      });
      if ((res.status === 409 || res.status === 422) && !isRetry) {
        const latestRes = await fetch(`${ghUrl()}?t=${Date.now()}`, {
          method: "GET",
          headers: ghHeaders(),
          cache: "no-store"
        });
        if (latestRes.ok) {
          const latest = await latestRes.json();
          fileSha = latest.sha || fileSha;
          saveLocal();
          return pushToGitHub(true);
        }
      }
      if (!res.ok) {
        const msg = await diagnoseAccessFailure(res.status);
        throw new Error(msg);
      }
      const saved = await res.json();
      fileSha = saved.content && saved.content.sha ? saved.content.sha : fileSha;
      pendingSync = false;
      saveLocal();
      syncStatus = "synced";
      updateHeaderControls();
      return true;
    } catch (err) {
      pendingSync = true;
      syncStatus = navigator.onLine ? "error" : "offline";
      saveLocal();
      updateHeaderControls();
      showToast(navigator.onLine ? (err.message || "Ошибка синхронизации") : "Сохранено офлайн");
      return false;
    }
  }

  function commitChange() {
    pendingSync = true;
    saveLocal();
    renderApp();
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => { pushToGitHub(false); }, 850);
  }

  function updateHeaderControls() {
    const editBtn = $("editModeBtn");
    if (editBtn) {
      const canEdit = activeTab === "today" || activeTab === "shop";
      editBtn.hidden = !canEdit;
      editBtn.classList.toggle("active", editMode && canEdit);
      editBtn.setAttribute("aria-pressed", String(editMode && canEdit));
    }

    const btn = $("syncBtn");
    if (!btn) return;
    btn.classList.remove("syncing", "synced", "pending", "error");
    if (syncStatus === "syncing") {
      btn.classList.add("syncing", "pending");
      btn.title = "Синхронизация…";
    } else if (syncStatus === "offline" || pendingSync) {
      btn.classList.add("pending");
      btn.title = navigator.onLine ? "Есть несохранённые изменения" : "Офлайн-режим";
    } else if (syncStatus === "error") {
      btn.classList.add("error");
      btn.title = "Ошибка синхронизации — нажмите для повтора";
    } else if (syncStatus === "synced") {
      btn.classList.add("synced");
      btn.title = "Синхронизировано с GitHub";
    } else {
      btn.title = "Синхронизировать с GitHub";
    }
  }

  // --- Domain Helpers ---
  function getCycleInfo(isoDate) {
    const days = state.cycleDays;
    const start = parseIsoDate(state.profile.cycleStartDate || isoDate);
    const cur = parseIsoDate(isoDate);
    const diffDays = Math.round((cur.getTime() - start.getTime()) / 86400000);
    const len = days.length;
    const idx = ((diffDays % len) + len) % len;
    const blockStart = shiftIsoDate(isoDate, -idx);
    return { index: idx, info: days[idx], blockStart, length: len };
  }

  function resolveMenu(cycleInfo, log) {
    const keys = M.getMenuKeys(state);
    const chosenKey = log.menuOverride && state.menus[log.menuOverride]
      ? log.menuOverride
      : (state.profile.phase === 1 && state.menus.phase1 ? "phase1" : cycleInfo.menuKey);
    return state.menus[chosenKey] || state.menus[keys[0]];
  }

  function peekDayPips(isoDate) {
    const cs = getCycleInfo(isoDate);
    const log = state.dailyLogs && state.dailyLogs[isoDate];
    const menu = resolveMenu(cs.info, log || {});
    const doneSet = new Set((log && Array.isArray(log.completedMealIds)) ? log.completedMealIds : []);
    return menu.meals.slice(0, 6).map((m) => doneSet.has(m.id));
  }

  function computeWeekStats() {
    const startW = Number(state.profile.startWeight) || 0;
    const weeks = Array.isArray(state.weeks) ? state.weeks : [];
    let prevAvg = null;
    const rows = weeks.map((w, idx) => {
      const vals = (Array.isArray(w.weights) ? w.weights : []).filter((n) => typeof n === "number" && !Number.isNaN(n));
      const avg = vals.length ? Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2)) : null;
      const delta = avg !== null ? (idx === 0 ? Number((avg - startW).toFixed(2)) : (prevAvg !== null ? Number((avg - prevAvg).toFixed(2)) : null)) : null;
      if (avg !== null) prevAvg = avg;
      return Object.assign({}, w, { avg, delta, vals });
    });

    const filled = rows.filter((r) => r.avg !== null);
    const current = filled.length ? filled[filled.length - 1].avg : startW;
    const gain = Number((current - startW).toFixed(2));
    const hm = (Number(state.profile.heightCm) || 180) / 100;
    const bmi = Number((current / (hm * hm)).toFixed(1));

    let statusTitle = "Нужно 3–4 утренних замера";
    let statusDesc = "Ориентируйтесь на среднее за неделю, а не на один день";
    if (filled.length >= 1) {
      const last = filled[filled.length - 1];
      if (last.week <= 2) {
        statusTitle = `Неделя ${last.week}: адаптация`;
        statusDesc = "Закрепляем режим питания без резких правок калорий";
      } else if (last.week === 3) {
        statusTitle = "Неделя 3: переход на профицит";
        statusDesc = "Небольшой скачок за счёт воды в мышцах — это норма";
      } else if (filled.length >= 2) {
        const prev = filled[filled.length - 2];
        const minR = Number(state.profile.targetRateMin ?? 0.25);
        const maxR = Number(state.profile.targetRateMax ?? 0.45);
        if (last.delta !== null && prev.delta !== null && last.delta < 0.15 && prev.delta < 0.15) {
          statusTitle = "Темп ниже цели 2 недели подряд";
          statusDesc = "Добавьте 180–200 ккал/день простым перекусом или порцией крупы";
        } else if (last.delta !== null && prev.delta !== null && last.delta > 0.5 && prev.delta > 0.5) {
          statusTitle = "Темп выше цели 2 недели подряд";
          statusDesc = "Убавьте ~150 ккал/день за счёт масла, сладкого или хлеба";
        } else if (last.delta !== null && last.delta >= minR && last.delta <= maxR) {
          statusTitle = `Темп +${last.delta.toFixed(2)} кг/нед — в целевой зоне`;
          statusDesc = `Держим текущие ~${fmtInt(last.planKcal)} ккал/день`;
        } else if (last.delta !== null) {
          const sign = last.delta >= 0 ? "+" : "";
          statusTitle = `К прошлой неделе: ${sign}${last.delta.toFixed(2)} кг`;
          statusDesc = "Оценивайте тренд по двум неделям подряд";
        }
      }
    }

    return { rows, filled, current, gain, bmi, statusTitle, statusDesc };
  }

  function buildWeightSvg(filled) {
    if (!filled.length) {
      return `<div class="chart-empty">График появится после первого замера веса</div>`;
    }
    const W = 360, H = 196, padL = 44, padR = 20, padT = 24, padB = 30;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const vals = filled.map((d) => d.avg);
    let minV = Math.min(...vals);
    let maxV = Math.max(...vals);
    if (maxV - minV < 0.8) {
      const mid = (maxV + minV) / 2;
      minV = mid - 0.5;
      maxV = mid + 0.5;
    } else {
      const margin = (maxV - minV) * 0.18;
      minV -= margin;
      maxV += margin;
    }

    const xAt = (i) => filled.length === 1 ? padL + plotW / 2 : padL + (i / (filled.length - 1)) * plotW;
    const yAt = (v) => padT + (1 - (v - minV) / (maxV - minV)) * plotH;

    let grid = "";
    for (let g = 0; g <= 3; g++) {
      const y = padT + (g / 3) * plotH;
      const v = maxV - (g / 3) * (maxV - minV);
      grid += `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="${g === 3 ? "var(--line-strong)" : "var(--line)"}" stroke-width="1"/>`;
      grid += `<text x="${padL - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" font-family="var(--font-mono)" font-size="10.5" fill="var(--text-3)">${v.toFixed(1)}</text>`;
    }

    const pts = filled.map((d, i) => [xAt(i), yAt(d.avg)]);
    const polyLine = pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
    const area = `${polyLine} ${pts[pts.length - 1][0].toFixed(1)},${padT + plotH} ${pts[0][0].toFixed(1)},${padT + plotH}`;

    let nodes = "";
    const labelStep = filled.length > 7 ? 2 : 1;
    filled.forEach((d, i) => {
      const [cx, cy] = pts[i];
      const isLast = i === filled.length - 1;
      nodes += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${isLast ? 5 : 4}" fill="${isLast ? "var(--accent)" : "var(--surface)"}" stroke="var(--accent)" stroke-width="2"/>`;
      if (i % labelStep === 0 || isLast) {
        nodes += `<text x="${cx.toFixed(1)}" y="${(cy - 10).toFixed(1)}" text-anchor="middle" font-family="var(--font-mono)" font-size="10.5" font-weight="${isLast ? "500" : "400"}" fill="${isLast ? "var(--text)" : "var(--text-2)"}">${d.avg.toFixed(1)}</text>`;
        nodes += `<text x="${cx.toFixed(1)}" y="${H - 8}" text-anchor="middle" font-family="var(--font-mono)" font-size="10.5" fill="${isLast ? "var(--text)" : "var(--text-3)"}">Н${d.week}</text>`;
      }
    });

    return `<svg viewBox="0 0 ${W} ${H}" style="display:block;width:100%;height:auto;">
      ${grid}
      ${filled.length > 1 ? `<polygon points="${area}" fill="var(--accent)" fill-opacity="0.12"/>` : ""}
      ${filled.length > 1 ? `<polyline points="${polyLine}" fill="none" stroke="var(--accent)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>` : ""}
      ${nodes}
    </svg>`;
  }

  // --- Render Root & Tabs ---
  function renderRoot() {
    if (!config || !state) {
      $("authView").hidden = false;
      $("appView").hidden = true;
      return;
    }
    $("authView").hidden = true;
    $("appView").hidden = false;
    renderApp();
  }

  function renderApp() {
    if (!state) return;
    updateHeaderControls();

    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.tab === activeTab);
    });
    $("tabToday").hidden = activeTab !== "today";
    $("tabWeight").hidden = activeTab !== "weight";
    $("tabShop").hidden = activeTab !== "shop";

    if (activeTab === "today") renderToday();
    if (activeTab === "weight") renderWeight();
    if (activeTab === "shop") renderShop();
  }

  // --- TAB 1: Today ---
  function renderToday() {
    const cycleState = getCycleInfo(selectedDate);
    const cycle = cycleState.info;
    const days = state.cycleDays;
    const log = M.ensureDayLog(state, selectedDate);
    const menu = resolveMenu(cycle, log);
    const menuKeys = M.getMenuKeys(state);
    const todayIso = toIsoDate(new Date());

    $("headerTitle").textContent = `${formatShortDate(selectedDate)} · ${cycle.code}`;
    const shiftStr = cycle.isShift ? (cycle.shiftLabel ? `Смена ${cycle.shiftLabel}` : "Смена") : "Выходной";
    $("headerMeta").textContent = `${shiftStr} · ${menu.shortName}`;

    // Dynamic cycle strip
    const stripHtml = days.map((d, i) => {
      const iso = shiftIsoDate(cycleState.blockStart, i);
      const dayNum = parseIsoDate(iso).getDate();
      const pips = peekDayPips(iso).map((on) => `<span class="cycle-pip ${on ? "on" : ""}"></span>`).join("");
      return `<button type="button" class="cycle-day ${i === cycleState.index ? "active" : ""}" data-cycle-date="${iso}" aria-label="${escapeHtml(d.label)}">
        <span class="cycle-code">${escapeHtml(d.code)}</span>
        <span class="cycle-date">${dayNum}</span>
        <span class="cycle-pips" aria-hidden="true">${pips}</span>
      </button>`;
    }).join("");

    // Totals (template completed + extra completed)
    const doneSet = new Set(log.completedMealIds);
    let eatenKcal = 0, eatenP = 0, eatenF = 0, eatenC = 0, eatenCount = 0;
    let firstUnchecked = -1;
    menu.meals.forEach((m, i) => {
      if (doneSet.has(m.id)) {
        eatenKcal += m.kcal; eatenP += m.p; eatenF += m.f; eatenC += m.c; eatenCount++;
      } else if (firstUnchecked === -1) {
        firstUnchecked = i;
      }
    });
    const extras = log.extraMeals || [];
    let extraTotalDone = 0;
    extras.forEach((em) => {
      if (em.done !== false) {
        eatenKcal += em.kcal; eatenP += em.p; eatenF += em.f; eatenC += em.c; extraTotalDone++;
      }
    });

    const ratio = Math.max(0, Math.min(1, eatenKcal / (menu.kcal || 1)));
    const overrideVal = log.menuOverride && state.menus[log.menuOverride] ? log.menuOverride : "auto";

    // Edit banner
    const editBanner = editMode ? `
      <div class="edit-banner">
        <div class="edit-banner-head">
          <span class="edit-banner-title">Правка: ${escapeHtml(menu.shortName)}</span>
          <button type="button" id="exitEditBtn" class="btn-mini">Готово</button>
        </div>
        <div class="edit-actions-row">
          <button type="button" id="openCycleBtn" class="btn-mini">График цикла</button>
          <button type="button" id="openMenusBtn" class="btn-mini">Шаблоны меню</button>
          <button type="button" id="addTplMealBtn" class="btn-mini">+ В шаблон</button>
        </div>
      </div>` : "";

    // Template meals list (view vs edit)
    const mealCards = menu.meals.length
      ? menu.meals.map((m, i) => {
          const thumbHtml = renderMealThumb(m, i, "meal-thumb");
          const editThumbHtml = renderMealThumb(m, i, "meal-edit-thumb");
          if (editMode) {
            return `<div class="meal-edit-row">
              <button type="button" class="meal-edit-main" data-edit-meal="${escapeHtml(m.id)}">
                ${editThumbHtml}
                <span class="meal-edit-text">
                  <span class="meal-name">${escapeHtml(m.name)}</span>
                  <span class="meal-edit-meta">${m.time ? `${escapeHtml(m.time)} · ` : ""}${fmtInt(m.kcal)} ккал · ${m.p}/${m.f}/${m.c}</span>
                </span>
              </button>
              <div class="edit-ctrl-group">
                <button type="button" class="mini-icon-btn" data-move-meal="${escapeHtml(m.id)}" data-dir="-1" aria-label="Выше" ${i === 0 ? "disabled" : ""}>${ICON_UP}</button>
                <button type="button" class="mini-icon-btn" data-move-meal="${escapeHtml(m.id)}" data-dir="1" aria-label="Ниже" ${i === menu.meals.length - 1 ? "disabled" : ""}>${ICON_DOWN}</button>
                <button type="button" class="mini-icon-btn danger" data-del-meal="${escapeHtml(m.id)}" aria-label="Удалить">${ICON_TRASH}</button>
              </div>
            </div>`;
          }
          const done = doneSet.has(m.id);
          const isNext = !done && i === firstUnchecked;
          return `<button type="button" class="meal ${thumbHtml ? "" : "no-img"} ${done ? "done" : ""} ${isNext ? "next" : ""}" data-meal-id="${escapeHtml(m.id)}">
            <span class="chk ${done ? "checked" : ""}" aria-hidden="true">${ICON_CHECK}</span>
            ${thumbHtml}
            <span class="meal-mid">
              <span class="meal-name">${escapeHtml(m.name)}${isNext ? `<span class="meal-next-note">Далее</span>` : ""}</span>
              ${m.desc ? `<span class="meal-desc">${escapeHtml(m.desc)}</span>` : ""}
            </span>
            <span class="meal-right">
              <span class="meal-kcal">${fmtInt(m.kcal)}</span>
              ${m.time ? `<span class="meal-time">${escapeHtml(m.time)}</span>` : ""}
            </span>
          </button>`;
        }).join("")
      : `<div class="empty-state">В этом шаблоне пока нет приёмов пищи</div>`;

    // Extra daily meals section
    const extraHtml = extras.length ? `
      <div class="extra-section-lbl">Добавлено за день</div>
      <div class="meal-list">
        ${extras.map((em) => {
          const done = em.done !== false;
          const thumbHtml = renderMealThumb(em, 4, "meal-thumb");
          const editThumbHtml = renderMealThumb(em, 4, "meal-edit-thumb");
          if (editMode) {
            return `<div class="meal-edit-row">
              <div class="meal-edit-main">
                ${editThumbHtml}
                <span class="meal-edit-text">
                  <span class="meal-name">${escapeHtml(em.name)}</span>
                  <span class="meal-edit-meta">${em.time ? `${escapeHtml(em.time)} · ` : ""}${fmtInt(em.kcal)} ккал · ${em.p}/${em.f}/${em.c}</span>
                </span>
              </div>
              <button type="button" class="mini-icon-btn danger" data-del-extra="${escapeHtml(em.id)}" aria-label="Удалить">${ICON_TRASH}</button>
            </div>`;
          }
          return `<div class="meal meal-extra ${thumbHtml ? "" : "no-img"} ${done ? "done" : ""}">
            <button type="button" class="chk ${done ? "checked" : ""}" data-toggle-extra="${escapeHtml(em.id)}" aria-label="Отметить">${ICON_CHECK}</button>
            ${thumbHtml}
            <button type="button" class="meal-mid" style="text-align:left;" data-toggle-extra="${escapeHtml(em.id)}">
              <span class="meal-name">${escapeHtml(em.name)}</span>
              ${em.desc ? `<span class="meal-desc">${escapeHtml(em.desc)}</span>` : ""}
            </button>
            <span class="meal-right">
              <span class="meal-kcal">${fmtInt(em.kcal)}</span>
              ${em.time ? `<span class="meal-time">${escapeHtml(em.time)}</span>` : ""}
            </span>
            <button type="button" class="mini-icon-btn" style="width:28px;height:28px;" data-del-extra="${escapeHtml(em.id)}" aria-label="Удалить">${ICON_X}</button>
          </div>`;
        }).join("")}
      </div>` : "";

    // Batch cook card
    const batchText = menu.batchCook || (editMode ? "Добавьте заметку по готовке на 2 дня" : "");
    const showFullBatch = cycle.isCookDay || cookExpanded || editMode;
    const batchHtml = (!batchText && !editMode) ? "" : (showFullBatch
      ? `<div class="batch-box">
          <div style="min-width:0;flex:1;">
            <div class="batch-title">${cycle.isCookDay ? "Готовка на 2 дня" : "Состав готовой базы"}</div>
            <div class="batch-desc">${escapeHtml(batchText)}</div>
          </div>
          <div class="edit-ctrl-group">
            ${editMode
              ? `<button type="button" id="editMenuMetaBtn" class="btn-mini">Править</button>`
              : `<button type="button" id="openSwapsBtn" class="btn-mini">Замены</button>`}
          </div>
        </div>`
      : `<div class="batch-box compact">
          <button type="button" id="expandCookBtn" class="batch-title" style="text-align:left;flex:1;">Разогрев 2 мин · показать базу</button>
          <button type="button" id="openSwapsBtn" class="btn-mini">Замены</button>
        </div>`);

    const menuOptions = menuKeys.map((k) => {
      const m = state.menus[k];
      return `<option value="${escapeHtml(k)}" ${overrideVal === k ? "selected" : ""}>${escapeHtml(m.shortName)}</option>`;
    }).join("");

    const waterL = (log.waterMl / 1000).toFixed(2).replace(/\.00$/, ".0");

    $("tabToday").innerHTML = `
      ${editBanner}
      <div class="cycle-strip" role="tablist" aria-label="Дни цикла">${stripHtml}</div>

      <div class="date-bar">
        <div class="date-bar-left">
          <span class="app-meta">Приёмов: <span class="mono">${eatenCount}/${menu.meals.length}${extraTotalDone ? `+${extraTotalDone}` : ""}</span></span>
          ${selectedDate !== todayIso ? `<button type="button" id="goTodayBtn" class="btn-text">К сегодня</button>` : ""}
        </div>
        <select id="menuOverrideSel" class="menu-select" aria-label="Выбор меню на день">
          <option value="auto" ${overrideVal === "auto" ? "selected" : ""}>Авто (${escapeHtml((state.menus[state.profile.phase === 1 && state.menus.phase1 ? "phase1" : cycle.menuKey] || menu).shortName)})</option>
          ${menuOptions}
        </select>
      </div>

      <div class="card">
        <div class="progress-head">
          <span class="progress-title">Калории за день</span>
          <span class="progress-val"><span class="progress-kcal">${fmtInt(eatenKcal)}</span><span class="progress-total"> / ${fmtInt(menu.kcal)} ккал</span></span>
        </div>
        <div class="bar-track"><div class="bar-fill" style="transform:scaleX(${ratio.toFixed(4)})"></div></div>
        <div class="macro-row">
          <span>Б ${eatenP}/${menu.p} г</span>
          <span>Ж ${eatenF}/${menu.f} г</span>
          <span>У ${eatenC}/${menu.c} г</span>
        </div>
      </div>

      ${batchHtml}

      <div class="meal-list">${mealCards}</div>

      ${extraHtml}

      <button type="button" id="addExtraMealBtn" class="btn-dashed">${ICON_PLUS}<span>Свой приём на сегодня</span></button>

      ${editMode ? "" : `<div class="track-card">
        <div class="track-row">
          <div>
            <div class="track-title">Вода</div>
            <div class="track-sub">${waterL} / 2.0 л</div>
          </div>
          <div class="step-group">
            <button type="button" id="waterMinusBtn" class="btn-step" aria-label="Минус 250 мл">${ICON_MINUS}</button>
            <button type="button" id="waterPlusBtn" class="btn-step" aria-label="Плюс 250 мл">${ICON_PLUS}</button>
          </div>
        </div>
        <div class="track-row">
          <div>
            <div class="track-title">Креатин моногидрат</div>
            <div class="track-sub">5 г в день после еды</div>
          </div>
          <button type="button" id="creatineToggleBtn" class="chk ${log.creatine ? "checked" : ""}" aria-label="Отметить креатин">${ICON_CHECK}</button>
        </div>
      </div>`}
    `;

    // Wire events
    $("tabToday").querySelectorAll("[data-cycle-date]").forEach((btn) => {
      btn.onclick = () => { selectedDate = btn.dataset.cycleDate; cookExpanded = false; renderToday(); };
    });
    const goToday = $("goTodayBtn");
    if (goToday) goToday.onclick = () => { selectedDate = todayIso; cookExpanded = false; renderToday(); };
    const expandCook = $("expandCookBtn");
    if (expandCook) expandCook.onclick = () => { cookExpanded = true; renderToday(); };
    const openSwaps = $("openSwapsBtn");
    if (openSwaps) openSwaps.onclick = openSwapsModal;
    const editMetaBtn = $("editMenuMetaBtn");
    if (editMetaBtn) editMetaBtn.onclick = () => openMenuMetaModal(menu.key);
    const exitEdit = $("exitEditBtn");
    if (exitEdit) exitEdit.onclick = () => { editMode = false; renderApp(); };
    const openCycle = $("openCycleBtn");
    if (openCycle) openCycle.onclick = openCycleModal;
    const openMenus = $("openMenusBtn");
    if (openMenus) openMenus.onclick = openMenusModal;
    const addTplMeal = $("addTplMealBtn");
    if (addTplMeal) addTplMeal.onclick = () => openTemplateMealModal(menu.key, null);

    $("menuOverrideSel").onchange = (e) => {
      log.menuOverride = e.target.value === "auto" ? null : e.target.value;
      commitChange();
    };
    $("addExtraMealBtn").onclick = openExtraMealModal;

    // View mode toggles
    $("tabToday").querySelectorAll("[data-meal-id]").forEach((btn) => {
      btn.onclick = () => {
        const id = btn.dataset.mealId;
        const idx = log.completedMealIds.indexOf(id);
        if (idx >= 0) log.completedMealIds.splice(idx, 1);
        else log.completedMealIds.push(id);
        commitChange();
      };
    });
    $("tabToday").querySelectorAll("[data-toggle-extra]").forEach((btn) => {
      btn.onclick = () => {
        M.toggleExtraMeal(state, selectedDate, btn.dataset.toggleExtra);
        commitChange();
      };
    });
    $("tabToday").querySelectorAll("[data-del-extra]").forEach((btn) => {
      btn.onclick = () => {
        const prev = snapshotState();
        const removed = M.deleteExtraMeal(state, selectedDate, btn.dataset.delExtra);
        if (removed) commitWithUndo(`Удалён приём «${removed.name}»`, prev);
      };
    });

    // Edit mode meal controls
    $("tabToday").querySelectorAll("[data-edit-meal]").forEach((btn) => {
      btn.onclick = () => {
        const meal = menu.meals.find((x) => x.id === btn.dataset.editMeal);
        if (meal) openTemplateMealModal(menu.key, meal);
      };
    });
    $("tabToday").querySelectorAll("[data-move-meal]").forEach((btn) => {
      btn.onclick = () => {
        if (M.moveTemplateMeal(state, menu.key, btn.dataset.moveMeal, Number(btn.dataset.dir))) {
          commitChange();
        }
      };
    });
    $("tabToday").querySelectorAll("[data-del-meal]").forEach((btn) => {
      btn.onclick = () => {
        const prev = snapshotState();
        const removed = M.deleteTemplateMeal(state, menu.key, btn.dataset.delMeal);
        if (removed) commitWithUndo(`Удалено «${removed.name}»`, prev);
      };
    });

    const wMinus = $("waterMinusBtn");
    if (wMinus) wMinus.onclick = () => { log.waterMl = Math.max(0, log.waterMl - 250); commitChange(); };
    const wPlus = $("waterPlusBtn");
    if (wPlus) wPlus.onclick = () => { log.waterMl = Math.min(5000, log.waterMl + 250); commitChange(); };
    const crBtn = $("creatineToggleBtn");
    if (crBtn) crBtn.onclick = () => { log.creatine = !log.creatine; commitChange(); };
  }

  // --- TAB 2: Weight ---
  function renderWeight() {
    const stats = computeWeekStats();
    $("headerTitle").textContent = "Вес и динамика";
    $("headerMeta").textContent = "Утром натощак · 3–4 раза в неделю";

    const weekRows = stats.rows.slice().reverse().filter((r) => r.vals.length > 0 || r.week <= 4).map((w) => {
      const chips = w.vals.length
        ? w.vals.map((v, idx) => `<button type="button" class="w-chip" data-del-week="${w.week}" data-del-idx="${idx}" title="Удалить замер"><span>${v.toFixed(1)}</span>${ICON_X}</button>`).join("")
        : `<span class="w-stage">Нет замеров</span>`;
      const deltaTxt = w.delta === null ? (w.vals.length ? "База" : "—") : `${w.delta >= 0 ? "+" : ""}${w.delta.toFixed(2)} кг`;
      return `<div class="week-row">
        <div class="week-left">
          <div class="w-name">Неделя ${w.week} · <span class="mono">${fmtInt(w.planKcal)}</span> ккал</div>
          <div class="w-stage">${escapeHtml(w.stage)}</div>
          <div class="w-chips">${chips}</div>
        </div>
        <div class="week-right">
          <div class="w-avg">${w.avg !== null ? `${w.avg.toFixed(2)} кг` : "—"}</div>
          <div class="w-delta">${deltaTxt}</div>
        </div>
      </div>`;
    }).join("");

    const signGain = stats.gain >= 0 ? "+" : "";

    $("tabWeight").innerHTML = `
      <div class="toolbar-row">
        <span class="app-meta">Цель темпа: <span class="mono">+${state.profile.targetRateMin}..${state.profile.targetRateMax}</span> кг/нед</span>
        <button type="button" id="addWeightBtn" class="btn-primary" style="width:auto;min-height:36px;padding:6px 14px;font-size:13px;">Добавить замер</button>
      </div>

      <div class="kpi-grid">
        <div class="kpi-box">
          <div class="kpi-lbl">Средний, кг</div>
          <div class="kpi-num">${stats.current.toFixed(1)}</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-lbl">Прибавка, кг</div>
          <div class="kpi-num accent">${signGain}${stats.gain.toFixed(1)}</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-lbl">ИМТ</div>
          <div class="kpi-num">${stats.bmi.toFixed(1)}</div>
        </div>
      </div>

      <div class="status-banner">
        <div class="status-title">${escapeHtml(stats.statusTitle)}</div>
        <div class="status-desc">${escapeHtml(stats.statusDesc)}</div>
      </div>

      <div class="chart-card">
        <div class="chart-head">
          <span class="chart-title">Средний вес по неделям</span>
          <span class="chart-sub">кг</span>
        </div>
        ${buildWeightSvg(stats.filled)}
      </div>

      <div class="week-list">${weekRows}</div>
    `;

    $("addWeightBtn").onclick = openWeightModal;
    $("tabWeight").querySelectorAll("[data-del-week]").forEach((btn) => {
      btn.onclick = () => {
        const weekNum = Number(btn.dataset.delWeek);
        const delIdx = Number(btn.dataset.delIdx);
        const target = state.weeks.find((w) => w.week === weekNum);
        if (!target) return;
        const prev = snapshotState();
        const removed = target.weights[delIdx];
        target.weights.splice(delIdx, 1);
        commitWithUndo(`Удалён замер ${removed.toFixed(1)} кг`, prev);
      };
    });
  }

  // --- TAB 3: Shopping ---
  function renderShop() {
    const shop = state.shopping;
    const stores = shop.stores;
    const mode = shop.storeMode;
    const limit = Number(state.profile.budgetLimit) || 4000;

    $("headerTitle").textContent = state.profile.city ? `Закупки · ${state.profile.city}` : "Закупки";
    $("headerMeta").textContent = `Корзина на ${state.cycleDays.length} дн. цикла`;

    let total = 0, buyCount = 0, baseCount = 0;
    shop.items.forEach((it) => {
      if (!it.optional) baseCount++;
      if (it.status === "buy") {
        buyCount++;
        total += Number(it.prices && it.prices[mode]) || 0;
      }
    });
    const ratio = Math.max(0, Math.min(1, total / limit));

    const visibleItems = (!editMode && shopFilter === "buy")
      ? shop.items.filter((it) => it.status === "buy")
      : shop.items;

    const groups = [];
    const map = new Map();
    visibleItems.forEach((it) => {
      if (!map.has(it.dept)) {
        map.set(it.dept, []);
        groups.push(it.dept);
      }
      map.get(it.dept).push(it);
    });

    const editBanner = editMode ? `
      <div class="edit-banner">
        <div class="edit-banner-head">
          <span class="edit-banner-title">Правка списка покупок</span>
          <button type="button" id="exitShopEditBtn" class="btn-mini">Готово</button>
        </div>
        <div class="edit-actions-row">
          <button type="button" id="addShopItemBtn" class="btn-mini">+ Товар</button>
          <button type="button" id="openStoresBtn" class="btn-mini">Магазины</button>
          <button type="button" id="openBudgetBtn" class="btn-mini">Лимит ₽</button>
        </div>
      </div>` : "";

    const listHtml = groups.length
      ? groups.map((dept) => {
          const itemsHtml = map.get(dept).map((it) => {
            const price = Number(it.prices && it.prices[mode]) || 0;
            if (editMode) {
              return `<div class="meal-edit-row">
                <button type="button" class="meal-edit-main" data-edit-item="${escapeHtml(it.id)}">
                  <span class="meal-name">${escapeHtml(it.name)}</span>
                  <span class="meal-edit-meta">${it.qty ? `${escapeHtml(it.qty)} · ` : ""}${fmtInt(price)} ₽${it.optional ? " · опция" : ""}</span>
                </button>
                <button type="button" class="mini-icon-btn danger" data-del-item="${escapeHtml(it.id)}" aria-label="Удалить">${ICON_TRASH}</button>
              </div>`;
            }
            const isHave = it.status === "have";
            const isSkip = it.status === "skip";
            const rightHtml = isHave
              ? `<span class="have-chip">Дома</span>`
              : isSkip
                ? `<button type="button" class="price-chip" data-price-id="${escapeHtml(it.id)}">Опция</button>`
                : `<button type="button" class="price-chip" data-price-id="${escapeHtml(it.id)}">${fmtInt(price)} ₽</button>`;
            return `<div class="shop-item ${isHave ? "have" : ""} ${isSkip ? "skip" : ""}">
              <button type="button" class="shop-check-btn" data-toggle-id="${escapeHtml(it.id)}">
                <span class="chk ${isHave ? "checked" : ""}" aria-hidden="true">${ICON_CHECK}</span>
                <span class="shop-info">
                  <span class="shop-name">${escapeHtml(it.name)}</span>
                  ${it.qty ? `<span class="shop-qty">${escapeHtml(it.qty)}</span>` : ""}
                  ${it.hint ? `<span class="shop-hint">${escapeHtml(it.hint)}</span>` : ""}
                </span>
              </button>
              ${rightHtml}
            </div>`;
          }).join("");
          return `<div class="dept-lbl">${escapeHtml(dept)}</div>${itemsHtml}`;
        }).join("")
      : `<div class="empty-state">${editMode ? "Список пуст — нажмите «+ Товар»" : "Все позиции отмечены как имеющиеся дома"}</div>`;

    $("tabShop").innerHTML = `
      ${editBanner}
      <div class="seg" role="tablist" aria-label="Режим цен">
        ${stores.map((s) => `<button type="button" class="seg-btn ${mode === s.id ? "active" : ""}" data-store="${escapeHtml(s.id)}">${escapeHtml(s.name)}</button>`).join("")}
      </div>

      <div class="card">
        <div class="progress-head">
          <span class="progress-title">Прогноз чека (${buyCount} из ${baseCount} баз.)</span>
          <span class="progress-val"><span class="progress-kcal">${fmtInt(total)}</span><span class="progress-total"> ₽</span></span>
        </div>
        <div class="bar-track"><div class="bar-fill" style="transform:scaleX(${ratio.toFixed(4)})"></div></div>
        <div class="macro-row">
          <span>${total <= limit ? `Лимит ${fmtInt(limit)} ₽/нед` : `Выше лимита ${fmtInt(limit)} ₽`}</span>
          <span>≈ ${fmtInt(Math.round(total * 4.3))} ₽/мес</span>
        </div>
      </div>

      ${editMode ? "" : `<div class="toolbar-row">
        <div class="seg seg-2" style="padding:3px;border-radius:8px;flex:1;">
          <button type="button" class="seg-btn ${shopFilter === "all" ? "active" : ""}" data-filter="all" style="min-height:30px;padding:4px 8px;border-radius:6px;">Весь список</button>
          <button type="button" class="seg-btn ${shopFilter === "buy" ? "active" : ""}" data-filter="buy" style="min-height:30px;padding:4px 8px;border-radius:6px;">Купить (${buyCount})</button>
        </div>
        <button type="button" id="resetShopBtn" class="btn-mini" style="min-height:36px;">Сбросить</button>
      </div>`}

      ${listHtml}
    `;

    $("tabShop").querySelectorAll("[data-store]").forEach((btn) => {
      btn.onclick = () => { shop.storeMode = btn.dataset.store; commitChange(); };
    });

    if (editMode) {
      $("exitShopEditBtn").onclick = () => { editMode = false; renderApp(); };
      $("addShopItemBtn").onclick = () => openShopItemModal(null);
      $("openStoresBtn").onclick = openStoresModal;
      $("openBudgetBtn").onclick = openBudgetModal;
      $("tabShop").querySelectorAll("[data-edit-item]").forEach((btn) => {
        btn.onclick = () => {
          const it = shop.items.find((x) => x.id === btn.dataset.editItem);
          if (it) openShopItemModal(it);
        };
      });
      $("tabShop").querySelectorAll("[data-del-item]").forEach((btn) => {
        btn.onclick = () => {
          const prev = snapshotState();
          const removed = M.deleteShoppingItem(state, btn.dataset.delItem);
          if (removed) commitWithUndo(`Удалён товар «${removed.name}»`, prev);
        };
      });
    } else {
      $("tabShop").querySelectorAll("[data-filter]").forEach((btn) => {
        btn.onclick = () => { shopFilter = btn.dataset.filter; renderShop(); };
      });
      $("resetShopBtn").onclick = () => {
        shop.items.forEach((it) => { it.status = it.optional ? "skip" : "buy"; });
        shopFilter = "all";
        commitChange();
        showToast("Базовая корзина сброшена");
      };
      $("tabShop").querySelectorAll("[data-toggle-id]").forEach((btn) => {
        btn.onclick = () => {
          const it = shop.items.find((x) => x.id === btn.dataset.toggleId);
          if (!it) return;
          it.status = it.optional
            ? (it.status === "buy" ? "skip" : "buy")
            : (it.status === "buy" ? "have" : "buy");
          commitChange();
        };
      });
      $("tabShop").querySelectorAll("[data-price-id]").forEach((btn) => {
        btn.onclick = () => {
          const it = shop.items.find((x) => x.id === btn.dataset.priceId);
          if (it) openPriceModal(it);
        };
      });
    }
  }

  // --- Modals ---
  function openModal(title, html) {
    $("modalTitle").textContent = title;
    $("modalBody").innerHTML = html;
    $("modalBackdrop").hidden = false;
  }

  function closeModal() {
    $("modalBackdrop").hidden = true;
    $("modalBody").innerHTML = "";
  }

  function bindAutoKcal(pId, fId, cId, kcalId) {
    const pEl = $(pId), fEl = $(fId), cEl = $(cId), kEl = $(kcalId);
    if (!pEl || !fEl || !cEl || !kEl) return;
    let manualKcal = Boolean(kEl.value.trim());
    kEl.addEventListener("input", () => { manualKcal = Boolean(kEl.value.trim()); });
    const update = () => {
      if (manualKcal) return;
      const pv = pEl.value.trim(), fv = fEl.value.trim(), cv = cEl.value.trim();
      if (pv || fv || cv) kEl.placeholder = String(M.calcKcalFromMacros(pv, fv, cv));
      else kEl.placeholder = "Авто из Б/Ж/У";
    };
    [pEl, fEl, cEl].forEach((el) => el.addEventListener("input", update));
  }

  // 1. Extra daily meal + Quick meals library
  function openExtraMealModal() {
    const qm = state.quickMeals || [];
    const chipsHtml = qm.length ? `
      <div class="field">
        <span class="field-lbl">Быстрые блюда (тап — добавить на сегодня)</span>
        <div class="quick-chips">
          ${qm.map((q) => `
            <span class="quick-chip-wrap">
              <button type="button" class="quick-chip-add" data-qm-add="${escapeHtml(q.id)}">${escapeHtml(q.name)} · <span class="mono">${q.kcal}</span></button>
              <button type="button" class="quick-chip-del" data-qm-del="${escapeHtml(q.id)}" aria-label="Удалить">${ICON_X}</button>
            </span>
          `).join("")}
        </div>
      </div>` : "";

    openModal("Свой приём на сегодня", `
      ${chipsHtml}
      <form id="extraMealForm" class="auth-form">
        <label class="field">
          <span class="field-lbl">Название</span>
          <input id="emName" class="input" type="text" placeholder="Например, Шоколад или Творог с бананом" required>
        </label>
        <div class="seg seg-2" role="tablist" aria-label="Режим расчёта">
          <button type="button" class="seg-btn active" data-em-mode="per100">По весу (на 100 г)</button>
          <button type="button" class="seg-btn" data-em-mode="portion">За порцию</button>
        </div>
        <div id="emGramsBlock" class="field">
          <span class="field-lbl">Вес порции, г</span>
          <div class="weight-input-row">
            <input id="emGrams" class="input input-mono input-sm" type="text" inputmode="decimal" placeholder="100">
            <div class="gram-presets">
              ${[50, 100, 150, 200].map((g) => `<button type="button" class="gram-chip" data-gram-preset="${g}">${g}</button>`).join("")}
            </div>
          </div>
        </div>
        <div class="cycle-edit-sub">
          <label class="field">
            <span id="emKcalLbl" class="field-lbl">Ккал / 100 г</span>
            <input id="emKcal" class="input input-mono" type="text" inputmode="decimal" placeholder="Авто из Б/Ж/У">
          </label>
          <label class="field">
            <span class="field-lbl">Время (опц.)</span>
            <input id="emTime" class="input input-mono" type="text" placeholder="18:00">
          </label>
        </div>
        <div class="macros-grid">
          <label class="field"><span id="emPLbl" class="field-lbl">Б / 100 г</span><input id="emP" class="input input-mono input-sm" type="text" inputmode="decimal" placeholder="0"></label>
          <label class="field"><span id="emFLbl" class="field-lbl">Ж / 100 г</span><input id="emF" class="input input-mono input-sm" type="text" inputmode="decimal" placeholder="0"></label>
          <label class="field"><span id="emCLbl" class="field-lbl">У / 100 г</span><input id="emC" class="input input-mono input-sm" type="text" inputmode="decimal" placeholder="0"></label>
        </div>
        <div id="emCalcPreview" class="calc-preview">
          <span id="emCalcLbl" class="calc-preview-lbl">Итого за порцию</span>
          <span id="emCalcVal" class="calc-preview-val">—</span>
        </div>
        <label class="field">
          <span class="field-lbl">Состав (опц.)</span>
          <input id="emDesc" class="input" type="text" placeholder="Короткое описание">
        </label>
        ${buildImagePickerHtml("", "")}
        <label class="check-row">
          <input id="emSaveQuick" type="checkbox">
          <span>Сохранить в «Быстрые блюда»</span>
        </label>
        <div id="emErr" class="form-error" hidden></div>
        <button type="submit" class="btn-primary">Добавить на сегодня</button>
      </form>
    `);

    const emPickerState = { value: "" };
    let emMode = "per100";
    bindImagePicker($("modalBody"), emPickerState);

    const updateEmCalc = () => {
      const pEl = $("emP"), fEl = $("emF"), cEl = $("emC"), kEl = $("emKcal"), gEl = $("emGrams");
      const pv = pEl.value.trim(), fv = fEl.value.trim(), cv = cEl.value.trim(), kv = kEl.value.trim();
      if (!kv && (pv || fv || cv)) {
        kEl.placeholder = String(M.calcKcalFromMacros(pv, fv, cv));
      } else {
        kEl.placeholder = "Авто из Б/Ж/У";
      }

      const isPer100 = emMode === "per100";
      $("emGramsBlock").hidden = !isPer100;
      $("emCalcPreview").hidden = !isPer100;
      $("emKcalLbl").textContent = isPer100 ? "Ккал / 100 г" : "Ккал";
      $("emPLbl").textContent = isPer100 ? "Б / 100 г" : "Белки, г";
      $("emFLbl").textContent = isPer100 ? "Ж / 100 г" : "Жиры, г";
      $("emCLbl").textContent = isPer100 ? "У / 100 г" : "Угл., г";

      const curG = M.toNum(gEl.value, 0);
      $("modalBody").querySelectorAll("[data-gram-preset]").forEach((btn) => {
        btn.classList.toggle("active", gEl.value.trim() !== "" && Math.abs(curG - Number(btn.dataset.gramPreset)) < 0.01);
      });

      if (!isPer100) return;
      const res = M.calcScaledMacros({
        grams: gEl.value,
        kcalPer100: kv,
        pPer100: pv,
        fPer100: fv,
        cPer100: cv
      });
      if (res.grams > 0 && res.kcal > 0) {
        $("emCalcLbl").textContent = `Итого за ${String(res.grams).replace(".", ",")} г`;
        $("emCalcVal").textContent = `${fmtInt(res.kcal)} ккал · ${res.p}/${res.f}/${res.c}`;
      } else {
        $("emCalcLbl").textContent = "Итого за порцию";
        $("emCalcVal").textContent = "—";
      }
    };

    $("modalBody").querySelectorAll("[data-em-mode]").forEach((btn) => {
      btn.onclick = () => {
        emMode = btn.dataset.emMode;
        $("modalBody").querySelectorAll("[data-em-mode]").forEach((b) => {
          b.classList.toggle("active", b.dataset.emMode === emMode);
        });
        updateEmCalc();
      };
    });
    $("modalBody").querySelectorAll("[data-gram-preset]").forEach((btn) => {
      btn.onclick = () => {
        $("emGrams").value = btn.dataset.gramPreset;
        updateEmCalc();
      };
    });
    ["emGrams", "emKcal", "emP", "emF", "emC"].forEach((id) => {
      $(id).addEventListener("input", updateEmCalc);
    });
    updateEmCalc();

    $("modalBody").querySelectorAll("[data-qm-add]").forEach((btn) => {
      btn.onclick = () => {
        const found = (state.quickMeals || []).find((x) => x.id === btn.dataset.qmAdd);
        if (!found) return;
        M.addExtraMeal(state, selectedDate, found);
        closeModal();
        commitChange();
        showToast(`Добавлено: ${found.name}`);
      };
    });
    $("modalBody").querySelectorAll("[data-qm-del]").forEach((btn) => {
      btn.onclick = () => {
        const prev = snapshotState();
        const removed = M.deleteQuickMeal(state, btn.dataset.qmDel);
        if (removed) {
          commitWithUndo(`Удалено из быстрых: ${removed.name}`, prev);
          openExtraMealModal();
        }
      };
    });

    $("extraMealForm").onsubmit = (e) => {
      e.preventDefault();
      $("emErr").hidden = true;
      const name = $("emName").value.trim();
      const p = $("emP").value.trim();
      const f = $("emF").value.trim();
      const c = $("emC").value.trim();
      const kcalRaw = $("emKcal").value.trim();
      const rawDesc = $("emDesc").value.trim();
      let finalKcal = 0, finalP = 0, finalF = 0, finalC = 0, finalDesc = rawDesc, finalGrams;

      if (emMode === "per100") {
        const gramsVal = M.toNum($("emGrams").value, 0);
        if (!name || gramsVal <= 0) {
          $("emErr").textContent = "Укажите вес порции в граммах";
          $("emErr").hidden = false;
          return;
        }
        const scaled = M.calcScaledMacros({
          grams: gramsVal,
          kcalPer100: kcalRaw,
          pPer100: p,
          fPer100: f,
          cPer100: c
        });
        if (scaled.kcal <= 0) {
          $("emErr").textContent = "Укажите калории или Б/Ж/У на 100 г";
          $("emErr").hidden = false;
          return;
        }
        finalKcal = scaled.kcal;
        finalP = scaled.p;
        finalF = scaled.f;
        finalC = scaled.c;
        finalGrams = scaled.grams;
        const gramsText = `${String(scaled.grams).replace(".", ",")} г`;
        finalDesc = rawDesc ? `${gramsText} · ${rawDesc}` : gramsText;
      } else {
        finalKcal = kcalRaw === "" ? M.calcKcalFromMacros(p, f, c) : M.toPosInt(kcalRaw, 0);
        if (!name || finalKcal <= 0) {
          $("emErr").textContent = "Укажите название и калории (или Б/Ж/У)";
          $("emErr").hidden = false;
          return;
        }
        finalP = M.toPosInt(p, 0);
        finalF = M.toPosInt(f, 0);
        finalC = M.toPosInt(c, 0);
      }

      const pickedImg = getPickedImageValue($("modalBody"), emPickerState);
      if (pickedImg === null) {
        $("emErr").textContent = "Ссылка на картинку должна начинаться с https://";
        $("emErr").hidden = false;
        return;
      }
      const mealData = { name, time: $("emTime").value, desc: finalDesc, image: pickedImg, kcal: finalKcal, p: finalP, f: finalF, c: finalC };
      if (finalGrams !== undefined) mealData.grams = finalGrams;
      M.addExtraMeal(state, selectedDate, mealData);
      if ($("emSaveQuick").checked) M.saveQuickMeal(state, mealData);
      closeModal();
      commitChange();
      showToast(`Добавлено: ${name}`);
    };
  }

  // 2. Template meal editor
  function openTemplateMealModal(menuKey, meal) {
    const isNew = !meal;
    const rawImg = meal && typeof meal.image === "string" ? meal.image : "";
    const isCustomUrl = rawImg && M.isSafeImageUrl(rawImg);
    const initialPick = isCustomUrl ? "" : rawImg;
    openModal(isNew ? "Новый приём в шаблон" : "Изменить приём", `
      <form id="tplMealForm" class="auth-form">
        <label class="field">
          <span class="field-lbl">Название</span>
          <input id="tmName" class="input" type="text" value="${escapeHtml(meal ? meal.name : "")}" placeholder="Например, Обед" required>
        </label>
        <div class="cycle-edit-sub">
          <label class="field">
            <span class="field-lbl">Ккал</span>
            <input id="tmKcal" class="input input-mono" type="text" inputmode="numeric" value="${meal ? meal.kcal : ""}" placeholder="Авто из Б/Ж/У">
          </label>
          <label class="field">
            <span class="field-lbl">Время (опц.)</span>
            <input id="tmTime" class="input input-mono" type="text" value="${escapeHtml(meal ? meal.time : "")}" placeholder="16:00">
          </label>
        </div>
        <div class="macros-grid">
          <label class="field"><span class="field-lbl">Белки, г</span><input id="tmP" class="input input-mono input-sm" type="text" inputmode="numeric" value="${meal ? meal.p : ""}"></label>
          <label class="field"><span class="field-lbl">Жиры, г</span><input id="tmF" class="input input-mono input-sm" type="text" inputmode="numeric" value="${meal ? meal.f : ""}"></label>
          <label class="field"><span class="field-lbl">Угл., г</span><input id="tmC" class="input input-mono input-sm" type="text" inputmode="numeric" value="${meal ? meal.c : ""}"></label>
        </div>
        <label class="field">
          <span class="field-lbl">Состав (опц.)</span>
          <input id="tmDesc" class="input" type="text" value="${escapeHtml(meal ? meal.desc : "")}" placeholder="Короткое описание и граммовки">
        </label>
        ${buildImagePickerHtml(initialPick, isCustomUrl ? rawImg : "")}
        <label class="check-row">
          <input id="tmSaveQuick" type="checkbox">
          <span>Также сохранить в «Быстрые блюда»</span>
        </label>
        <div id="tmErr" class="form-error" hidden></div>
        <button type="submit" class="btn-primary">Сохранить</button>
      </form>
    `);

    const tmPickerState = { value: initialPick };
    bindImagePicker($("modalBody"), tmPickerState);
    bindAutoKcal("tmP", "tmF", "tmC", "tmKcal");

    $("tplMealForm").onsubmit = (e) => {
      e.preventDefault();
      const name = $("tmName").value.trim();
      const p = $("tmP").value.trim(), f = $("tmF").value.trim(), c = $("tmC").value.trim();
      const kcalRaw = $("tmKcal").value.trim();
      const kcal = kcalRaw === "" ? M.calcKcalFromMacros(p, f, c) : M.toPosInt(kcalRaw, 0);
      if (!name || kcal < 0) {
        $("tmErr").textContent = "Укажите название приёма";
        $("tmErr").hidden = false;
        return;
      }
      const pickedImg = getPickedImageValue($("modalBody"), tmPickerState);
      if (pickedImg === null) {
        $("tmErr").textContent = "Ссылка на картинку должна начинаться с https://";
        $("tmErr").hidden = false;
        return;
      }
      const payload = { id: meal ? meal.id : null, name, time: $("tmTime").value, desc: $("tmDesc").value, image: pickedImg, kcal, p, f, c };
      M.upsertTemplateMeal(state, menuKey, payload);
      if ($("tmSaveQuick").checked) M.saveQuickMeal(state, payload);
      closeModal();
      commitChange();
      showToast(isNew ? "Приём добавлен в шаблон" : "Приём обновлён");
    };
  }

  // 3. Menu templates manager + meta editor
  function openMenuMetaModal(menuKey) {
    const menu = menuKey ? state.menus[menuKey] : null;
    openModal(menu ? "Параметры шаблона" : "Новый шаблон меню", `
      <form id="menuMetaForm" class="auth-form">
        <label class="field">
          <span class="field-lbl">Полное название</span>
          <input id="mmName" class="input" type="text" value="${escapeHtml(menu ? menu.name : "")}" placeholder="Например, День Г · Гречка и индейка" required>
        </label>
        <label class="field">
          <span class="field-lbl">Короткое имя (в переключателе)</span>
          <input id="mmShort" class="input" type="text" value="${escapeHtml(menu ? menu.shortName : "")}" placeholder="День Г">
        </label>
        <label class="field">
          <span class="field-lbl">Заметка о готовке на 2 дня</span>
          <input id="mmBatch" class="input" type="text" value="${escapeHtml(menu ? menu.batchCook : "")}" placeholder="Что приготовить заранее">
        </label>
        <button type="submit" class="btn-primary">Сохранить</button>
      </form>
    `);
    $("menuMetaForm").onsubmit = (e) => {
      e.preventDefault();
      if (menu) {
        M.updateMenuTemplate(state, menuKey, { name: $("mmName").value, shortName: $("mmShort").value, batchCook: $("mmBatch").value });
        commitChange();
        closeModal();
        showToast("Шаблон обновлён");
      } else {
        const created = M.addMenuTemplate(state, { name: $("mmName").value, shortName: $("mmShort").value, batchCook: $("mmBatch").value });
        M.ensureDayLog(state, selectedDate).menuOverride = created.key;
        commitChange();
        closeModal();
        showToast(`Создан шаблон «${created.shortName}»`);
      }
    };
  }

  function openMenusModal(confirmDeleteKey) {
    const keys = M.getMenuKeys(state);
    const cards = keys.map((k) => {
      const m = state.menus[k];
      const confirming = confirmDeleteKey === k;
      return `<div class="list-card">
        <div class="list-card-head">
          <div>
            <div class="meal-name">${escapeHtml(m.name)}</div>
            <div class="meal-edit-meta">${m.meals.length} приём. · ${fmtInt(m.kcal)} ккал · ${m.p}/${m.f}/${m.c}</div>
          </div>
          <div class="list-card-actions">
            <button type="button" class="btn-mini" data-mm-edit="${escapeHtml(k)}">Править</button>
            ${keys.length > 1 ? `<button type="button" class="btn-text-danger" data-mm-ask="${escapeHtml(k)}">Удалить</button>` : ""}
          </div>
        </div>
        ${confirming ? `<div class="inline-confirm">
          <span>Удалить весь шаблон «${escapeHtml(m.shortName)}»?</span>
          <div class="edit-ctrl-group">
            <button type="button" class="btn-mini" data-mm-cancel="1">Нет</button>
            <button type="button" class="btn-text-danger" data-mm-confirm="${escapeHtml(k)}">Да</button>
          </div>
        </div>` : ""}
      </div>`;
    }).join("");

    openModal("Шаблоны меню", `
      ${cards}
      <button type="button" id="mmCreateBtn" class="btn-primary">+ Новый шаблон меню</button>
    `);

    $("mmCreateBtn").onclick = () => openMenuMetaModal(null);
    $("modalBody").querySelectorAll("[data-mm-edit]").forEach((btn) => {
      btn.onclick = () => openMenuMetaModal(btn.dataset.mmEdit);
    });
    $("modalBody").querySelectorAll("[data-mm-ask]").forEach((btn) => {
      btn.onclick = () => openMenusModal(btn.dataset.mmAsk);
    });
    $("modalBody").querySelectorAll("[data-mm-cancel]").forEach((btn) => {
      btn.onclick = () => openMenusModal(null);
    });
    $("modalBody").querySelectorAll("[data-mm-confirm]").forEach((btn) => {
      btn.onclick = () => {
        if (M.deleteMenuTemplate(state, btn.dataset.mmConfirm)) {
          commitChange();
          showToast("Шаблон удалён");
          openMenusModal(null);
        }
      };
    });
  }

  // 4. Flexible Cycle editor
  function openCycleModal() {
    const mKeys = M.getMenuKeys(state);
    const daysHtml = state.cycleDays.map((d, i) => `
      <div class="list-card">
        <div class="cycle-edit-grid">
          <input class="input input-sm input-mono" data-cd-field="code" data-cd-idx="${i}" value="${escapeHtml(d.code)}" maxlength="4" aria-label="Код дня">
          <input class="input input-sm" data-cd-field="label" data-cd-idx="${i}" value="${escapeHtml(d.label)}" aria-label="Название дня">
        </div>
        <div class="cycle-edit-sub">
          <select class="input input-sm" data-cd-field="isShift" data-cd-idx="${i}">
            <option value="0" ${!d.isShift ? "selected" : ""}>Выходной</option>
            <option value="1" ${d.isShift ? "selected" : ""}>Смена</option>
          </select>
          <input class="input input-sm input-mono" data-cd-field="shiftLabel" data-cd-idx="${i}" value="${escapeHtml(d.shiftLabel || "")}" placeholder="Время смены">
        </div>
        <div class="cycle-edit-sub">
          <select class="input input-sm" data-cd-field="menuKey" data-cd-idx="${i}">
            ${mKeys.map((k) => `<option value="${escapeHtml(k)}" ${d.menuKey === k ? "selected" : ""}>${escapeHtml(state.menus[k].shortName)}</option>`).join("")}
          </select>
          <label class="check-row" style="font-size:12px;">
            <input type="checkbox" data-cd-field="isCookDay" data-cd-idx="${i}" ${d.isCookDay ? "checked" : ""}>
            <span>День готовки</span>
          </label>
        </div>
        ${state.cycleDays.length > 2 ? `<div style="display:flex;justify-content:flex-end;">
          <button type="button" class="btn-text-danger" data-cd-del="${i}">Удалить день</button>
        </div>` : ""}
      </div>
    `).join("");

    openModal("График и цикл дней", `
      <div class="field">
        <span class="field-lbl">Быстрые пресеты</span>
        <div class="presets-row">
          ${["4/2", "5/2", "2/2", "3/3"].map((p) => `<button type="button" class="btn-mini" data-preset="${p}">${p}</button>`).join("")}
        </div>
      </div>
      <label class="field">
        <span class="field-lbl">Дата 1-го дня цикла</span>
        <input id="cyStartDate" class="input input-mono input-sm" type="date" value="${escapeHtml(state.profile.cycleStartDate || toIsoDate(new Date()))}">
      </label>
      ${daysHtml}
      ${state.cycleDays.length < 14 ? `<button type="button" id="cdAddBtn" class="btn-secondary">+ Добавить день (до 14)</button>` : ""}
      <button type="button" id="cdDoneBtn" class="btn-primary">Готово</button>
    `);

    $("modalBody").querySelectorAll("[data-preset]").forEach((btn) => {
      btn.onclick = () => {
        M.applyCyclePreset(state, btn.dataset.preset);
        commitChange();
        openCycleModal();
        showToast(`Применён график ${btn.dataset.preset}`);
      };
    });
    $("cyStartDate").onchange = (e) => {
      if (e.target.value) { state.profile.cycleStartDate = e.target.value; commitChange(); }
    };
    $("modalBody").querySelectorAll("[data-cd-field]").forEach((el) => {
      const idx = Number(el.dataset.cdIdx);
      const field = el.dataset.cdField;
      el.onchange = () => {
        const patch = {};
        if (field === "isShift") patch.isShift = el.value === "1";
        else if (field === "isCookDay") patch.isCookDay = el.checked;
        else patch[field] = el.value;
        M.updateCycleDay(state, idx, patch);
        commitChange();
      };
    });
    $("modalBody").querySelectorAll("[data-cd-del]").forEach((btn) => {
      btn.onclick = () => {
        const prev = snapshotState();
        const removed = M.deleteCycleDay(state, Number(btn.dataset.cdDel));
        if (removed) {
          commitWithUndo(`Удалён день «${removed.code}»`, prev);
          openCycleModal();
        }
      };
    });
    const addBtn = $("cdAddBtn");
    if (addBtn) addBtn.onclick = () => { M.addCycleDay(state); commitChange(); openCycleModal(); };
    $("cdDoneBtn").onclick = closeModal;
  }

  // 5. Swaps CRUD
  function openSwapsModal(editingId) {
    const swaps = state.swaps || [];
    const listHtml = swaps.map((s) => {
      if (editingId === s.id) {
        return `<form class="list-card" id="swapEditForm">
          <input id="swGroupInp" class="input input-sm" value="${escapeHtml(s.group)}" placeholder="Категория" required>
          <input id="swTextInp" class="input input-sm" value="${escapeHtml(s.text)}" placeholder="Описание замены" required>
          <div class="btn-row">
            <button type="submit" class="btn-primary" style="min-height:36px;">Сохранить</button>
            <button type="button" class="btn-secondary" id="swCancelBtn" style="min-height:36px;">Отмена</button>
          </div>
        </form>`;
      }
      return `<div class="swap-card">
        <div class="swap-card-head">
          <div class="swap-group" style="margin:0;">${escapeHtml(s.group)}</div>
          <div class="edit-ctrl-group">
            <button type="button" class="btn-text" data-sw-edit="${escapeHtml(s.id)}">Править</button>
            <button type="button" class="btn-text-danger" data-sw-del="${escapeHtml(s.id)}">Удалить</button>
          </div>
        </div>
        <div class="swap-text">${escapeHtml(s.text)}</div>
      </div>`;
    }).join("");

    openModal("Равнозначные замены", `
      ${listHtml || `<div class="app-meta">Список замен пуст</div>`}
      ${editingId === "__new__"
        ? `<form class="list-card" id="swapEditForm">
            <input id="swGroupInp" class="input input-sm" placeholder="Категория (например, Перекус)" required>
            <input id="swTextInp" class="input input-sm" placeholder="Чем можно заменить" required>
            <div class="btn-row">
              <button type="submit" class="btn-primary" style="min-height:36px;">Добавить</button>
              <button type="button" class="btn-secondary" id="swCancelBtn" style="min-height:36px;">Отмена</button>
            </div>
          </form>`
        : `<button type="button" id="swNewBtn" class="btn-dashed">${ICON_PLUS}<span>Добавить замену</span></button>`}
    `);

    const newBtn = $("swNewBtn");
    if (newBtn) newBtn.onclick = () => openSwapsModal("__new__");
    const cancelBtn = $("swCancelBtn");
    if (cancelBtn) cancelBtn.onclick = () => openSwapsModal(null);
    const form = $("swapEditForm");
    if (form) {
      form.onsubmit = (e) => {
        e.preventDefault();
        M.upsertSwap(state, {
          id: editingId === "__new__" ? null : editingId,
          group: $("swGroupInp").value,
          text: $("swTextInp").value
        });
        commitChange();
        openSwapsModal(null);
      };
    }
    $("modalBody").querySelectorAll("[data-sw-edit]").forEach((btn) => {
      btn.onclick = () => openSwapsModal(btn.dataset.swEdit);
    });
    $("modalBody").querySelectorAll("[data-sw-del]").forEach((btn) => {
      btn.onclick = () => {
        const prev = snapshotState();
        const removed = M.deleteSwap(state, btn.dataset.swDel);
        if (removed) {
          commitWithUndo(`Удалена замена «${removed.group}»`, prev);
          openSwapsModal(null);
        }
      };
    });
  }

  // 6. Shopping item add / edit
  function openShopItemModal(item) {
    const depts = M.getDepartments(state);
    const mode = state.shopping.storeMode;
    const storeObj = state.shopping.stores.find((s) => s.id === mode);
    const curPrice = item && item.prices ? (Number(item.prices[mode]) || 0) : "";

    openModal(item ? "Изменить товар" : "Новый товар", `
      <form id="itemForm" class="auth-form">
        <label class="field">
          <span class="field-lbl">Название</span>
          <input id="itName" class="input" type="text" value="${escapeHtml(item ? item.name : "")}" placeholder="Например, Греческий йогурт" required>
        </label>
        <div class="cycle-edit-sub">
          <label class="field">
            <span class="field-lbl">Количество</span>
            <input id="itQty" class="input" type="text" value="${escapeHtml(item ? item.qty : "")}" placeholder="1 шт / 500 г">
          </label>
          <label class="field">
            <span class="field-lbl">Цена (${escapeHtml(storeObj ? storeObj.name : "")}), ₽</span>
            <input id="itPrice" class="input input-mono" type="text" inputmode="numeric" value="${curPrice}" placeholder="0">
          </label>
        </div>
        <label class="field">
          <span class="field-lbl">Отдел</span>
          <select id="itDeptSel" class="input">
            ${depts.map((d) => `<option value="${escapeHtml(d)}" ${item && item.dept === d ? "selected" : ""}>${escapeHtml(d)}</option>`).join("")}
            <option value="__new__">Новый отдел…</option>
          </select>
        </label>
        <label class="field" id="itDeptNewWrap" hidden>
          <span class="field-lbl">Название нового отдела</span>
          <input id="itDeptNew" class="input" type="text" placeholder="Например, Заморозка">
        </label>
        <label class="field">
          <span class="field-lbl">Подсказка (хранение / совет)</span>
          <input id="itHint" class="input" type="text" value="${escapeHtml(item ? item.hint : "")}" placeholder="Опционально">
        </label>
        <label class="check-row">
          <input id="itOpt" type="checkbox" ${item && item.optional ? "checked" : ""}>
          <span>Опциональная позиция (по умолчанию пропущена)</span>
        </label>
        <button type="submit" class="btn-primary">Сохранить</button>
      </form>
    `);

    const deptSel = $("itDeptSel");
    const newWrap = $("itDeptNewWrap");
    if (!depts.length) { deptSel.value = "__new__"; newWrap.hidden = false; }
    deptSel.onchange = () => { newWrap.hidden = deptSel.value !== "__new__"; };

    $("itemForm").onsubmit = (e) => {
      e.preventDefault();
      const dept = deptSel.value === "__new__" ? ($("itDeptNew").value.trim() || "Разное") : deptSel.value;
      const saved = M.upsertShoppingItem(state, {
        id: item ? item.id : null,
        name: $("itName").value,
        qty: $("itQty").value,
        dept,
        price: $("itPrice").value,
        hint: $("itHint").value,
        optional: $("itOpt").checked
      });
      if (!saved) return;
      closeModal();
      commitChange();
      showToast(item ? "Товар обновлён" : "Товар добавлен");
    };
  }

  // 7. Stores manager
  function openStoresModal(confirmDeleteId) {
    const stores = state.shopping.stores;
    const rows = stores.map((s) => `
      <div class="list-card">
        <div class="cycle-edit-sub" style="grid-template-columns:1fr auto;">
          <input class="input input-sm" data-st-name="${escapeHtml(s.id)}" value="${escapeHtml(s.name)}" aria-label="Название магазина">
          ${stores.length > 1 ? `<button type="button" class="btn-text-danger" data-st-ask="${escapeHtml(s.id)}">Удалить</button>` : ""}
        </div>
        <input class="input input-sm input-mono" data-st-url="${escapeHtml(s.id)}" value="${escapeHtml(s.searchUrl || "")}" placeholder="URL поиска (опц., {q} = запрос)">
        ${confirmDeleteId === s.id ? `<div class="inline-confirm">
          <span>Удалить магазин и его цены?</span>
          <div class="edit-ctrl-group">
            <button type="button" class="btn-mini" data-st-cancel="1">Нет</button>
            <button type="button" class="btn-text-danger" data-st-confirm="${escapeHtml(s.id)}">Да</button>
          </div>
        </div>` : ""}
      </div>
    `).join("");

    openModal("Магазины и вкладки цен", `
      ${rows}
      <form id="newStoreForm" class="list-card">
        <div class="field-lbl">Добавить магазин</div>
        <input id="nsName" class="input input-sm" placeholder="Например, Лента или У дома" required>
        <input id="nsUrl" class="input input-sm input-mono" placeholder="URL поиска (опц., {q} = запрос)">
        <button type="submit" class="btn-secondary" style="min-height:38px;">+ Добавить магазин</button>
      </form>
      <button type="button" id="stDoneBtn" class="btn-primary">Готово</button>
    `);

    $("modalBody").querySelectorAll("[data-st-name]").forEach((el) => {
      el.onchange = () => { M.updateStore(state, el.dataset.stName, { name: el.value }); commitChange(); };
    });
    $("modalBody").querySelectorAll("[data-st-url]").forEach((el) => {
      el.onchange = () => { M.updateStore(state, el.dataset.stUrl, { searchUrl: el.value }); commitChange(); };
    });
    $("modalBody").querySelectorAll("[data-st-ask]").forEach((btn) => {
      btn.onclick = () => openStoresModal(btn.dataset.stAsk);
    });
    $("modalBody").querySelectorAll("[data-st-cancel]").forEach((btn) => {
      btn.onclick = () => openStoresModal(null);
    });
    $("modalBody").querySelectorAll("[data-st-confirm]").forEach((btn) => {
      btn.onclick = () => {
        if (M.deleteStore(state, btn.dataset.stConfirm)) {
          commitChange();
          showToast("Магазин удалён");
          openStoresModal(null);
        }
      };
    });
    $("newStoreForm").onsubmit = (e) => {
      e.preventDefault();
      const created = M.addStore(state, { name: $("nsName").value, searchUrl: $("nsUrl").value });
      if (created) {
        commitChange();
        showToast(`Добавлен магазин «${created.name}»`);
        openStoresModal(null);
      }
    };
    $("stDoneBtn").onclick = closeModal;
  }

  // 8. Budget modal
  function openBudgetModal() {
    const cur = Number(state.profile.budgetLimit) || 4000;
    openModal("Лимит бюджета", `
      <form id="budgetForm" class="auth-form">
        <div class="field">
          <span class="field-lbl">Недельный лимит, ₽</span>
          <div class="stepper-row">
            <button type="button" id="bMinusBtn" class="btn-secondary">−250</button>
            <input id="bValInp" class="input input-mono" type="text" inputmode="numeric" value="${cur}" style="text-align:center;" required>
            <button type="button" id="bPlusBtn" class="btn-secondary">+250</button>
          </div>
        </div>
        <button type="submit" class="btn-primary">Сохранить</button>
      </form>
    `);
    const step = (d) => {
      const v = M.toPosInt($("bValInp").value, cur);
      $("bValInp").value = String(Math.max(500, v + d));
    };
    $("bMinusBtn").onclick = () => step(-250);
    $("bPlusBtn").onclick = () => step(250);
    $("budgetForm").onsubmit = (e) => {
      e.preventDefault();
      state.profile.budgetLimit = Math.max(500, M.toPosInt($("bValInp").value, cur));
      closeModal();
      commitChange();
      showToast("Лимит обновлён");
    };
  }

  // 9. Weight modal
  function openWeightModal() {
    const stats = computeWeekStats();
    const defaultWeek = state.weeks.reduce((acc, w) => (w.weights && w.weights.length ? w.week : acc), 1);
    const defaultVal = stats.current ? stats.current.toFixed(1) : "";
    const options = state.weeks.map((w) => `<option value="${w.week}" ${w.week === defaultWeek ? "selected" : ""}>Неделя ${w.week} · ${escapeHtml(w.stage)}</option>`).join("");
    openModal("Новый замер веса", `
      <form id="weightForm" class="auth-form">
        <label class="field">
          <span class="field-lbl">Неделя</span>
          <select id="wWeekSel" class="input">${options}</select>
        </label>
        <div class="field">
          <span class="field-lbl">Вес натощак, кг</span>
          <div class="stepper-row">
            <button type="button" id="wMinusBtn" class="btn-secondary">−0.1</button>
            <input id="wValInp" class="input input-mono" type="text" inputmode="decimal" value="${escapeHtml(defaultVal)}" style="text-align:center;" required>
            <button type="button" id="wPlusBtn" class="btn-secondary">+0.1</button>
          </div>
        </div>
        <div id="wErr" class="form-error" hidden></div>
        <button type="submit" class="btn-primary">Сохранить</button>
      </form>
    `);
    const step = (delta) => {
      const cur = Number($("wValInp").value.trim().replace(",", "."));
      const base = Number.isFinite(cur) && cur > 0 ? cur : (Number(state.profile.startWeight) || 50);
      $("wValInp").value = Math.max(30, Math.min(200, base + delta)).toFixed(1);
    };
    $("wMinusBtn").onclick = () => step(-0.1);
    $("wPlusBtn").onclick = () => step(0.1);
    $("weightForm").onsubmit = (e) => {
      e.preventDefault();
      const num = Number($("wValInp").value.trim().replace(",", "."));
      if (!Number.isFinite(num) || num < 30 || num > 200) {
        $("wErr").textContent = "Введите вес от 30 до 200 кг";
        $("wErr").hidden = false;
        return;
      }
      const target = state.weeks.find((w) => w.week === Number($("wWeekSel").value));
      if (target) {
        if (!Array.isArray(target.weights)) target.weights = [];
        target.weights.push(Number(num.toFixed(2)));
      }
      closeModal();
      commitChange();
      showToast(`Замер ${num.toFixed(1)} кг добавлен`);
    };
  }

  // 10. Quick price modal (view mode)
  function openPriceModal(item) {
    const mode = state.shopping.storeMode;
    const storeObj = state.shopping.stores.find((s) => s.id === mode);
    const curPrice = Number(item.prices && item.prices[mode]) || 0;
    const defPrice = Number(item.defaultPrices && item.defaultPrices[mode]) || curPrice;
    const q = encodeURIComponent(item.searchQuery || item.name);

    const searchLinks = state.shopping.stores
      .filter((s) => s.searchUrl)
      .map((s) => `<a class="link-btn" href="${escapeHtml(s.searchUrl.replace("{q}", q))}" target="_blank" rel="noopener noreferrer">${escapeHtml(s.name)}</a>`)
      .join("");

    openModal(item.name, `
      <form id="priceForm" class="auth-form">
        <div class="app-meta">${escapeHtml(storeObj ? storeObj.name : "")} · ${escapeHtml(item.qty)}</div>
        <div class="field">
          <span class="field-lbl">Цена, ₽</span>
          <div class="stepper-row">
            <button type="button" id="pMinusBtn" class="btn-secondary">−10</button>
            <input id="pValInp" class="input input-mono" type="text" inputmode="numeric" value="${curPrice}" style="text-align:center;" required>
            <button type="button" id="pPlusBtn" class="btn-secondary">+10</button>
          </div>
        </div>
        <div class="btn-row">
          <button type="submit" class="btn-primary">Сохранить</button>
          <button type="button" id="pResetBtn" class="btn-secondary">База (${defPrice} ₽)</button>
        </div>
        ${item.optional ? `<button type="button" id="pOptToggleBtn" class="btn-secondary">${item.status === "buy" ? "Убрать из покупки" : "Включить в покупку"}</button>` : ""}
        ${searchLinks ? `<div class="btn-row">${searchLinks}</div>` : ""}
      </form>
    `);

    const stepPrice = (delta) => {
      $("pValInp").value = String(Math.max(0, M.toPosInt($("pValInp").value, curPrice) + delta));
    };
    $("pMinusBtn").onclick = () => stepPrice(-10);
    $("pPlusBtn").onclick = () => stepPrice(10);

    $("priceForm").onsubmit = (e) => {
      e.preventDefault();
      const val = M.toPosInt($("pValInp").value, curPrice);
      if (val > 50000) return;
      if (!item.prices) item.prices = {};
      item.prices[mode] = val;
      if (item.optional && item.status === "skip" && val > 0) item.status = "buy";
      closeModal();
      commitChange();
      showToast("Цена обновлена");
    };
    $("pResetBtn").onclick = () => {
      if (!item.prices) item.prices = {};
      item.prices[mode] = defPrice;
      closeModal();
      commitChange();
    };
    const optBtn = $("pOptToggleBtn");
    if (optBtn) {
      optBtn.onclick = () => {
        item.status = item.status === "buy" ? "skip" : "buy";
        closeModal();
        commitChange();
      };
    }
  }

  // 11. Settings modal
  function openSettingsModal() {
    const theme = localStorage.getItem(LS_THEME) || "auto";
    openModal("Настройки", `
      <div class="swap-card">
        <div class="swap-group">Хранилище GitHub</div>
        <div class="swap-text mono">${escapeHtml(config.owner)}/${escapeHtml(config.repo)}</div>
        <div class="app-meta" style="margin-top:4px;">${pendingSync ? "Есть несохранённые изменения" : "Синхронизировано"}</div>
      </div>

      <div class="btn-row">
        <button type="button" id="mPullBtn" class="btn-secondary">Загрузить</button>
        <button type="button" id="mPushBtn" class="btn-secondary">Сохранить</button>
      </div>

      <div class="btn-row">
        <button type="button" id="mCycleBtn" class="btn-secondary">График цикла</button>
        <button type="button" id="mMenusBtn" class="btn-secondary">Шаблоны меню</button>
      </div>

      <div class="btn-row">
        <button type="button" id="mStoresBtn" class="btn-secondary">Магазины</button>
        <button type="button" id="mSwapsBtn" class="btn-secondary">Замены</button>
      </div>

      <label class="field">
        <span class="field-lbl">Текущая фаза питания</span>
        <select id="mPhaseSel" class="input">
          <option value="1" ${state.profile.phase === 1 ? "selected" : ""}>Фаза 1 (мягкий старт)</option>
          <option value="2" ${state.profile.phase === 2 ? "selected" : ""}>Фаза 2 (основной цикл)</option>
        </select>
      </label>

      <label class="field">
        <span class="field-lbl">Тема оформления</span>
        <select id="mThemeSel" class="input">
          <option value="auto" ${theme === "auto" ? "selected" : ""}>Как на устройстве</option>
          <option value="light" ${theme === "light" ? "selected" : ""}>Светлая</option>
          <option value="dark" ${theme === "dark" ? "selected" : ""}>Тёмная</option>
        </select>
      </label>

      <div class="btn-row">
        <button type="button" id="mExportBtn" class="btn-secondary">Экспорт JSON</button>
        <label class="btn-secondary" style="display:flex;align-items:center;justify-content:center;cursor:pointer;">
          Импорт JSON
          <input id="mImportFile" type="file" accept="application/json" hidden>
        </label>
      </div>

      <button type="button" id="mLogoutBtn" class="btn-danger">Выйти и очистить устройство</button>
    `);

    $("mPullBtn").onclick = async () => { closeModal(); await pullFromGitHub(false).catch(() => {}); };
    $("mPushBtn").onclick = async () => {
      const ok = await pushToGitHub(false);
      if (ok) showToast("Сохранено в GitHub");
      closeModal();
    };
    $("mCycleBtn").onclick = openCycleModal;
    $("mMenusBtn").onclick = () => openMenusModal(null);
    $("mStoresBtn").onclick = () => openStoresModal(null);
    $("mSwapsBtn").onclick = () => openSwapsModal(null);
    $("mPhaseSel").onchange = (e) => { state.profile.phase = Number(e.target.value); commitChange(); };
    $("mThemeSel").onchange = (e) => { applyTheme(e.target.value); };
    $("mExportBtn").onclick = () => {
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `food-data-${toIsoDate(new Date())}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    $("mImportFile").onchange = async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        if (!parsed.menus || !parsed.shopping) throw new Error("Неверный JSON");
        state = M.migrateState(parsed);
        closeModal();
        commitChange();
        showToast("Данные импортированы");
      } catch {
        showToast("Не удалось прочитать JSON-файл");
      }
    };
    $("mLogoutBtn").onclick = clearLocalAndLogout;
  }

  // --- Wiring ---
  function init() {
    applyTheme();
    loadLocal();

    $("toastAction").onclick = () => {
      const fn = toastActionHandler;
      toastActionHandler = null;
      $("toast").hidden = true;
      clearTimeout(toastTimer);
      if (fn) fn();
    };

    $("toggleTokenBtn").onclick = () => {
      const inp = $("authToken");
      const show = inp.type === "password";
      inp.type = show ? "text" : "password";
      $("toggleTokenBtn").textContent = show ? "Скрыть" : "Показать";
    };

    $("authForm").onsubmit = async (e) => {
      e.preventDefault();
      const parsed = M.normalizeRepoInput($("authOwner").value, $("authRepo").value);
      const token = $("authToken").value.trim().replace(/\s+/g, "");
      $("authOwner").value = parsed.owner;
      $("authRepo").value = parsed.repo;

      const errEl = $("authError");
      const btn = $("authSubmitBtn");
      errEl.hidden = true;
      btn.disabled = true;
      btn.textContent = "Проверка доступа…";

      config = { owner: parsed.owner, repo: parsed.repo, token };
      try {
        await pullFromGitHub(true);
        saveLocal();
        renderRoot();
        showToast("Хранилище подключено");
      } catch (err) {
        config = null;
        errEl.textContent = err.message || "Не удалось подключиться";
        errEl.hidden = false;
      } finally {
        btn.disabled = false;
        btn.textContent = "Подключить хранилище";
      }
    };

    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.onclick = () => {
        activeTab = btn.dataset.tab;
        editMode = false;
        renderApp();
        window.scrollTo({ top: 0, behavior: "instant" });
      };
    });

    $("editModeBtn").onclick = () => {
      editMode = !editMode;
      renderApp();
    };
    $("syncBtn").onclick = () => {
      if (pendingSync) pushToGitHub(false).then((ok) => ok && showToast("Сохранено в облако"));
      else pullFromGitHub(false).catch(() => {});
    };
    $("settingsBtn").onclick = openSettingsModal;
    $("modalCloseBtn").onclick = closeModal;
    $("modalBackdrop").onclick = (e) => {
      if (e.target === $("modalBackdrop")) closeModal();
    };

    window.addEventListener("online", () => {
      if (config && pendingSync) pushToGitHub(false);
      else updateHeaderControls();
    });
    window.addEventListener("offline", () => {
      syncStatus = "offline";
      updateHeaderControls();
    });

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }

    renderRoot();
    if (config && navigator.onLine) {
      if (pendingSync) pushToGitHub(false);
      else pullFromGitHub(true).catch(() => {});
    }
  }

  init();
})();
