(function () {
  "use strict";

  const DATA = window.WORD_SENSE_DATA;
  if (!DATA || !Array.isArray(DATA.lexicon) || !Array.isArray(DATA.targets)) {
    throw new Error("词库数据加载失败");
  }

  const LEXICON = DATA.lexicon;
  const DAILY_TARGETS = DATA.targets;
  const TARGET_MAP = new Map(LEXICON.map((entry) => [entry.w, entry]));
  const LEXICON_MAP = new Map(LEXICON.map((entry) => [entry.w.toLowerCase(), entry]));

  const STATE_KEY = "word-sense-game-v3";
  const LEGACY_STATE_KEY = "word-sense-game-v2";
  const STATS_KEY = "word-sense-stats-v3";
  const LEGACY_STATS_KEY = "word-sense-stats-v2";
  const DOMAIN_WEIGHT = 0.5;
  const SCORE_TIMEOUT_MS = 10000;
  const RING_CIRCUMFERENCE = 2 * Math.PI * 49;
  const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  const $ = (selector, root) => (root || document).querySelector(selector);
  const $$ = (selector, root) => Array.from((root || document).querySelectorAll(selector));

  const dom = {
    brandLink: $("#brandLink"),
    modeSwitch: $(".mode-switch"),
    mainContent: $("#mainContent"),
    modeTabs: $$(".mode-tab"),
    helpButton: $("#helpButton"),
    statsButton: $("#statsButton"),
    heroCard: $("#heroCard"),
    puzzleMetaText: $("#puzzleMetaText"),
    heroTitle: $("#heroTitle"),
    heroSubtitle: $("#heroSubtitle"),
    guessForm: $("#guessForm"),
    searchBox: $("#searchBox"),
    guessInput: $("#guessInput"),
    clearInputButton: $("#clearInputButton"),
    submitButton: $("#submitButton"),
    inputHint: $("#inputHint"),
    suggestions: $("#suggestions"),
    starterRow: $("#starterRow"),
    starterChips: $("#starterChips"),
    statusCard: $("#statusCard"),
    leaderboardModal: $("#leaderboardModal"),
    leaderboardButton: $("#leaderboardButton"),
    latestWord: $("#latestWord"),
    latestScore: $("#latestScore"),
    latestLabel: $("#latestLabel"),
    latestRing: $("#latestRing"),
    bestWord: $("#bestWord"),
    bestLabel: $("#bestLabel"),
    bestScore: $("#bestScore"),
    scoreRing: $("#scoreRing"),
    guessCount: $("#guessCount"),
    historySection: $("#historySection"),
    guessList: $("#guessList"),
    historyEmpty: $("#historyEmpty"),
    tempValue: $("#tempValue"),
    tempMarker: $("#tempMarker"),
    tempCopy: $("#tempCopy"),
    miniProgressLabel: $(".mini-stat:first-child span"),
    miniProgress: $("#miniProgress"),
    miniStreak: $("#miniStreak"),
    miniBest: $("#miniBest"),
    resultModal: $("#resultModal"),
    resultContent: $("#resultContent"),
    statsModal: $("#statsModal"),
    statsContent: $("#statsContent"),
    helpModal: $("#helpModal"),
    toast: $("#toast"),
    confetti: $("#confetti")
  };

  let randomTargetPool = null;
  let semanticStatus = "idle";
  let scoringInFlight = false;
  let state = loadGameState();
  let stats = loadStats();
  let suggestionItems = [];
  let activeSuggestionIndex = -1;
  let toastTimer = 0;
  let confettiFrame = 0;
  let previousFocus = null;
  let lastDailySeen = state.daily.date;
  let dailyStanding = null;
  let checkingDay = null;
  const defaultHintHtml = dom.inputHint.innerHTML;
  const defaultInputPlaceholder = dom.guessInput.placeholder;

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function pad(value, length) {
    return String(value).padStart(length || 2, "0");
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function dateKey(date) {
    if (!date) return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
    const current = date;
    return [
      current.getFullYear(),
      pad(current.getMonth() + 1),
      pad(current.getDate())
    ].join("-");
  }

  function dateFromKey(key) {
    const parts = String(key).split("-").map(Number);
    return new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0, 0);
  }

  function shiftDateKey(key, days) {
    const current = dateFromKey(key);
    current.setDate(current.getDate() + days);
    return dateKey(current);
  }

  function puzzleNumber(key) {
    const current = dateFromKey(key);
    const base = Date.UTC(2026, 0, 1);
    const target = Date.UTC(current.getFullYear(), current.getMonth(), current.getDate());
    return Math.max(1, Math.floor((target - base) / 86400000) + 1);
  }

  function friendlyDate(key) {
    const current = dateFromKey(key);
    const weekdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
    return current.getMonth() + 1 + "月" + current.getDate() + "日 · " + weekdays[current.getDay()];
  }

  function getDailyTarget(key) {
    const number = puzzleNumber(key);
    return DAILY_TARGETS[((number - 1) * 31 + 17) % DAILY_TARGETS.length];
  }

  function randomTarget(excludedWords, recentWords) {
    const pool = getRandomTargetPool();
    const excluded = new Set(excludedWords || []);
    const recent = new Set(recentWords || []);
    let candidates = pool.filter((entry) => !excluded.has(entry.w) && !recent.has(entry.w));
    if (!candidates.length) {
      candidates = pool.filter((entry) => !excluded.has(entry.w));
    }
    if (!candidates.length) candidates = pool.slice();
    let index = Math.floor(Math.random() * candidates.length);
    if (window.crypto && window.crypto.getRandomValues) {
      const buffer = new Uint32Array(1);
      window.crypto.getRandomValues(buffer);
      index = buffer[0] % candidates.length;
    }
    return candidates[index];
  }

  function defaultStats() {
    return {
      played: 0,
      wins: 0,
      totalGuesses: 0,
      guessCounts: {},
      dailyStreak: 0,
      maxDailyStreak: 0,
      best: null,
      lastDailyDate: null,
      lastDailyWon: null
    };
  }

  function readJSON(key) {
    try {
      const raw = window.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (error) {
      return null;
    }
  }

  function writeJSON(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      // 浏览器禁用存储时，游戏仍可在当前页面内正常进行。
    }
  }

  function cleanGuesses(guesses) {
    if (!Array.isArray(guesses)) return [];
    return guesses
      .filter(
        (guess) =>
          guess &&
          typeof guess.w === "string" &&
          typeof guess.score === "number" &&
          Number.isFinite(guess.score)
      )
      .map((guess) => ({ w: guess.w, score: clamp(Number(guess.score.toFixed(2)), 0, 100) }));
  }

  function cleanSession(session, expectedDate) {
    if (!session || !TARGET_MAP.has(session.target)) return null;
    if (expectedDate && (session.date !== expectedDate || session.target !== getDailyTarget(expectedDate).w)) return null;
    const guesses = cleanGuesses(session.guesses);
    const hasWon = guesses.some(
      (guess) => guess.w.toLowerCase() === session.target.toLowerCase()
    );
    const status = hasWon ? "won" : "playing";
    return {
      target: session.target,
      date: session.date,
      guesses,
      status,
      won: hasWon,
      recorded: hasWon && Boolean(session.recorded),
      counted: Boolean(session.counted)
    };
  }

  function freshDaily(key) {
    return {
      target: getDailyTarget(key).w,
      date: key,
      counted: true,
      guesses: [],
      status: "playing",
      won: false,
      recorded: false
    };
  }

  function loadGameState() {
    const today = dateKey();
    const parsed = readJSON(STATE_KEY) || readJSON(LEGACY_STATE_KEY);
    const daily = cleanSession(parsed && parsed.daily, today) || freshDaily(today);
    let practice = cleanSession(parsed && parsed.practice);
    const recent = Array.isArray(parsed && parsed.recent)
      ? parsed.recent.filter((word) => TARGET_MAP.has(word)).slice(-24)
      : [];
    return {
      version: 3,
      mode: parsed && parsed.mode === "daily" ? "daily" : "practice",
      daily,
      practice,
      recent
    };
  }

  function loadStats() {
    const base = defaultStats();
    const parsed = readJSON(STATS_KEY) || readJSON(LEGACY_STATS_KEY);
    if (!parsed || typeof parsed !== "object") return base;
    base.played = Math.max(0, Number(parsed.played) || 0);
    base.wins = Math.max(0, Number(parsed.wins) || 0);
    base.dailyStreak = Math.max(0, Number(parsed.dailyStreak) || 0);
    base.maxDailyStreak = Math.max(base.dailyStreak, Number(parsed.maxDailyStreak) || 0);
    base.best =
      Number.isInteger(parsed.best) && parsed.best >= 1 ? parsed.best : null;
    const countSource =
      parsed.guessCounts && typeof parsed.guessCounts === "object"
        ? parsed.guessCounts
        : parsed.distribution && typeof parsed.distribution === "object"
          ? parsed.distribution
          : {};
    Object.keys(countSource).forEach((key) => {
      const count = Number(key);
      const value = Number(countSource[key]);
      if (
        Number.isInteger(count) &&
        count >= 1 &&
        count <= 100000 &&
        Number.isFinite(value) &&
        value > 0
      ) {
        base.guessCounts[count] = Math.floor(value);
      }
    });
    if (Number.isFinite(Number(parsed.totalGuesses)) && Number(parsed.totalGuesses) >= 0) {
      base.totalGuesses = Math.floor(Number(parsed.totalGuesses));
    } else {
      base.totalGuesses = Object.keys(base.guessCounts).reduce(
        (total, count) => total + Number(count) * base.guessCounts[count],
        0
      );
    }
    base.lastDailyDate = typeof parsed.lastDailyDate === "string" ? parsed.lastDailyDate : null;
    base.lastDailyWon =
      typeof parsed.lastDailyWon === "boolean" ? parsed.lastDailyWon : null;
    return base;
  }

  function saveState() {
    writeJSON(STATE_KEY, state);
  }

  function saveStats() {
    writeJSON(STATS_KEY, stats);
  }

  function ensurePracticeSession() {
    if (!state.practice) {
      const target = randomTarget([state.daily.target], state.recent);
      state.practice = {
        target: target.w,
        guesses: [],
        status: "playing",
        won: false,
        recorded: false
      };
      state.recent = state.recent.concat(target.w).slice(-24);
    }
    return state.practice;
  }

  function currentMode() {
    return state.mode === "practice" ? "practice" : "daily";
  }

  function currentSession() {
    return currentMode() === "practice" ? ensurePracticeSession() : state.daily;
  }

  function currentTarget() {
    return TARGET_MAP.get(currentSession().target);
  }

  function dailyComplete() {
    return Boolean(dailyStanding || state.daily.status === "won");
  }

  function acceptStanding({ date, me }) {
    if (date !== state.daily.date) return;
    // A late snapshot from before the win must never unlock today's puzzle.
    if (me) dailyStanding = me;
    if (!dailyComplete()) return;
    const play = $("#boardPlay");
    play.disabled = true;
    play.textContent = "今日已通关";
    if (currentMode() === "daily") {
      closeSuggestions();
      dom.guessInput.value = "";
      renderAll();
      const rankLabel = $("#finishRank strong");
      if (rankLabel && dailyStanding) rankLabel.textContent = "第 " + dailyStanding.rank + " 名 →";
    }
  }

  async function checkDaily() {
    if (currentMode() !== "daily" || checkingDay === state.daily.date) return;
    const date = state.daily.date;
    checkingDay = date;
    updateInputState();
    try {
      const response = await fetch("/api/daily", { redirect: "error", signal: AbortSignal.timeout(6000) });
      if (response.ok) acceptStanding(await response.json());
    } catch {
      // The score endpoint also checks completion before accepting a guess.
    } finally {
      if (checkingDay === date) checkingDay = null;
      updateInputState();
    }
  }

  function ensureTodaySession() {
    const today = dateKey();
    if (today === lastDailySeen) return false;
    lastDailySeen = today;
    if (state.daily.date !== today) {
      dailyStanding = null;
      state.daily = freshDaily(today);
      saveState();
      if (!dom.leaderboardModal.hidden) window.DailyBoard.load();
      if (currentMode() === "daily") {
        checkDaily();
        if (!dom.resultModal.hidden) closeModal(dom.resultModal);
        clearInput();
        renderAll();
      }
      return true;
    }
    return false;
  }

  /* Random-pool candidate affinity (internal only, never shown as a clue) */
  function buildVector(entry) {
    const vector = new Map();
    entry.d.forEach((tag) => {
      vector.set(tag, (vector.get(tag) || 0) + DOMAIN_WEIGHT);
    });
    entry.t.forEach((tag) => {
      vector.set(tag, (vector.get(tag) || 0) + 1);
    });
    vector.set(entry.w, (vector.get(entry.w) || 0) + 1);
    return vector;
  }

  function cosineSimilarity(first, second) {
    if (!first.size || !second.size) return 0;
    let dot = 0;
    let firstNorm = 0;
    let secondNorm = 0;
    first.forEach((value, key) => {
      firstNorm += value * value;
      if (second.has(key)) dot += value * second.get(key);
    });
    second.forEach((value) => {
      secondNorm += value * value;
    });
    if (!firstNorm || !secondNorm) return 0;
    return dot / Math.sqrt(firstNorm * secondNorm);
  }

  function calibratePoolAffinity(raw) {
    if (raw <= 0) return 0;
    const normalized = Math.pow(clamp(raw / 0.56, 0, 1), 0.78);
    return clamp(Math.round(normalized * 100), 1, 99);
  }

  function getRandomTargetPool() {
    if (randomTargetPool) return randomTargetPool;
    // 浏览器用标签筛选随机题，猜测的场景关联分由服务端计算。
    const tags = LEXICON.map(buildVector);
    randomTargetPool = LEXICON.filter((entry, index) => {
      if (entry.d.length < 2 || entry.t.length < 6) return false;
      const scores = tags.map((other, i) =>
        i === index ? 0 : calibratePoolAffinity(cosineSimilarity(other, tags[index]))
      );
      return scores.some((score) => score >= 55) && scores.filter((score) => score >= 48).length >= 2;
    });
    return randomTargetPool;
  }

  async function evaluateGuess(word, target, dailyDate) {
    const targetId = LEXICON.indexOf(target);
    if (targetId < 0 || !isValidWord(word)) throw new Error("猜词参数无效");

    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), SCORE_TIMEOUT_MS);
    semanticStatus = "loading";
    try {
      const response = await fetch("/api/score", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(dailyDate ? { word, targetId, mode: "daily", date: dailyDate } : { word, targetId }),
        signal: controller.signal,
        redirect: "error"
      });
      if (response.status === 409 && dailyDate) {
        const conflict = await response.json();
        if (conflict.error === "daily_completed") {
          acceptStanding(conflict);
          throw new Error("daily_completed");
        }
        throw new Error("day_changed");
      }
      if (!response.ok) throw new Error("语义评分请求失败");
      const { score, exact, cosine, standing } = await response.json();
      if (
        !Number.isFinite(score) || score < 0 || score > 100 ||
        exact !== (score === 100) || exact !== (word.toLowerCase() === target.w.toLowerCase()) ||
        !Number.isFinite(cosine) || Math.abs(cosine) > 1.00001
      ) {
        throw new Error("语义评分结果无效");
      }
      semanticStatus = "ready";
      return { word, score, exact, standing, known: LEXICON_MAP.has(word.toLowerCase()), cosine };
    } catch (error) {
      semanticStatus = "failed";
      throw error;
    } finally {
      window.clearTimeout(timer);
    }
  }

  function probability(value) {
    return value.toFixed(2);
  }

  function highestGuess(session) {
    return session.guesses.reduce((best, guess) => !best || guess.score >= best.score ? guess : best, null);
  }

  function scoreMeta(score) {
    if (score >= 90) return { color: "#ff6542", tint: "rgba(255, 101, 66, 0.28)" };
    if (score >= 75) return { color: "#ff7d3f", tint: "rgba(255, 125, 63, 0.27)" };
    if (score >= 55) return { color: "#ff9b3c", tint: "rgba(255, 155, 60, 0.28)" };
    if (score >= 35) return { color: "#e3ae2e", tint: "rgba(244, 200, 75, 0.31)" };
    if (score >= 18) return { color: "#45b5bc", tint: "rgba(69, 181, 188, 0.23)" };
    return { color: "#8fa197", tint: "rgba(143, 161, 151, 0.2)" };
  }

  function probabilityCaption(best, session) {
    if (!best) return "等待第一个词。";
    if (session.status === "won") return "命中谜底「" + session.target + "」。";
    return "当前最高：「" + best.w + "」· " + probability(best.score) + "%。";
  }

  /* Input helpers */
  function normalizeWord(raw) {
    return String(raw || "")
      .trim()
      .replace(/[\s\u3000]+/g, "")
      .replace(/[，。！？、,.!?;；:："'“”‘’（）()\[\]【】《》<>·\-—_]/g, "")
      .slice(0, 12);
  }

  function isValidWord(word) {
    return Array.from(word).length >= 1 && /^[\u3400-\u9fffA-Za-z0-9]+$/.test(word);
  }

  function showHintError(message) {
    dom.inputHint.classList.remove("is-loading");
    dom.inputHint.classList.add("is-error");
    dom.inputHint.innerHTML = "<span>" + escapeHtml(message) + "</span>";
  }

  function showHintLoading() {
    dom.inputHint.classList.remove("is-error");
    dom.inputHint.classList.add("is-loading");
    dom.inputHint.innerHTML = "<span>正在计算概率…</span>";
  }

  function resetInputHint() {
    dom.inputHint.classList.remove("is-error", "is-loading");
    dom.inputHint.innerHTML = defaultHintHtml;
  }

  function shakeSearchBox() {
    dom.searchBox.classList.remove("is-shaking");
    void dom.searchBox.offsetWidth;
    dom.searchBox.classList.add("is-shaking");
    window.setTimeout(() => dom.searchBox.classList.remove("is-shaking"), 430);
  }

  function updateInputState() {
    const session = currentSession();
    const daily = currentMode() === "daily";
    const ended = daily ? dailyComplete() : session.status !== "playing";
    dom.guessForm.hidden = daily && ended;
    const busy = scoringInFlight || (daily && checkingDay === state.daily.date);
    const rawValue = dom.guessInput.value;
    const normalized = normalizeWord(rawValue);
    dom.clearInputButton.hidden = !rawValue || busy;
    dom.guessInput.disabled = ended || busy;
    dom.submitButton.disabled = ended || busy || !normalized;
    dom.guessInput.placeholder = ended
      ? "本局已结束，点击下方按钮继续"
      : busy
        ? scoringInFlight ? "正在计算概率…" : "正在确认今日进度…"
        : defaultInputPlaceholder;
    if (!ended && !busy && !dom.guessInput.value) resetInputHint();
  }

  function clearInput() {
    dom.guessInput.value = "";
    closeSuggestions();
    resetInputHint();
    if (scoringInFlight) showHintLoading();
    updateInputState();
  }

  function renderSuggestions(query) {
    const session = currentSession();
    const target = currentTarget();
    const cleaned = String(query || "").trim().replace(/\s+/g, "");
    if (!cleaned || session.status !== "playing" || dom.guessInput.disabled) {
      closeSuggestions();
      return;
    }
    const guessed = new Set(session.guesses.map((guess) => guess.w.toLowerCase()));
    const lowered = cleaned.toLowerCase();
    const matches = LEXICON.filter((entry) => {
      const word = entry.w.toLowerCase();
      return (
        word !== target.w.toLowerCase() &&
        !guessed.has(word) &&
        word.indexOf(lowered) !== -1
      );
    }).sort((first, second) => {
      const firstStarts = first.w.toLowerCase().startsWith(lowered) ? 0 : 1;
      const secondStarts = second.w.toLowerCase().startsWith(lowered) ? 0 : 1;
      if (firstStarts !== secondStarts) return firstStarts - secondStarts;
      if (first.w.length !== second.w.length) return first.w.length - second.w.length;
      return LEXICON.indexOf(first) - LEXICON.indexOf(second);
    });
    suggestionItems = matches.slice(0, 8);
    activeSuggestionIndex = -1;
    if (!suggestionItems.length) {
      dom.suggestions.innerHTML =
        '<div class="suggestion-empty">没有匹配词，按 Enter 直接提交。</div>';
      dom.suggestions.hidden = false;
      dom.guessInput.setAttribute("aria-expanded", "true");
      return;
    }
    dom.suggestions.innerHTML = suggestionItems
      .map(
        (entry, index) =>
          '<button class="suggestion" id="suggestion-' +
          index +
          '" type="button" role="option" aria-selected="false" data-suggestion-index="' +
          index +
          '">' +
          '<span class="suggestion__word">' +
          '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6"></circle><path d="m15 15 4.2 4.2"></path></svg>' +
          escapeHtml(entry.w) +
          "</span>" +
          "</button>"
      )
      .join("");
    dom.suggestions.hidden = false;
    dom.guessInput.setAttribute("aria-expanded", "true");
  }

  function closeSuggestions() {
    suggestionItems = [];
    activeSuggestionIndex = -1;
    dom.suggestions.hidden = true;
    dom.suggestions.innerHTML = "";
    dom.guessInput.setAttribute("aria-expanded", "false");
    dom.guessInput.removeAttribute("aria-activedescendant");
  }

  function updateActiveSuggestion(nextIndex) {
    const options = $$(".suggestion", dom.suggestions);
    if (!options.length) return;
    activeSuggestionIndex = (nextIndex + options.length) % options.length;
    options.forEach((option, index) => {
      const active = index === activeSuggestionIndex;
      option.classList.toggle("is-active", active);
      option.setAttribute("aria-selected", active ? "true" : "false");
      if (active) {
        dom.guessInput.setAttribute("aria-activedescendant", option.id);
        option.scrollIntoView({ block: "nearest" });
      }
    });
  }

  /* Gameplay */
  async function submitGuess(rawWord) {
    if (scoringInFlight) return;
    if (ensureTodaySession() && currentMode() === "daily") {
      showToast("每日一题已更新，请重新猜词");
      return;
    }
    const session = currentSession();
    const target = currentTarget();
    const mode = currentMode();
    if (mode === "daily" && (dailyComplete() || checkingDay)) return;
    if (session.status !== "playing") {
      showToast("本局已经结束，点击下方按钮继续");
      return;
    }
    const word = normalizeWord(rawWord);
    if (!word) {
      showHintError("先输入一个词，再开始探测");
      shakeSearchBox();
      dom.guessInput.focus();
      return;
    }
    if (!isValidWord(word)) {
      showHintError("请输入有效的词语（仅支持中文、字母或数字）");
      shakeSearchBox();
      dom.guessInput.focus();
      return;
    }
    if (session.guesses.some((guess) => guess.w.toLowerCase() === word.toLowerCase())) {
      showHintError("「" + word + "」已经猜过啦，换一个词试试");
      shakeSearchBox();
      dom.guessInput.focus();
      dom.guessInput.select();
      return;
    }

    scoringInFlight = true;
    closeSuggestions();
    showHintLoading();
    updateInputState();
    let result;
    try {
      // Count guesses made earlier today on the pre-leaderboard version only once.
      if (mode === "daily" && !session.counted) {
        for (const previous of session.guesses) {
          if (isValidWord(previous.w) && previous.w.length <= 12) {
            await evaluateGuess(previous.w, target, session.date);
          }
        }
        session.counted = true;
      }
      result = await evaluateGuess(word, target, mode === "daily" ? session.date : null);
    } catch (error) {
      scoringInFlight = false;
      updateInputState();
      if (currentMode() === mode && currentSession() === session) {
        if (error.message === "daily_completed") {
          showToast("今日已通关，明天再来吧");
          return;
        }
        if (error.message === "day_changed") {
          ensureTodaySession();
          showHintError("题目日期已变化，请刷新页面后重试");
        } else {
          showHintError("语义计算暂时不可用，请检查网络后重试");
        }
        dom.guessInput.focus();
      }
      return;
    }
    scoringInFlight = false;
    if ((mode === "daily" ? state.daily : state.practice) !== session || session.status !== "playing") {
      updateInputState();
      return;
    }

    session.guesses.push({ w: word, score: result.score });
    const justEnded = Boolean(result.exact);
    if (result.exact) {
      session.status = "won";
      session.won = true;
    }

    if (justEnded && mode === "daily") dailyStanding = result.standing;
    if (justEnded) recordResult(session, mode);
    saveState();
    if (mode === "daily" && justEnded && !dom.leaderboardModal.hidden) window.DailyBoard.load();
    if (currentSession() !== session) {
      updateInputState();
      return;
    }
    clearInput();
    renderAll({ newWord: word });
    if (justEnded) {
      if (window.matchMedia("(max-width: 760px)").matches) dom.guessInput.blur();
      window.setTimeout(() => {
        if (currentSession() === session && !getOpenModal()) {
          openResultModal({ celebrate: true, standing: result.standing });
        }
      }, prefersReducedMotion.matches ? 60 : 520);
    } else if (!window.matchMedia("(max-width: 760px)").matches && !getOpenModal()) {
      dom.guessInput.focus();
    }
  }

  function recordResult(session, mode) {
    if (session.recorded) return;
    session.recorded = true;
    const count = session.guesses.length;
    stats.played += 1;
    stats.wins += 1;
    stats.totalGuesses = (Number(stats.totalGuesses) || 0) + count;
    stats.guessCounts[count] = (stats.guessCounts[count] || 0) + 1;
    stats.best = stats.best === null ? count : Math.min(stats.best, count);
    if (mode === "daily") {
      const today = session.date;
      if (stats.lastDailyDate === today) {
        saveStats();
        return;
      }
      stats.dailyStreak =
        stats.lastDailyDate === shiftDateKey(today, -1) ? stats.dailyStreak + 1 : 1;
      stats.maxDailyStreak = Math.max(stats.maxDailyStreak, stats.dailyStreak);
      stats.lastDailyDate = today;
      stats.lastDailyWon = true;
    }
    saveStats();
  }

  function switchMode(mode) {
    ensureTodaySession();
    const nextMode = mode === "practice" ? "practice" : "daily";
    if (currentMode() === nextMode) return;
    closeAllModals();
    state.mode = nextMode;
    if (nextMode === "practice") ensurePracticeSession();
    else checkDaily();
    saveState();
    clearInput();
    renderAll();
    window.scrollTo({ top: 0, behavior: prefersReducedMotion.matches ? "auto" : "smooth" });
    window.setTimeout(() => {
      if (!dom.guessInput.disabled && window.matchMedia("(min-width: 761px)").matches) {
        dom.guessInput.focus({ preventScroll: true });
      }
    }, 120);
  }

  function startNewPractice() {
    closeAllModals();
    const target = randomTarget(
      [state.daily.target, state.practice && state.practice.target],
      state.recent
    );
    state.practice = {
      target: target.w,
      guesses: [],
      status: "playing",
      won: false,
      recorded: false
    };
    state.recent = state.recent.concat(target.w).slice(-24);
    state.mode = "practice";
    saveState();
    clearInput();
    renderAll();
    window.scrollTo({ top: 0, behavior: prefersReducedMotion.matches ? "auto" : "smooth" });
    window.setTimeout(() => {
      if (!dom.guessInput.disabled && window.matchMedia("(min-width: 761px)").matches) {
        dom.guessInput.focus({ preventScroll: true });
      }
    }, 80);
  }

  /* Rendering */
  function renderModeTabs() {
    dom.modeTabs.forEach((tab) => {
      const active = tab.dataset.mode === currentMode();
      tab.classList.toggle("is-active", active);
      tab.setAttribute("aria-selected", active ? "true" : "false");
    });
  }

  function renderHero(session, target) {
    const mode = currentMode();
    const best = highestGuess(session);
    const hasGuesses = session.guesses.length > 0;
    dom.heroCard.classList.toggle("has-guesses", hasGuesses);

    if (mode === "daily") {
      dom.puzzleMetaText.textContent =
        "今日题目 · 第 " +
        pad(puzzleNumber(state.daily.date), 3) +
        " 期 · " +
        friendlyDate(state.daily.date);
    } else {
      dom.puzzleMetaText.textContent =
        "随机出题 · 不设局数上限 · 每局随机抽取谜底";
    }

    if (mode === "daily" && dailyComplete() && !hasGuesses) {
      dom.heroTitle.innerHTML = "今日已<span>通关</span>。";
      dom.heroSubtitle.textContent = "明天北京时间零点再来挑战。";
      return;
    }
    if (!hasGuesses) {
      dom.heroTitle.innerHTML = "藏在词海里的，<br><span>会是谁？</span>";
      dom.heroSubtitle.textContent = "输入一个词，得到它与谜底之间的概率。";
      return;
    }

    if (session.status === "won") {
      dom.heroTitle.innerHTML =
        "谜底是「<span>" + escapeHtml(session.target) + "</span>」。";
      dom.heroSubtitle.textContent =
        mode === "daily"
          ? "你用 " + session.guesses.length + " 次找到了答案，明天零点下一题见。"
          : "你用 " + session.guesses.length + " 次抓住了它，点击下方按钮可以再玩一局。";
    } else {
      dom.heroTitle.innerHTML = "继续猜，<br><span>直到找到它。</span>";
      dom.heroSubtitle.textContent =
        "当前最高概率：「" + best.w + "」· " + probability(best.score) + "%。";
    }
  }

  function renderStarter(session) {
    const mode = currentMode();
    if (mode === "daily" && dailyComplete()) {
      const result = session.won
        ? '<button class="starter-chip" type="button" data-action="show-result">查看本局结果</button>' : "";
      dom.starterChips.innerHTML =
        '<div class="daily-done"><strong>今日已通关</strong>' +
        '<span>明天 00:00 再来挑战</span></div>' + result +
        '<button class="starter-chip daily-link" type="button" data-action="open-board">查看今日榜单</button>' +
        '<button class="starter-chip" type="button" data-action="go-practice">去随机出题</button>';
      dom.starterRow.hidden = false;
      return;
    }
    if (session.status !== "playing") {
      dom.starterChips.innerHTML =
        '<button class="starter-chip" type="button" data-action="show-result">查看本局结果</button>' +
        '<button class="starter-chip" type="button" data-action="new-practice">再玩一局</button>';
      dom.starterRow.hidden = false;
      return;
    }
    if (mode === "practice") {
      dom.starterChips.innerHTML =
        '<button class="starter-chip starter-chip--refresh" type="button" data-action="new-practice" aria-label="换一道随机题">换一题 ↻</button>';
      dom.starterRow.hidden = false;
    } else {
      dom.starterChips.innerHTML =
        '<div class="daily-race"><span>通关自动上榜 · 次数相同，先通关者在前</span>' +
        '<button class="daily-link" type="button" data-action="open-board">每日一题最速传说 <span aria-hidden="true">↗</span></button></div>';
      dom.starterRow.hidden = false;
    }
  }

  function renderRing(ring, score) {
    ring.style.setProperty("--score", score);
    ring.style.setProperty("--score-color", scoreMeta(score).color);
    const value = $(".score-ring__value", ring);
    value.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - score / 100));
  }

  function renderStatus(session) {
    const best = highestGuess(session);
    const latest = session.guesses.at(-1);
    dom.statusCard.hidden = !best;
    if (!best) return;
    dom.latestWord.textContent = latest.w;
    dom.latestLabel.textContent = "第 " + session.guesses.length + " 次猜测";
    dom.latestScore.textContent = probability(latest.score);
    renderRing(dom.latestRing, latest.score);
    dom.bestWord.textContent = best.w;
    dom.bestLabel.textContent = session.status === "won" ? "命中谜底" : "排名第 1 的猜测";
    dom.bestScore.textContent = probability(best.score);
    renderRing(dom.scoreRing, best.score);
    dom.guessCount.textContent = String(session.guesses.length);
  }

  function renderHistory(session, newWord) {
    const guesses = session.guesses;
    dom.historySection.hidden = guesses.length === 0;
    dom.historyEmpty.hidden = guesses.length > 0;
    if (!guesses.length) {
      dom.guessList.innerHTML = "";
      return;
    }
    const sorted = guesses
      .map((guess, index) => ({ ...guess, originalIndex: index }))
      .sort((first, second) => second.score - first.score || second.originalIndex - first.originalIndex);
    dom.guessList.innerHTML = sorted
      .map((guess, index) => {
        const meta = scoreMeta(guess.score);
        const isBest = index === 0;
        const isNew = newWord && guess.w === newWord;
        return (
          '<article class="guess-row' +
          (isBest ? " is-best" : "") +
          (isNew ? " is-new" : "") +
          '" style="--score:' +
          guess.score +
          "%;--row-color:" +
          meta.color +
          ";--tint:" +
          meta.tint +
          '">' +
          '<div class="guess-row__fill"></div>' +
          '<span class="guess-row__rank">' +
          pad(index + 1) +
          "</span>" +
          '<div class="guess-row__main">' +
          '<div class="guess-row__title">' +
          '<strong class="guess-row__word">' +
          escapeHtml(guess.w) +
          "</strong>" +
          (isBest ? '<span class="guess-row__badge">TOP</span>' : "") +
          "</div>" +
          "</div>" +
          '<span class="guess-row__score"><strong>' +
          probability(guess.score) +
          "</strong><span>%</span></span>" +
          "</article>"
        );
      })
      .join("");
  }

  function renderTemperature(session) {
    const best = highestGuess(session);
    const score = best ? best.score : 0;
    const meta = scoreMeta(score);
    dom.tempValue.textContent = best ? probability(score) + "%" : "—";
    dom.tempValue.style.background = best ? meta.color : "";
    dom.tempValue.style.color = best ? "#14221b" : "";
    dom.tempMarker.style.left = (best ? clamp(score, 3, 97) : 3) + "%";
    dom.tempMarker.style.setProperty("--score-color", meta.color);
    dom.tempCopy.textContent = probabilityCaption(best, session);
  }

  function renderMiniStats(session) {
    dom.miniProgressLabel.textContent = "本局已猜";
    const count = currentMode() === "daily" && dailyStanding ? dailyStanding.guesses : session.guesses.length;
    dom.miniProgress.textContent = count + " 次";
    dom.miniStreak.textContent = stats.dailyStreak + " 天";
    dom.miniBest.textContent = stats.best === null ? "—" : stats.best + " 次";
  }

  function renderAll(options) {
    const settings = options || {};
    const session = currentSession();
    const target = currentTarget();
    renderModeTabs();
    renderHero(session, target);
    renderStarter(session);
    renderStatus(session);
    renderHistory(session, settings.newWord);
    renderTemperature(session);
    renderMiniStats(session);
    updateInputState();
  }

  /* Result modal and sharing */
  function shareTrace(session) {
    return session.guesses
      .map((guess) => {
        if (guess.score >= 100) return "🎯";
        if (guess.score >= 90) return "🟥";
        if (guess.score >= 75) return "🟧";
        if (guess.score >= 55) return "🟨";
        if (guess.score >= 35) return "🟦";
        return "⬜";
      })
      .join("");
  }

  function buildShareText(session) {
    const mode = currentMode();
    const heading =
      mode === "daily"
        ? "DoraWords · 每日一题 #" + pad(puzzleNumber(state.daily.date), 3)
        : "DoraWords · 随机出题";
    const outcome =
      "猜了 " + session.guesses.length + " 次，命中「" + session.target + "」";
    return [heading, shareTrace(session), outcome, "唯一的线索是概率。"].join("\n");
  }

  async function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (error) {
        // 继续尝试兼容旧浏览器的复制方案。
      }
    }
    try {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.top = "-9999px";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      const copied = document.execCommand("copy");
      textarea.remove();
      return copied;
    } catch (error) {
      return false;
    }
  }

  async function shareResult(button) {
    const session = currentSession();
    if (session.status === "playing") return;
    const copied = await copyText(buildShareText(session));
    if (copied) {
      if (button) {
        button.dataset.originalText = button.dataset.originalText || button.textContent;
        button.textContent = "已复制，去分享吧";
        window.setTimeout(() => {
          if (button.isConnected) button.textContent = button.dataset.originalText;
        }, 2200);
      }
      showToast("战绩已复制到剪贴板");
    } else {
      showToast("复制失败，请手动截图分享");
    }
  }

  function buildResultContent(session) {
    const mode = currentMode();
    const best = highestGuess(session);
    const bestScore = best ? best.score : 0;
    const count = session.guesses.length;
    const title =
      mode === "daily"
        ? "漂亮，今天的谜底被你找到了！"
        : "漂亮，这个词被你抓住了！";
    let subtitle;
    if (count <= 2) subtitle = "几乎是凭直觉一击命中。";
    else if (count <= 5) subtitle = "很快找到了答案，概率一路把你带到谜底。";
    else subtitle = "不管猜了多少次，找到答案的那一刻都很痛快。";
    const icon =
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4.5 12.5 5 5L19.5 6.8"></path></svg>';
    const trace = session.guesses
      .map((guess) => {
        const meta = scoreMeta(guess.score);
        return (
          '<span class="trace-chip"><i style="--chip-color:' +
          meta.color +
          '"></i>' +
          escapeHtml(guess.w) +
          " " +
          probability(guess.score) +
          "%</span>"
        );
      })
      .join("");
    const actions =
      mode === "daily"
        ? '<button class="primary-button" type="button" data-action="share-result">分享战绩</button>' +
          '<button class="secondary-button" type="button" data-action="go-practice">去随机出题</button>'
        : '<button class="primary-button" type="button" data-action="new-practice">再玩一局</button>' +
          '<button class="secondary-button" type="button" data-action="share-result">分享战绩</button>';
    return (
      '<div class="result-emblem">' +
      icon +
      "</div>" +
      '<span class="result-badge">' +
      "命中谜底 · " +
      (mode === "daily" ? "每日一题" : "随机出题") +
      "</span>" +
      "<h2 id=\"resultTitle\">" +
      title +
      "</h2>" +
      '<div class="result-word">' +
      escapeHtml(session.target) +
      "</div>" +
      '<p class="result-sub">' +
      subtitle +
      "</p>" +
      '<div class="result-summary">' +
      '<div class="result-summary__item"><span>使用次数</span><strong>' +
      count +
      " 次</strong></div>" +
      '<div class="result-summary__item"><span>最高概率</span><strong>' +
      probability(bestScore) +
      "%</strong></div>" +
      '<div class="result-summary__item"><span>每日连胜</span><strong>' +
      stats.dailyStreak +
      " 天</strong></div>" +
      "</div>" +
      (mode === "daily" ? '<button type="button" id="finishRank" class="daily-finish" data-action="open-board"><span>每日一题最速传说</span><strong>查看排名 →</strong></button>' : "") +
      '<div class="result-trace">' +
      trace +
      "</div>" +
      '<div class="result-actions">' +
      actions +
      "</div>"
    );
  }

  function openResultModal(options) {
    const settings = options || {};
    const session = currentSession();
    if (session.status === "playing") return;
    dom.resultContent.innerHTML = buildResultContent(session);
    if (currentMode() === "daily") {
      const rankLabel = $("#finishRank strong");
      const showRank = (entry) => {
        if (entry && Number.isInteger(entry.rank)) rankLabel.textContent = "第 " + entry.rank + " 名 →";
      };
      if (settings.standing) {
        showRank(settings.standing);
      } else {
        fetch("/api/leaderboard", { redirect: "error", signal: AbortSignal.timeout(8000) })
          .then(response => response.ok ? response.json() : null)
          .then(board => { if (board?.date === session.date) showRank(board.me); })
          .catch(() => {});
      }
    }
    const modal = $(".result-modal", dom.resultModal);
    modal.classList.add("is-win");
    openModal(dom.resultModal);
    if (settings.celebrate) launchConfetti();
  }

  function buildStatsContent() {
    const counts = Object.keys(stats.guessCounts)
      .map(Number)
      .filter((count) => stats.guessCounts[count] > 0)
      .sort((first, second) => first - second);
    const maxCount = Math.max(1, ...counts.map((count) => stats.guessCounts[count]));
    const average = stats.wins && stats.totalGuesses ? stats.totalGuesses / stats.wins : null;
    const rows = counts.map((guessCount) => {
      const value = stats.guessCounts[guessCount];
      const percentage = Math.max(5, (value / maxCount) * 100);
      return (
        '<div class="distribution-row' +
        (stats.best === guessCount ? " is-best" : "") +
        '">' +
        "<span>" +
        guessCount +
        " 次</span>" +
        '<div class="distribution-row__bar"><i style="width:' +
        percentage +
        '%"></i></div>' +
        "<strong>" +
        value +
        "</strong></div>"
      );
    });
    const emptyDistribution =
      '<div class="distribution-empty">还没有命中记录。猜中一题后，这里会显示不同猜测次数分别命中过几次。</div>';
    return (
      '<span class="modal-kicker">你的 DoraWords 战绩</span>' +
      '<h2 id="statsTitle">' +
      (stats.wins ? "每一次命中，都算数。" : "还没有命中记录。") +
      "</h2>" +
      '<p class="modal-lead">' +
      (stats.wins
        ? "不限猜测次数；每日一题和随机出题都会计入记录，每日连胜只由每日一题决定。"
        : "猜中任意一题后，这里会记录你的最佳成绩、平均次数和每日连胜。") +
      "</p>" +
      '<div class="stats-overview">' +
      '<div class="stat-tile"><span>已猜中</span><strong>' +
      stats.wins +
      "</strong></div>" +
      '<div class="stat-tile"><span>最佳成绩</span><strong>' +
      (stats.best === null ? "—" : stats.best + "次") +
      "</strong></div>" +
      '<div class="stat-tile"><span>每日连胜</span><strong>' +
      stats.dailyStreak +
      "</strong></div>" +
      '<div class="stat-tile"><span>平均次数</span><strong>' +
      (average === null ? "—" : (Math.round(average * 10) / 10).toString() + "次") +
      "</strong></div>" +
      "</div>" +
      '<div class="distribution">' +
      '<div class="distribution__head"><strong>命中次数分布</strong><span>不同次数分别猜中过几题</span></div>' +
      '<div class="distribution-rows">' +
      (rows.length ? rows.join("") : emptyDistribution) +
      "</div>" +
      "</div>" +
      '<div class="stats-foot">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v3M12 18v3M3 12h3M18 12h3"></path><circle cx="12" cy="12" r="4"></circle></svg>' +
      "<span>最高每日连胜：<strong>" +
      stats.maxDailyStreak +
      " 天</strong>。连续完成并猜中每天的新题，就能把纪录继续往前推。</span>" +
      "</div>" +
      '<button class="primary-button" type="button" data-close-modal="statsModal">继续猜词</button>'
    );
  }

  function openStatsModal() {
    dom.statsContent.innerHTML = buildStatsContent();
    openModal(dom.statsModal);
  }

  function openHelpModal() {
    openModal(dom.helpModal);
  }

  function openBoard() {
    ensureTodaySession();
    const origin = getOpenModal() ? previousFocus : document.activeElement;
    clearConfetti();
    openModal(dom.leaderboardModal);
    previousFocus = origin && !origin.disabled ? origin : dom.leaderboardButton;
    window.DailyBoard.load();
  }

  /* Modal management */
  function getOpenModal() {
    return [dom.resultModal, dom.statsModal, dom.helpModal, dom.leaderboardModal].find((layer) => !layer.hidden) || null;
  }

  function openModal(layer) {
    closeAllModals(true);
    previousFocus = document.activeElement;
    layer.hidden = false;
    document.body.classList.add("is-modal-open");
    window.requestAnimationFrame(() => {
      const focusTarget = $(".modal-close", layer) || $("button", layer);
      if (focusTarget) focusTarget.focus({ preventScroll: true });
    });
  }

  function closeModal(layer) {
    if (!layer || layer.hidden) return;
    if (layer === dom.leaderboardModal) window.DailyBoard.stop();
    layer.hidden = true;
    if (!getOpenModal()) {
      document.body.classList.remove("is-modal-open");
      clearConfetti();
      if (previousFocus && previousFocus.isConnected && typeof previousFocus.focus === "function") {
        previousFocus.focus({ preventScroll: true });
      }
      previousFocus = null;
    }
  }

  function closeAllModals(silent) {
    window.DailyBoard.stop();
    [dom.resultModal, dom.statsModal, dom.helpModal, dom.leaderboardModal].forEach((layer) => {
      if (layer) layer.hidden = true;
    });
    document.body.classList.remove("is-modal-open");
    clearConfetti();
    if (!silent) {
      if (previousFocus && previousFocus.isConnected && typeof previousFocus.focus === "function") {
        previousFocus.focus({ preventScroll: true });
      }
      previousFocus = null;
    }
  }

  function trapFocus(event) {
    const layer = getOpenModal();
    if (!layer || event.key !== "Tab") return;
    const focusable = $$(
      'button:not(:disabled), a[href], input:not(:disabled), [tabindex]:not([tabindex="-1"])',
      layer
    ).filter((element) => !element.hidden && element.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  /* Feedback */
  function showToast(message) {
    window.clearTimeout(toastTimer);
    dom.toast.textContent = message;
    dom.toast.classList.add("is-visible");
    toastTimer = window.setTimeout(() => dom.toast.classList.remove("is-visible"), 2600);
  }

  function clearConfetti() {
    if (confettiFrame) window.cancelAnimationFrame(confettiFrame);
    confettiFrame = 0;
    const context = dom.confetti.getContext("2d");
    if (context) context.clearRect(0, 0, dom.confetti.width, dom.confetti.height);
  }

  function launchConfetti() {
    clearConfetti();
    if (prefersReducedMotion.matches) return;
    const canvas = dom.confetti;
    const context = canvas.getContext("2d");
    if (!context) return;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    const width = window.innerWidth;
    const height = window.innerHeight;
    canvas.width = Math.floor(width * pixelRatio);
    canvas.height = Math.floor(height * pixelRatio);
    canvas.style.width = width + "px";
    canvas.style.height = height + "px";
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    const colors = ["#ff6542", "#c9f56c", "#14221b", "#f4c84b", "#3468ff", "#ffffff"];
    const originX = width / 2;
    const originY = Math.min(height * 0.34, 320);
    const particles = Array.from({ length: width < 560 ? 90 : 140 }, () => {
      const angle = Math.random() * Math.PI * 2;
      const burst = 4 + Math.random() * 8;
      return {
        x: originX + (Math.random() - 0.5) * 80,
        y: originY + (Math.random() - 0.5) * 50,
        vx: Math.cos(angle) * burst,
        vy: Math.sin(angle) * burst - 3.4,
        gravity: 0.16 + Math.random() * 0.08,
        drag: 0.988,
        size: 5 + Math.random() * 6,
        color: colors[Math.floor(Math.random() * colors.length)],
        rotation: Math.random() * Math.PI,
        spin: (Math.random() - 0.5) * 0.25,
        shape: Math.random() > 0.35 ? "rect" : "circle",
        life: 0,
        maxLife: 92 + Math.random() * 36
      };
    });
    const start = performance.now();

    function frame(now) {
      const elapsed = now - start;
      context.clearRect(0, 0, width, height);
      let alive = false;
      particles.forEach((particle) => {
        particle.life += 1;
        if (particle.life > particle.maxLife) return;
        alive = true;
        particle.vx *= particle.drag;
        particle.vy = particle.vy * particle.drag + particle.gravity;
        particle.x += particle.vx;
        particle.y += particle.vy;
        particle.rotation += particle.spin;
        const fade = clamp((particle.maxLife - particle.life) / 28, 0, 1);
        context.save();
        context.globalAlpha = fade;
        context.translate(particle.x, particle.y);
        context.rotate(particle.rotation);
        context.fillStyle = particle.color;
        if (particle.shape === "circle") {
          context.beginPath();
          context.arc(0, 0, particle.size * 0.46, 0, Math.PI * 2);
          context.fill();
        } else {
          context.fillRect(
            -particle.size / 2,
            -particle.size * 0.32,
            particle.size,
            particle.size * 0.64
          );
        }
        context.restore();
      });
      if (alive && elapsed < 3600) {
        confettiFrame = window.requestAnimationFrame(frame);
      } else {
        context.clearRect(0, 0, width, height);
        confettiFrame = 0;
      }
    }
    confettiFrame = window.requestAnimationFrame(frame);
  }

  /* Event wiring */
  dom.modeTabs.forEach((tab, index) => {
    tab.addEventListener("click", () => switchMode(tab.dataset.mode));
    tab.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      const direction = event.key === "ArrowRight" ? 1 : -1;
      const nextTab = dom.modeTabs[(index + direction + dom.modeTabs.length) % dom.modeTabs.length];
      switchMode(nextTab.dataset.mode);
      nextTab.focus();
    });
  });

  dom.leaderboardButton.addEventListener("click", openBoard);
  dom.helpButton.addEventListener("click", openHelpModal);
  dom.statsButton.addEventListener("click", openStatsModal);

  dom.brandLink.addEventListener("click", (event) => {
    event.preventDefault();
    closeAllModals();
    const openLayer = getOpenModal();
    if (openLayer) closeModal(openLayer);
    window.scrollTo({ top: 0, behavior: prefersReducedMotion.matches ? "auto" : "smooth" });
  });

  dom.guessForm.addEventListener("submit", (event) => {
    event.preventDefault();
    submitGuess(dom.guessInput.value);
  });

  dom.guessInput.addEventListener("input", () => {
    resetInputHint();
    updateInputState();
    renderSuggestions(dom.guessInput.value);
  });

  dom.guessInput.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (dom.suggestions.hidden) renderSuggestions(dom.guessInput.value);
      if (suggestionItems.length) {
        updateActiveSuggestion(activeSuggestionIndex < 0 ? 0 : activeSuggestionIndex + 1);
      }
    } else if (event.key === "ArrowUp") {
      if (!dom.suggestions.hidden && suggestionItems.length) {
        event.preventDefault();
        updateActiveSuggestion(
          activeSuggestionIndex < 0 ? suggestionItems.length - 1 : activeSuggestionIndex - 1
        );
      }
    } else if (event.key === "Enter" && activeSuggestionIndex >= 0) {
      event.preventDefault();
      const selected = suggestionItems[activeSuggestionIndex];
      if (selected) submitGuess(selected.w);
    } else if (event.key === "Escape") {
      closeSuggestions();
    }
  });

  dom.clearInputButton.addEventListener("click", () => {
    dom.guessInput.value = "";
    closeSuggestions();
    resetInputHint();
    updateInputState();
    dom.guessInput.focus();
  });

  dom.suggestions.addEventListener("mousedown", (event) => {
    event.preventDefault();
  });

  dom.suggestions.addEventListener("click", (event) => {
    const option = event.target.closest("[data-suggestion-index]");
    if (!option) return;
    const item = suggestionItems[Number(option.dataset.suggestionIndex)];
    if (item) submitGuess(item.w);
  });

  document.addEventListener("pointerdown", (event) => {
    if (!event.target.closest("#searchBox") && !event.target.closest("#suggestions")) {
      closeSuggestions();
    }
  });

  document.addEventListener("click", (event) => {
    const closeTrigger = event.target.closest("[data-close-modal]");
    if (closeTrigger) {
      const layer = document.getElementById(closeTrigger.dataset.closeModal);
      closeModal(layer);
      return;
    }
    const actionTrigger = event.target.closest("[data-action]");
    if (!actionTrigger) return;
    const action = actionTrigger.dataset.action;
    if (action === "open-board") {
      openBoard();
    } else if (action === "go-daily") {
      closeAllModals();
      switchMode("daily");
      if (!dom.guessInput.disabled) dom.guessInput.focus();
    } else if (action === "new-practice") {
      startNewPractice();
    } else if (action === "go-practice") {
      closeAllModals();
      if (currentMode() === "practice") {
        if (currentSession().status !== "playing") startNewPractice();
      } else {
        switchMode("practice");
      }
    } else if (action === "show-result") {
      openResultModal();
    } else if (action === "share-result") {
      shareResult(actionTrigger);
    }
  });

  document.addEventListener("keydown", (event) => {
    const layer = getOpenModal();
    if (event.key === "Escape" && layer) {
      event.preventDefault();
      closeModal(layer);
      return;
    }
    trapFocus(event);
  });

  function resumeDay() {
    ensureTodaySession();
    if (!dailyComplete()) checkDaily();
  }
  window.addEventListener("daily-standing", event => acceptStanding(event.detail));
  window.addEventListener("storage", event => {
    if (event.key !== STATE_KEY || !event.newValue) return;
    const saved = readJSON(STATE_KEY);
    const daily = cleanSession(saved?.daily, dateKey());
    if (daily?.won && !state.daily.won && state.daily.date === daily.date) {
      state.daily = daily;
      stats = loadStats();
      acceptStanding({ date: daily.date, me: null });
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) resumeDay();
  });

  function scheduleNextDay() {
    const dayMs = 86400000;
    const untilMidnight = dayMs - ((Date.now() + 8 * 3600000) % dayMs);
    window.setTimeout(() => {
      ensureTodaySession();
      scheduleNextDay();
    }, untilMidnight + 50);
  }
  scheduleNextDay();
  window.addEventListener("focus", resumeDay);
  window.addEventListener("resize", () => {
    if (getOpenModal()) closeSuggestions();
  });

  // Restore the saved mode and game in one paint, before any network reply.
  renderAll();
  checkDaily();
  dom.modeSwitch.hidden = false;
  dom.mainContent.hidden = false;

  // 暴露少量只读调试信息，便于自动化测试与问题排查。
  window.WordSense = {
    getState: () => JSON.parse(JSON.stringify(state)),
    getStats: () => JSON.parse(JSON.stringify(stats)),
    getTarget: () => currentTarget().w,
    getRandomPoolSize: () => getRandomTargetPool().length,
    getScoringStatus: () => semanticStatus,
    getDateKey: () => dateKey(),
    evaluate: (guess) => evaluateGuess(normalizeWord(guess), currentTarget())
  };
})();
