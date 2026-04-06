/**
 * AI Health Assistant — dashboard: wellness score, weather, API chat, local habits.
 * Auth & cloud sync: Firebase (Auth + Firestore). Config from GET /api/firebase-config.
 */
/* global firebase */

const API_BASE = "";

const LANGUAGES = [
  "English",
  "Hindi",
  "Gujarati",
  "Korean",
  "Turkish",
  "German",
  "French",
  "Arabic",
  "Urdu",
  "Tamil",
  "Telugu",
  "Chinese",
  "Japanese",
];

const STORAGE_KEY = "ai-health-assistant-daily-v2";
const THEME_KEY = "ai-health-assistant-theme";

const STREAK_MILESTONES = [1, 3, 7, 14, 30];

/** @type {number | null} */
let meterAnimFrame = null;
/** @type {number | null} */
let displayedMeterScore = null;

/** @type {any} */
let sleepTrendChart = null;
/** @type {any} */
let waterTrendChart = null;

/** @type {number | null} */
let tomorrowRefreshTimer = null;

/** @type {string | null} */
let currentUid = null;
let firestoreSaveTimer = null;
/** @type {boolean} */
let authFormModeSignIn = true;
/** @type {boolean} */
let firebaseReady = false;

const moods = [
  { id: "great", label: "Great", emoji: "😊" },
  { id: "ok", label: "Okay", emoji: "🙂" },
  { id: "low", label: "Low", emoji: "😔" },
  { id: "anxious", label: "Anxious", emoji: "😰" },
];

const MOOD_SCORES = { great: 100, ok: 78, low: 52, anxious: 48 };

const RING_C = 2 * Math.PI * 52;

function clamp(x, lo, hi) {
  return Math.max(lo, Math.min(hi, x));
}

function sleepComponent(hours) {
  if (hours <= 0) return 0;
  if (hours < 4) return 25 + hours * 5;
  if (hours < 7) return 40 + (hours - 4) * 15;
  if (hours <= 9) return 100;
  if (hours <= 11) return 100 - (hours - 9) * 20;
  return clamp(60 - (hours - 11) * 10, 0, 60);
}

function waterComponent(glasses) {
  if (glasses <= 0) return 0;
  const ratio = glasses / 8;
  return ratio >= 1 ? 100 : clamp(ratio * 100, 0, 99);
}

function stepsComponent(steps) {
  if (steps <= 0) return 15;
  if (steps < 3000) return 30 + (steps / 3000) * 30;
  if (steps < 6000) return 60 + ((steps - 3000) / 3000) * 25;
  if (steps < 10000) return 85 + ((steps - 6000) / 4000) * 15;
  return 100;
}

function computeScoreLocal(sleepHours, waterGlasses, steps, mood) {
  const s = sleepComponent(sleepHours);
  const w = waterComponent(waterGlasses);
  const st = stepsComponent(steps);
  const m = mood && MOOD_SCORES[mood] != null ? MOOD_SCORES[mood] : 70;
  const raw = s * 0.3 + w * 0.25 + st * 0.25 + m * 0.2;
  return Math.round(clamp(raw, 0, 100));
}

function bandForScore(score) {
  if (score >= 80) return { band: "good", label: "Good" };
  if (score >= 50) return { band: "moderate", label: "Moderate" };
  return { band: "poor", label: "Poor" };
}

function smartSuggestionsLocal(sleepHours, waterGlasses, steps, mood) {
  const tips = [];
  if (sleepHours < 6.5) tips.push("Sleep more — aim for about 7–9 hours when you can.");
  else if (sleepHours > 10) tips.push("If you often sleep very long, try a consistent wake time.");

  if (waterGlasses < 6) tips.push("Drink more water — small sips through the day help.");
  else if (waterGlasses < 8) tips.push("You’re close to your water goal — one more glass could do it.");

  if (steps < 4000) tips.push("Walk more — even a 10-minute stroll boosts energy.");
  else if (steps < 8000) tips.push("Nice movement — a bit more walking would strengthen your score.");

  if (mood === "low") tips.push("Low mood days happen — try daylight, a short walk, or talking to someone you trust.");
  else if (mood === "anxious") tips.push("For anxious moments: slow breathing (4 in, 4 hold, 6 out) for a minute or two.");

  if (!tips.length) tips.push("Solid day — keep the rhythm tomorrow.");
  return tips.slice(0, 6);
}

function weatherTipsLocal(tempC) {
  if (tempC == null || Number.isNaN(tempC)) return [];
  const t = tempC;
  if (t >= 28) return ["It’s hot — drink a bit more water and seek shade when outdoors."];
  if (t >= 22) return ["Warm out — keep water handy if you’re moving around."];
  if (t <= 5) return ["It’s cold — stay warm in layers and protect hands and ears outside."];
  if (t <= 12) return ["Cool weather — a light layer helps you stay comfortable."];
  return [];
}

function timeTipsLocal(hour) {
  if (hour == null || Number.isNaN(hour)) return [];
  const h = ((hour % 24) + 24) % 24;
  if (h >= 5 && h < 10) return ["Morning — eat breakfast and get a few minutes of daylight if you can."];
  if (h >= 10 && h < 14) return ["Midday — stand, stretch, or take a short walk between tasks."];
  if (h >= 14 && h < 18) return ["Afternoon — hydrate and choose a light snack if energy dips."];
  if (h >= 18 && h < 22) return ["Evening — wind down screens early to sleep easier tonight."];
  return ["Night — aim for a consistent bedtime so tomorrow starts easier."];
}

function modeTipsLocal(mode, sleepHours, waterGlasses, steps, mood) {
  const m = (mode || "general").toLowerCase();
  const tips = [];
  if (m === "student") {
    if (sleepHours < 7) tips.push("Student mode: a steady sleep schedule helps memory and focus.");
    if (steps < 4000) tips.push("Student mode: short walks between study blocks reduce mental fatigue.");
    if (mood === "low" || mood === "anxious") {
      tips.push("Student mode: try the 25/5 technique — focus 25 min, then a 5 min break.");
    }
  } else if (m === "fitness") {
    if (waterGlasses < 7) tips.push("Fitness mode: extra water supports recovery and performance.");
    if (steps < 8000) tips.push("Fitness mode: add easy steps — a second walk or stairs add up.");
    if (sleepHours < 7) tips.push("Fitness mode: sleep is when muscles and mood recover — protect it.");
  } else if (m === "weight_loss") {
    if (steps < 6000) tips.push("Weight loss mode: consistent daily movement matters more than intensity.");
    if (waterGlasses < 7) tips.push("Weight loss mode: water before meals can help appetite awareness.");
    if (sleepHours < 7) tips.push("Weight loss mode: short sleep can increase cravings — prioritize rest.");
  }
  if (!tips.length && m !== "general") {
    tips.push("Keep logging — small daily habits compound in this mode.");
  }
  return tips.slice(0, 4);
}

function mergeSuggestionsUnique(parts) {
  const seen = new Set();
  const out = [];
  parts.flat().forEach((s) => {
    if (s && !seen.has(s)) {
      seen.add(s);
      out.push(s);
    }
  });
  return out.slice(0, 12);
}

function buildWellnessSuggestionsLocal(sleepHours, waterGlasses, steps, mood, tempC, mode, hour) {
  return mergeSuggestionsUnique([
    smartSuggestionsLocal(sleepHours, waterGlasses, steps, mood),
    modeTipsLocal(mode, sleepHours, waterGlasses, steps, mood),
    timeTipsLocal(hour),
    weatherTipsLocal(tempC),
  ]);
}

function userStorageKey(uid) {
  return `${STORAGE_KEY}::${uid}`;
}

function parseStoredState(raw) {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw);
    const merged = { ...defaultState(), ...data };
    if (!Array.isArray(merged.scoreHistory)) merged.scoreHistory = [];
    if (!merged.mode) merged.mode = "general";
    return merged;
  } catch {
    return null;
  }
}

function loadState() {
  if (!currentUid) return defaultState();
  try {
    const raw = localStorage.getItem(userStorageKey(currentUid));
    const parsed = parseStoredState(raw);
    return parsed || defaultState();
  } catch {
    return defaultState();
  }
}

function defaultState() {
  const today = new Date().toDateString();
  return {
    water: 0,
    sleepHours: 7,
    steps: 0,
    mood: null,
    lastDate: today,
    streak: 0,
    lastStreakDate: null,
    lastScore: null,
    tempC: null,
    tomorrowTempC: null,
    lat: null,
    lon: null,
    mode: "general",
    scoreHistory: [],
    lastSuggestions: [],
  };
}

function saveState(state) {
  if (!currentUid) return;
  try {
    localStorage.setItem(userStorageKey(currentUid), JSON.stringify(state));
  } catch (e) {
    console.warn("localStorage save failed", e);
  }
  scheduleFirestoreSave(state);
}

function scheduleFirestoreSave(state) {
  if (!firebaseReady || !currentUid) return;
  clearTimeout(firestoreSaveTimer);
  firestoreSaveTimer = setTimeout(() => {
    pushWellnessToCloud(currentUid, state).catch((err) => console.warn("Firestore save", err));
  }, 600);
}

async function pushWellnessToCloud(uid, state) {
  const payload = JSON.parse(JSON.stringify(state));
  await firebase.firestore().collection("users").doc(uid).collection("app").doc("wellness").set(payload, { merge: true });
}

async function fetchWellnessFromCloud(uid) {
  const snap = await firebase.firestore().collection("users").doc(uid).collection("app").doc("wellness").get();
  if (!snap.exists) return null;
  return snap.data();
}

async function loadMergedStateForUser(uid) {
  currentUid = uid;
  let base = defaultState();
  try {
    const localRaw = localStorage.getItem(userStorageKey(uid));
    const localParsed = parseStoredState(localRaw);
    if (localParsed) base = localParsed;
  } catch {
    /* ignore */
  }
  try {
    const remote = await fetchWellnessFromCloud(uid);
    if (remote && typeof remote === "object") {
      base = { ...defaultState(), ...remote };
      if (!Array.isArray(base.scoreHistory)) base.scoreHistory = [];
      if (!base.mode) base.mode = "general";
      localStorage.setItem(userStorageKey(uid), JSON.stringify(base));
      return base;
    }
  } catch (e) {
    console.warn("Firestore load", e);
  }
  try {
    const legacyRaw = localStorage.getItem(STORAGE_KEY);
    const legacyParsed = parseStoredState(legacyRaw);
    if (legacyParsed) {
      base = legacyParsed;
      localStorage.setItem(userStorageKey(uid), JSON.stringify(base));
    }
  } catch {
    /* ignore */
  }
  return base;
}

function el(id) {
  return document.getElementById(id);
}

function appendMessage(role, text, isError = false) {
  const log = el("chat-log");
  const div = document.createElement("div");
  div.className = `msg msg-${role}${isError ? " error" : ""}`;
  const roleLabel = role === "user" ? "You" : "Assistant";
  div.innerHTML = `<span class="msg-role">${roleLabel}</span>${escapeHtml(text)}`;
  log.appendChild(div);
  log.scrollTop = log.scrollHeight;
}

function escapeHtml(s) {
  const d = document.createElement("div");
  d.textContent = s;
  return d.innerHTML;
}

async function callHealth(query, language, action) {
  const res = await fetch(`${API_BASE}/api/health`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, language, action }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || res.statusText || "Request failed");
  }
  return data.message;
}

async function callWellnessScore(body) {
  const res = await fetch(`${API_BASE}/api/wellness/score`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || res.statusText || "Request failed");
  }
  return data;
}

function pickRandom(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

/** Mirrors server-side intents when API is unreachable (no embeddings). */
function smartOfflineReply(qRaw) {
  const q = qRaw.trim().toLowerCase();
  if (q.length < 2) {
    return "Ask something specific — e.g. “I feel tired” or “what should I eat?”";
  }

  const rules = [
    [
      ["what should i eat", "what to eat", "healthy food", "meal idea", "breakfast idea", "nutrition tip"],
      [
        "Try a balanced plate: protein (eggs, fish, tofu, beans), vegetables, and a whole grain or potato.",
        "Aim for regular meals with protein and fiber — e.g. yogurt with oats and fruit, or rice with vegetables and lentils.",
      ],
    ],
    [
      ["lose weight", "weight loss", "burn fat", "calorie"],
      [
        "Small, steady changes win: more vegetables and protein, consistent meals, and daily walking.",
        "Prioritize sleep — short sleep often increases cravings. A modest calorie deficit is easier to keep than crash diets.",
      ],
    ],
    [
      ["gain muscle", "build muscle", "bulk", "gym diet"],
      [
        "Spread protein across meals, train with progressive overload, and sleep 7+ hours for recovery.",
      ],
    ],
    [
      ["tired", "fatigue", "exhausted", "no energy", "feel drained"],
      [
        "Check sleep schedule, hydration, and add short walks. If fatigue lasts weeks, consider talking to a clinician.",
        "Try a fixed wake time, water through the day, and lighter caffeine after noon if sleep is uneven.",
      ],
    ],
    [
      ["sleep better", "can't sleep", "cannot sleep", "insomnia", "fall asleep", "sleep tips", "bedtime"],
      [
        "Same wake time daily, dim screens before bed, and use the bed mainly for sleep.",
        "Wind down with a warm shower or slow breathing (4 in / 6 out). Avoid heavy meals right before bed.",
      ],
    ],
    [
      ["stress", "stressed", "overwhelmed", "anxious", "anxiety", "worried"],
      [
        "Name one small next step, breathe slowly, and move briefly — stress often eases once you start.",
        "Walks, limits on doom-scrolling, and talking to someone you trust help. Ongoing anxiety is worth professional support.",
      ],
    ],
    [
      ["sad", "depressed", "low mood", "hopeless", "lonely"],
      [
        "What you feel matters. Daylight, one message to a friend, or a short walk can help; ongoing low mood deserves professional support.",
        "If you think of hurting yourself, contact local crisis or emergency services right away.",
      ],
    ],
    [
      ["headache", "head hurts", "migraine"],
      [
        "Hydrate, rest in a quiet space, and reduce glare. Seek urgent care for sudden severe headache or neuro symptoms.",
      ],
    ],
    [
      ["water", "hydration", "hydrate", "thirsty", "how much water"],
      [
        "Sip water steadily; pale urine is a good sign. Fruits and soups count toward fluids too.",
      ],
    ],
    [
      ["exercise", "workout", "gym", "running", "cardio"],
      [
        "Start with brisk walking most days; add strength twice a week if you can. Consistency beats intensity.",
      ],
    ],
    [
      ["cold", "flu", "fever", "sore throat", "runny nose", "congested"],
      [
        "Rest, fluids, and OTC relief as labeled. Get care if breathing is hard or symptoms escalate quickly.",
      ],
    ],
    [
      ["stomach", "nausea", "vomit", "diarrhea", "constipation", "bloating", "heartburn"],
      [
        "Smaller meals, hydration, and avoiding triggers help many gut issues. Persistent pain or blood needs medical attention.",
      ],
    ],
    [
      ["back pain", "neck pain", "posture"],
      [
        "Move hourly, stretch gently, and check ergonomics. Numbness or weakness after injury needs prompt evaluation.",
      ],
    ],
  ];

  for (const [phrases, replies] of rules) {
    if (phrases.some((p) => q.includes(p))) {
      return pickRandom(replies);
    }
  }

  const keywords = {
    cough: "A nagging cough often improves with warm fluids and rest; see a clinician if it persists or you have breathing issues.",
    fever: "Rest, fluids, and monitor temperature. Seek care if fever is high, prolonged, or you feel very unwell.",
    headache: "Try water, rest, and less screen glare. Sudden worst-ever headache needs urgent evaluation.",
    chest: "Chest discomfort can be serious. If severe, spreading, or with shortness of breath, seek emergency care.",
  };
  for (const [kw, msg] of Object.entries(keywords)) {
    if (q.includes(kw)) return msg;
  }

  return pickRandom([
    "Start the API server (uvicorn api_server:app) for full answers including your disease dataset. Meanwhile, try asking about sleep, food, stress, or energy.",
    "Offline tip: rephrase with a clear topic — sleep, hydration, exercise, or mood — and I can give sharper suggestions when the server is on.",
  ]);
}

async function handleAssistant() {
  const query = el("query").value.trim();
  const language = el("language").value;
  if (!query) {
    appendMessage("bot", "Please enter a message first.", true);
    return;
  }
  appendMessage("user", query);
  try {
    const msg = await callHealth(query, language, "assistant");
    appendMessage("bot", msg);
  } catch {
    appendMessage("bot", smartOfflineReply(query), true);
  }
}

function initLanguageSelect() {
  const sel = el("language");
  LANGUAGES.forEach((lang) => {
    const opt = document.createElement("option");
    opt.value = lang;
    opt.textContent = lang;
    sel.appendChild(opt);
  });
}

function updateStreak(state) {
  const today = new Date().toDateString();
  if (state.lastStreakDate !== today) {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    if (state.lastStreakDate === yesterday.toDateString()) {
      state.streak = (state.streak || 0) + 1;
    } else if (state.lastStreakDate !== today) {
      state.streak = 1;
    }
    state.lastStreakDate = today;
  }
  const streak = state.streak || 0;
  el("hero-streak").textContent = String(streak);
  renderStreakBadges(streak);
}

function renderStreakBadges(streak) {
  const wrap = el("streak-badges");
  if (!wrap) return;
  wrap.innerHTML = STREAK_MILESTONES.map((m) => {
    const unlocked = streak >= m;
    const cls = unlocked ? "streak-badge streak-badge-unlocked" : "streak-badge streak-badge-locked";
    return `<span class="${cls}" title="${unlocked ? "Unlocked" : `Reach ${m}-day streak`}">🔥 ${m}d</span>`;
  }).join("");
}

function labelFromBand(band) {
  if (band === "good") return "Good";
  if (band === "moderate") return "Moderate";
  return "Poor";
}

function easeOutCubic(t) {
  return 1 - (1 - t) ** 3;
}

function snapMeterRing(score, band, displayLabel) {
  const fg = el("score-ring-fg");
  fg.style.strokeDasharray = String(RING_C);
  if (!Number.isFinite(score)) {
    if (meterAnimFrame != null) cancelAnimationFrame(meterAnimFrame);
    meterAnimFrame = null;
    displayedMeterScore = null;
    fg.style.strokeDashoffset = String(RING_C);
    fg.classList.remove("band-good", "band-moderate", "band-poor");
    el("score-value").textContent = "—";
    el("score-band").textContent = "—";
    el("hero-score").textContent = "—";
    return;
  }
  const pct = clamp(score, 0, 100) / 100;
  fg.style.strokeDashoffset = String(RING_C * (1 - pct));
  fg.classList.remove("band-good", "band-moderate", "band-poor");
  fg.classList.add(`band-${band}`);
  const label = displayLabel != null ? displayLabel : labelFromBand(band);
  el("score-value").textContent = String(score);
  el("score-band").textContent = label;
  el("hero-score").textContent = String(score);
  displayedMeterScore = score;
}

function animateMeterTo(targetScore, band, displayLabel) {
  const fg = el("score-ring-fg");
  fg.style.strokeDasharray = String(RING_C);
  if (!Number.isFinite(targetScore)) {
    snapMeterRing(NaN, band, displayLabel);
    return;
  }

  const label = displayLabel != null ? displayLabel : labelFromBand(band);
  fg.classList.remove("band-good", "band-moderate", "band-poor");
  fg.classList.add(`band-${band}`);
  el("score-band").textContent = label;

  const target = Math.round(clamp(targetScore, 0, 100));
  const startScore = Number.isFinite(displayedMeterScore) ? displayedMeterScore : 0;
  const startOffset = Number.isFinite(displayedMeterScore)
    ? RING_C * (1 - clamp(startScore, 0, 100) / 100)
    : RING_C;
  const targetOffset = RING_C * (1 - target / 100);

  if (meterAnimFrame != null) cancelAnimationFrame(meterAnimFrame);

  if (startScore === target) {
    snapMeterRing(target, band, displayLabel);
    return;
  }

  const durationMs = 900;
  const t0 = performance.now();

  function tick(now) {
    const u = Math.min(1, (now - t0) / durationMs);
    const e = easeOutCubic(u);
    const off = startOffset + (targetOffset - startOffset) * e;
    fg.style.strokeDashoffset = String(off);
    const sc = Math.round(startScore + (target - startScore) * e);
    el("score-value").textContent = String(sc);
    el("hero-score").textContent = String(sc);
    if (u < 1) {
      meterAnimFrame = requestAnimationFrame(tick);
    } else {
      meterAnimFrame = null;
      fg.style.strokeDashoffset = String(targetOffset);
      el("score-value").textContent = String(target);
      el("hero-score").textContent = String(target);
      displayedMeterScore = target;
    }
  }

  meterAnimFrame = requestAnimationFrame(tick);
}

/**
 * @param {number} score
 * @param {string} band
 * @param {string} [displayLabel]
 * @param {{ animate?: boolean }} [opts]
 */
function setMeter(score, band, displayLabel, opts = {}) {
  const animate = opts.animate !== false && Number.isFinite(score);
  if (animate) {
    animateMeterTo(score, band, displayLabel);
  } else {
    snapMeterRing(score, band, displayLabel);
  }
}

function cssColorVar(name, fallback) {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return raw || fallback;
}

function refreshTrendCharts(state) {
  if (typeof Chart === "undefined") return;
  const sleepCanvas = el("chart-sleep");
  const waterCanvas = el("chart-water");
  if (!sleepCanvas || !waterCanvas) return;

  const hist = Array.isArray(state?.scoreHistory) ? state.scoreHistory : [];
  const labels = hist.map((entry) => {
    const day = new Date(entry.date);
    return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][day.getDay()];
  });
  const sleepData = hist.map((entry) =>
    typeof entry.sleepHours === "number" && !Number.isNaN(entry.sleepHours) ? entry.sleepHours : null
  );
  const waterData = hist.map((entry) =>
    typeof entry.waterGlasses === "number" && !Number.isNaN(entry.waterGlasses) ? entry.waterGlasses : null
  );

  const accent = cssColorVar("--accent", "#3dd6c3");
  const accentWarm = cssColorVar("--accent-warm", "#f4a261");
  const muted = cssColorVar("--text-muted", "#8b9aab");
  const border = cssColorVar("--border", "#2a3544");

  const commonOpts = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
    },
  };

  if (!hist.length) {
    if (sleepTrendChart) {
      sleepTrendChart.destroy();
      sleepTrendChart = null;
    }
    if (waterTrendChart) {
      waterTrendChart.destroy();
      waterTrendChart = null;
    }
    return;
  }

  if (sleepTrendChart) sleepTrendChart.destroy();
  sleepTrendChart = new Chart(sleepCanvas.getContext("2d"), {
    type: "line",
    data: {
      labels,
      datasets: [
        {
          label: "Sleep (h)",
          data: sleepData,
          borderColor: accent,
          backgroundColor: `${accent}33`,
          fill: true,
          tension: 0.35,
          spanGaps: false,
          pointRadius: 4,
          pointHoverRadius: 6,
        },
      ],
    },
    options: {
      ...commonOpts,
      scales: {
        x: {
          grid: { color: border },
          ticks: { color: muted, maxRotation: 0 },
        },
        y: {
          min: 0,
          max: 12,
          grid: { color: border },
          ticks: { color: muted },
        },
      },
    },
  });

  if (waterTrendChart) waterTrendChart.destroy();
  waterTrendChart = new Chart(waterCanvas.getContext("2d"), {
    type: "bar",
    data: {
      labels,
      datasets: [
        {
          label: "Glasses",
          data: waterData,
          backgroundColor: waterData.map((v) =>
            v == null ? `${muted}44` : `${accentWarm}cc`
          ),
          borderColor: waterData.map((v) => (v == null ? muted : accentWarm)),
          borderWidth: 1,
          borderRadius: 6,
        },
      ],
    },
    options: {
      ...commonOpts,
      scales: {
        x: {
          grid: { display: false },
          ticks: { color: muted, maxRotation: 0 },
        },
        y: {
          min: 0,
          max: 10,
          grid: { color: border },
          ticks: { color: muted, stepSize: 2 },
        },
      },
    },
  });
}

function renderSuggestions(items) {
  const ul = el("suggestion-list");
  ul.innerHTML = "";
  if (!items.length) {
    const li = document.createElement("li");
    li.className = "suggestion-placeholder";
    li.textContent = "No suggestions yet.";
    ul.appendChild(li);
    return;
  }
  items.forEach((t) => {
    const li = document.createElement("li");
    li.textContent = t;
    ul.appendChild(li);
  });
}

function renderTomorrowSuggestions(items) {
  const ul = el("tomorrow-suggestion-list");
  if (!ul) return;
  ul.innerHTML = "";
  if (!items.length) {
    const li = document.createElement("li");
    li.className = "suggestion-placeholder";
    li.textContent = "No tomorrow suggestions yet.";
    ul.appendChild(li);
    return;
  }
  items.forEach((t) => {
    const li = document.createElement("li");
    li.textContent = t;
    ul.appendChild(li);
  });
}

function mean(nums) {
  if (!Array.isArray(nums) || !nums.length) return null;
  const valid = nums.filter((v) => typeof v === "number" && !Number.isNaN(v));
  if (!valid.length) return null;
  return valid.reduce((a, b) => a + b, 0) / valid.length;
}

function dominantMood(recentEntries) {
  const counts = {};
  (recentEntries || []).forEach((e) => {
    if (!e || !e.mood) return;
    counts[e.mood] = (counts[e.mood] || 0) + 1;
  });
  const entries = Object.entries(counts);
  if (!entries.length) return null;
  entries.sort((a, b) => b[1] - a[1]);
  return entries[0][0] || null;
}

async function fetchTomorrowTemperatureC(lat, lon) {
  if (lat == null || lon == null) return null;
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&daily=temperature_2m_max,temperature_2m_min&forecast_days=2&timezone=auto`;
  const r = await fetch(url);
  const j = await r.json();
  const d = j?.daily;
  const max = d?.temperature_2m_max?.[1];
  const min = d?.temperature_2m_min?.[1];
  if (typeof max === "number" && typeof min === "number") return (max + min) / 2;
  if (typeof max === "number") return max;
  return null;
}

function buildTomorrowSuggestionsLocal(state, tempC) {
  const hist = Array.isArray(state?.scoreHistory) ? state.scoreHistory : [];
  const recent = hist.slice(-3);

  const avgSleep = mean(recent.map((e) => e.sleepHours));
  const avgWater = mean(recent.map((e) => e.waterGlasses));
  const avgSteps = mean(recent.map((e) => e.steps));

  const mood = dominantMood(recent);
  const mode = state?.mode || "general";
  const hour = new Date().getHours();

  const sleepForTips = avgSleep != null ? avgSleep : state?.sleepHours || 0;
  const waterForTips = avgWater != null ? avgWater : state?.water || 0;
  const stepsForTips = avgSteps != null ? avgSteps : state?.steps || 0;

  const consistentLowSleepDays = recent.filter((e) => typeof e?.sleepHours === "number" && e.sleepHours < 7).length;
  const consistentLowWaterDays = recent.filter((e) => typeof e?.waterGlasses === "number" && e.waterGlasses < 6).length;

  const extras = [];
  if (consistentLowSleepDays >= 2) {
    extras.push("Next day plan: keep a fixed wake time and go to bed ~30–60 minutes earlier.");
  }
  if (consistentLowWaterDays >= 2) {
    extras.push('Next day plan: drink 2 "check-in" waters (mid-morning and mid-afternoon).');
  }
  if ((avgSteps ?? stepsForTips) != null && (avgSteps ?? stepsForTips) < 5000) {
    extras.push("Next day plan: add a 10-minute walk after lunch (easy pace).");
  }
  if (mood === "low" || mood === "anxious") {
    extras.push("Next day plan: 1 minute of slow breathing and a few minutes of daylight.");
  }
  if (!extras.length) extras.push("Next day plan: stay consistent with your routine — small wins add up.");

  return mergeSuggestionsUnique([
    smartSuggestionsLocal(sleepForTips, waterForTips, stepsForTips, mood),
    modeTipsLocal(mode, sleepForTips, waterForTips, stepsForTips, mood),
    timeTipsLocal(hour),
    weatherTipsLocal(tempC),
    extras,
  ]);
}

async function refreshTomorrowSuggestions(state, opts = {}) {
  const status = el("tomorrow-status");
  const btn = el("btn-tomorrow-suggestions");
  if (btn) btn.disabled = true;
  if (status) status.textContent = opts.force ? "Generating tomorrow preview…" : "Updating tomorrow preview…";

  let tempC = state?.tomorrowTempC ?? null;
  try {
    if (opts.force || tempC == null) {
      tempC = await fetchTomorrowTemperatureC(state.lat, state.lon);
      state.tomorrowTempC = tempC;
      saveState(state);
    }
  } catch {
    // Ignore forecast errors; still show non-weather tips.
  }

  const tips = buildTomorrowSuggestionsLocal(state, tempC);
  renderTomorrowSuggestions(tips);

  if (status) {
    status.textContent =
      tempC == null ? "Preview generated without temperature forecast (enable location)." : `Tomorrow feels around ~${Math.round(tempC)}°C — tips adjusted.`;
  }
  if (btn) btn.disabled = false;
}

function scheduleTomorrowSuggestionsRefresh(state, delayMs = 500) {
  if (tomorrowRefreshTimer != null) clearTimeout(tomorrowRefreshTimer);
  tomorrowRefreshTimer = setTimeout(() => {
    refreshTomorrowSuggestions(state).catch(() => {
      const status = el("tomorrow-status");
      if (status) status.textContent = "Could not generate tomorrow preview.";
    });
  }, delayMs);
}

async function sendEmailReport(state) {
  const btn = el("btn-email-report");
  const status = el("email-report-status");
  if (!btn || !status) return;

  if (state.lastScore == null) {
    status.hidden = false;
    status.textContent = "Please save today’s dashboard first.";
    return;
  }

  if (typeof firebase === "undefined" || !firebaseReady) {
    status.hidden = false;
    status.textContent = "Firebase not ready.";
    return;
  }

  const user = firebase.auth().currentUser;
  const email = user?.email;
  if (!email) {
    status.hidden = false;
    status.textContent = "No email found in your account.";
    return;
  }

  btn.disabled = true;
  status.hidden = false;
  status.textContent = "Sending…";

  try {
    const bandObj = bandForScore(state.lastScore);
    const payload = {
      email,
      date: new Date().toDateString(),
      score: state.lastScore,
      band: bandObj.band,
      label: bandObj.label,
      sleepHours: state.sleepHours,
      waterGlasses: state.water,
      steps: state.steps,
      mood: state.mood,
      mode: state.mode || "general",
      suggestions: state.lastSuggestions || [],
    };

    const res = await fetch(`${API_BASE}/api/send-report`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || res.statusText || "Email failed");
    status.textContent = `Sent to ${email}.`;
  } catch (e) {
    status.textContent = `Email failed: ${e?.message || String(e)}`;
  } finally {
    btn.disabled = false;
  }
}

function renderAlerts(state, sleepHours, waterGlasses, steps) {
  const strip = el("alert-strip");
  const alerts = [];
  if (steps < 3000 && steps >= 0) alerts.push({ text: "Low activity — move a bit today.", type: "warn" });
  if (waterGlasses < 4) alerts.push({ text: "Low water — drink now.", type: "urgent" });
  if (sleepHours < 5) alerts.push({ text: "Very little sleep logged — prioritize rest tonight.", type: "warn" });

  if (!alerts.length) {
    strip.hidden = true;
    strip.innerHTML = "";
    return;
  }
  strip.hidden = false;
  strip.innerHTML = alerts
    .map((a) => `<span class="alert-chip alert-${a.type}">${escapeHtml(a.text)}</span>`)
    .join("");
}

function recordScoreHistory(state, score, sleepHours, waterGlasses, steps, mood) {
  const today = new Date().toDateString();
  const hist = Array.isArray(state.scoreHistory) ? [...state.scoreHistory] : [];
  const idx = hist.findIndex((e) => e.date === today);
  const entry = {
    date: today,
    score,
    sleepHours: typeof sleepHours === "number" ? sleepHours : undefined,
    waterGlasses: typeof waterGlasses === "number" ? waterGlasses : undefined,
    steps: typeof steps === "number" ? steps : undefined,
    mood: typeof mood === "string" ? mood : undefined,
  };
  if (idx >= 0) hist[idx] = entry;
  else hist.push(entry);
  hist.sort((a, b) => new Date(a.date) - new Date(b.date));
  const last7 = hist.slice(-7);
  state.scoreHistory = last7;
}

function renderWeeklyChart(state) {
  const container = el("weekly-chart");
  if (!container) return;
  const hist = Array.isArray(state.scoreHistory) ? state.scoreHistory : [];
  if (!hist.length) {
    container.innerHTML = '<p class="weekly-empty">Save your score to start building your week.</p>';
    return;
  }
  const max = 100;
  const bars = hist
    .map((d) => {
      const day = new Date(d.date);
      const label = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][day.getDay()];
      const h = Math.max(8, (d.score / max) * 100);
      const band = d.score >= 80 ? "good" : d.score >= 50 ? "moderate" : "poor";
      return `<div class="weekly-bar-wrap" title="${d.date}: ${d.score}"><span class="weekly-bar-label">${label}</span><div class="weekly-bar weekly-bar-${band}" style="height:${h}%"></div><span class="weekly-bar-score">${d.score}</span></div>`;
    })
    .join("");
  container.innerHTML = `<div class="weekly-bars">${bars}</div>`;
}

async function refreshScore(state) {
  const sleepHours = parseFloat(el("sleep-hours").value) || 0;
  const waterGlasses = state.water || 0;
  const steps = parseInt(el("steps-input").value, 10) || 0;
  const mood = state.mood;
  const mode = state.mode || "general";
  const localHour = new Date().getHours();

  const payload = {
    sleep_hours: sleepHours,
    water_glasses: waterGlasses,
    steps,
    mood,
    temperature_c: state.tempC,
    mode,
    local_hour: localHour,
  };

  let score;
  let suggestions;
  let band;
  let displayLabel;

  try {
    const data = await callWellnessScore(payload);
    score = data.score;
    suggestions = data.suggestions;
    band = data.band;
    displayLabel = data.label;
  } catch {
    score = computeScoreLocal(sleepHours, waterGlasses, steps, mood);
    const b = bandForScore(score);
    band = b.band;
    displayLabel = b.label;
    suggestions = buildWellnessSuggestionsLocal(
      sleepHours,
      waterGlasses,
      steps,
      mood,
      state.tempC,
      mode,
      localHour
    );
  }

  state.lastScore = score;
  state.lastSuggestions = suggestions;
  const emailBtn = el("btn-email-report");
  if (emailBtn) emailBtn.disabled = state.lastScore == null;
  recordScoreHistory(state, score, sleepHours, waterGlasses, steps, mood);
  saveState(state);
  setMeter(score, band, displayLabel);
  renderSuggestions(suggestions);
  renderAlerts(state, sleepHours, waterGlasses, steps);
  renderWeeklyChart(state);
  refreshTrendCharts(state);
  el("score-hint").textContent = "80+ Good · 50–79 Moderate · <50 Poor";
  scheduleTomorrowSuggestionsRefresh(state);
}

function initMoodRow(state, onPick) {
  const row = el("mood-row");
  moods.forEach((m) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "mood-btn";
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", state.mood === m.id ? "true" : "false");
    b.setAttribute("aria-label", m.label);
    b.textContent = m.emoji;
    b.title = m.label;
    b.addEventListener("animationend", () => b.classList.remove("mood-btn-bounce"));
    b.addEventListener("click", () => {
      state.mood = m.id;
      row.querySelectorAll(".mood-btn").forEach((x) => x.setAttribute("aria-checked", "false"));
      b.setAttribute("aria-checked", "true");
      b.classList.remove("mood-btn-bounce");
      void b.offsetWidth;
      b.classList.add("mood-btn-bounce");
      updateStreak(state);
      onPick();
    });
    row.appendChild(b);
  });
}

function syncDailyUI(state) {
  el("water-count").textContent = String(state.water);
  el("sleep-hours").value = String(state.sleepHours);
  el("sleep-out").textContent = `${state.sleepHours} h`;
  el("steps-input").value = state.steps ? String(state.steps) : "";
  const modeSel = el("profile-mode");
  if (modeSel) modeSel.value = state.mode || "general";
  el("hero-streak").textContent = String(state.streak || 0);
  renderStreakBadges(state.streak || 0);
  if (state.lastScore != null) {
    const b = bandForScore(state.lastScore);
    setMeter(state.lastScore, b.band, b.label, { animate: false });
  }
  renderWeeklyChart(state);
  refreshTrendCharts(state);

  const emailBtn = el("btn-email-report");
  if (emailBtn) emailBtn.disabled = state.lastScore == null;
}

function initWeather(state, onTemp) {
  el("btn-weather-loc").addEventListener("click", () => {
    if (!navigator.geolocation) {
      el("weather-status").textContent = "Geolocation is not available in this browser.";
      return;
    }
    el("weather-status").textContent = "Getting location…";
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lon = pos.coords.longitude;
        try {
          const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m`;
          const r = await fetch(url);
          const j = await r.json();
          const t = j?.current?.temperature_2m;
          if (typeof t !== "number") throw new Error("No temperature");
          state.lat = lat;
          state.lon = lon;
          state.tempC = t;
          saveState(state);
          el("weather-status").textContent = `About ${Math.round(t)}°C where you are — suggestions will include weather-aware tips.`;
          onTemp();
        } catch {
          el("weather-status").textContent = "Could not load weather. Try again or check your connection.";
        }
      },
      () => {
        el("weather-status").textContent = "Location permission denied — weather tips stay off until location works.";
      }
    );
  });
}

function initDaily(mergedBase) {
  let state = { ...defaultState(), ...mergedBase };
  const today = new Date().toDateString();
  if (state.lastDate !== today) {
    state.water = 0;
    state.steps = 0;
    state.mood = null;
    state.lastDate = today;
  }
  updateStreak(state);
  syncDailyUI(state);

  const persist = () => {
    saveState(state);
    syncDailyUI(state);
  };

  el("water-add").addEventListener("click", () => {
    state.water = Math.min(40, (state.water || 0) + 1);
    persist();
  });
  el("water-minus").addEventListener("click", () => {
    state.water = Math.max(0, (state.water || 0) - 1);
    persist();
  });
  el("water-reset").addEventListener("click", () => {
    state.water = 0;
    persist();
  });

  el("sleep-hours").addEventListener("input", (e) => {
    state.sleepHours = parseFloat(e.target.value) || 0;
    el("sleep-out").textContent = `${state.sleepHours} h`;
    saveState(state);
  });

  el("steps-input").addEventListener("input", (e) => {
    const v = parseInt(e.target.value, 10);
    state.steps = Number.isFinite(v) ? v : 0;
    saveState(state);
  });

  initMoodRow(state, persist);

  const modeSel = el("profile-mode");
  if (modeSel) {
    modeSel.addEventListener("change", () => {
      state.mode = modeSel.value || "general";
      saveState(state);
    });
  }

  el("btn-save-dashboard").addEventListener("click", async () => {
    state.sleepHours = parseFloat(el("sleep-hours").value) || 0;
    state.mode = el("profile-mode") ? el("profile-mode").value || "general" : "general";
    const v = parseInt(el("steps-input").value, 10);
    state.steps = Number.isFinite(v) ? v : 0;
    persist();
    await refreshScore(state);
  });

  initWeather(state, () => refreshScore(state));

  el("btn-tomorrow-suggestions")?.addEventListener("click", () => {
    refreshTomorrowSuggestions(state, { force: true }).catch(() => {});
  });

  el("btn-email-report")?.addEventListener("click", () => {
    sendEmailReport(state).catch(() => {});
  });

  scheduleTomorrowSuggestionsRefresh(state, 700);

  if (state.tempC != null) {
    el("weather-status").textContent = `Last temperature ≈ ${Math.round(state.tempC)}°C — tips use weather context.`;
  }

  // Initial suggestions if we have a previous score
  if (state.lastScore != null) {
    refreshScore(state);
  } else {
    setMeter(NaN, "moderate");
  }
}

function initBMI() {
  el("bmi-calc").addEventListener("click", () => {
    const h = parseFloat(el("bmi-h").value);
    const w = parseFloat(el("bmi-w").value);
    const out = el("bmi-result");
    if (!h || !w || h <= 0 || w <= 0) {
      out.textContent = "Enter valid height (cm) and weight (kg).";
      return;
    }
    const m = h / 100;
    const bmi = w / (m * m);
    let cat = "Normal weight";
    if (bmi < 18.5) cat = "Underweight";
    else if (bmi < 25) cat = "Normal weight";
    else if (bmi < 30) cat = "Overweight";
    else cat = "Obesity range";
    out.textContent = `BMI: ${bmi.toFixed(1)} — ${cat} (informational only)`;
  });
}

function initMedReminder() {
  el("med-remind").addEventListener("click", async () => {
    const min = parseInt(el("med-min").value, 10) || 60;
    const label = el("med-label").value.trim() || "Medication reminder";
    const status = el("med-status");
    if (!("Notification" in window)) {
      status.textContent = "Notifications not supported in this browser.";
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm !== "granted") {
      status.textContent = "Notification permission denied.";
      return;
    }
    const ms = min * 60 * 1000;
    status.textContent = `Reminder set for ${min} minute(s).`;
    setTimeout(() => {
      new Notification("Health Assistant", { body: label });
    }, ms);
  });
}

function initChatButtons() {
  el("btn-assistant").addEventListener("click", () => handleAssistant());
  el("query").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      handleAssistant();
    }
  });
  el("btn-clear").addEventListener("click", () => {
    el("chat-log").innerHTML = "";
  });
  document.querySelectorAll(".chip-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const q = btn.getAttribute("data-q");
      if (q) el("query").value = q;
    });
  });
}

function initYear() {
  el("year").textContent = String(new Date().getFullYear());
}

async function checkApi() {
  const hint = el("api-hint");
  try {
    const r = await fetch(`${API_BASE}/api/health-check`);
    if (r.ok) {
      hint.textContent = "API connected — wellness scoring and AI chat enabled.";
      hint.style.color = "var(--accent)";
    }
  } catch {
    /* keep default hint */
  }
}

let dashboardBootstrapped = false;

function showAuthError(msg) {
  const box = el("auth-error");
  if (!box) return;
  if (!msg) {
    box.hidden = true;
    box.textContent = "";
    return;
  }
  box.hidden = false;
  box.textContent = msg;
}

function setAuthMode(signIn) {
  authFormModeSignIn = signIn;
  const tabIn = el("auth-tab-signin");
  const tabUp = el("auth-tab-signup");
  const heading = el("auth-card-heading");
  const sub = document.querySelector(".auth-card-sub");
  const submit = el("auth-submit");
  const pass = el("auth-password");
  if (tabIn && tabUp) {
    tabIn.classList.toggle("auth-tab--active", signIn);
    tabUp.classList.toggle("auth-tab--active", !signIn);
    tabIn.setAttribute("aria-selected", signIn ? "true" : "false");
    tabUp.setAttribute("aria-selected", signIn ? "false" : "true");
  }
  if (heading) heading.textContent = signIn ? "Welcome back" : "Create your account";
  if (sub) {
    sub.textContent = signIn
      ? "Sign in to load your saved dashboard."
      : "Start tracking — your data stays in your Firebase account.";
  }
  if (submit) submit.textContent = signIn ? "Sign in" : "Create account";
  if (pass) pass.setAttribute("autocomplete", signIn ? "current-password" : "new-password");
}

async function initFirebaseFromServer() {
  const res = await fetch(`${API_BASE}/api/firebase-config`);
  const data = await res.json().catch(() => ({}));
  if (!data.configured || !data.firebase || !data.firebase.apiKey) {
    return false;
  }
  if (!firebase.apps.length) {
    firebase.initializeApp(data.firebase);
  }
  try {
    await firebase.firestore().enablePersistence({ synchronizeTabs: true });
  } catch {
    /* persistence unavailable (e.g. private mode) */
  }
  firebaseReady = true;
  return true;
}

function showAuthShell(mode) {
  const loading = el("auth-loading");
  const missing = el("auth-setup-missing");
  const card = el("auth-card");
  if (loading) loading.hidden = mode !== "loading";
  if (missing) missing.hidden = mode !== "missing";
  if (card) card.hidden = mode !== "ready";
}

function bindAuthForm() {
  el("auth-tab-signin")?.addEventListener("click", () => {
    setAuthMode(true);
    showAuthError("");
  });
  el("auth-tab-signup")?.addEventListener("click", () => {
    setAuthMode(false);
    showAuthError("");
  });
  el("auth-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const emailEl = el("auth-email");
    const passEl = el("auth-password");
    const submitBtn = el("auth-submit");
    const email = emailEl.value.trim();
    const password = passEl.value;
    if (!email || !password) {
      showAuthError("Enter email and password.");
      return;
    }
    showAuthError("");
    submitBtn.disabled = true;
    try {
      if (authFormModeSignIn) {
        await firebase.auth().signInWithEmailAndPassword(email, password);
      } else {
        await firebase.auth().createUserWithEmailAndPassword(email, password);
      }
    } catch (err) {
      showAuthError(err.message || "Authentication failed.");
    } finally {
      submitBtn.disabled = false;
    }
  });
  el("auth-google")?.addEventListener("click", async () => {
    showAuthError("");
    try {
      const provider = new firebase.auth.GoogleAuthProvider();
      await firebase.auth().signInWithPopup(provider);
    } catch (err) {
      showAuthError(err.message || "Google sign-in failed.");
    }
  });
}

async function bootstrapAuthAndApp() {
  bindAuthForm();
  showAuthShell("loading");
  if (typeof firebase === "undefined") {
    showAuthShell("missing");
    return;
  }
  const ok = await initFirebaseFromServer();
  if (!ok) {
    showAuthShell("missing");
    return;
  }
  showAuthShell("ready");
  setAuthMode(true);

  firebase.auth().onAuthStateChanged(async (user) => {
    if (!user) {
      currentUid = null;
      dashboardBootstrapped = false;
      el("app-shell").hidden = true;
      el("auth-gate").hidden = false;
      showAuthShell("ready");
      const hu = el("header-user");
      if (hu) hu.textContent = "";
      return;
    }
    if (dashboardBootstrapped) return;
    dashboardBootstrapped = true;
    el("auth-gate").hidden = true;
    el("app-shell").hidden = false;
    const hu = el("header-user");
    if (hu) hu.textContent = user.email || user.displayName || "Signed in";
    const merged = await loadMergedStateForUser(user.uid);
    initDaily(merged);
    initBMI();
    initMedReminder();
    initChatButtons();
    checkApi();
  });

  el("btn-sign-out")?.addEventListener("click", async () => {
    await firebase.auth().signOut();
    location.reload();
  });
}

function getPreferredTheme() {
  try {
    const v = localStorage.getItem(THEME_KEY);
    if (v === "light" || v === "dark") return v;
  } catch {
    /* ignore */
  }
  return "dark";
}

function applyTheme(theme) {
  const root = document.documentElement;
  if (theme === "light") {
    root.setAttribute("data-theme", "light");
  } else {
    root.removeAttribute("data-theme");
  }
  const btn = el("theme-toggle");
  if (btn) {
    const nextIsLight = theme !== "light";
    btn.setAttribute("aria-label", nextIsLight ? "Switch to light theme" : "Switch to dark theme");
    btn.classList.toggle("is-light", theme === "light");
  }
  refreshTrendCharts(loadState());
}

function initTheme() {
  applyTheme(getPreferredTheme());
  el("theme-toggle")?.addEventListener("click", () => {
    const isLight = document.documentElement.getAttribute("data-theme") === "light";
    const next = isLight ? "dark" : "light";
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      /* ignore */
    }
    applyTheme(next);
  });
}

initLanguageSelect();
initTheme();
initYear();
bootstrapAuthAndApp();
