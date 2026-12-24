(function () {
  "use strict";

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

  const $ = (id) => document.getElementById(id);

  let config = null;
  let state = null;
  let fileSha = null;
  let activeTab = "today";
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

  function normalizeRepoInput(rawOwner, rawRepo) {
    let owner = String(rawOwner || "").trim().replace(/\s+/g, "");
    let repo = String(rawRepo || "").trim().replace(/\s+/g, "");

    const parseSlug = (val) => {
      const m = val.match(/github\.com\/([^/?#]+)\/([^/?#]+)/i);
      if (m) return { owner: m[1], repo: m[2].replace(/\.git$/i, "") };
      const parts = val.replace(/^\/+|\/+$/g, "").split("/");
      if (parts.length === 2 && parts[0] && parts[1]) {
        return { owner: parts[0], repo: parts[1].replace(/\.git$/i, "") };
      }
      return null;
    };

    const fromOwner = parseSlug(owner);
    const fromRepo = parseSlug(repo);
    if (fromOwner) {
      owner = fromOwner.owner;
      if (!repo || repo === rawOwner.trim() || fromRepo) repo = fromOwner.repo;
    } else if (fromRepo) {
      owner = fromRepo.owner;
      repo = fromRepo.repo;
    }

    owner = owner.replace(/^@/, "");
    repo = repo.replace(/\.git$/i, "");
    return { owner, repo };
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
      state = stateRaw ? JSON.parse(stateRaw) : null;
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
      updateSyncIcon();
      return false;
    }
    syncStatus = "syncing";
    updateSyncIcon();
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
      state = parsed;
      fileSha = payload.sha || null;
      pendingSync = false;
      saveLocal();
      syncStatus = "synced";
      updateSyncIcon();
      renderApp();
      if (!silent) showToast("Данные обновлены");
      return true;
    } catch (err) {
      syncStatus = navigator.onLine ? "error" : "offline";
      updateSyncIcon();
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
      updateSyncIcon();
      return false;
    }
    syncStatus = "syncing";
    updateSyncIcon();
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
      updateSyncIcon();
      return true;
    } catch (err) {
      pendingSync = true;
      syncStatus = navigator.onLine ? "error" : "offline";
      saveLocal();
      updateSyncIcon();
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

  function updateSyncIcon() {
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
  function getCycleDays() {
    return Array.isArray(state.cycleDays) && state.cycleDays.length
      ? state.cycleDays
      : [{ code: "В1", label: "Выходной 1", isShift: false, menuKey: "A", isCookDay: true }];
  }

  function getCycleInfo(isoDate) {
    const days = getCycleDays();
    const start = parseIsoDate(state.profile.cycleStartDate || isoDate);
    const cur = parseIsoDate(isoDate);
    const diffDays = Math.round((cur.getTime() - start.getTime()) / 86400000);
    const len = days.length;
    const idx = ((diffDays % len) + len) % len;
    const blockStart = shiftIsoDate(isoDate, -idx);
    return { index: idx, info: days[idx], blockStart, length: len };
  }

  function getDayLog(isoDate) {
    if (!state.dailyLogs) state.dailyLogs = {};
    if (!state.dailyLogs[isoDate]) {
      state.dailyLogs[isoDate] = {
        meals: [false, false, false, false],
        creatine: false,
        waterMl: 0,
        menuOverride: null
      };
    }
    const log = state.dailyLogs[isoDate];
    if (!Array.isArray(log.meals) || log.meals.length !== 4) {
      log.meals = [false, false, false, false];
    }
    if (typeof log.waterMl !== "number") log.waterMl = 0;
    return log;
  }

  function peekDayMealsDone(isoDate) {
    const log = state.dailyLogs && state.dailyLogs[isoDate];
    if (!log || !Array.isArray(log.meals)) return [false, false, false, false];
    return log.meals.map(Boolean);
  }

  function resolveMenu(isoDate, cycleInfo, log) {
    const chosenKey = log.menuOverride || (state.profile.phase === 1 ? "phase1" : cycleInfo.menuKey);
    return state.menus[chosenKey] || state.menus.A || Object.values(state.menus)[0];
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
        statusDesc = "Закрепляем 4 приёма пищи, держим ~2 070 ккал";
      } else if (last.week === 3) {
        statusTitle = "Неделя 3: переход на профицит";
        statusDesc = "Плюс 0.8–1.5 кг при старте креатина — обычная вода в мышцах";
      } else if (filled.length >= 2) {
        const prev = filled[filled.length - 2];
        const minR = Number(state.profile.targetRateMin ?? 0.25);
        const maxR = Number(state.profile.targetRateMax ?? 0.45);
        if (last.delta !== null && prev.delta !== null && last.delta < 0.15 && prev.delta < 0.15) {
          statusTitle = "Темп ниже цели 2 недели подряд";
          statusDesc = "Добавьте 180–200 ккал/день: банан и ч.л. масла или 40 г сухой крупы";
        } else if (last.delta !== null && prev.delta !== null && last.delta > 0.5 && prev.delta > 0.5) {
          statusTitle = "Темп выше цели 2 недели подряд";
          statusDesc = "Убавьте ~150 ккал/день за счёт масла, мёда или ломтика хлеба";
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
    const W = 360;
    const H = 196;
    const padL = 44;
    const padR = 20;
    const padT = 24;
    const padB = 30;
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
        nodes += `<text x="${cx.toFixed(1)}" y="${(cy - 10).toFixed(1)}" text-anchor="middle" font-family="var(--font-mono)" font-size="10.5" font-weight="${isLast ? "500" : "400"}" fill="${isLast ? "var(--accent-text)" : "var(--text)"}">${d.avg.toFixed(1)}</text>`;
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

  // --- Render Views ---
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
    updateSyncIcon();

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

  function renderToday() {
    const cycleState = getCycleInfo(selectedDate);
    const cycle = cycleState.info;
    const days = getCycleDays();
    const log = getDayLog(selectedDate);
    const menu = resolveMenu(selectedDate, cycle, log);
    const todayIso = toIsoDate(new Date());

    $("headerTitle").textContent = `${formatShortDate(selectedDate)} · ${cycle.code}`;
    const shiftTxt = cycle.isShift ? `Смена ${state.profile.shiftLabel || ""}` : "Выходной";
    $("headerMeta").textContent = `${shiftTxt} · ${menu.shortName}`;

    // 6-day cycle strip (signature element)
    const stripHtml = days.map((d, i) => {
      const iso = shiftIsoDate(cycleState.blockStart, i);
      const dayNum = parseIsoDate(iso).getDate();
      const mealsDone = peekDayMealsDone(iso);
      const isAct = i === cycleState.index;
      const pips = mealsDone.map((on) => `<span class="cycle-pip ${on ? "on" : ""}"></span>`).join("");
      return `<button type="button" class="cycle-day ${isAct ? "active" : ""}" data-cycle-date="${iso}" aria-label="${escapeHtml(d.label)}">
        <span class="cycle-code">${escapeHtml(d.code)}</span>
        <span class="cycle-date">${dayNum}</span>
        <span class="cycle-pips" aria-hidden="true">${pips}</span>
      </button>`;
    }).join("");

    let eatenKcal = 0, eatenP = 0, eatenF = 0, eatenC = 0, eatenCount = 0;
    let firstUnchecked = -1;
    menu.meals.forEach((m, i) => {
      if (log.meals[i]) {
        eatenKcal += m.kcal; eatenP += m.p; eatenF += m.f; eatenC += m.c; eatenCount++;
      } else if (firstUnchecked === -1) {
        firstUnchecked = i;
      }
    });
    const ratio = Math.max(0, Math.min(1, eatenKcal / (menu.kcal || 1)));
    const overrideVal = log.menuOverride || "auto";

    const mealCards = menu.meals.map((m, i) => {
      const done = Boolean(log.meals[i]);
      const isNext = !done && i === firstUnchecked;
      return `<button type="button" class="meal ${done ? "done" : ""} ${isNext ? "next" : ""}" data-meal-idx="${i}">
        <span class="chk ${done ? "checked" : ""}" aria-hidden="true">${ICON_CHECK}</span>
        <span class="meal-time">${escapeHtml(m.time)}</span>
        <span class="meal-mid">
          <span class="meal-name">${escapeHtml(m.name)}${isNext ? `<span class="meal-next-note">Следующий</span>` : ""}</span>
          <span class="meal-desc">${escapeHtml(m.desc)}</span>
        </span>
        <span class="meal-kcal">${fmtInt(m.kcal)}</span>
      </button>`;
    }).join("");

    const showFullBatch = cycle.isCookDay || cookExpanded;
    const batchHtml = showFullBatch
      ? `<div class="batch-box">
          <div>
            <div class="batch-title">${cycle.isCookDay ? "Готовка на 2 дня" : "Состав готовой базы"}</div>
            <div class="batch-desc">${escapeHtml(menu.batchCook)}</div>
          </div>
          <button type="button" id="openSwapsBtn" class="btn-mini">Замены</button>
        </div>`
      : `<div class="batch-box compact">
          <button type="button" id="expandCookBtn" class="batch-title" style="text-align:left;flex:1;">Разогрев 2 мин · показать базу</button>
          <button type="button" id="openSwapsBtn" class="btn-mini">Замены</button>
        </div>`;

    const waterL = (log.waterMl / 1000).toFixed(2).replace(/\.00$/, ".0");

    $("tabToday").innerHTML = `
      <div class="cycle-strip" role="tablist" aria-label="Дни цикла 4/2">${stripHtml}</div>

      <div class="date-bar">
        <div class="date-bar-left">
          <span class="app-meta">Приёмов: <span class="mono">${eatenCount}/4</span></span>
          ${selectedDate !== todayIso ? `<button type="button" id="goTodayBtn" class="btn-text">К сегодня</button>` : ""}
        </div>
        <select id="menuOverrideSel" class="menu-select" aria-label="Выбор меню на день">
          <option value="auto" ${overrideVal === "auto" ? "selected" : ""}>Авто (${state.profile.phase === 1 ? "Ф1" : escapeHtml(cycle.menuKey)})</option>
          <option value="phase1" ${overrideVal === "phase1" ? "selected" : ""}>Фаза 1</option>
          <option value="A" ${overrideVal === "A" ? "selected" : ""}>День А</option>
          <option value="B" ${overrideVal === "B" ? "selected" : ""}>День Б</option>
          <option value="C" ${overrideVal === "C" ? "selected" : ""}>День В</option>
        </select>
      </div>

      <div class="card">
        <div class="progress-head">
          <span class="progress-title">Калории за день</span>
          <span class="progress-val">${fmtInt(eatenKcal)} / ${fmtInt(menu.kcal)} ккал</span>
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

      <div class="track-card">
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
      </div>
    `;

    $("tabToday").querySelectorAll("[data-cycle-date]").forEach((btn) => {
      btn.onclick = () => {
        selectedDate = btn.dataset.cycleDate;
        cookExpanded = false;
        renderToday();
      };
    });
    const goToday = $("goTodayBtn");
    if (goToday) goToday.onclick = () => { selectedDate = todayIso; cookExpanded = false; renderToday(); };
    const expandCook = $("expandCookBtn");
    if (expandCook) expandCook.onclick = () => { cookExpanded = true; renderToday(); };
    $("menuOverrideSel").onchange = (e) => {
      const val = e.target.value;
      log.menuOverride = val === "auto" ? null : val;
      commitChange();
    };
    $("openSwapsBtn").onclick = openSwapsModal;
    $("tabToday").querySelectorAll("[data-meal-idx]").forEach((btn) => {
      btn.onclick = () => {
        const idx = Number(btn.dataset.mealIdx);
        log.meals[idx] = !log.meals[idx];
        commitChange();
      };
    });
    $("waterMinusBtn").onclick = () => {
      log.waterMl = Math.max(0, log.waterMl - 250);
      commitChange();
    };
    $("waterPlusBtn").onclick = () => {
      log.waterMl = Math.min(5000, log.waterMl + 250);
      commitChange();
    };
    $("creatineToggleBtn").onclick = () => {
      log.creatine = !log.creatine;
      commitChange();
    };
  }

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
        const removed = target.weights[delIdx];
        target.weights.splice(delIdx, 1);
        commitChange();
        showToast(`Удалён замер ${removed.toFixed(1)} кг`, "Отменить", () => {
          target.weights.splice(delIdx, 0, removed);
          commitChange();
        });
      };
    });
  }

  function renderShop() {
    const shop = state.shopping;
    const mode = shop.storeMode || "none";
    const labels = shop.storeLabels || { none: "Без магазина", pyaterochka: "Пятёрочка", magnit: "Магнит" };
    const limit = Number(state.profile.budgetLimit) || 4000;

    $("headerTitle").textContent = state.profile.city ? `Закупки · ${state.profile.city}` : "Закупки";
    $("headerMeta").textContent = "Корзина на 6 дней цикла";

    let total = 0, buyCount = 0, baseCount = 0;
    shop.items.forEach((it) => {
      if (!it.optional) baseCount++;
      if (it.status === "buy") {
        buyCount++;
        total += Number(it.prices && it.prices[mode]) || 0;
      }
    });
    const ratio = Math.max(0, Math.min(1, total / limit));

    const visibleItems = shopFilter === "buy"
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

    const listHtml = groups.length
      ? groups.map((dept) => {
          const itemsHtml = map.get(dept).map((it) => {
            const price = Number(it.prices && it.prices[mode]) || 0;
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
                  <span class="shop-qty">${escapeHtml(it.qty)}</span>
                  <span class="shop-hint">${escapeHtml(it.hint)}</span>
                </span>
              </button>
              ${rightHtml}
            </div>`;
          }).join("");
          return `<div class="dept-lbl">${escapeHtml(dept)}</div>${itemsHtml}`;
        }).join("")
      : `<div class="empty-state">Все позиции отмечены как имеющиеся дома</div>`;

    $("tabShop").innerHTML = `
      <div class="seg" role="tablist" aria-label="Режим цен">
        ${["none", "pyaterochka", "magnit"].map((k) => `<button type="button" class="seg-btn ${mode === k ? "active" : ""}" data-store="${k}">${escapeHtml(labels[k] || k)}</button>`).join("")}
      </div>

      <div class="card">
        <div class="progress-head">
          <span class="progress-title">Прогноз чека (${buyCount} из ${baseCount} баз.)</span>
          <span class="progress-val">${fmtInt(total)} ₽</span>
        </div>
        <div class="bar-track"><div class="bar-fill" style="transform:scaleX(${ratio.toFixed(4)})"></div></div>
        <div class="macro-row">
          <span>${total <= limit ? `Лимит ${fmtInt(limit)} ₽/нед` : `Выше лимита ${fmtInt(limit)} ₽`}</span>
          <span>≈ ${fmtInt(Math.round(total * 4.3))} ₽/мес</span>
        </div>
      </div>

      <div class="toolbar-row">
        <div class="seg seg-2" style="padding:3px;border-radius:8px;flex:1;">
          <button type="button" class="seg-btn ${shopFilter === "all" ? "active" : ""}" data-filter="all" style="min-height:30px;padding:4px 8px;border-radius:6px;">Весь список</button>
          <button type="button" class="seg-btn ${shopFilter === "buy" ? "active" : ""}" data-filter="buy" style="min-height:30px;padding:4px 8px;border-radius:6px;">Купить (${buyCount})</button>
        </div>
        <button type="button" id="resetShopBtn" class="btn-mini" style="min-height:36px;">Сбросить</button>
      </div>

      ${listHtml}
    `;

    $("tabShop").querySelectorAll("[data-store]").forEach((btn) => {
      btn.onclick = () => {
        shop.storeMode = btn.dataset.store;
        commitChange();
      };
    });
    $("tabShop").querySelectorAll("[data-filter]").forEach((btn) => {
      btn.onclick = () => {
        shopFilter = btn.dataset.filter;
        renderShop();
      };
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
        if (it.optional) {
          it.status = it.status === "buy" ? "skip" : "buy";
        } else {
          it.status = it.status === "buy" ? "have" : "buy";
        }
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

  function openSwapsModal() {
    const html = (state.swaps || []).map((s) => `
      <div class="swap-card">
        <div class="swap-group">${escapeHtml(s.group)}</div>
        <div class="swap-text">${escapeHtml(s.text)}</div>
      </div>
    `).join("");
    openModal("Равнозначные замены", html || `<div class="app-meta">Список замен пуст</div>`);
  }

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
      const raw = $("wValInp").value.trim().replace(",", ".");
      const num = Number(raw);
      if (!Number.isFinite(num) || num < 30 || num > 200) {
        $("wErr").textContent = "Введите вес от 30 до 200 кг";
        $("wErr").hidden = false;
        return;
      }
      const weekNum = Number($("wWeekSel").value);
      const target = state.weeks.find((w) => w.week === weekNum);
      if (target) {
        if (!Array.isArray(target.weights)) target.weights = [];
        target.weights.push(Number(num.toFixed(2)));
      }
      closeModal();
      commitChange();
      showToast(`Замер ${num.toFixed(1)} кг добавлен`);
    };
  }

  function openPriceModal(item) {
    const mode = state.shopping.storeMode || "none";
    const labels = state.shopping.storeLabels || { none: "Без магазина", pyaterochka: "Пятёрочка", magnit: "Магнит" };
    const curPrice = Number(item.prices && item.prices[mode]) || 0;
    const defPrice = Number(item.defaultPrices && item.defaultPrices[mode]) || curPrice;
    const q = encodeURIComponent(item.searchQuery || item.name);
    const link5 = `https://5ka.ru/search/?text=${q}`;
    const linkM = `https://magnit.ru/search?term=${q}`;

    openModal(item.name, `
      <form id="priceForm" class="auth-form">
        <div class="app-meta">${escapeHtml(labels[mode] || mode)} · ${escapeHtml(item.qty)}</div>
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
        <div class="btn-row">
          <a class="link-btn" href="${link5}" target="_blank" rel="noopener noreferrer">Пятёрочка</a>
          <a class="link-btn" href="${linkM}" target="_blank" rel="noopener noreferrer">Магнит</a>
        </div>
      </form>
    `);

    const stepPrice = (delta) => {
      const cur = Number($("pValInp").value.trim().replace(",", "."));
      const base = Number.isFinite(cur) ? cur : curPrice;
      $("pValInp").value = String(Math.max(0, Math.round(base + delta)));
    };
    $("pMinusBtn").onclick = () => stepPrice(-10);
    $("pPlusBtn").onclick = () => stepPrice(10);

    $("priceForm").onsubmit = (e) => {
      e.preventDefault();
      const val = Math.round(Number($("pValInp").value.trim().replace(",", ".")));
      if (!Number.isFinite(val) || val < 0 || val > 50000) return;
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

      <label class="field">
        <span class="field-lbl">Текущая фаза питания</span>
        <select id="mPhaseSel" class="input">
          <option value="1" ${state.profile.phase === 1 ? "selected" : ""}>Фаза 1 (нед. 1–2, ~2 070 ккал)</option>
          <option value="2" ${state.profile.phase === 2 ? "selected" : ""}>Фаза 2 (нед. 3+, ~2 440 ккал)</option>
        </select>
      </label>

      <label class="field">
        <span class="field-lbl">Дата дня В1 (старт цикла 4/2)</span>
        <input id="mCycleDate" class="input input-mono" type="date" value="${escapeHtml(state.profile.cycleStartDate || toIsoDate(new Date()))}">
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
    $("mPhaseSel").onchange = (e) => {
      state.profile.phase = Number(e.target.value);
      commitChange();
    };
    $("mCycleDate").onchange = (e) => {
      if (e.target.value) {
        state.profile.cycleStartDate = e.target.value;
        commitChange();
      }
    };
    $("mThemeSel").onchange = (e) => {
      applyTheme(e.target.value);
    };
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
        const text = await file.text();
        const parsed = JSON.parse(text);
        if (!parsed.menus || !parsed.shopping) throw new Error("Неверный JSON");
        state = parsed;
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
      const parsed = normalizeRepoInput($("authOwner").value, $("authRepo").value);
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
        renderApp();
        window.scrollTo({ top: 0, behavior: "instant" });
      };
    });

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
      else updateSyncIcon();
    });
    window.addEventListener("offline", () => {
      syncStatus = "offline";
      updateSyncIcon();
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
