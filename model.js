(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.FoodModel = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const KNOWN_SEARCH_URLS = {
    pyaterochka: "https://5ka.ru/search/?text={q}",
    magnit: "https://magnit.ru/search?term={q}"
  };

  const MEAL_IMAGES = [
    { id: "breakfast", label: "Завтрак", src: "./assets/breakfast.webp" },
    { id: "lunch",     label: "Обед",    src: "./assets/lunch.webp" },
    { id: "dinner",    label: "Ужин",    src: "./assets/dinner.webp" },
    { id: "shake",     label: "Коктейль", src: "./assets/shake.webp" },
    { id: "snack",     label: "Перекус", src: "./assets/snack.webp" }
  ];

  const MEAL_IMAGE_MAP = MEAL_IMAGES.reduce((acc, item) => {
    acc[item.id] = item.src;
    return acc;
  }, {});

  function isSafeImageUrl(url) {
    const val = String(url || "").trim();
    if (!val || val.length > 512) return false;
    if (/[\s\u0000-\u001f]/.test(val)) return false;
    try {
      const parsed = new URL(val);
      return parsed.protocol === "https:";
    } catch {
      return false;
    }
  }

  function sanitizeMealImage(raw) {
    const val = String(raw || "").trim();
    if (!val) return "";
    if (val === "none") return "none";
    if (MEAL_IMAGE_MAP[val]) return val;
    if (isSafeImageUrl(val)) return val;
    return "";
  }

  function resolveMealImageSrc(meal, index) {
    const explicit = meal && typeof meal.image === "string" ? meal.image.trim() : "";
    if (explicit === "none") return "";
    if (explicit && MEAL_IMAGE_MAP[explicit]) return MEAL_IMAGE_MAP[explicit];
    if (explicit && isSafeImageUrl(explicit)) return explicit;

    const name = String((meal && meal.name) || "").toLowerCase();
    if (/(завтрак|каш[аиеу]|овсян|омлет|яйц|сырник)/u.test(name)) return MEAL_IMAGE_MAP.breakfast;
    if (/(коктейл|шейк|смузи|протеин|банан\s*\+|молок)/u.test(name)) return MEAL_IMAGE_MAP.shake;
    if (/(перекус|творог|яблок|йогурт|кефир|орех)/u.test(name)) return MEAL_IMAGE_MAP.snack;
    if (/(обед|суп|рис|греч|куриц|рыб|филе)/u.test(name)) return MEAL_IMAGE_MAP.lunch;
    if (/(ужин|вечер|смен|паст|макарон|мяс|говядин|индейк)/u.test(name)) return MEAL_IMAGE_MAP.dinner;

    const order = ["breakfast", "lunch", "dinner", "shake"];
    if (typeof index === "number" && index >= 0 && index < order.length) {
      return MEAL_IMAGE_MAP[order[index]];
    }
    return MEAL_IMAGE_MAP.snack;
  }

  function uid(prefix) {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  function toNum(value, fallback) {
    const n = Number(String(value ?? "").trim().replace(",", "."));
    return Number.isFinite(n) ? n : (fallback ?? 0);
  }

  function toPosInt(value, fallback) {
    return Math.max(0, Math.round(toNum(value, fallback)));
  }

  function calcKcalFromMacros(p, f, c) {
    return Math.max(0, Math.round(toNum(p, 0) * 4 + toNum(f, 0) * 9 + toNum(c, 0) * 4));
  }

  function calcScaledMacros(input) {
    const src = input && typeof input === "object" ? input : {};
    const g = Math.max(0, toNum(src.grams, 0));
    const p100 = Math.max(0, toNum(src.pPer100, 0));
    const f100 = Math.max(0, toNum(src.fPer100, 0));
    const c100 = Math.max(0, toNum(src.cPer100, 0));
    const kRaw = String(src.kcalPer100 ?? "").trim();
    const k100 = kRaw === ""
      ? Math.max(0, p100 * 4 + f100 * 9 + c100 * 4)
      : Math.max(0, toNum(kRaw, 0));
    const factor = g / 100;
    return {
      grams: Math.round(g * 10) / 10,
      kcal: Math.max(0, Math.round(k100 * factor)),
      p: Math.max(0, Math.round(p100 * factor)),
      f: Math.max(0, Math.round(f100 * factor)),
      c: Math.max(0, Math.round(c100 * factor)),
      kcalPer100: Math.round(k100)
    };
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

  function recalcMenuTotals(menu) {
    if (!menu || !Array.isArray(menu.meals)) return menu;
    let kcal = 0, p = 0, f = 0, c = 0;
    menu.meals.forEach((m) => {
      m.kcal = toPosInt(m.kcal, 0);
      m.p = toPosInt(m.p, 0);
      m.f = toPosInt(m.f, 0);
      m.c = toPosInt(m.c, 0);
      kcal += m.kcal;
      p += m.p;
      f += m.f;
      c += m.c;
    });
    menu.kcal = kcal;
    menu.p = p;
    menu.f = f;
    menu.c = c;
    return menu;
  }

  function parseIsoDate(iso) {
    const [y, m, d] = String(iso || "").split("-").map(Number);
    if (!y || !m || !d) return new Date();
    return new Date(y, m - 1, d);
  }

  function getMenuKeys(state) {
    if (!state || !state.menus) return [];
    const existing = Object.keys(state.menus);
    if (!Array.isArray(state.menuOrder)) {
      state.menuOrder = existing.slice();
    } else {
      state.menuOrder = state.menuOrder.filter((k) => existing.includes(k));
      existing.forEach((k) => {
        if (!state.menuOrder.includes(k)) state.menuOrder.push(k);
      });
    }
    return state.menuOrder;
  }

  function syncLegacyStoreLabels(state) {
    if (!state.shopping) return;
    const labels = {};
    (state.shopping.stores || []).forEach((s) => {
      labels[s.id] = s.name;
    });
    state.shopping.storeLabels = labels;
  }

  function migrateState(rawState) {
    const state = rawState && typeof rawState === "object" ? rawState : {};
    if (!state.profile || typeof state.profile !== "object") {
      state.profile = {
        title: "Мой план питания",
        startWeight: 70,
        heightCm: 175,
        targetRateMin: 0.25,
        targetRateMax: 0.45,
        budgetLimit: 4000,
        city: "",
        shiftLabel: "",
        cycleStartDate: "2026-01-01",
        phase: 1
      };
    }

    // 1. Menus and meals with stable IDs
    if (!state.menus || typeof state.menus !== "object" || !Object.keys(state.menus).length) {
      state.menus = {
        A: { key: "A", name: "Базовый день", shortName: "День А", batchCook: "", meals: [] }
      };
    }
    Object.keys(state.menus).forEach((key) => {
      const m = state.menus[key];
      m.key = key;
      if (!m.name) m.name = key;
      if (!m.shortName) m.shortName = m.name;
      if (typeof m.batchCook !== "string") m.batchCook = "";
      if (!Array.isArray(m.meals)) m.meals = [];
      m.meals.forEach((meal, idx) => {
        if (!meal.id) meal.id = `m_${key}_${idx}`;
        if (typeof meal.time !== "string") meal.time = "";
        if (typeof meal.name !== "string") meal.name = "Приём";
        if (typeof meal.desc !== "string") meal.desc = "";
        meal.image = sanitizeMealImage(meal.image);
      });
      recalcMenuTotals(m);
    });
    getMenuKeys(state);

    // 2. Cycle days
    if (!Array.isArray(state.cycleDays) || !state.cycleDays.length) {
      const firstKey = state.menuOrder[0];
      state.cycleDays = [
        { id: "cd_0", code: "Д1", label: "День 1", isShift: false, shiftLabel: "", menuKey: firstKey, isCookDay: true },
        { id: "cd_1", code: "Д2", label: "День 2", isShift: false, shiftLabel: "", menuKey: firstKey, isCookDay: false }
      ];
    } else {
      const fallbackKey = state.menuOrder[0];
      state.cycleDays = state.cycleDays.map((d, idx) => ({
        id: d.id || `cd_${idx}`,
        code: String(d.code || `Д${idx + 1}`),
        label: String(d.label || d.code || `День ${idx + 1}`),
        isShift: Boolean(d.isShift),
        shiftLabel: typeof d.shiftLabel === "string"
          ? d.shiftLabel
          : (d.isShift ? String(state.profile.shiftLabel || "") : ""),
        menuKey: state.menus[d.menuKey] ? d.menuKey : fallbackKey,
        isCookDay: Boolean(d.isCookDay)
      }));
    }

    // 3. Daily logs migration (legacy meals: boolean[] -> completedMealIds: string[])
    if (!state.dailyLogs || typeof state.dailyLogs !== "object") {
      state.dailyLogs = {};
    }
    const startDt = parseIsoDate(state.profile.cycleStartDate);
    Object.keys(state.dailyLogs).forEach((iso) => {
      const log = state.dailyLogs[iso];
      if (!log || typeof log !== "object") {
        state.dailyLogs[iso] = { completedMealIds: [], extraMeals: [], creatine: false, waterMl: 0, menuOverride: null };
        return;
      }
      if (!Array.isArray(log.completedMealIds)) {
        const ids = [];
        if (Array.isArray(log.meals)) {
          const curDt = parseIsoDate(iso);
          const diff = Math.round((curDt.getTime() - startDt.getTime()) / 86400000);
          const len = state.cycleDays.length;
          const cIdx = ((diff % len) + len) % len;
          const cDay = state.cycleDays[cIdx];
          const targetKey = log.menuOverride || (state.profile.phase === 1 && state.menus.phase1 ? "phase1" : cDay.menuKey);
          const targetMenu = state.menus[targetKey] || state.menus[state.menuOrder[0]];
          if (targetMenu && Array.isArray(targetMenu.meals)) {
            log.meals.forEach((checked, i) => {
              if (checked && targetMenu.meals[i]) ids.push(targetMenu.meals[i].id);
            });
          }
        }
        log.completedMealIds = ids;
      }
      if (!Array.isArray(log.extraMeals)) log.extraMeals = [];
      log.extraMeals.forEach((em, idx) => {
        if (!em.id) em.id = `em_${iso}_${idx}`;
        em.kcal = toPosInt(em.kcal, 0);
        em.p = toPosInt(em.p, 0);
        em.f = toPosInt(em.f, 0);
        em.c = toPosInt(em.c, 0);
        em.done = em.done !== false;
        if (typeof em.time !== "string") em.time = "";
        if (typeof em.desc !== "string") em.desc = "";
        em.image = sanitizeMealImage(em.image);
      });
      if (typeof log.waterMl !== "number") log.waterMl = 0;
      log.creatine = Boolean(log.creatine);
      if (log.menuOverride && !state.menus[log.menuOverride]) log.menuOverride = null;
    });

    // 4. Quick meals library
    if (!Array.isArray(state.quickMeals)) {
      state.quickMeals = [];
    } else {
      state.quickMeals.forEach((qm, idx) => {
        if (!qm.id) qm.id = `qm_${idx}`;
        qm.kcal = toPosInt(qm.kcal, 0);
        qm.p = toPosInt(qm.p, 0);
        qm.f = toPosInt(qm.f, 0);
        qm.c = toPosInt(qm.c, 0);
        if (typeof qm.time !== "string") qm.time = "";
        if (typeof qm.desc !== "string") qm.desc = "";
        qm.image = sanitizeMealImage(qm.image);
      });
    }

    // 5. Swaps with stable IDs
    if (!Array.isArray(state.swaps)) {
      state.swaps = [];
    } else {
      state.swaps.forEach((sw, idx) => {
        if (!sw.id) sw.id = `sw_${idx}`;
        sw.group = String(sw.group || "Замена");
        sw.text = String(sw.text || "");
      });
    }

    // 6. Shopping stores + items
    if (!state.shopping || typeof state.shopping !== "object") {
      state.shopping = { storeMode: "none", stores: [], items: [] };
    }
    if (!Array.isArray(state.shopping.stores) || !state.shopping.stores.length) {
      const legacy = state.shopping.storeLabels && typeof state.shopping.storeLabels === "object"
        ? state.shopping.storeLabels
        : { none: "Без магазина" };
      state.shopping.stores = Object.keys(legacy).map((id) => ({
        id,
        name: String(legacy[id] || id),
        searchUrl: KNOWN_SEARCH_URLS[id] || ""
      }));
    } else {
      state.shopping.stores = state.shopping.stores.map((s) => ({
        id: String(s.id || uid("store")),
        name: String(s.name || s.id || "Магазин"),
        searchUrl: typeof s.searchUrl === "string" ? s.searchUrl : (KNOWN_SEARCH_URLS[s.id] || "")
      }));
    }
    if (!state.shopping.stores.some((s) => s.id === state.shopping.storeMode)) {
      state.shopping.storeMode = state.shopping.stores[0].id;
    }
    syncLegacyStoreLabels(state);

    if (!Array.isArray(state.shopping.items)) state.shopping.items = [];
    state.shopping.items.forEach((it, idx) => {
      if (!it.id) it.id = `it_${idx}`;
      if (!it.dept) it.dept = "Разное";
      if (!it.name) it.name = "Товар";
      if (typeof it.qty !== "string") it.qty = "";
      if (typeof it.hint !== "string") it.hint = "";
      if (typeof it.searchQuery !== "string") it.searchQuery = it.name;
      if (!it.prices || typeof it.prices !== "object") it.prices = {};
      if (!it.defaultPrices || typeof it.defaultPrices !== "object") it.defaultPrices = {};
      const fallbackPrice = Object.values(it.prices).find((v) => Number.isFinite(Number(v))) ?? 0;
      state.shopping.stores.forEach((s) => {
        if (!Number.isFinite(Number(it.prices[s.id]))) it.prices[s.id] = toPosInt(fallbackPrice, 0);
        if (!Number.isFinite(Number(it.defaultPrices[s.id]))) it.defaultPrices[s.id] = toPosInt(it.prices[s.id], 0);
      });
      if (!["buy", "have", "skip"].includes(it.status)) {
        it.status = it.optional ? "skip" : "buy";
      }
      it.optional = Boolean(it.optional);
    });

    // 7. Weeks
    if (!Array.isArray(state.weeks)) state.weeks = [];

    state.schemaVersion = 2;
    return state;
  }

  // --- Menu templates & meals ---
  function addMenuTemplate(state, payload) {
    const key = uid("menu");
    const name = String(payload.name || "").trim() || "Новый шаблон";
    const shortName = String(payload.shortName || "").trim() || name.slice(0, 14);
    state.menus[key] = {
      key,
      name,
      shortName,
      batchCook: String(payload.batchCook || "").trim(),
      kcal: 0,
      p: 0,
      f: 0,
      c: 0,
      meals: []
    };
    getMenuKeys(state).push(key);
    return state.menus[key];
  }

  function updateMenuTemplate(state, key, patch) {
    const menu = state.menus[key];
    if (!menu) return null;
    if (patch.name !== undefined && String(patch.name).trim()) menu.name = String(patch.name).trim();
    if (patch.shortName !== undefined && String(patch.shortName).trim()) menu.shortName = String(patch.shortName).trim();
    if (patch.batchCook !== undefined) menu.batchCook = String(patch.batchCook).trim();
    return menu;
  }

  function deleteMenuTemplate(state, key) {
    const keys = getMenuKeys(state);
    if (keys.length <= 1 || !state.menus[key]) return false;
    delete state.menus[key];
    state.menuOrder = keys.filter((k) => k !== key);
    const fallback = state.menuOrder[0];
    state.cycleDays.forEach((d) => {
      if (d.menuKey === key) d.menuKey = fallback;
    });
    Object.keys(state.dailyLogs || {}).forEach((iso) => {
      if (state.dailyLogs[iso].menuOverride === key) state.dailyLogs[iso].menuOverride = null;
    });
    return true;
  }

  function normalizeMealInput(input) {
    const p = toPosInt(input.p, 0);
    const f = toPosInt(input.f, 0);
    const c = toPosInt(input.c, 0);
    const kcalRaw = String(input.kcal ?? "").trim();
    const kcal = kcalRaw === "" ? calcKcalFromMacros(p, f, c) : toPosInt(kcalRaw, 0);
    const out = {
      time: String(input.time || "").trim(),
      name: String(input.name || "").trim(),
      desc: String(input.desc || "").trim(),
      image: sanitizeMealImage(input.image),
      kcal,
      p,
      f,
      c
    };
    const g = toNum(input.grams, 0);
    if (g > 0) out.grams = Math.round(g * 10) / 10;
    return out;
  }

  function upsertTemplateMeal(state, menuKey, mealObj) {
    const menu = state.menus[menuKey];
    if (!menu) return null;
    const norm = normalizeMealInput(mealObj);
    if (!norm.name) return null;
    if (mealObj.id) {
      const existing = menu.meals.find((m) => m.id === mealObj.id);
      if (existing) {
        Object.assign(existing, norm);
        recalcMenuTotals(menu);
        return existing;
      }
    }
    const created = Object.assign({ id: uid("meal") }, norm);
    menu.meals.push(created);
    recalcMenuTotals(menu);
    return created;
  }

  function moveTemplateMeal(state, menuKey, mealId, dir) {
    const menu = state.menus[menuKey];
    if (!menu) return false;
    const idx = menu.meals.findIndex((m) => m.id === mealId);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= menu.meals.length) return false;
    const tmp = menu.meals[idx];
    menu.meals[idx] = menu.meals[target];
    menu.meals[target] = tmp;
    return true;
  }

  function deleteTemplateMeal(state, menuKey, mealId) {
    const menu = state.menus[menuKey];
    if (!menu) return null;
    const idx = menu.meals.findIndex((m) => m.id === mealId);
    if (idx < 0) return null;
    const [removed] = menu.meals.splice(idx, 1);
    recalcMenuTotals(menu);
    return removed;
  }

  // --- Extra daily meals & quick meals ---
  function ensureDayLog(state, isoDate) {
    if (!state.dailyLogs) state.dailyLogs = {};
    if (!state.dailyLogs[isoDate]) {
      state.dailyLogs[isoDate] = {
        completedMealIds: [],
        extraMeals: [],
        creatine: false,
        waterMl: 0,
        menuOverride: null
      };
    }
    const log = state.dailyLogs[isoDate];
    if (!Array.isArray(log.completedMealIds)) log.completedMealIds = [];
    if (!Array.isArray(log.extraMeals)) log.extraMeals = [];
    return log;
  }

  function addExtraMeal(state, isoDate, mealObj) {
    const norm = normalizeMealInput(mealObj);
    if (!norm.name) return null;
    const log = ensureDayLog(state, isoDate);
    const entry = Object.assign({ id: uid("extra"), done: true }, norm);
    log.extraMeals.push(entry);
    return entry;
  }

  function toggleExtraMeal(state, isoDate, mealId) {
    const log = ensureDayLog(state, isoDate);
    const target = log.extraMeals.find((m) => m.id === mealId);
    if (!target) return false;
    target.done = !target.done;
    return target.done;
  }

  function deleteExtraMeal(state, isoDate, mealId) {
    const log = ensureDayLog(state, isoDate);
    const idx = log.extraMeals.findIndex((m) => m.id === mealId);
    if (idx < 0) return null;
    return log.extraMeals.splice(idx, 1)[0];
  }

  function saveQuickMeal(state, mealObj) {
    const norm = normalizeMealInput(mealObj);
    if (!norm.name) return null;
    if (!Array.isArray(state.quickMeals)) state.quickMeals = [];
    const existing = state.quickMeals.find(
      (q) => q.name.toLowerCase() === norm.name.toLowerCase()
    );
    if (existing) {
      Object.assign(existing, norm);
      return existing;
    }
    const created = Object.assign({ id: uid("qm") }, norm);
    state.quickMeals.push(created);
    return created;
  }

  function deleteQuickMeal(state, id) {
    if (!Array.isArray(state.quickMeals)) return null;
    const idx = state.quickMeals.findIndex((q) => q.id === id);
    if (idx < 0) return null;
    return state.quickMeals.splice(idx, 1)[0];
  }

  // --- Cycle schedule ---
  function pickMenuCycle(state) {
    const keys = getMenuKeys(state).filter((k) => k !== "phase1");
    return keys.length ? keys : getMenuKeys(state);
  }

  function applyCyclePreset(state, presetKey) {
    const mKeys = pickMenuCycle(state);
    const shiftLbl = String(state.profile.shiftLabel || "");
    const mAt = (i) => mKeys[i % mKeys.length];

    if (presetKey === "4/2") {
      state.cycleDays = [
        { id: uid("cd"), code: "В1", label: "Выходной 1", isShift: false, shiftLabel: "",       menuKey: mAt(0), isCookDay: true  },
        { id: uid("cd"), code: "В2", label: "Выходной 2", isShift: false, shiftLabel: "",       menuKey: mAt(0), isCookDay: false },
        { id: uid("cd"), code: "Р1", label: "Рабочий 1",  isShift: true,  shiftLabel: shiftLbl, menuKey: mAt(1), isCookDay: true  },
        { id: uid("cd"), code: "Р2", label: "Рабочий 2",  isShift: true,  shiftLabel: shiftLbl, menuKey: mAt(1), isCookDay: false },
        { id: uid("cd"), code: "Р3", label: "Рабочий 3",  isShift: true,  shiftLabel: shiftLbl, menuKey: mAt(2), isCookDay: true  },
        { id: uid("cd"), code: "Р4", label: "Рабочий 4",  isShift: true,  shiftLabel: shiftLbl, menuKey: mAt(2), isCookDay: false }
      ];
    } else if (presetKey === "5/2") {
      state.cycleDays = [
        { id: uid("cd"), code: "Пн", label: "Понедельник", isShift: true,  shiftLabel: shiftLbl, menuKey: mAt(0), isCookDay: true  },
        { id: uid("cd"), code: "Вт", label: "Вторник",     isShift: true,  shiftLabel: shiftLbl, menuKey: mAt(0), isCookDay: false },
        { id: uid("cd"), code: "Ср", label: "Среда",       isShift: true,  shiftLabel: shiftLbl, menuKey: mAt(1), isCookDay: true  },
        { id: uid("cd"), code: "Чт", label: "Четверг",     isShift: true,  shiftLabel: shiftLbl, menuKey: mAt(1), isCookDay: false },
        { id: uid("cd"), code: "Пт", label: "Пятница",     isShift: true,  shiftLabel: shiftLbl, menuKey: mAt(2), isCookDay: true  },
        { id: uid("cd"), code: "Сб", label: "Суббота",     isShift: false, shiftLabel: "",       menuKey: mAt(2), isCookDay: false },
        { id: uid("cd"), code: "Вс", label: "Воскресенье", isShift: false, shiftLabel: "",       menuKey: mAt(0), isCookDay: false }
      ];
    } else if (presetKey === "2/2") {
      state.cycleDays = [
        { id: uid("cd"), code: "Р1", label: "Рабочий 1",  isShift: true,  shiftLabel: shiftLbl, menuKey: mAt(0), isCookDay: false },
        { id: uid("cd"), code: "Р2", label: "Рабочий 2",  isShift: true,  shiftLabel: shiftLbl, menuKey: mAt(0), isCookDay: false },
        { id: uid("cd"), code: "В1", label: "Выходной 1", isShift: false, shiftLabel: "",       menuKey: mAt(1), isCookDay: true  },
        { id: uid("cd"), code: "В2", label: "Выходной 2", isShift: false, shiftLabel: "",       menuKey: mAt(1), isCookDay: false }
      ];
    } else if (presetKey === "3/3") {
      state.cycleDays = [
        { id: uid("cd"), code: "Р1", label: "Рабочий 1",  isShift: true,  shiftLabel: shiftLbl, menuKey: mAt(0), isCookDay: false },
        { id: uid("cd"), code: "Р2", label: "Рабочий 2",  isShift: true,  shiftLabel: shiftLbl, menuKey: mAt(0), isCookDay: false },
        { id: uid("cd"), code: "Р3", label: "Рабочий 3",  isShift: true,  shiftLabel: shiftLbl, menuKey: mAt(1), isCookDay: false },
        { id: uid("cd"), code: "В1", label: "Выходной 1", isShift: false, shiftLabel: "",       menuKey: mAt(1), isCookDay: true  },
        { id: uid("cd"), code: "В2", label: "Выходной 2", isShift: false, shiftLabel: "",       menuKey: mAt(2), isCookDay: false },
        { id: uid("cd"), code: "В3", label: "Выходной 3", isShift: false, shiftLabel: "",       menuKey: mAt(2), isCookDay: true  }
      ];
    } else {
      return false;
    }
    return true;
  }

  function addCycleDay(state, dayObj) {
    if (state.cycleDays.length >= 14) return null;
    const mKeys = getMenuKeys(state);
    const n = state.cycleDays.length + 1;
    const day = {
      id: uid("cd"),
      code: String((dayObj && dayObj.code) || `Д${n}`).trim() || `Д${n}`,
      label: String((dayObj && dayObj.label) || `День ${n}`).trim() || `День ${n}`,
      isShift: Boolean(dayObj && dayObj.isShift),
      shiftLabel: String((dayObj && dayObj.shiftLabel) || "").trim(),
      menuKey: (dayObj && state.menus[dayObj.menuKey]) ? dayObj.menuKey : mKeys[0],
      isCookDay: Boolean(dayObj && dayObj.isCookDay)
    };
    state.cycleDays.push(day);
    return day;
  }

  function updateCycleDay(state, idx, patch) {
    const day = state.cycleDays[idx];
    if (!day) return null;
    if (patch.code !== undefined) day.code = String(patch.code).trim().slice(0, 4) || day.code;
    if (patch.label !== undefined) day.label = String(patch.label).trim() || day.code;
    if (patch.isShift !== undefined) day.isShift = Boolean(patch.isShift);
    if (patch.shiftLabel !== undefined) day.shiftLabel = String(patch.shiftLabel).trim();
    if (patch.menuKey !== undefined && state.menus[patch.menuKey]) day.menuKey = patch.menuKey;
    if (patch.isCookDay !== undefined) day.isCookDay = Boolean(patch.isCookDay);
    return day;
  }

  function deleteCycleDay(state, idx) {
    if (state.cycleDays.length <= 2 || idx < 0 || idx >= state.cycleDays.length) return null;
    return state.cycleDays.splice(idx, 1)[0];
  }

  // --- Shopping items & stores ---
  function getDepartments(state) {
    const out = [];
    (state.shopping.items || []).forEach((it) => {
      if (it.dept && !out.includes(it.dept)) out.push(it.dept);
    });
    return out;
  }

  function upsertShoppingItem(state, itemObj) {
    const name = String(itemObj.name || "").trim();
    if (!name) return null;
    const dept = String(itemObj.dept || "Разное").trim() || "Разное";
    const qty = String(itemObj.qty || "").trim();
    const hint = String(itemObj.hint || "").trim();
    const optional = Boolean(itemObj.optional);
    const mode = state.shopping.storeMode;
    const priceInput = itemObj.price !== undefined ? toPosInt(itemObj.price, 0) : null;

    if (itemObj.id) {
      const existing = state.shopping.items.find((x) => x.id === itemObj.id);
      if (existing) {
        existing.name = name;
        existing.dept = dept;
        existing.qty = qty;
        existing.hint = hint;
        existing.optional = optional;
        existing.searchQuery = String(itemObj.searchQuery || name).trim();
        if (priceInput !== null) {
          if (!existing.prices) existing.prices = {};
          existing.prices[mode] = priceInput;
        }
        return existing;
      }
    }

    const basePrice = priceInput !== null ? priceInput : 0;
    const prices = {};
    const defaultPrices = {};
    state.shopping.stores.forEach((s) => {
      prices[s.id] = basePrice;
      defaultPrices[s.id] = basePrice;
    });
    const created = {
      id: uid("item"),
      dept,
      name,
      qty,
      status: optional ? "skip" : "buy",
      optional,
      prices,
      defaultPrices,
      hint,
      searchQuery: name
    };
    state.shopping.items.push(created);
    return created;
  }

  function deleteShoppingItem(state, id) {
    const idx = state.shopping.items.findIndex((x) => x.id === id);
    if (idx < 0) return null;
    return state.shopping.items.splice(idx, 1)[0];
  }

  function addStore(state, payload) {
    const name = String(payload.name || "").trim();
    if (!name) return null;
    const id = uid("store");
    const searchUrl = String(payload.searchUrl || "").trim();
    const firstStoreId = state.shopping.stores[0] ? state.shopping.stores[0].id : null;
    const store = { id, name, searchUrl };
    state.shopping.stores.push(store);
    state.shopping.items.forEach((it) => {
      const base = firstStoreId && it.prices ? toPosInt(it.prices[firstStoreId], 0) : 0;
      it.prices[id] = base;
      it.defaultPrices[id] = base;
    });
    syncLegacyStoreLabels(state);
    return store;
  }

  function updateStore(state, id, patch) {
    const store = state.shopping.stores.find((s) => s.id === id);
    if (!store) return null;
    if (patch.name !== undefined && String(patch.name).trim()) store.name = String(patch.name).trim();
    if (patch.searchUrl !== undefined) store.searchUrl = String(patch.searchUrl).trim();
    syncLegacyStoreLabels(state);
    return store;
  }

  function deleteStore(state, id) {
    if (state.shopping.stores.length <= 1) return false;
    const idx = state.shopping.stores.findIndex((s) => s.id === id);
    if (idx < 0) return false;
    state.shopping.stores.splice(idx, 1);
    state.shopping.items.forEach((it) => {
      if (it.prices) delete it.prices[id];
      if (it.defaultPrices) delete it.defaultPrices[id];
    });
    if (state.shopping.storeMode === id) {
      state.shopping.storeMode = state.shopping.stores[0].id;
    }
    syncLegacyStoreLabels(state);
    return true;
  }

  // --- Swaps ---
  function upsertSwap(state, swapObj) {
    const group = String(swapObj.group || "").trim();
    const text = String(swapObj.text || "").trim();
    if (!group || !text) return null;
    if (!Array.isArray(state.swaps)) state.swaps = [];
    if (swapObj.id) {
      const existing = state.swaps.find((s) => s.id === swapObj.id);
      if (existing) {
        existing.group = group;
        existing.text = text;
        return existing;
      }
    }
    const created = { id: uid("sw"), group, text };
    state.swaps.push(created);
    return created;
  }

  function deleteSwap(state, id) {
    if (!Array.isArray(state.swaps)) return null;
    const idx = state.swaps.findIndex((s) => s.id === id);
    if (idx < 0) return null;
    return state.swaps.splice(idx, 1)[0];
  }

  return {
    MEAL_IMAGES,
    isSafeImageUrl,
    sanitizeMealImage,
    resolveMealImageSrc,
    uid,
    toNum,
    toPosInt,
    calcKcalFromMacros,
    calcScaledMacros,
    normalizeRepoInput,
    recalcMenuTotals,
    getMenuKeys,
    migrateState,
    addMenuTemplate,
    updateMenuTemplate,
    deleteMenuTemplate,
    upsertTemplateMeal,
    moveTemplateMeal,
    deleteTemplateMeal,
    ensureDayLog,
    addExtraMeal,
    toggleExtraMeal,
    deleteExtraMeal,
    saveQuickMeal,
    deleteQuickMeal,
    applyCyclePreset,
    addCycleDay,
    updateCycleDay,
    deleteCycleDay,
    getDepartments,
    upsertShoppingItem,
    deleteShoppingItem,
    addStore,
    updateStore,
    deleteStore,
    upsertSwap,
    deleteSwap
  };
});
