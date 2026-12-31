(function () {
  "use strict";

  const content = document.getElementById("roomContent");
  const SUGGESTIONS = Array.isArray(window.DORA_SUGGESTIONS) ? window.DORA_SUGGESTIONS : [];
  const scope = document.documentElement?.dataset.saveId;
  const CODE_KEY = "word-sense-room-code-v1" + (scope ? ":" + scope : "");
  const TRACK_PREFIX = "word-sense-room-track-v1" + (scope ? ":" + scope : "") + ":";
  const POLL_MS = 500;
  const AVATAR_TONES = ["#cbdcff", "#ffc8b5", "#f4c84b", "#c9f56c", "#b9ece7", "#e6d5ff", "#ffd9a8", "#d7e0da"];

  let room = null;
  let activeCode = "";
  let currentRoundKey = "";
  let guesses = [];
  let newWord = "";
  let busy = false;
  let actionBusy = false;
  let open = false;
  let generation = 0;
  let pollTimer = 0;
  let lobbyTimer = 0;
  let polling = false;
  let lobbyError = "";
  let createError = "";
  let guessError = "";
  let actionError = "";
  let joinDraft = "";
  let joinPassword = "";
  let joinNeedsPassword = false;
  let createVisibility = "public";
  let createMode = "solo";
  let createPassword = "";
  let publicRooms = [];
  let publicLoading = false;
  let publicError = "";
  let publicListSignature = "";
  let busyAction = "";
  let inviteDraft = "";
  let suggestionItems = [];
  let activeSuggestionIndex = -1;

  const $ = (selector, root) => (root || document).querySelector(selector);
  const $$ = (selector, root) => Array.from((root || document).querySelectorAll(selector));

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

  function normalizeCode(raw) {
    return String(raw || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
  }

  function normalizeInvite(raw) {
    return String(raw || "").trim().slice(0, 128);
  }

  function validRoomPassword(value) {
    const text = String(value || "");
    const length = Array.from(text).length;
    return length >= 4 && length <= 32 && Boolean(text.trim());
  }

  function probability(value) {
    return Number(value).toFixed(2);
  }

  function scoreMeta(score) {
    if (score >= 90) return { color: "#ff6542", tint: "rgba(255, 101, 66, 0.24)" };
    if (score >= 75) return { color: "#ff7d3f", tint: "rgba(255, 125, 63, 0.22)" };
    if (score >= 55) return { color: "#e39721", tint: "rgba(244, 200, 75, 0.25)" };
    if (score >= 35) return { color: "#c79a1c", tint: "rgba(244, 200, 75, 0.2)" };
    if (score >= 18) return { color: "#2e999f", tint: "rgba(69, 181, 188, 0.2)" };
    return { color: "#7a8d83", tint: "rgba(143, 161, 151, 0.17)" };
  }

  function initialOf(name) {
    return Array.from(String(name || "?"))[0] || "?";
  }

  function bestGuess() {
    return guesses.reduce((best, guess) => !best || guess.score >= best.score ? guess : best, null);
  }

  /* Local room session and private guess track */
  function readCode() {
    try { return localStorage.getItem(CODE_KEY) || ""; } catch { return ""; }
  }

  function saveCode(code) {
    try {
      if (code) localStorage.setItem(CODE_KEY, code);
      else localStorage.removeItem(CODE_KEY);
    } catch {
      // Storage is optional; the room still works for the current tab.
    }
  }

  function loadGuesses(key) {
    try {
      const parsed = JSON.parse(localStorage.getItem(TRACK_PREFIX + key) || "[]");
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(item =>
        typeof item?.w === "string" && item.w.length <= 12 && isValidWord(item.w) &&
        Number.isFinite(item.score) && item.score >= 0 && item.score <= 100
      ).map(item => ({ w: item.w, score: Number(item.score.toFixed(2)), ...(["4","5"].includes(item.revision)?{revision:item.revision}:{}) }));
    } catch {
      return [];
    }
  }

  function saveGuesses() {
    if (!currentRoundKey) return;
    try { localStorage.setItem(TRACK_PREFIX + currentRoundKey, JSON.stringify(guesses)); } catch {
      // Private history is a convenience; never block the race on storage.
    }
  }

  /* Network */
  async function request(path, options) {
    const settings = options || {};
    try {
      const response = await fetch(path, {
        method: settings.body === undefined ? "GET" : "POST",
        headers: settings.body === undefined ? {} : {
          "Content-Type": "application/json",
          "X-DoraWords-Client": "4"
        },
        body: settings.body === undefined ? undefined : JSON.stringify(settings.body),
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(settings.timeout || 10000)
      });
      let data = null;
      try { data = await response.json(); } catch { data = null; }
      return { ok: response.ok, status: response.status, data: data || {} };
    } catch {
      return { ok: false, status: 0, data: { error: "network" } };
    }
  }

  function errorText(code) {
    switch (code) {
      case "room_not_found": return "没有找到这个房间，请核对房间码。";
      case "invalid_code": return "房间码应为 6 位字母或数字。";
      case "invalid_visibility": return "请选择公开房或私密房。";
      case "invalid_password": return "私密房密码需为 4–32 个字符，且不能全是空格。";
      case "password_required": return "这是私密房间，请输入密码，或使用房主分享的邀请链接。";
      case "wrong_password": return "房间密码不正确，请重新输入。";
      case "invalid_invite": return "邀请链接无效或已失效，请输入房间密码，或请房主重新分享。";
      case "room_full": return "房间已经满员，最多 8 人同时参赛。";
      case "room_started": return "比赛已经开始，等下一局再加入吧。";
      case "room_closed": return "这个房间的比赛已经结束。";
      case "room_needs_players": return "至少需要 2 名玩家才能开始比赛。";
      case "room_finished": return "对手已经抢先命中，本局结束。";
      case "room_busy": return "比赛进行中，暂时不能离开房间。";
      case "round_changed": return "房间已经进入下一局。";
      case "not_host": return "只有房主可以开始或开启下一局。";
      case "not_in_room": return "你已不在这个房间中。";
      case "too_fast": return "提交太快，请稍等片刻再试。";
      case "login_required": return "未确认登录账号，请通过公司网关登录后刷新。";
      case "network": return "网络连接中断，请检查网络后重试。";
      default: return "房间暂时不可用，请稍后重试。";
    }
  }

  function assignRoom(next) {
    if (!next || typeof next.code !== "string") return;
    const roundKey = next.code + ":" + next.roundNo;
    if (currentRoundKey !== roundKey) {
      currentRoundKey = roundKey;
      guesses = loadGuesses(roundKey);
      newWord = "";
      suggestionItems = [];
      activeSuggestionIndex = -1;
    }
    if (room?.status !== "racing" || next.status !== "racing") {
      busy = false;
      guessError = "";
    }
    room = next;
    activeCode = next.code;
    saveCode(activeCode);
    render();
    if (next.status==="racing" && window.DoraScoreHistory) {
      const list=guesses;
      window.DoraScoreHistory.refresh(list,{mode:"room",code:next.code,roundNo:next.roundNo},
        TRACK_PREFIX+roundKey,()=>open && currentRoundKey===roundKey && guesses===list && room?.status==="racing",render);
    }
  }

  /* Polling */
  function clearTimers() {
    if (pollTimer) window.clearInterval(pollTimer);
    if (lobbyTimer) window.clearInterval(lobbyTimer);
    pollTimer = 0;
    lobbyTimer = 0;
  }

  function stopTimerOnly() {
    clearTimers();
  }

  function startTimers() {
    stopTimerOnly();
    const token = generation;
    pollTimer = window.setInterval(() => {
      if (!open || token !== generation) return;
      pollRoom(token);
    }, POLL_MS);
  }

  function startLobbyPolling() {
    if (lobbyTimer) window.clearInterval(lobbyTimer);
    const token = generation;
    fetchPublicRooms(token);
    lobbyTimer = window.setInterval(() => {
      if (!open || room || token !== generation) return;
      fetchPublicRooms(token);
    }, 3000);
  }

  async function fetchPublicRooms(token) {
    if (publicLoading) return;
    publicLoading = true;
    const result = await request("/api/rooms", { timeout: 5000 });
    publicLoading = false;
    if (!open || token !== generation || room) return;
    if (result.ok && Array.isArray(result.data?.rooms)) {
      publicRooms = result.data.rooms;
      publicError = "";
    } else {
      publicError = errorText(result.data?.error || "network");
    }
    updatePublicList();
  }

  function publicListStateKey() {
    return JSON.stringify({
      error: publicRooms.length ? "" : publicError,
      rooms: publicRooms
    });
  }

  function updatePublicList() {
    const box = $("#roomPublicList", content);
    if (!box) return;
    const signature = publicListStateKey();
    if (publicListSignature === signature) return;
    publicListSignature = signature;
    box.innerHTML = publicListMarkup();
  }

  async function pollRoom(token) {
    if (polling || !room?.code || !open || token !== generation) return;
    polling = true;
    const code = room.code;
    const result = await request("/api/rooms/" + encodeURIComponent(code), { timeout: 5000 });
    polling = false;
    if (!open || token !== generation || room?.code !== code) return;
    if (result.ok && result.data?.code === code) {
      const next = result.data;
      if (room.version !== next.version || room.status !== next.status || room.roundNo !== next.roundNo) {
        assignRoom(next);
      }
      return;
    }
    if (result.status === 404 || result.data?.error === "not_in_room" || result.data?.error === "room_not_found") {
      leaveLocally(errorText(result.data?.error || "room_not_found"));
    }
  }

  /* Rendering helpers */
  function captureInput() {
    const input = $("#roomGuessInput", content);
    if (!input) return null;
    return {
      value: input.value,
      focused: document.activeElement === input,
      start: input.selectionStart,
      end: input.selectionEnd
    };
  }

  function restoreInput(saved) {
    const input = $("#roomGuessInput", content);
    if (!saved || !input) return;
    input.value = saved.value;
    if (saved.focused && !input.disabled) {
      input.focus({ preventScroll: true });
      if (Number.isInteger(saved.start) && Number.isInteger(saved.end)) {
        try { input.setSelectionRange(saved.start, saved.end); } catch {}
      }
    }
  }

  function render() {
    if (!open) return;
    const saved = captureInput();
    if (!room) {
      renderLobby();
      return;
    }
    if (room.status === "waiting") content.innerHTML = waitingMarkup();
    else if (room.status === "racing") content.innerHTML = racingMarkup();
    else content.innerHTML = resultMarkup();
    restoreInput(saved);
    updateGuessControls();
  }

  function renderLoading(message) {
    content.innerHTML =
      '<div class="room-state" role="status"><span class="room-loader" aria-hidden="true"></span>' +
      "<h2 id=\"roomTitle\">正在进入房间…</h2><p>" + escapeHtml(message || "正在同步房间状态。") + "</p></div>";
  }

  function heroArt() {
    return (
      '<div class="room-hero__art" aria-hidden="true">' +
      '<svg viewBox="0 0 280 176">' +
      '<path class="room-art__orbit" d="M25 138C38 82 93 31 153 40c55 8 90 54 97 99"/>' +
      '<path class="room-art__dash" d="M28 150C91 112 190 93 260 120"/>' +
      '<circle class="room-art__player room-art__player--one" cx="53" cy="114" r="25"/>' +
      '<circle class="room-art__player room-art__player--two" cx="218" cy="90" r="25"/>' +
      '<circle class="room-art__player room-art__player--three" cx="139" cy="45" r="21"/>' +
      '<text x="53" y="121" text-anchor="middle">?</text>' +
      '<text x="218" y="97" text-anchor="middle">?</text>' +
      '<text x="139" y="52" text-anchor="middle">?</text>' +
      '<path class="room-art__spark" d="m143 85-21 33h19l-7 28 28-43h-20l11-18Z"/>' +
      '<circle class="room-art__dot" cx="184" cy="140" r="6"/>' +
      '<circle class="room-art__dot room-art__dot--two" cx="92" cy="64" r="4"/>' +
      '<path class="room-art__star" d="m255 29 4 9 9 4-9 4-4 9-4-9-9-4 9-4Z"/>' +
      "</svg></div>"
    );
  }

  function renderLobby() {
    const isPrivate = createVisibility === "private";
    const isShared = createMode === "shared";
    const createDisabled = actionBusy ? " disabled" : "";
    const createLabel = actionBusy && busyAction === "create" ? "正在创建…" : "创建房间";
    const joinLabel = actionBusy && busyAction === "join" ? "加入中…" : "加入房间";
    content.innerHTML =
      '<header class="room-hero">' +
      '<div class="room-hero__copy">' +
      '<span class="modal-kicker">ROOM RACE · 房间对战</span>' +
      '<h2 id="roomTitle">同一道题，<br><span>看谁先猜中。</span></h2>' +
      "</div>" + heroArt() +
      "</header>" +
      '<div class="room-entry-grid">' +
      '<section class="room-entry-card room-entry-card--create" aria-labelledby="roomCreateTitle">' +
      '<span class="room-entry-card__icon" aria-hidden="true">' +
      '<svg viewBox="0 0 24 24"><path d="M4 20V9m8 11V4m8 16v-7M2 20h20"/></svg></span>' +
      '<h3 id="roomCreateTitle">创建房间</h3>' +
      '<form class="room-create-form" id="roomCreateForm" novalidate>' +
      '<span class="room-field-label">房间类型</span>' +
      '<div class="room-visibility" role="radiogroup" aria-label="选择房间类型">' +
      '<button class="room-visibility__option' + (!isPrivate ? " is-active" : "") +
      '" type="button" role="radio" aria-checked="' + (!isPrivate ? "true" : "false") +
      '" data-room-visibility="public"' + createDisabled + ">" +
      '<span><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/>' +
      '<path d="M3.5 12h17M12 3.5c2.4 2.4 3.6 5.2 3.6 8.5S14.4 18.1 12 20.5M12 3.5C9.6 5.9 8.4 8.7 8.4 12s1.2 6.1 3.6 8.5"/></svg>公开房</span>' +
      "<small>大厅直接进入</small></button>" +
      '<button class="room-visibility__option' + (isPrivate ? " is-active" : "") +
      '" type="button" role="radio" aria-checked="' + (isPrivate ? "true" : "false") +
      '" data-room-visibility="private"' + createDisabled + ">" +
      '<span><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10" width="14" height="10" rx="2.5"/>' +
      '<path d="M8.5 10V7.5a3.5 3.5 0 0 1 7 0V10M12 14v2.5"/></svg>私密房</span>' +
      "<small>密码或邀请链接</small></button></div>" +
      '<span class="room-field-label">房间玩法</span>' +
      '<div class="room-mode-choice" role="radiogroup" aria-label="选择房间玩法">' +
      '<button class="room-mode-option' + (!isShared ? " is-active" : "") +
      '" type="button" role="radio" aria-checked="' + (!isShared ? "true" : "false") +
      '" data-room-mode="solo"' + createDisabled + ">" +
      '<span class="room-mode-option__icon" aria-hidden="true"><svg viewBox="0 0 24 24">' +
      '<circle cx="12" cy="8" r="3"/><path d="M6.5 19a5.5 5.5 0 0 1 11 0M4 19h16"/></svg></span>' +
      '<span><strong>各自猜词</strong><small>只看到自己的词和概率</small></span></button>' +
      '<button class="room-mode-option' + (isShared ? " is-active" : "") +
      '" type="button" role="radio" aria-checked="' + (isShared ? "true" : "false") +
      '" data-room-mode="shared"' + createDisabled + ">" +
      '<span class="room-mode-option__icon" aria-hidden="true"><svg viewBox="0 0 24 24">' +
      '<rect x="3.5" y="4" width="7" height="6" rx="1.5"/><rect x="13.5" y="4" width="7" height="6" rx="1.5"/>' +
      '<rect x="3.5" y="14" width="7" height="6" rx="1.5"/><rect x="13.5" y="14" width="7" height="6" rx="1.5"/></svg></span>' +
      '<span><strong>共享概率表</strong><small>全员互相看到每个人的猜词</small></span></button></div>' +
      (isPrivate
        ? '<div class="room-field"><label for="roomCreatePassword">设置房间密码</label>' +
          '<input id="roomCreatePassword" name="password" type="password" minlength="4" maxlength="32" ' +
          'autocomplete="new-password" placeholder="4–32 个字符" value="' + escapeHtml(createPassword) + '"' + createDisabled + ">" +
          '<p class="room-field-hint">朋友输入这个密码，或直接打开你分享的邀请链接即可加入。</p></div>'
        : "") +
      '<p class="room-form-error" role="alert"' + (createError ? "" : " hidden") + ">" +
      escapeHtml(createError) + "</p>" +
      '<button class="room-button room-button--lime room-button--wide" type="submit"' + createDisabled + ">" +
      createLabel + '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h13M13 6l6 6-6 6"/></svg></button>' +
      "</form>" +
      "</section>" +
      '<section class="room-entry-card" aria-labelledby="roomJoinTitle">' +
      '<span class="room-entry-card__icon room-entry-card__icon--warm" aria-hidden="true">' +
      '<svg viewBox="0 0 24 24"><path d="M10 17l5-5-5-5M15 12H3m10-8h6a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6"/></svg></span>' +
      '<h3 id="roomJoinTitle">加入朋友的房间</h3>' +
      '<form class="room-code-form" id="roomJoinForm" novalidate>' +
      '<label class="sr-only" for="roomCodeInput">输入 6 位房间码</label>' +
      '<input id="roomCodeInput" name="code" type="text" inputmode="text" maxlength="6" autocomplete="off" ' +
      'autocapitalize="characters" spellcheck="false" placeholder="ABC123" aria-describedby="roomCodeHint" ' +
      'value="' + escapeHtml(joinDraft) + '"' + createDisabled + ">" +
      '<button class="room-button room-button--dark" type="submit"' + createDisabled + ">" +
      joinLabel + "</button></form>" +
      (joinNeedsPassword
        ? '<div class="room-field room-field--join"><label for="roomJoinPassword">私密房间密码</label>' +
          '<input id="roomJoinPassword" name="password" type="password" maxlength="32" autocomplete="off" ' +
          'placeholder="输入房主设置的密码" value="' + escapeHtml(joinPassword) + '"' + createDisabled + "></div>"
        : '<button class="room-text-button room-text-button--inline" type="button" data-room-action="show-password"' +
          createDisabled + ">私密房？输入密码</button>") +
      '<p class="room-form-error" id="roomCodeHint" role="alert"' + (lobbyError ? "" : " hidden") + ">" +
      escapeHtml(lobbyError) + "</p>" +
      "</section></div>" +
      '<section class="room-public" aria-labelledby="roomPublicTitle">' +
      '<div class="room-public__head"><div><span class="section-kicker">GAME LOBBY</span>' +
      '<h3 id="roomPublicTitle">游戏大厅</h3>' +
      '<p>公开房和私密房都在这里。公开房直接进入，私密房点“输入密码”后凭密码加入。</p></div>' +
      '<button class="room-refresh" type="button" data-room-action="refresh"' + createDisabled + ">" +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.4 5.7M20 5v6h-6"/></svg>' +
      (publicLoading ? "刷新中…" : "刷新") + "</button></div>" +
      '<div id="roomPublicList" aria-live="polite">' + publicListMarkup() + "</div></section>";
    publicListSignature = publicListStateKey();
  }

  function publicListMarkup() {
    if (publicError && !publicRooms.length) {
      return '<div class="room-public__state room-public__state--error" role="status">' +
        escapeHtml(publicError) + " 可点击刷新重试。</div>";
    }
    if (!publicRooms.length) {
      return '<div class="room-public__state"><span aria-hidden="true">∅</span>' +
        "<div><strong>大厅里还没有等待中的房间</strong><p>开第一间公开房或私密房，等朋友进来。</p></div></div>";
    }
    return '<ul class="room-public-list">' + publicRooms.map((entry, index) => {
      const privateRoom = entry.visibility === "private";
      const full = Number(entry.players) >= Number(entry.maxPlayers);
      return (
        '<li class="room-public-item">' +
        avatarMarkup(entry.hostName, index) +
        '<div class="room-public-item__who"><div class="room-public-item__name"><strong>' +
        escapeHtml(entry.hostName) + "</strong>" +
        '<span class="room-type-tag' + (privateRoom ? " room-type-tag--private" : "") + '">' +
        (privateRoom ? "私密房" : "公开房") + "</span>" +
        '<span class="room-mode-tag' + (entry.mode === "shared" ? " room-mode-tag--shared" : "") + '">' +
        (entry.mode === "shared" ? "共享概率表" : "各自猜词") + "</span>" +
        "<span class=\"room-public-item__count\">" + entry.players + " / " + entry.maxPlayers + " 人</span></div>" +
        '<p><span>房间码 ' + escapeHtml(entry.code) + "</span>" +
        (privateRoom ? "<span>大厅可见 · 密码或邀请链接进入</span>" : "<span>免密码直接进入</span>") + "</p></div>" +
        '<button class="room-button ' + (privateRoom ? "room-button--plain" : "room-button--dark") +
        ' room-public-item__enter" type="button" data-room-enter="' + escapeHtml(entry.code) +
        '" data-room-enter-private="' + (privateRoom ? "true" : "false") + '"' +
        (actionBusy || full ? " disabled" : "") + ">" +
        (full ? "已满员" : privateRoom ? "输入密码" : "直接进入") + "</button></li>"
      );
    }).join("") + "</ul>";
  }

  function playerTags(player) {
    return (
      (player.host ? '<span class="room-tag room-tag--host">房主</span>' : "") +
      (player.you ? '<span class="room-tag room-tag--you">你</span>' : "")
    );
  }

  function avatarMarkup(name, index, extraClass) {
    return '<span class="room-avatar' + (extraClass ? " " + extraClass : "") +
      '" style="--avatar-tone:' + AVATAR_TONES[index % AVATAR_TONES.length] + '" aria-hidden="true">' +
      escapeHtml(initialOf(name)) + "</span>";
  }

  function waitingMarkup() {
    const count = room.players.length;
    const enough = count >= 2;
    const privateRoom = room.visibility === "private";
    const sharedMode = room.mode === "shared";
    const roster = room.players.map((player, index) =>
      '<li class="room-roster__item' + (player.you ? " is-you" : "") + '">' +
      avatarMarkup(player.name, index) +
      '<div class="room-roster__who"><strong>' + escapeHtml(player.name) + "</strong>" +
      '<div class="room-tags">' + playerTags(player) + "</div></div>" +
      '<span class="room-ready"><i aria-hidden="true"></i>已就绪</span></li>'
    ).join("");
    const action = room.host
      ? '<button class="room-button room-button--dark room-button--wide" type="button" data-room-action="start"' +
        (!enough || actionBusy ? " disabled" : "") + ">" +
        (actionBusy ? "正在发令…" : enough ? "开始比赛" : "还差一位玩家") +
        '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5v14l12-7Z"/></svg></button>'
      : '<div class="room-spinner" aria-hidden="true"></div>' +
        '<h3>等房主发令</h3>' +
        '<p>你已经就位。房主开始比赛后，这一页会自动进入同一道题，不用刷新。</p>' +
        '<span class="room-wait-pill"><i aria-hidden="true"></i>等待开始</span>';
    return (
      '<header class="room-hero room-hero--waiting">' +
      '<div class="room-hero__copy">' +
      '<span class="modal-kicker">ROOM LOBBY · 第 ' + room.roundNo + " 局</span>" +
      '<h2 id="roomTitle">房间已开，<br><span>等朋友来。</span></h2>' +
      "<p>" + (privateRoom
        ? "这是私密房：在大厅输入密码加入，或直接打开你的免密邀请链接。"
        : "这是公开房：所有人能在游戏大厅直接进入，也可以凭房间码或邀请链接加入。") +
      (sharedMode
        ? "本局是共享模式：房间里每个人都能实时看到所有人的猜词和概率。"
        : "本局是各自模式：每个人只看到自己的猜词和概率。") + "</p>" +
      "</div>" +
      '<div class="room-ticket">' +
      '<div class="room-ticket__type"><span>' + (privateRoom ? "私密房" : "公开房") + "</span>" +
      '<span class="room-mode-tag' + (sharedMode ? " room-mode-tag--shared" : "") + '">' +
      (sharedMode ? "共享概率表" : "各自猜词") + "</span>" +
      (privateRoom ? "<small>密码或邀请链接</small>" : "") + "</div>" +
      '<span>房间码</span><strong id="roomCode">' + escapeHtml(room.code) + "</strong>" +
      '<div class="room-ticket__actions">' +
      '<button type="button" data-room-copy="code">复制房间码</button>' +
      '<button type="button" data-room-copy="link">' + (privateRoom ? "复制免密邀请链接" : "复制邀请链接") + "</button>" +
      "</div>" +
      (privateRoom
        ? '<p class="room-ticket__note">邀请链接自带免密凭证，通过房间码加入仍需密码。</p>'
        : "") +
      "</div></header>" +
      '<div class="room-waiting-grid">' +
      '<section class="room-panel" aria-labelledby="roomRosterTitle">' +
      '<div class="room-panel__head"><div><span class="section-kicker">PLAYERS</span>' +
      '<h3 id="roomRosterTitle">参赛玩家</h3></div>' +
      '<span class="room-count-badge">' + count + " / " + room.maxPlayers + "</span></div>" +
      '<ul class="room-roster">' + roster + "</ul></section>" +
      '<section class="room-panel room-panel--launch">' + action +
      '<p class="room-form-error" role="alert"' + (actionError ? "" : " hidden") + ">" +
      escapeHtml(actionError) + "</p>" +
      '<button class="room-text-button" type="button" data-room-action="leave"' + (actionBusy ? " disabled" : "") + ">" +
      "离开房间</button></section></div>"
    );
  }

  function historyMarkup() {
    if (!guesses.length) {
      return '<div class="room-history-empty"><span aria-hidden="true">∅</span><p>还没有猜测记录。输入第一个词，看看它离谜底有多近。</p></div>';
    }
    const sorted = guesses
      .map((guess, index) => ({ ...guess, originalIndex: index }))
      .sort((first, second) => second.score - first.score || second.originalIndex - first.originalIndex);
    return '<ol class="room-history-list">' + sorted.map((guess, index) => {
      const meta = scoreMeta(guess.score);
      const isBest = index === 0;
      const isNew = newWord && guess.w === newWord;
      return (
        '<li class="room-guess-row' + (isBest ? " is-best" : "") + (isNew ? " is-new" : "") +
        '" style="--score:' + guess.score + '%;--row-color:' + meta.color + ";--tint:" + meta.tint + '">' +
        '<span class="room-guess-row__fill" aria-hidden="true"></span>' +
        '<span class="room-guess-row__rank">' + pad(index + 1) + "</span>" +
        '<strong class="room-guess-row__word">' + escapeHtml(guess.w) + "</strong>" +
        (isBest ? '<span class="room-guess-row__top">最高</span>' : "") +
        '<span class="room-guess-row__score"><strong>' + probability(guess.score) + "</strong><small>%</small></span></li>"
      );
    }).join("") + "</ol>";
  }

  function versusMarkup(players) {
    return (
      '<aside class="room-versus" aria-labelledby="roomVersusTitle">' +
      '<div class="room-versus__head"><div><span>LIVE</span><h3 id="roomVersusTitle">房间战况</h3></div>' +
      '<span class="room-count-badge room-count-badge--dark">' + room.players.length + " 人</span></div>" +
      '<ul class="room-players">' + players + "</ul>" +
      '<p class="room-versus__note"><span aria-hidden="true">✦</span>所有人随时都能猜，不用轮流。各自模式只显示对手的猜词次数，最先命中的人直接获胜。</p>' +
      "</aside>"
    );
  }

  function sharedBoardMarkup() {
    const entries = Array.isArray(room.shared) ? room.shared : [];
    const tables = entries.map((entry, index) => {
      const history = [...(entry.history || [])].sort((first, second) => second.score - first.score);
      const rows = history.map((guess, guessIndex) =>
        '<li class="room-shared-row" style="--room-score:' + guess.score + "%;--room-score-color:" +
        scoreMeta(guess.score).color + '"><span class="room-shared-row__fill" aria-hidden="true"></span>' +
        '<span class="room-shared-row__rank">' + pad(guessIndex + 1) + "</span>" +
        '<strong class="room-shared-row__word">' + escapeHtml(guess.word) + "</strong>" +
        '<span class="room-shared-row__score">' + probability(guess.score) + "<small>%</small></span></li>"
      ).join("");
      return (
        '<section class="room-shared-player' + (entry.you ? " is-you" : "") + '" aria-label="' +
        escapeHtml(entry.name) + '的概率表">' +
        '<header class="room-shared-player__head">' +
        avatarMarkup(entry.name, index, "room-avatar--small") +
        '<div class="room-shared-player__who"><strong>' + escapeHtml(entry.name) + "</strong>" +
        '<div class="room-tags">' + playerTags(entry) + "</div></div>" +
        '<span class="room-shared-player__count"><strong>' + (entry.guesses || 0) + "</strong> 次</span></header>" +
        (rows
          ? '<ol class="room-shared-list">' + rows + "</ol>"
          : '<p class="room-shared-player__empty">还没有猜词，概率表还是空的。</p>') +
        "</section>"
      );
    }).join("");
    return (
      '<aside class="room-shared-board" aria-labelledby="roomSharedTitle">' +
      '<div class="room-versus__head"><div><span>LIVE · SHARED</span><h3 id="roomSharedTitle">全员共享概率表</h3></div>' +
      '<span class="room-count-badge room-count-badge--dark">' + entries.length + " 人</span></div>" +
      '<div class="room-shared-players">' + tables + "</div></aside>"
    );
  }

  function racingMarkup() {
    const best = bestGuess();
    const sharedMode = room.mode === "shared";
    const players = room.players.map((player, index) =>
      '<li class="room-player' + (player.you ? " is-you" : "") + '">' +
      avatarMarkup(player.name, index, "room-avatar--small") +
      '<div class="room-player__who"><strong>' + escapeHtml(player.name) + "</strong>" +
      '<div class="room-tags">' + playerTags(player) + "</div></div>" +
      '<span class="room-player__guesses"><strong>' + player.guesses + "</strong><small>次</small></span></li>"
    ).join("");
    const side = sharedMode ? sharedBoardMarkup() : versusMarkup(players);
    return (
      '<h2 id="roomTitle" class="sr-only">房间 ' + escapeHtml(room.code) + " 第 " + room.roundNo + " 局竞速</h2>" +
      '<header class="room-race-bar">' +
      '<div class="room-race-bar__id"><span class="room-live-dot" aria-hidden="true"></span>' +
      '<div><span>房间 ' + escapeHtml(room.code) + " · " + (sharedMode ? "共享概率表" : "各自猜词") + " · 第 " + room.roundNo + " 局</span>" +
      '<strong>同一道题，先猜中者胜</strong></div></div>' +
      "</header>" +
      '<div class="room-race-grid' + (sharedMode ? " room-race-grid--shared" : "") + '">' +
      '<section class="room-play-panel" aria-label="抢答区">' +
      '<div class="room-play-head"><div><span class="section-kicker">YOUR SIGNAL</span>' +
      "<h3>自由抢答</h3>" +
      "</div>" +
      '<div class="room-best-prob"><span>当前最高概率</span>' +
      "<strong>" + (best ? probability(best.score) + "<small>%</small>" : "—") + "</strong>" +
      "<p>" + (best ? "「" + escapeHtml(best.w) + "」" : "还没有猜测") + "</p></div></div>" +
      '<form class="room-guess-form" id="roomGuessForm" novalidate autocomplete="off">' +
      '<label class="sr-only" for="roomGuessInput">输入你猜到的一个词</label>' +
      '<div class="room-search-wrap">' +
      '<span class="room-search-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="10.8" cy="10.8" r="6.6"/><path d="m16 16 4.2 4.2"/></svg></span>' +
      '<input id="roomGuessInput" name="word" type="text" inputmode="text" maxlength="12" enterkeyhint="send" ' +
      'placeholder="输入你猜到的词…" autocomplete="off" autocapitalize="off" spellcheck="false" ' +
      'role="combobox" aria-autocomplete="list" aria-controls="roomSuggestions" aria-expanded="false">' +
      '<button class="room-submit" id="roomSubmitButton" type="submit" disabled><span>测概率</span>' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h13M13 6l6 6-6 6"/></svg></button>' +
      "</div>" +
      '<div class="room-suggestions" id="roomSuggestions" role="listbox" aria-label="词语建议" hidden></div>' +
      '<p class="room-guess-hint" id="roomGuessHint">按 Enter 提交，猜中即获胜。</p>' +
      '<p class="room-form-error" id="roomGuessError" role="alert"' + (guessError ? "" : " hidden") + ">" +
      escapeHtml(guessError) + "</p></form>" +
      '<div class="room-history"><div class="room-history__head"><h3>你的概率排行</h3>' +
      '<span>已猜 ' + Math.max(room.me?.guesses || 0, guesses.length) + " 次</span></div>" +
      '<div id="roomHistory">' + historyMarkup() + "</div></div></section>" +
      side + "</div>"
    );
  }

  function finalEntries() {
    const winner = room.winner;
    const entries = [];
    if (winner) {
      entries.push({ name: winner.name, guesses: winner.guesses, winner: true, you: winner.you, host: room.players.some(p => p.name === winner.name && p.host) });
    }
    room.players.forEach((player, index) => {
      if (winner && player.name === winner.name) return;
      entries.push({ name: player.name, guesses: player.guesses, winner: false, you: player.you, host: player.host, index: index + 1 });
    });
    return entries;
  }

  function sharedResultMarkup() {
    if (room.mode !== "shared" || !Array.isArray(room.shared)) return "";
    const tables = room.shared.map((entry, index) => {
      const history = [...(entry.history || [])].sort((first, second) => second.score - first.score);
      return (
        '<section class="room-shared-result__player" aria-label="' + escapeHtml(entry.name) + '的概率表">' +
        "<h5>" + avatarMarkup(entry.name, index, "room-avatar--small") +
        "<strong>" + escapeHtml(entry.name) + "</strong>" + playerTags(entry) +
        "<span>" + (entry.guesses || 0) + " 次</span></h5>" +
        (history.length
          ? '<div class="room-shared-result__chips">' + history.map(guess =>
              '<span class="room-trace-chip" style="--chip-color:' + scoreMeta(guess.score).color + '">' +
              '<i aria-hidden="true"></i>' + escapeHtml(guess.word) + " " + probability(guess.score) + "%</span>"
            ).join("") + "</div>"
          : '<p class="room-shared-result__empty">没有猜词记录。</p>') +
        "</section>"
      );
    }).join("");
    return (
      '<details class="room-shared-result" open><summary>全员共享概率表</summary>' +
      '<div class="room-shared-result__list">' + tables + "</div></details>"
    );
  }

  function resultMarkup() {
    const winner = room.winner;
    const iWon = Boolean(winner?.you);
    const entries = finalEntries().map((entry, index) =>
      '<li class="room-final-player' + (entry.winner ? " is-winner" : "") + (entry.you ? " is-you" : "") + '">' +
      (entry.winner ? '<span class="room-final-player__rank" aria-label="第 1 名">★</span>'
        : '<span class="room-final-player__rank">' + (index + 1) + "</span>") +
      avatarMarkup(entry.name, index) +
      '<div class="room-final-player__who"><strong>' + escapeHtml(entry.name) + "</strong>" +
      '<div class="room-tags">' + playerTags(entry) + "</div></div>" +
      '<span class="room-final-player__result">' + (entry.winner ? "命中 · " + entry.guesses + " 次" : "未命中 · " + entry.guesses + " 次") +
      "</span></li>"
    ).join("");
    const trace = guesses.length
      ? '<div class="room-result-trace"><h4>你的本局轨迹</h4><div class="room-result-trace__list">' +
        guesses.map(guess =>
          '<span class="room-trace-chip" style="--chip-color:' + scoreMeta(guess.score).color + '">' +
          '<i aria-hidden="true"></i>' + escapeHtml(guess.w) + " " + probability(guess.score) + "%</span>"
        ).join("") + "</div></div>"
      : "";
    const actions = room.host
      ? '<button class="room-button room-button--dark" type="button" data-room-action="rematch"' +
        (actionBusy ? " disabled" : "") + ">" + (actionBusy ? "正在准备…" : "再来一局") +
        '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.4 5.7M20 5v6h-6"/></svg></button>' +
        '<button class="room-button room-button--plain" type="button" data-room-action="leave"' + (actionBusy ? " disabled" : "") + ">离开房间</button>"
      : '<span class="room-wait-pill"><i aria-hidden="true"></i>等待房主开启下一局</span>' +
        '<button class="room-button room-button--plain" type="button" data-room-action="leave"' + (actionBusy ? " disabled" : "") + ">离开房间</button>";
    return (
      '<h2 id="roomTitle" class="sr-only">房间 ' + escapeHtml(room.code) + " 第 " + room.roundNo + " 局结算</h2>" +
      '<header class="room-race-bar room-race-bar--finished">' +
      '<div class="room-race-bar__id"><span class="room-live-dot" aria-hidden="true"></span>' +
      '<div><span>房间 ' + escapeHtml(room.code) + " · 第 " + room.roundNo + " 局</span>" +
      "<strong>本局已结算</strong></div></div></header>" +
      '<div class="room-result-grid">' +
      '<section class="room-winner-card' + (iWon ? " is-you" : " is-other") + '" aria-labelledby="roomWinnerTitle">' +
      '<span class="room-winner-card__rays" aria-hidden="true"></span>' +
      '<span class="room-winner-card__kicker">' + (iWon ? "WINNER · 本局冠军" : "RACE OVER · 本局结算") + "</span>" +
      '<div class="room-winner-avatar" aria-hidden="true">' + (iWon ? "★" : escapeHtml(initialOf(winner?.name))) + "</div>" +
      '<h2 id="roomWinnerTitle">' + (iWon ? "你赢了！" : escapeHtml(winner?.name || "对手") + " 先猜中了") + "</h2>" +
      '<p class="room-winner-sub">' + (iWon ? "比所有人更快找到同一个答案。" : "这一局差了一点速度，下一局再抢回来。") + "</p>" +
      '<div class="room-win-stats">' +
      '<div><span>使用猜测</span><strong>' + (winner?.guesses ?? 0) + " 次</strong></div>" +
      '<div><span>同场对手</span><strong>' + Math.max(0, room.players.length - 1) + " 人</strong></div></div>" +
      '<div class="room-answer"><span>本局谜底</span><strong>' + escapeHtml(room.answer || "—") + "</strong></div>" +
      (actionError ? '<p class="room-form-error" role="alert">' + escapeHtml(actionError) + "</p>" : "") +
      '<div class="room-result-actions">' + actions + "</div></section>" +
      '<aside class="room-final-board" aria-labelledby="roomFinalTitle">' +
      '<div class="room-panel__head"><div><span class="section-kicker">RESULT</span>' +
      '<h3 id="roomFinalTitle">本局战况</h3></div><span class="room-count-badge">' + room.roundNo + " / 局</span></div>" +
      '<ol class="room-final-list">' + entries + "</ol>" +
      '<div id="roomResultTrace">' + trace + "</div>" +
      '<div id="roomSharedResult">' + sharedResultMarkup() + "</div></aside></div>"
    );
  }

  /* Suggestions and input controls */
  function updateGuessControls() {
    const input = $("#roomGuessInput", content);
    if (!input || !room || room.status !== "racing") return;
    const disabled = busy;
    input.disabled = disabled;
    const submit = $("#roomSubmitButton", content);
    if (submit) submit.disabled = disabled || !normalizeWord(input.value);
    input.placeholder = busy ? "正在计算概率…" : "输入你猜到的词…";
    const hint = $("#roomGuessHint", content);
    if (hint) hint.textContent = busy ? "正在计算概率…" : "按 Enter 提交，猜中即获胜。";
    const error = $("#roomGuessError", content);
    if (error) {
      error.hidden = !guessError;
      error.textContent = guessError;
    }
  }

  function closeSuggestions() {
    suggestionItems = [];
    activeSuggestionIndex = -1;
    const box = $("#roomSuggestions", content);
    const input = $("#roomGuessInput", content);
    if (box) {
      box.hidden = true;
      box.innerHTML = "";
    }
    if (input) {
      input.setAttribute("aria-expanded", "false");
      input.removeAttribute("aria-activedescendant");
    }
  }

  function renderSuggestions(raw) {
    const box = $("#roomSuggestions", content);
    const input = $("#roomGuessInput", content);
    if (!box || !input || !room || room.status !== "racing" || busy) {
      closeSuggestions();
      return;
    }
    const cleaned = normalizeWord(raw);
    if (!cleaned) {
      closeSuggestions();
      return;
    }
    const guessed = new Set(guesses.map(guess => guess.w.toLowerCase()));
    const lowered = cleaned.toLowerCase();
    suggestionItems = SUGGESTIONS
      .filter(word => !guessed.has(word.toLowerCase()) && word.toLowerCase().includes(lowered))
      .sort((first, second) => {
        const firstStarts = first.toLowerCase().startsWith(lowered) ? 0 : 1;
        const secondStarts = second.toLowerCase().startsWith(lowered) ? 0 : 1;
        if (firstStarts !== secondStarts) return firstStarts - secondStarts;
        return first.length - second.length;
      })
      .slice(0, 8);
    activeSuggestionIndex = -1;
    if (!suggestionItems.length) {
      box.innerHTML = '<div class="suggestion-empty">按 Enter 直接提交。</div>';
    } else {
      box.innerHTML = suggestionItems.map((word, index) =>
        '<button class="suggestion" id="room-suggestion-' + index + '" type="button" role="option" aria-selected="false" ' +
        'data-room-suggestion="' + index + '"><span class="suggestion__word">' +
        '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 4.2 4.2"/></svg>' +
        escapeHtml(word) + "</span></button>"
      ).join("");
    }
    box.hidden = false;
    input.setAttribute("aria-expanded", "true");
  }

  function updateActiveSuggestion(nextIndex) {
    const options = $$("[data-room-suggestion]", content);
    if (!options.length) return;
    activeSuggestionIndex = (nextIndex + options.length) % options.length;
    options.forEach((option, index) => {
      const active = index === activeSuggestionIndex;
      option.classList.toggle("is-active", active);
      option.setAttribute("aria-selected", active ? "true" : "false");
      if (active) {
        const input = $("#roomGuessInput", content);
        if (input) input.setAttribute("aria-activedescendant", option.id);
        option.scrollIntoView({ block: "nearest" });
      }
    });
  }

  /* Room actions */
  function focusLobbyField(selector) {
    window.setTimeout(() => {
      if (!open || room) return;
      const field = $(selector, content);
      if (!field || field.disabled) return;
      field.focus({ preventScroll: true });
      field.scrollIntoView({ block: "nearest" });
    }, 40);
  }

  function clearInviteQuery() {
    try {
      const url = new URL(window.location.href);
      if (!url.searchParams.has("room") && !url.searchParams.has("invite")) return;
      url.searchParams.delete("room");
      url.searchParams.delete("invite");
      window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    } catch {
      // The invite token is only needed for the initial join.
    }
  }

  async function openRoom(initialCode, initialInvite) {
    open = true;
    const token = ++generation;
    stopTimerOnly();
    polling = false;
    lobbyError = "";
    createError = "";
    actionError = "";
    actionBusy = false;
    busyAction = "";
    busy = false;
    publicRooms = [];
    publicError = "";
    publicLoading = false;
    const invited = normalizeCode(initialCode);
    const invite = normalizeInvite(initialInvite);
    inviteDraft = invite;
    if (invited) {
      resetLocalRoom();
      renderLoading("正在加入朋友的房间…");
      await joinRoom(invited, false, token, invite ? { invite } : {});
      return;
    }
    const saved = activeCode || readCode();
    if (saved) {
      renderLoading("正在回到你的房间…");
      const resumed = await joinRoom(saved, true, token);
      if (resumed) return;
    }
    resetLocalRoom();
    joinDraft = "";
    lobbyError = "";
    renderLobby();
    startLobbyPolling();
  }

  function resetLocalRoom() {
    room = null;
    guesses = [];
    currentRoundKey = "";
    newWord = "";
    guessError = "";
    actionError = "";
    lobbyError = "";
    createError = "";
    joinPassword = "";
    joinNeedsPassword = false;
    createPassword = "";
    busyAction = "";
    busy = false;
  }

  function stop() {
    open = false;
    generation++;
    stopTimerOnly();
    polling = false;
    closeSuggestions();
  }

  function leaveLocally(message) {
    stopTimerOnly();
    resetLocalRoom();
    activeCode = "";
    saveCode("");
    lobbyError = message || "";
    renderLobby();
    startLobbyPolling();
  }

  async function joinRoom(rawCode, silent, token, credentials) {
    const code = normalizeCode(rawCode);
    if (!/^[A-Z0-9]{6}$/.test(code)) {
      activeCode = "";
      saveCode("");
      lobbyError = code ? "房间码应为 6 位字母或数字。" : "";
      renderLobby();
      startLobbyPolling();
      return false;
    }
    const body = {};
    const auth = credentials || {};
    if (auth.invite) body.invite = auth.invite;
    else if (auth.password) body.password = auth.password;
    const result = await request("/api/rooms/" + code + "/join", { body });
    if (!open || token !== generation) return false;
    if (!result.ok || !result.data?.code) {
      if (silent) {
        activeCode = "";
        saveCode("");
        lobbyError = "";
        return false;
      }
      const failure = result.data?.error || "network";
      joinDraft = code;
      lobbyError = errorText(failure);
      if (["password_required", "wrong_password", "invalid_invite"].includes(failure)) {
        joinNeedsPassword = true;
      }
      if (failure === "invalid_invite") inviteDraft = "";
      renderLobby();
      startLobbyPolling();
      focusLobbyField(joinNeedsPassword ? "#roomJoinPassword" : "#roomCodeInput");
      return false;
    }
    lobbyError = "";
    createError = "";
    joinDraft = "";
    joinPassword = "";
    joinNeedsPassword = false;
    inviteDraft = "";
    createPassword = "";
    assignRoom(result.data);
    startTimers();
    clearInviteQuery();
    return true;
  }

  async function attemptJoin(rawCode, credentials) {
    if (actionBusy || !open) return;
    const code = normalizeCode(rawCode);
    joinDraft = code;
    if (!/^[A-Z0-9]{6}$/.test(code)) {
      lobbyError = "请输入完整的 6 位房间码。";
      renderLobby();
      startLobbyPolling();
      focusLobbyField("#roomCodeInput");
      return;
    }
    actionBusy = true;
    busyAction = "join";
    lobbyError = "";
    const token = generation;
    renderLobby();
    const joined = await joinRoom(code, false, token, credentials || {});
    if (!open || token !== generation) return;
    actionBusy = false;
    busyAction = "";
    if (joined) startTimers();
    else {
      renderLobby();
      startLobbyPolling();
      focusLobbyField(joinNeedsPassword ? "#roomJoinPassword" : "#roomCodeInput");
    }
  }

  async function createRoom() {
    if (actionBusy || !open) return;
    if (createVisibility === "private" && !validRoomPassword(createPassword)) {
      createError = errorText("invalid_password");
      renderLobby();
      focusLobbyField("#roomCreatePassword");
      return;
    }
    actionBusy = true;
    busyAction = "create";
    createError = "";
    const token = generation;
    renderLobby();
    const body = createVisibility === "private"
      ? { visibility: "private", mode: createMode, password: createPassword }
      : { visibility: "public", mode: createMode };
    const result = await request("/api/rooms", { body });
    if (!open || token !== generation) return;
    actionBusy = false;
    busyAction = "";
    if (!result.ok || !result.data?.code) {
      createError = errorText(result.data?.error || "network");
      renderLobby();
      startLobbyPolling();
      if (createVisibility === "private") focusLobbyField("#roomCreatePassword");
      return;
    }
    lobbyError = "";
    joinPassword = "";
    joinNeedsPassword = false;
    inviteDraft = "";
    createPassword = "";
    publicRooms = [];
    assignRoom(result.data);
    startTimers();
    clearInviteQuery();
    focusGuessLater();
  }

  function setActionButtonsDisabled(disabled) {
    $$("[data-room-action]", content).forEach(button => { button.disabled = disabled; });
  }

  async function startRoom() {
    if (actionBusy || !room || !room.host) return;
    actionBusy = true;
    busyAction = "start";
    actionError = "";
    const token = generation;
    render();
    const result = await request("/api/rooms/" + room.code + "/start", { body: {} });
    if (!open || token !== generation) return;
    actionBusy = false;
    busyAction = "";
    if (!result.ok || !result.data?.code) {
      if (result.data?.room) assignRoom(result.data.room);
      else render();
      actionError = errorText(result.data?.error || "network");
      render();
      return;
    }
    assignRoom(result.data);
    startTimers();
    focusGuessLater();
  }

  async function rematchRoom() {
    if (actionBusy || !room || !room.host) return;
    actionBusy = true;
    busyAction = "rematch";
    actionError = "";
    const token = generation;
    render();
    const result = await request("/api/rooms/" + room.code + "/rematch", { body: {} });
    if (!open || token !== generation) return;
    actionBusy = false;
    busyAction = "";
    if (!result.ok || !result.data?.code) {
      if (result.data?.room) assignRoom(result.data.room);
      else render();
      actionError = errorText(result.data?.error || "network");
      render();
      return;
    }
    assignRoom(result.data);
    startTimers();
  }

  async function leaveRoom() {
    if (actionBusy || !room) return;
    actionBusy = true;
    busyAction = "leave";
    actionError = "";
    const token = generation;
    setActionButtonsDisabled(true);
    const result = await request("/api/rooms/" + room.code + "/leave", { body: {} });
    if (!open || token !== generation) return;
    actionBusy = false;
    busyAction = "";
    if (result.ok) {
      stopTimerOnly();
      resetLocalRoom();
      activeCode = "";
      saveCode("");
      lobbyError = "";
      renderLobby();
      startLobbyPolling();
      return;
    }
    if (result.data?.room) {
      assignRoom(result.data.room);
      actionError = errorText(result.data?.error || "network");
      render();
    } else {
      render();
    }
  }

  function focusGuessLater() {
    window.setTimeout(() => {
      if (!open || room?.status !== "racing") return;
      const input = $("#roomGuessInput", content);
      if (input && !input.disabled && window.matchMedia("(min-width: 761px)").matches) {
        input.focus({ preventScroll: true });
      }
    }, 80);
  }

  async function submitGuess(rawWord) {
    if (!room || room.status !== "racing" || busy) return;
    const word = normalizeWord(rawWord);
    const input = $("#roomGuessInput", content);
    if (!word) {
      guessError = "先输入一个词，再开始探测。";
      updateGuessControls();
      if (input) input.focus();
      return;
    }
    if (!isValidWord(word)) {
      guessError = "请输入有效的词语（仅支持中文、字母或数字）。";
      updateGuessControls();
      if (input) input.focus();
      return;
    }
    if (guesses.some(guess => guess.w.toLowerCase() === word.toLowerCase())) {
      guessError = "这个词已经猜过了，换一个词试试。";
      updateGuessControls();
      if (input) input.focus();
      return;
    }
    const code = room.code;
    const roundNo = room.roundNo;
    busy = true;
    guessError = "";
    closeSuggestions();
    updateGuessControls();
    const result = await request("/api/rooms/" + code + "/guess", {
      body: { word, roundNo },
      timeout: 12000
    });
    if (!open || !room || room.code !== code) return;
    if (!result.ok) {
      busy = false;
      if (result.data?.room) {
        assignRoom(result.data.room);
        guessError = result.data.error === "room_finished" ? "" : errorText(result.data.error);
        updateGuessControls();
      } else {
        guessError = errorText(result.data?.error || "network");
        updateGuessControls();
      }
      return;
    }
    const data = result.data;
    if (!Number.isFinite(data.score) || data.score < 0 || data.score > 100) {
      busy = false;
      guessError = "评分结果异常，请稍后重试。";
      updateGuessControls();
      return;
    }
    busy = false;
    if (!data.duplicate) {
      guesses.push({ w: word, score: Number(data.score.toFixed(2)), revision:window.DoraScoreHistory?.revision });
      saveGuesses();
      newWord = word;
    }
    guessError = "";
    if (input) input.value = "";
    assignRoom(data.room);
    focusGuessLater();
    if (data.room?.status === "finished" && data.exact) {
      const panel = $(".room-winner-card", content);
      if (panel) panel.classList.add("is-celebrating");
    }
  }

  async function copyRoom(kind, button) {
    if (!room) return;
    let text = room.code;
    if (kind === "link") {
      const url = new URL(window.location.href);
      url.search = "";
      url.hash = "";
      url.searchParams.set("room", room.code);
      if (room.visibility === "private" && room.inviteToken) {
        url.searchParams.set("invite", room.inviteToken);
      }
      text = url.toString();
    }
    let copied = false;
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        copied = true;
      } catch {
        // Fall through to the selection copy used by older browsers.
      }
    }
    if (!copied) {
      try {
        const area = document.createElement("textarea");
        area.value = text;
        area.setAttribute("readonly", "");
        area.style.position = "fixed";
        area.style.top = "-9999px";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        copied = document.execCommand("copy");
        area.remove();
      } catch {
        copied = false;
      }
    }
    if (button.isConnected) {
      const original = button.dataset.label || button.textContent;
      button.dataset.label = original;
      button.textContent = copied ? "已复制 ✓" : "复制失败，请手动选择";
      button.classList.toggle("is-copied", copied);
      window.setTimeout(() => {
        if (button.isConnected) {
          button.textContent = button.dataset.label;
          button.classList.remove("is-copied");
        }
      }, 1800);
    }
  }

  /* Events */
  content.addEventListener("click", event => {
    const suggestion = event.target.closest("[data-room-suggestion]");
    if (suggestion) {
      const word = suggestionItems[Number(suggestion.dataset.roomSuggestion)];
      if (word) {
        const input = $("#roomGuessInput", content);
        if (input) input.value = word;
        closeSuggestions();
        submitGuess(word);
      }
      return;
    }
    const copy = event.target.closest("[data-room-copy]");
    if (copy) {
      copyRoom(copy.dataset.roomCopy, copy);
      return;
    }
    const visibilityButton = event.target.closest("[data-room-visibility]");
    if (visibilityButton) {
      if (actionBusy) return;
      createVisibility = visibilityButton.dataset.roomVisibility === "private" ? "private" : "public";
      createError = "";
      renderLobby();
      if (createVisibility === "private") focusLobbyField("#roomCreatePassword");
      return;
    }
    const modeButton = event.target.closest("[data-room-mode]");
    if (modeButton) {
      if (actionBusy) return;
      createMode = modeButton.dataset.roomMode === "shared" ? "shared" : "solo";
      createError = "";
      renderLobby();
      return;
    }
    const enterButton = event.target.closest("[data-room-enter]");
    if (enterButton) {
      if (enterButton.disabled) return;
      const code = normalizeCode(enterButton.dataset.roomEnter);
      if (enterButton.dataset.roomEnterPrivate === "true") {
        joinDraft = code;
        joinPassword = "";
        joinNeedsPassword = true;
        lobbyError = "";
        renderLobby();
        startLobbyPolling();
        focusLobbyField("#roomJoinPassword");
        return;
      }
      attemptJoin(code, {});
      return;
    }
    const trigger = event.target.closest("[data-room-action]");
    if (!trigger || trigger.disabled) return;
    const action = trigger.dataset.roomAction;
    if (action === "start") startRoom();
    else if (action === "rematch") rematchRoom();
    else if (action === "leave") leaveRoom();
    else if (action === "refresh") fetchPublicRooms(generation);
    else if (action === "show-password") {
      joinNeedsPassword = true;
      lobbyError = "";
      renderLobby();
      startLobbyPolling();
      focusLobbyField("#roomJoinPassword");
    }
  });

  content.addEventListener("submit", event => {
    const form = event.target;
    if (form.id === "roomCreateForm") {
      event.preventDefault();
      createRoom();
    } else if (form.id === "roomJoinForm") {
      event.preventDefault();
      const input = $("#roomCodeInput", content);
      const code = normalizeCode(input?.value || joinDraft);
      joinDraft = code;
      attemptJoin(code, joinNeedsPassword && joinPassword ? { password: joinPassword } : {});
    } else if (form.id === "roomGuessForm") {
      event.preventDefault();
      submitGuess($("#roomGuessInput", content)?.value || "");
    }
  });

  content.addEventListener("input", event => {
    const target = event.target;
    if (target.id === "roomCodeInput") {
      const clean = normalizeCode(target.value);
      if (target.value !== clean) target.value = clean;
      joinDraft = clean;
      if (lobbyError) {
        lobbyError = "";
        const hint = $("#roomCodeHint", content);
        if (hint) hint.hidden = true;
      }
      return;
    }
    if (target.id === "roomCreatePassword") {
      createPassword = target.value;
      if (createError) {
        createError = "";
        const error = $(".room-create-form .room-form-error", content);
        if (error) error.hidden = true;
      }
      return;
    }
    if (target.id === "roomJoinPassword") {
      joinPassword = target.value;
      if (lobbyError) {
        lobbyError = "";
        const hint = $("#roomCodeHint", content);
        if (hint) hint.hidden = true;
      }
      return;
    }
    if (target.id === "roomGuessInput") {
      guessError = "";
      updateGuessControls();
      renderSuggestions(target.value);
    }
  });

  content.addEventListener("keydown", event => {
    const target = event.target;
    if (target.id !== "roomGuessInput") return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if ($("#roomSuggestions", content)?.hidden) renderSuggestions(target.value);
      if (suggestionItems.length) updateActiveSuggestion(activeSuggestionIndex < 0 ? 0 : activeSuggestionIndex + 1);
    } else if (event.key === "ArrowUp") {
      if (!$("#roomSuggestions", content)?.hidden && suggestionItems.length) {
        event.preventDefault();
        updateActiveSuggestion(activeSuggestionIndex < 0 ? suggestionItems.length - 1 : activeSuggestionIndex - 1);
      }
    } else if (event.key === "Enter" && activeSuggestionIndex >= 0) {
      event.preventDefault();
      const selected = suggestionItems[activeSuggestionIndex];
      if (selected) {
        target.value = selected;
        closeSuggestions();
        submitGuess(selected);
      }
    } else if (event.key === "Escape" && !$("#roomSuggestions", content)?.hidden) {
      event.preventDefault();
      event.stopPropagation();
      closeSuggestions();
    }
  });

  content.addEventListener("pointerdown", event => {
    if (!event.target.closest(".room-search-wrap") && !event.target.closest(".room-suggestions")) closeSuggestions();
  });

  document.addEventListener("visibilitychange", () => {
    if (!open || document.hidden) return;
    if (room?.code) pollRoom(generation);
    else if (lobbyTimer) fetchPublicRooms(generation);
  });

  activeCode = readCode();
  window.RoomRace = Object.freeze({ open: openRoom, stop });
})();
