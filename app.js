// ==========================================================
// app.js : 여러 화면이 함께 쓰는 공통 기능
//  - 품사 그룹 정의, 저장소(localStorage) 읽기/쓰기, 백업 검증
//  - 단어 데이터 읽기, 발음(TTS), 화면 전환, 테마 적용
//  - 카테고리별 주제 Stage(코드 안에서는 day) 목록과 진도 키 계산
// 저장 키 STORAGE_KEY 와 state 의 항목 이름은 바꾸지 마세요.
// (바꾸면 기존 진도·오답노트·설정을 읽지 못합니다)
// ==========================================================

const POS_GROUPS = [
  { id: "noun", name: "명사", subList: ["n", "pron", "num"] },
  { id: "verb", name: "동사", subList: ["v", "aux. v", "modal v", "linking v"] },
  { id: "adj", name: "형용사", subList: ["adj"] },
  { id: "adv", name: "부사", subList: ["adv"] },
  { id: "func", name: "기능어", subList: ["prep", "conj", "det", "def. art.", "indef. art.", "INF", "exclam"] }
];

const POS_KOREAN_NAMES = {
  "n": "명사", "pron": "대명사", "num": "수사",
  "v": "동사", "aux. v": "조동사", "modal v": "법조동사", "linking v": "연결동사",
  "adj": "형용사", "adv": "부사", "prep": "전치사", "conj": "접속사",
  "det": "한정사", "def. art.": "정관사", "indef. art.": "부정관사", "INF": "부정사", "exclam": "감탄사"
};

function normalizePosTag(pos) {
  if (!pos) return "n";
  const clean = pos.trim();
  if (clean === "verb") return "v";
  if (clean === "linking verb") return "linking v";
  if (clean === "exclam.") return "exclam";
  return clean;
}

function getKoreanPos(rawPos) {
  if (!rawPos) return "명사";
  const norm = normalizePosTag(rawPos);
  return POS_KOREAN_NAMES[norm] || norm;
}

function seededShuffle(array, seed = 20261009) {
  const copy = [...array];
  let s = seed;
  const nextRandom = () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(nextRandom() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

const STORAGE_KEY = "AIN_ENG_APP_V2";

let state = {
  theme: "theme-ios",
  autoDark: true,
  mode: "en-ko",
  wordsPerDay: 10,
  ttsVoice: "",
  ttsSpeed: 1.0,
  selectedLevel: "A1",
  selectedPosGroup: "noun",
  clearedDays: {},
  notebook: [],
  // 데일리 챌린지 (challenge.js)
  challenge: {
    startMonth: null,  // 챌린지를 처음 연 달 ("2026-10")
    days: {},          // 채운 날짜 { "2026-10-16": true }
    tiles: {},         // 달별로 연 조각 번호 { "2026-10": [3, 17] }
    pending: {},       // 달별로 아직 고르지 않은 조각 수 { "2026-10": 1 }
    filling: null,     // 지금 채우는 중인 날짜 ("2026-10-12"), 없으면 오늘
    catchUpDone: false // 지난 진도 한 번 정산을 했는지 (challenge.js 의 runChallengeCatchUp)
  },
  // 날짜별 한 일 (아빠 진도 보기용, 화면에는 안 보임)
  // "2026-11-04": { st: [클리어한 Stage 키], nb: 오답노트에 넣은 단어 수, ch: [채운 챌린지 날짜], tl: 연 퍼즐 조각 수 }
  dailyLog: {}
};

let allWords = [];

function loadState() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) state = { ...state, ...JSON.parse(saved) };
  } catch (e) { console.warn(e); }
  normalizeChallenge();
  if (migrateClearedDayKeys()) saveState();
}

// 챌린지 저장 데이터를 안전한 모양으로 정리 (예전 데이터·백업에는 없을 수 있음)
function normalizeChallenge() {
  const isObj = v => v !== null && typeof v === "object" && !Array.isArray(v);
  const c = isObj(state.challenge) ? state.challenge : {};
  const tiles = {};
  if (isObj(c.tiles)) {
    Object.keys(c.tiles).forEach(k => {
      if (Array.isArray(c.tiles[k])) {
        tiles[k] = [...new Set(c.tiles[k].filter(i => Number.isInteger(i) && i >= 0 && i < 35))];
      }
    });
  }
  const pending = {};
  if (isObj(c.pending)) {
    Object.keys(c.pending).forEach(k => {
      if (Number.isInteger(c.pending[k]) && c.pending[k] > 0) pending[k] = c.pending[k];
    });
  }
  state.challenge = {
    startMonth: typeof c.startMonth === "string" ? c.startMonth : null,
    days: isObj(c.days) ? c.days : {},
    tiles,
    pending,
    filling: typeof c.filling === "string" ? c.filling : null,
    catchUpDone: c.catchUpDone === true
  };
}

function migrateClearedDayKeys() {
  const cd = state.clearedDays;
  if (!cd || typeof cd !== "object") return false;
  let changed = false;
  Object.keys(cd).forEach(key => {
    const parts = key.split("_");
    if (parts.length === 4) {
      const newKey = `${parts[0]}_${parts[1]}_${parts[2]}_${state.wordsPerDay}_${parts[3]}`;
      if (cd[key]) cd[newKey] = true;
      delete cd[key];
      changed = true;
    }
  });
  return changed;
}

function isValidBackup(p) {
  if (!p || typeof p !== "object" || Array.isArray(p)) return false;
  const isPlainObject = v => v !== null && typeof v === "object" && !Array.isArray(v);
  if ("wordsPerDay" in p && ![10, 15, 20].includes(p.wordsPerDay)) return false;
  if ("notebook" in p && !Array.isArray(p.notebook)) return false;
  if ("clearedDays" in p && !isPlainObject(p.clearedDays)) return false;
  if ("theme" in p && !["theme-ios", "theme-playful", "theme-paper", "theme-dark"].includes(p.theme)) return false;
  if ("selectedLevel" in p && !["A1", "A2", "B1", "B2", "C1"].includes(p.selectedLevel)) return false;
  if ("challenge" in p && !isPlainObject(p.challenge)) return false;
  return true;
}

// 오늘 한 일 칸 (없으면 만듦). 날짜는 이 기기 시간 기준 (challenge.js 의 todayKey)
function logToday() {
  if (!state.dailyLog || typeof state.dailyLog !== "object") state.dailyLog = {};
  const k = todayKey();
  return state.dailyLog[k] || (state.dailyLog[k] = { st: [], nb: 0, ch: [], tl: 0 });
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (e) { console.warn(e); }
  // 클라우드 자동 저장 (sync.js). 로그인하지 않았으면 기록만 남기고 아무것도 보내지 않음
  if (typeof onLocalStateSaved === "function") onLocalStateSaved();
}

function parseEmbeddedDatabase() {
  const raw = RAW_WORDS.trim(); // words.js
  const lines = raw.split("\n");
  allWords = lines.map(line => {
    const parts = line.split("|");
    return {
      word: parts[0]?.trim() || "",
      meaning: parts[1]?.trim() || "",
      pos: normalizePosTag(parts[2]?.trim()),
      level: (parts[3]?.trim() || "A1").toUpperCase(),
      ipa: parts[4]?.trim() || ""
    };
  }).filter(w => w.word !== "");
}

let availableVoices = [];
function initTTS() {
  if (!('speechSynthesis' in window)) return;
  const updateVoices = () => {
    availableVoices = window.speechSynthesis.getVoices().filter(v => v.lang.startsWith('en'));
    const select = document.getElementById("setting-voice-select");
    select.innerHTML = "";
    if (availableVoices.length === 0) {
      const opt = document.createElement("option");
      opt.textContent = "기본 영문 음성";
      select.appendChild(opt);
      return;
    }
    availableVoices.forEach((voice) => {
      const opt = document.createElement("option");
      opt.value = voice.name;
      opt.textContent = `${voice.name} (${voice.lang})`;
      if (voice.name === state.ttsVoice || (!state.ttsVoice && voice.lang === 'en-US')) {
        opt.selected = true;
        state.ttsVoice = voice.name;
      }
      select.appendChild(opt);
    });
  };
  window.speechSynthesis.onvoiceschanged = updateVoices;
  updateVoices();
}

function ttsArg(word) {
  return String(word).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

function playTTS(text) {
  if (!('speechSynthesis' in window) || !text) return;
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  utter.rate = state.ttsSpeed || 1.0;
  if (state.ttsVoice) {
    const found = availableVoices.find(v => v.name === state.ttsVoice);
    if (found) utter.voice = found;
  }
  utter.lang = "en-US";
  window.speechSynthesis.speak(utter);
}

function switchView(viewId) {
  if (viewId !== "view-quiz") {
    cancelPendingAnswer();
    document.body.classList.remove("kb-up");   // 입력 중에 나가도 좁은 화면이 남지 않게 (quiz.js)
    document.body.style.removeProperty("--vvh");
  }
  document.getElementById("puzzle-fullscreen").classList.add("hidden");
  const views = [
    "view-challenge", "view-puzzle",
    "view-categories", "view-pos-guide", "view-home",
    "view-study", "view-quiz", "view-result",
    "view-notebook", "view-settings"
  ];
  views.forEach(id => {
    const el = document.getElementById(id);
    if (id === viewId) el.classList.remove("hidden");
    else el.classList.add("hidden");
  });

  const backCatBtn = document.getElementById("btn-header-back-cat");
  const mainTitle = document.getElementById("header-main-title");

  if (viewId === "view-categories" || viewId === "view-challenge" || viewId === "view-puzzle") {
    backCatBtn.classList.add("hidden");
    mainTitle.innerHTML = `<span>AIN</span><span class="theme-primary-text">Voca</span>`;
  } else if (viewId === "view-home") {
    // 좁은 화면에서 줄바꿈되지 않도록: "(A1 명사)"는 아래 진도 카드에 있으므로 헤더에서는 생략
    backCatBtn.classList.remove("hidden");
    mainTitle.innerHTML = `<span>AIN</span><span class="theme-primary-text">Voca</span>`;
  } else {
    backCatBtn.classList.add("hidden");
  }
  window.scrollTo(0, 0);
}

function setBodyTheme(themeName) {
  document.body.className = `${themeName} min-h-screen flex justify-center items-start antialiased selection:bg-blue-200`;
  document.documentElement.classList.toggle("dark", themeName === "theme-dark");
}

function applyTheme(themeName) {
  state.theme = themeName;
  saveState();
  refreshTheme();
}

function isSystemDark() {
  return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
}

function refreshTheme() {
  setBodyTheme(state.autoDark && isSystemDark() ? "theme-dark" : state.theme);
}

// 카테고리(레벨 × 품사 그룹)의 주제별 Stage 목록 [{ name, words }] (stages.js 의 THEME_STAGES)
// 같은 단어·품사가 두 번 있으면(뜻이 다름) 아직 안 쓴 것부터 차례로 짝지음
const themeStageCache = {};
function getThemeStages(level, posGroupId) {
  const cacheKey = `${level}_${posGroupId}`;
  if (themeStageCache[cacheKey]) return themeStageCache[cacheKey];
  const rows = (THEME_STAGES[level] || {})[posGroupId] || [];
  const pool = {};
  allWords.forEach(w => {
    if (w.level !== level) return;
    const k = `${w.word}|${w.pos}`;
    (pool[k] = pool[k] || []).push(w);
  });
  const result = rows.map(([name, keys]) => ({
    name,
    words: keys.map(k => (pool[k] || []).shift()).filter(Boolean)
  }));
  themeStageCache[cacheKey] = result;
  return result;
}

function getWordsForCategory(level, posGroupId) {
  return getThemeStages(level, posGroupId).flatMap(s => s.words);
}

// 주제 Stage는 세트 크기 자리에 "t"를 씀 (예전 10/15/20개 진도 기록은 지우지 않고 그대로 둠)
function getClearKey(mode, level, posGroup, day) {
  return `${mode}_${level}_${posGroup}_t_${day}`;
}

// 지금 고른 레벨·품사 그룹의 Stage 수
function getTotalDays() {
  return getThemeStages(state.selectedLevel, state.selectedPosGroup).length;
}

// 지금 고른 레벨·품사 그룹의 day번 Stage 단어
function getStageWords(day) {
  const st = getThemeStages(state.selectedLevel, state.selectedPosGroup)[day - 1];
  return st ? st.words : [];
}

// 낱말 카드의 발음 표시와 예문 (cards.js 의 WORD_CARDS, 아직 없는 낱말은 null)
// 표시: *세게 읽는 음절*, [소리 안 나는 글자], · 음절 나눔
function getWordCard(w) {
  const lv = (typeof WORD_CARDS !== "undefined" && WORD_CARDS[w.level]) || {};
  // 같은 낱말·품사가 뜻만 다른 경우(rest, rock 등)는 뜻까지 붙인 열쇠가 따로 있음
  const c = lv[`${w.word}|${w.pos}|${w.meaning}`] || lv[`${w.word}|${w.pos}`];
  return c ? { marks: c[0], ex: c[1], ko: c[2] } : null;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

// 점(·)은 CSS로 그려서 글자로는 낱말 그대로 남김 (복사·읽어 주기에 안 섞이게)
function formatMarks(marks) {
  return escapeHtml(marks)
    .replace(/\*(.+?)\*/g, '<b class="font-black">$1</b>')
    .replace(/\[(.+?)\]/g, '<span class="syl-silent">$1</span>')
    .replace(/·/g, '<span class="syl-dot"></span>');
}

// 예문 속 표제어(변한 꼴 포함)를 굵게
function formatExample(ex, word) {
  const safe = escapeHtml(ex);
  const stem = word.split(/[ ,]/)[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!stem) return safe;
  // make → making, happy → happier 처럼 끝 글자가 바뀌는 꼴도 찾음
  for (const st of [stem, stem.length > 3 ? stem.replace(/[ey]$/i, "") : stem]) {
    const re = new RegExp(`(^|[^A-Za-z])(${st}[A-Za-z']*)`, "i");
    if (re.test(safe)) return safe.replace(re, '$1<b>$2</b>');
  }
  return safe;
}

// 매번 새로 섞기 (퀴즈 순서, 게임 보기, 짝맞추기 판). Stage 구성용 고정 섞기(seededShuffle)와 별개
function randomShuffle(array) {
  const copy = [...array];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
