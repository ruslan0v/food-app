(function () {
  "use strict";

  const LS_CONFIG = "food_pwa_config_v1";
  const LS_STATE = "food_pwa_state_v1";
  const LS_SHA = "food_pwa_sha_v1";
  const LS_THEME = "food_pwa_theme_v1";
  const LS_PENDING = "food_pwa_pending_v1";
  const DATA_PATH = "data.json";
  const API_VERSION = "2022-11-28";

  const $ = (id) => document.getElementById(id);

  let config = null;
  let state = null;
  let fileSha = null;
  let activeTab = "today";
  let selectedDate = toIsoDate(new Date());
  let pendingSync = false;
  let syncStatus = "idle"; // idle | syncing | synced | offline | error
  let pushTimer = null;
  let toastTimer = null;

  // --- Utilities ---
  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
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

  function showToast(msg) {
    const el = $("toast");
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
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

  // --- GitHub Contents API ---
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

  async function pullFromGitHub(silent) {
    if (!config) return false;
    if (!navigator.onLine) {
      syncStatus = "offline";
      updateSyncPill();
      return false;
    }
    syncStatus = "syncing";
    updateSyncPill();
    try {
      const res = await fetch(`${ghUrl()}?t=${Date.now()}`, {
        method: "GET",
        headers: ghHeaders(),
        cache: "no-store"
      });
      if (res.status === 401 || res.status === 403) {
        throw new Error("Токен отклонён или не имеет доступа к этому репозиторию.");
      }
      if (res.status === 404) {
        throw new Error("Файл data.json или репозиторий не найден. Проверьте логин, имя репо и права токена.");
      }
      if (!res.ok) {
        throw new Error(`Ошибка GitHub API (${res.status})`);
      }
      const payload = await res.json();
      const parsed = JSON.parse(base64ToUtf8(payload.content));
      if (!parsed || typeof parsed !== "object" || !parsed.menus || !parsed.shopping) {
        throw new Error("Некорректный формат data.json.");
      }
      state = parsed;
      fileSha = payload.sha || null;
      pendingSync = false;
      saveLocal();
      syncStatus = "synced";
      updateSyncPill();
      renderApp();
      if (!silent) showToast("Данные обновлены из облака");
      return true;
    } catch (err) {
      syncStatus = navigator.onLine ? "error" : "offline";
      updateSyncPill();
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
      updateSyncPill();
      return false;
    }
    syncStatus = "syncing";
    updateSyncPill();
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
        throw new Error(`Ошибка сохранения (${res.status})`);
      }
      const saved = await res.json();
      fileSha = saved.content && saved.content.sha ? saved.content.sha : fileSha;
      pendingSync = false;
      saveLocal();
      syncStatus = "synced";
      updateSyncPill();
      return true;
    } catch (err) {
      pendingSync = true;
      syncStatus = navigator.onLine ? "error" : "offline";
      saveLocal();
      updateSyncPill();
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

  function updateSyncPill() {
    const btn = $("syncBtn");
    if (!btn) return;
    btn.classList.remove("pending", "error");
    if (syncStatus === "syncing") {
      btn.textContent = "Синк…";
      btn.classList.add("pending");
    } else if (syncStatus === "offline" || pendingSync) {
      btn.textContent = navigator.onLine ? "Ожидает" : "Офлайн";
      btn.classList.add("pending");
    } else if (syncStatus === "error") {
      btn.textContent = "Ошибка";
      btn.classList.add("error");
    } else if (syncStatus === "synced") {
      btn.textContent = "В облаке";
    } else {
      btn.textContent = "Синк";
    }
  }

  // --- Domain Helpers ---
  function getCycleInfo(isoDate) {
    const days = Array.isArray(state.cycleDays) && state.cycleDays.length ? state.cycleDays : [
      { code: "В1", label: "Выходной 1", isShift: false, menuKey: "A", isCookDay: true }
    ];
    const start = parseIsoDate(state.profile.cycleStartDate || isoDate);
    const cur = parseIsoDate(isoDate);
    const diffDays = Math.round((cur.getTime() - start.getTime()) / 86400000);
    const len = days.length;
    const idx = ((diffDays % len) + len) % len;
    return { index: idx, info: days[idx] };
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

    let statusTitle = "Добавьте 3–4 утренних замера";
    let statusDesc = "Считайте среднее за неделю — отдельные дни колеблются из-за воды и еды.";
    if (filled.length >= 1) {
      const last = filled[filled.length - 1];
      if (last.week <= 2) {
        statusTitle = `Неделя ${last.week}: адаптация ЖКТ`;
        statusDesc = "Закрепляем 4 приёма пищи в день. Калории не меняем (~2 070 ккал).";
      } else if (last.week === 3) {
        statusTitle = "Неделя 3: переход на профицит";
        statusDesc = "Если стартовал креатин, скачок +0.8..1.5 кг за счёт воды в мышцах — это норма.";
      } else if (filled.length >= 2) {
        const prev = filled[filled.length - 2];
        const minR = Number(state.profile.targetRateMin ?? 0.25);
        const maxR = Number(state.profile.targetRateMax ?? 0.45);
        if (last.delta !== null && prev.delta !== null && last.delta < 0.15 && prev.delta < 0.15) {
          statusTitle = "Темп низкий 2 недели подряд";
          statusDesc = "Добавьте +180..200 ккал/день: +1 банан и 1 ч.л. масла или +40 г сухой крупы.";
        } else if (last.delta !== null && prev.delta !== null && last.delta > 0.5 && prev.delta > 0.5) {
          statusTitle = "Темп выше целевого 2 недели подряд";
          statusDesc = "Убавьте ~150 ккал/день (чуть меньше масла/мёда или 1 ломтика хлеба).";
        } else if (last.delta !== null && last.delta >= minR && last.delta <= maxR) {
          statusTitle = `Темп +${last.delta.toFixed(2)} кг/нед — в целевой зоне`;
          statusDesc = `Калорийность не меняем: держим ~${fmtInt(last.planKcal)} ккал/день.`;
        } else if (last.delta !== null) {
          const sign = last.delta >= 0 ? "+" : "";
          statusTitle = `Изменение за неделю: ${sign}${last.delta.toFixed(2)} кг`;
          statusDesc = "Оценивайте тренд по двум неделям подряд, прежде чем менять калории.";
        }
      }
    }

    return { rows, filled, current, gain, bmi, statusTitle, statusDesc };
  }

  function buildWeightSvg(filled) {
    if (!filled.length) {
      return `<div class="chart-empty">График появится после первого утреннего замера веса.</div>`;
    }
    const W = 340;
    const H = 152;
    const padL = 40;
    const padR = 20;
    const padT = 22;
    const padB = 26;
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
      const margin = (maxV - minV) * 0.16;
      minV -= margin;
      maxV += margin;
    }

    const xAt = (i) => filled.length === 1 ? padL + plotW / 2 : padL + (i / (filled.length - 1)) * plotW;
    const yAt = (v) => padT + (1 - (v - minV) / (maxV - minV)) * plotH;

    let grid = "";
    for (let g = 0; g <= 3; g++) {
      const y = padT + (g / 3) * plotH;
      const v = maxV - (g / 3) * (maxV - minV);
      grid += `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="${g === 3 ? "var(--border-strong)" : "var(--border)"}" stroke-width="1"/>`;
      grid += `<text x="${padL - 6}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--text-3)">${v.toFixed(1)}</text>`;
    }

    const pts = filled.map((d, i) => [xAt(i), yAt(d.avg)]);
    const polyLine = pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
    const area = `${polyLine} ${pts[pts.length - 1][0].toFixed(1)},${padT + plotH} ${pts[0][0].toFixed(1)},${padT + plotH}`;

    let nodes = "";
    const labelStep = filled.length > 7 ? 2 : 1;
    filled.forEach((d, i) => {
      const [cx, cy] = pts[i];
      const isLast = i === filled.length - 1;
      nodes += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${isLast ? 4.8 : 3.8}" fill="${isLast ? "var(--accent)" : "var(--surface)"}" stroke="var(--accent)" stroke-width="2.2"/>`;
      if (i % labelStep === 0 || isLast) {
        nodes += `<text x="${cx.toFixed(1)}" y="${(cy - 9).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="${isLast ? "700" : "600"}" fill="${isLast ? "var(--accent-text)" : "var(--text)"}">${d.avg.toFixed(1)}</text>`;
        nodes += `<text x="${cx.toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="9.5" fill="${isLast ? "var(--text)" : "var(--text-2)"}">Н${d.week}</text>`;
      }
    });

    return `<svg viewBox="0 0 ${W} ${H}" style="display:block;width:100%;height:auto;">
      ${grid}
      ${filled.length > 1 ? `<polygon points="${area}" fill="var(--accent)" fill-opacity="0.14"/>` : ""}
      ${filled.length > 1 ? `<polyline points="${polyLine}" fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>` : ""}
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
    updateSyncPill();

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
    const cycle = getCycleInfo(selectedDate).info;
    const log = getDayLog(selectedDate);
    const menu = resolveMenu(selectedDate, cycle, log);

    $("headerTitle").textContent = `${formatShortDate(selectedDate)} · ${cycle.code} (4/2)`;
    const shiftTxt = cycle.isShift ? `Смена ${state.profile.shiftLabel || ""}` : "Выходной";
    $("headerMeta").textContent = `${shiftTxt} · ${menu.shortName}`;

    let eatenKcal = 0, eatenP = 0, eatenF = 0, eatenC = 0, eatenCount = 0;
    let firstUnchecked = -1;
    menu.meals.forEach((m, i) => {
      if (log.meals[i]) {
        eatenKcal += m.kcal; eatenP += m.p; eatenF += m.f; eatenC += m.c; eatenCount++;
      } else if (firstUnchecked === -1) {
        firstUnchecked = i;
      }
    });
    const pct = Math.min(100, Math.round((eatenKcal / (menu.kcal || 1)) * 100));
    const overrideVal = log.menuOverride || "auto";

    const mealCards = menu.meals.map((m, i) => {
      const done = Boolean(log.meals[i]);
      const isNext = !done && i === firstUnchecked;
      return `<button type="button" class="meal ${done ? "done" : ""} ${isNext ? "next" : ""}" data-meal-idx="${i}">
        <span class="chk ${done ? "checked" : ""}" aria-hidden="true">${done ? "✓" : ""}</span>
        <span class="meal-body">
          <span class="meal-top">
            <span class="meal-name">${escapeHtml(m.time)} · ${escapeHtml(m.name)}${isNext ? `<span class="next-tag">ДАЛЕЕ</span>` : ""}</span>
            <span class="meal-kcal">${fmtInt(m.kcal)} ккал</span>
          </span>
          <span class="meal-desc">${escapeHtml(m.desc)}</span>
        </span>
      </button>`;
    }).join("");

    const waterL = (log.waterMl / 1000).toFixed(2).replace(/\.00$/, ".0");

    $("tabToday").innerHTML = `
      <div class="date-bar">
        <div class="date-nav-group">
          <button type="button" class="btn-nav" id="prevDayBtn" aria-label="Предыдущий день">‹</button>
          <span class="date-label">${escapeHtml(formatShortDate(selectedDate))}</span>
          <button type="button" class="btn-nav" id="nextDayBtn" aria-label="Следующий день">›</button>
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
          <span class="progress-title">Съедено: ${eatenCount} из 4 приёмов</span>
          <span class="progress-val">${fmtInt(eatenKcal)} / ${fmtInt(menu.kcal)} ккал</span>
        </div>
        <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
        <div class="macro-row">
          <span>Б: ${eatenP} / ${menu.p} г</span>
          <span>Ж: ${eatenF} / ${menu.f} г</span>
          <span>У: ${eatenC} / ${menu.c} г</span>
        </div>
      </div>

      <div class="batch-box">
        <div>
          <div class="batch-title">${cycle.isCookDay ? "Готовка на 2 дня (сегодня)" : "Разогрев готовой базы"}</div>
          <div class="batch-desc">${escapeHtml(menu.batchCook)}</div>
        </div>
        <button type="button" id="openSwapsBtn" class="btn-mini">Замены</button>
      </div>

      <div class="meal-list">${mealCards}</div>

      <div class="supp-row">
        <div>
          <div class="supp-title">Креатин моногидрат · 5 г</div>
          <div class="supp-sub">Вода: ${waterL} / 2.0 л</div>
        </div>
        <div class="supp-actions">
          <button type="button" id="waterMinusBtn" class="btn-step" aria-label="Минус 250 мл">−</button>
          <button type="button" id="waterPlusBtn" class="btn-step" aria-label="Плюс 250 мл">+</button>
          <button type="button" id="creatineToggleBtn" class="chk ${log.creatine ? "checked" : ""}" aria-label="Отметить креатин">${log.creatine ? "✓" : ""}</button>
        </div>
      </div>
    `;

    $("prevDayBtn").onclick = () => { selectedDate = shiftIsoDate(selectedDate, -1); renderToday(); };
    $("nextDayBtn").onclick = () => { selectedDate = shiftIsoDate(selectedDate, 1); renderToday(); };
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
        ? w.vals.map((v, idx) => `<button type="button" class="w-chip" data-del-week="${w.week}" data-del-idx="${idx}" title="Нажмите, чтобы удалить">${v.toFixed(1)} ×</button>`).join("")
        : `<span class="w-stage">Нет замеров</span>`;
      const deltaTxt = w.delta === null ? (w.vals.length ? "База" : "—") : `${w.delta >= 0 ? "+" : ""}${w.delta.toFixed(2)} кг`;
      return `<div class="week-row">
        <div class="week-left">
          <div class="w-name">Неделя ${w.week} · ${fmtInt(w.planKcal)} ккал</div>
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
      <div class="shop-toolbar">
        <span class="app-meta">Цель темпа: +${state.profile.targetRateMin}..${state.profile.targetRateMax} кг/нед</span>
        <button type="button" id="addWeightBtn" class="pill pill-accent">+ Замер</button>
      </div>

      <div class="kpi-grid">
        <div class="kpi-box">
          <div class="kpi-lbl">Средний</div>
          <div class="kpi-num">${stats.current.toFixed(1)} кг</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-lbl">Прибавка</div>
          <div class="kpi-num accent">${signGain}${stats.gain.toFixed(1)} кг</div>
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
        <div class="chart-title">
          <span>Средний вес по неделям (кг)</span>
          <span>12 недель</span>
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
        target.weights.splice(delIdx, 1);
        commitChange();
      };
    });
  }

  function renderShop() {
    const shop = state.shopping;
    const mode = shop.storeMode || "none";
    const labels = shop.storeLabels || { none: "Без магазина", pyaterochka: "Пятёрочка", magnit: "Магнит" };
    const limit = Number(state.profile.budgetLimit) || 4000;

    $("headerTitle").textContent = `Закупки · ${state.profile.city || ""}`;
    $("headerMeta").textContent = "Раз в 6 дней · в Выходной 1 перед готовкой";

    let total = 0, buyCount = 0, baseCount = 0;
    shop.items.forEach((it) => {
      if (!it.optional) baseCount++;
      if (it.status === "buy") {
        buyCount++;
        total += Number(it.prices && it.prices[mode]) || 0;
      }
    });
    const pct = Math.min(100, Math.round((total / limit) * 100));

    const groups = [];
    const map = new Map();
    shop.items.forEach((it) => {
      if (!map.has(it.dept)) {
        map.set(it.dept, []);
        groups.push(it.dept);
      }
      map.get(it.dept).push(it);
    });

    const listHtml = groups.map((dept) => {
      const itemsHtml = map.get(dept).map((it) => {
        const price = Number(it.prices && it.prices[mode]) || 0;
        const isHave = it.status === "have";
        const isSkip = it.status === "skip";
        const rightHtml = isHave
          ? `<span class="have-chip">Есть дома</span>`
          : isSkip
            ? `<button type="button" class="price-chip" data-price-id="${escapeHtml(it.id)}">Опция</button>`
            : `<button type="button" class="price-chip" data-price-id="${escapeHtml(it.id)}">${fmtInt(price)} ₽</button>`;
        return `<div class="shop-item ${isHave ? "have" : ""} ${isSkip ? "skip" : ""}">
          <button type="button" class="shop-check-btn" data-toggle-id="${escapeHtml(it.id)}">
            <span class="chk ${isHave ? "checked" : ""}" aria-hidden="true">${isHave ? "✓" : ""}</span>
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
    }).join("");

    $("tabShop").innerHTML = `
      <div class="seg-3" role="tablist" aria-label="Режим цен">
        ${["none", "pyaterochka", "magnit"].map((k) => `<button type="button" class="seg-btn ${mode === k ? "active" : ""}" data-store="${k}">${escapeHtml(labels[k] || k)}</button>`).join("")}
      </div>

      <div class="card">
        <div class="progress-head">
          <span class="progress-title">Прогноз чека (${buyCount} поз. из ${baseCount} баз.)</span>
          <span class="progress-val">${fmtInt(total)} ₽</span>
        </div>
        <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
        <div class="macro-row">
          <span>${total <= limit ? `Лимит: ${fmtInt(limit)} ₽/нед` : `Выше лимита ${fmtInt(limit)} ₽`}</span>
          <span>Тап по цене — правка</span>
        </div>
      </div>

      <div class="shop-toolbar">
        <span class="app-meta">В месяц (~×4.3): ${fmtInt(Math.round(total * 4.3))} ₽</span>
        <button type="button" id="resetShopBtn" class="btn-mini">Сбросить чек</button>
      </div>

      ${listHtml}
    `;

    $("tabShop").querySelectorAll("[data-store]").forEach((btn) => {
      btn.onclick = () => {
        shop.storeMode = btn.dataset.store;
        commitChange();
      };
    });
    $("resetShopBtn").onclick = () => {
      shop.items.forEach((it) => { it.status = it.optional ? "skip" : "buy"; });
      commitChange();
      showToast("Базовая корзина сброшена к покупке");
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
    openModal("Равнозначные замены", html || `<div class="app-meta">Список замен пуст.</div>`);
  }

  function openWeightModal() {
    const defaultWeek = state.weeks.reduce((acc, w) => (w.weights && w.weights.length ? w.week : acc), 1);
    const options = state.weeks.map((w) => `<option value="${w.week}" ${w.week === defaultWeek ? "selected" : ""}>Неделя ${w.week} (${escapeHtml(w.stage)})</option>`).join("");
    openModal("Новый утренний замер", `
      <form id="weightForm" class="auth-form">
        <label class="field">
          <span class="field-lbl">Неделя</span>
          <select id="wWeekSel" class="input">${options}</select>
        </label>
        <label class="field">
          <span class="field-lbl">Вес натощак (кг)</span>
          <input id="wValInp" class="input" type="text" inputmode="decimal" placeholder="Например, 49.4" required>
        </label>
        <div id="wErr" class="form-error" hidden></div>
        <button type="submit" class="btn-primary">Сохранить замер</button>
      </form>
    `);
    $("weightForm").onsubmit = (e) => {
      e.preventDefault();
      const raw = $("wValInp").value.trim().replace(",", ".");
      const num = Number(raw);
      if (!Number.isFinite(num) || num < 30 || num > 200) {
        $("wErr").textContent = "Введите корректный вес от 30 до 200 кг.";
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
    setTimeout(() => $("wValInp")?.focus(), 50);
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
        <div class="app-meta">Режим: ${escapeHtml(labels[mode] || mode)} · ${escapeHtml(item.qty)}</div>
        <label class="field">
          <span class="field-lbl">Фактическая цена (₽)</span>
          <input id="pValInp" class="input" type="text" inputmode="numeric" value="${curPrice}" required>
        </label>
        <div class="btn-row">
          <button type="submit" class="btn-primary">Сохранить</button>
          <button type="button" id="pResetBtn" class="btn-secondary">Сбросить (${defPrice} ₽)</button>
        </div>
        ${item.optional ? `<button type="button" id="pOptToggleBtn" class="btn-secondary">${item.status === "buy" ? "Убрать из покупки" : "Включить в покупку"}</button>` : ""}
        <div class="btn-row">
          <a class="link-btn" href="${link5}" target="_blank" rel="noopener noreferrer">Поиск в Пятёрочке</a>
          <a class="link-btn" href="${linkM}" target="_blank" rel="noopener noreferrer">Поиск в Магните</a>
        </div>
      </form>
    `);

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
    openModal("Настройки и облако", `
      <div class="swap-card">
        <div class="swap-group">Хранилище GitHub</div>
        <div class="swap-text">${escapeHtml(config.owner)} / ${escapeHtml(config.repo)} (${DATA_PATH})</div>
        <div class="app-meta" style="margin-top:4px;">${pendingSync ? "Есть неотправленные изменения" : "Всё синхронизировано"}</div>
      </div>

      <div class="btn-row">
        <button type="button" id="mPullBtn" class="btn-secondary">Загрузить из облака</button>
        <button type="button" id="mPushBtn" class="btn-secondary">Сохранить в облако</button>
      </div>

      <label class="field">
        <span class="field-lbl">Текущая фаза питания</span>
        <select id="mPhaseSel" class="input">
          <option value="1" ${state.profile.phase === 1 ? "selected" : ""}>Фаза 1 (Нед. 1–2, ~2 070 ккал)</option>
          <option value="2" ${state.profile.phase === 2 ? "selected" : ""}>Фаза 2 (Нед. 3+, цикл А/Б/В, ~2 440 ккал)</option>
        </select>
      </label>

      <label class="field">
        <span class="field-lbl">Дата дня В1 (точка старта цикла 4/2)</span>
        <input id="mCycleDate" class="input" type="date" value="${escapeHtml(state.profile.cycleStartDate || toIsoDate(new Date()))}">
      </label>

      <label class="field">
        <span class="field-lbl">Тема оформления</span>
        <select id="mThemeSel" class="input">
          <option value="auto" ${theme === "auto" ? "selected" : ""}>Авто (как на устройстве)</option>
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

    $("toggleTokenBtn").onclick = () => {
      const inp = $("authToken");
      const show = inp.type === "password";
      inp.type = show ? "text" : "password";
      $("toggleTokenBtn").textContent = show ? "Скрыть" : "Показать";
    };

    $("authForm").onsubmit = async (e) => {
      e.preventDefault();
      const owner = $("authOwner").value.trim();
      const repo = $("authRepo").value.trim();
      const token = $("authToken").value.trim();
      const errEl = $("authError");
      const btn = $("authSubmitBtn");
      errEl.hidden = true;
      btn.disabled = true;
      btn.textContent = "Проверка доступа…";

      config = { owner, repo, token };
      try {
        await pullFromGitHub(true);
        saveLocal();
        renderRoot();
        showToast("Подключено к приватному репозиторию");
      } catch (err) {
        config = null;
        errEl.textContent = err.message || "Не удалось подключиться";
        errEl.hidden = false;
      } finally {
        btn.disabled = false;
        btn.textContent = "Подключить и синхронизировать";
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
      else updateSyncPill();
    });
    window.addEventListener("offline", () => {
      syncStatus = "offline";
      updateSyncPill();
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
