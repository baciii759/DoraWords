(function () {
  "use strict";

  const byId = (id) => document.getElementById("board" + id);
  const dialog = document.querySelector("#leaderboardModal .board-modal");
  const list = byId("List");
  const refresh = byId("Refresh");
  const editor = byId("Rename");
  const input = byId("Input");
  const edit = byId("Edit");
  const clock = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });
  const live = byId("Live");
  const play = byId("Play");
  const modal = document.getElementById("leaderboardModal");
  let active = false;
  let version = "";
  let retry = 1000;
  let timer;
  let pending;
  let saving = false;

  function formatFinish(iso) {
    return clock.format(new Date(iso));
  }

  function rowFor(entry) {
    const row = document.createElement("tr");
    const rank = document.createElement("span");
    rank.textContent = entry.rank;
    if (entry.rank <= 3) rank.className = "board-medal board-medal--" + entry.rank;
    row.insertCell().append(rank);
    const name = row.insertCell();
    name.textContent = entry.name;
    if (entry.mine) {
      row.className = "board-mine";
      const tag = document.createElement("small");
      tag.textContent = "我";
      name.append(tag);
    }
    row.insertCell().textContent = entry.guesses + " 次";
    row.insertCell().textContent = formatFinish(entry.finishedAt);
    return row;
  }

  function showMessage(message, empty = false) {
    list.hidden = true;
    byId("Message").hidden = false;
    byId("Podium").toggleAttribute("hidden", !empty);
    byId("Status").textContent = message;
  }

  function render(board) {
    const scroll = list.scrollTop;
    const rows = board.entries.map(rowFor);
    byId("Meta").textContent = board.date + " · " + board.total + " 人通关";
    byId("Name").textContent = board.player.name;
    byId("Rank").textContent = board.me ? "第 " + board.me.rank + " 名" : "暂未上榜";
    play.textContent = board.me ? "今日已通关" : "挑战每日一题";
    play.disabled = Boolean(board.me);
    byId("Profile").hidden = false;
    byId("Rows").replaceChildren(...rows);
    if (!rows.length) {
      showMessage("首位通关者会是你吗？", true);
    } else {
      byId("Message").hidden = true;
      list.hidden = false;
      list.scrollTop = scroll;
    }
    window.dispatchEvent(new CustomEvent("daily-standing", {
      detail: { date: board.date, me: board.me }
    }));
  }

  function setEditing(active) {
    editor.hidden = !active;
    byId("Id").hidden = active;
    refresh.disabled = active;
    if (active) {
      input.value = byId("Name").textContent;
      input.removeAttribute("aria-invalid");
      byId("Hint").textContent = "可使用 2–12 个汉字、字母或数字";
      input.focus();
      input.select();
    }
  }

  function setLive(text, connected = false) {
    live.classList.toggle("is-live", connected);
    if (live.textContent !== text) live.textContent = text;
  }

  function visible() {
    return active && !modal.hidden && !document.hidden;
  }

  function setBusy(busy) {
    edit.disabled = busy;
    refresh.disabled = busy || !editor.hidden;
    input.readOnly = saving;
    byId("Save").disabled = saving;
    byId("Cancel").disabled = saving;
  }

  function cancelRequest() {
    clearTimeout(timer);
    pending?.abort();
    pending = null;
  }

  function stop() {
    active = false;
    cancelRequest();
    saving = false;
  }

  // Only one request owns the next poll. A refresh or rename supersedes an open long poll.
  async function request(mode = "refresh", name) {
    if (!visible() || saving) return;
    cancelRequest();
    const controller = new AbortController();
    pending = controller;
    const watch = mode === "watch" && Boolean(version);
    const timeout = setTimeout(() => controller.abort(), watch ? 30000 : 10000);
    saving = mode === "rename";
    if (mode === "refresh") {
      setBusy(true);
      refresh.querySelector("span").textContent = "加载中";
    }
    if (saving) {
      setBusy(true);
      byId("Hint").textContent = "正在保存…";
    }

    let delay = 0;
    let next = "watch";
    try {
      const query = watch ? "?since=" + encodeURIComponent(version) : "";
      const url = saving ? "/api/profile" : "/api/leaderboard" + query;
      const response = await fetch(url, {
        ...(saving && {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name })
        }),
        redirect: "error",
        signal: controller.signal
      });
      if (!response.ok) throw new Error(String(response.status));
      const board = watch && response.status === 204 ? null : await response.json();
      if (pending !== controller) return;
      if (board) {
        version = typeof board.version === "string" ? board.version : "";
        render(board);
        if (saving) {
          setEditing(false);
          if (Array.isArray(board.newlyUnlocked)) window.Achievements?.notify(board.newlyUnlocked);
        }
        refresh.querySelector("span").textContent = "刷新";
      }
      if (version) {
        setLive("实时更新", true);
      } else {
        // An old server can briefly return unversioned data during a rolling deployment.
        setLive("定时更新");
        delay = 10000;
      }
      retry = 1000;
      return board;
    } catch (error) {
      if (pending !== controller) return;
      if (error.message === "401" || error.message === "403") {
        setEditing(false);
        byId("Profile").hidden = true;
        showMessage("请通过公司网关登录后刷新");
        setLive("需要登录");
        active = false;
        return;
      }
      if (saving) {
        byId("Hint").textContent = error.message === "409" ? "昵称已被使用，请换一个" : "保存失败，请重试";
        input.setAttribute("aria-invalid", "true");
        if (error.message === "409") return;
      }
      if (!version) showMessage("榜单加载失败，请重试");
      refresh.querySelector("span").textContent = "重试";
      setLive(navigator.onLine ? "正在重连…" : "网络已断开");
      next = "retry";
      delay = retry;
      retry = Math.min(retry * 2, 15000);
    } finally {
      clearTimeout(timeout);
      if (pending === controller) {
        pending = null;
        saving = false;
        setBusy(false);
        if (mode === "rename" && visible()) (editor.hidden ? edit : input).focus();
        if (visible() && navigator.onLine) timer = setTimeout(() => request(next), delay);
      }
    }
  }

  function load() {
    if (!active) {
      active = true;
      version = "";
      retry = 1000;
      dialog.scrollTop = list.scrollTop = 0;
      byId("Meta").textContent = "";
      byId("Profile").hidden = true;
      play.disabled = true;
      play.textContent = "挑战每日一题";
      setEditing(false);
      setLive("连接中…");
      showMessage("正在加载榜单…");
    }
    return request();
  }

  function handleConnection() {
    if (!active || saving) return;
    if (!visible() || !navigator.onLine) {
      cancelRequest();
      setBusy(false);
      refresh.querySelector("span").textContent = "刷新";
      setLive(navigator.onLine ? "已暂停" : "网络已断开");
      if (!version && !navigator.onLine) showMessage("请联网后重试");
    } else {
      setLive("连接中…");
      request("retry");
    }
  }

  document.addEventListener("visibilitychange", handleConnection);
  window.addEventListener("offline", handleConnection);
  window.addEventListener("online", handleConnection);
  refresh.addEventListener("click", () => request());
  edit.addEventListener("click", () => setEditing(true));
  byId("Cancel").addEventListener("click", () => {
    setEditing(false);
    edit.focus();
  });
  editor.addEventListener("submit", (event) => {
    event.preventDefault();
    if (saving) return;
    const name = input.value.trim();
    if (!/^[\u3400-\u9fffA-Za-z0-9]{2,12}$/.test(name)) {
      input.setAttribute("aria-invalid", "true");
      byId("Hint").textContent = "请输入 2–12 个汉字、字母或数字";
      input.focus();
      return;
    }
    input.removeAttribute("aria-invalid");
    request("rename", name);
  });

  window.DailyBoard = { load, stop, formatFinish };
})();
