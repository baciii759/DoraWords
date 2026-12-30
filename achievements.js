(function () {
  "use strict";

  const content = document.getElementById("achievementContent");
  const badge = document.getElementById("achievementBadge");
  const button = document.getElementById("achievementsButton");
  const notices = document.getElementById("achievementNotices");
  const rarityLabels = {
    common: "普通",
    advanced: "进阶",
    rare: "稀有",
    legendary: "传说",
    hidden: "隐藏"
  };
  let currentData = null;
  let loading = false;

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function icon(name) {
    return window.AchievementIcons.render(name);
  }

  function formatDate(value) {
    if (!value) return "";
    const time = new Date(value);
    if (Number.isNaN(time.getTime())) return "";
    const local = new Date(time.getTime() + 8 * 3600000).toISOString().slice(0, 10);
    return local.replaceAll("-", ".");
  }

  function setBadge(count) {
    const value = Math.max(0, Number(count) || 0);
    badge.hidden = value === 0;
    badge.textContent = value > 99 ? "99+" : String(value);
    button.setAttribute("aria-label", value > 0 ? "查看成就，" + value + " 项新解锁" : "查看成就");
  }

  function setUnavailable(message) {
    content.innerHTML =
      '<div class="achievement-state" role="status">' +
      '<span class="achievement-state__mark">' + icon("word-ocean") + "</span>" +
      "<h2 id=\"achievementTitle\">成就暂时走丢了。</h2>" +
      "<p>" + escapeHtml(message) + "</p>" +
      '<button class="secondary-button achievement-retry" type="button" data-action="retry-achievements">重新加载</button>' +
      "</div>";
  }

  function renderItem(item) {
    const rarity = rarityLabels[item.rarity] || item.rarity;
    const concealed = item.rarity === "hidden";
    const percentage = !concealed && item.goal > 1
      ? Math.min(100, (item.progress / item.goal) * 100) : 0;
    let status;
    if (item.unlocked) {
      status =
        '<span class="achievement-card__done">已解锁' +
        (item.unlockedAt ? " · " + escapeHtml(formatDate(item.unlockedAt)) : "") +
        "</span>";
    } else if (!concealed && item.goal > 1) {
      status =
        '<span class="achievement-card__progress-label">' + item.progress + " / " + item.goal +
        '</span><span class="achievement-card__bar"><i style="width:' + percentage + '%"></i></span>';
    } else {
      status = '<span class="achievement-card__waiting">尚未解锁</span>';
    }
    const statusRow = status ? '<div class="achievement-card__status">' + status + "</div>" : "";
    return (
      '<article class="achievement-card rarity--' + escapeHtml(item.rarity) +
      (item.unlocked ? " is-unlocked" : " is-locked") + '" data-achievement="' + escapeHtml(item.id) + '">' +
      '<div class="achievement-card__badge">' + icon(item.icon) +
      (item.unlocked ? "" : '<span class="achievement-card__lock" aria-hidden="true"></span>') +
      "</div>" +
      '<div class="achievement-card__body">' +
      '<div class="achievement-card__top"><h3>' + escapeHtml(item.title) + "</h3>" +
      '<span class="achievement-rarity">' + escapeHtml(rarity) + " · +" +
      (concealed ? "??" : item.points) + "</span></div>" +
      '<p class="achievement-card__description">' + escapeHtml(item.description) + "</p>" +
      statusRow +
      "</div></article>"
    );
  }

  function render() {
    if (!currentData) return;
    const data = currentData;
    const summary = data.summary;
    const percent = summary.total ? (summary.unlocked / summary.total) * 100 : 0;
    content.innerHTML =
      '<header class="achievements-hero">' +
      "<div>" +
      '<span class="modal-kicker" id="achievementTitle">ACHIEVEMENTS · 成就殿堂</span>' +
      "</div>" +
      '<div class="achievements-points" aria-label="已获得 ' + summary.earnedPoints + ' 点，共 ' +
      summary.totalPoints + ' 点">' +
      '<span>成就点</span><strong>' + summary.earnedPoints + "</strong><small>/ " +
      summary.totalPoints + "</small></div>" +
      "</header>" +
      '<section class="achievements-progress" aria-label="总进度">' +
      '<div><strong>' + summary.unlocked + " / " + summary.total + "</strong><span>已解锁徽章</span></div>" +
      '<div class="achievements-progress__track"><i style="width:' + percent + '%"></i></div>' +
      '<p>只记录次数、分数区间、日期与玩法结果，不保存你的原始猜词。</p>' +
      "</section>" +
      '<div class="achievement-section-head"><div><span>徽章图鉴</span><h3>' +
      data.items.length + " 枚徽章</h3></div>" +
      '<p>所有徽章都在这里，其中几枚仍是秘密。</p></div>' +
      '<div class="achievement-grid">' + data.items.map(renderItem).join("") + "</div>" +
      '<footer class="achievements-foot">' +
      '<button class="primary-button" type="button" data-close-modal="achievementsModal">继续猜词</button></footer>';
  }

  async function markRead() {
    const response = await fetch("/api/achievements/read", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-DoraWords-Client": "4" },
      body: "{}",
      redirect: "error",
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) return;
    const data = await response.json();
    currentData = data;
    setBadge(data.summary.unseen);
  }

  async function request() {
    const response = await fetch("/api/achievements", {
      redirect: "error",
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        throw new Error("请通过公司网关登录后刷新页面");
      }
      throw new Error("请检查网络后重试");
    }
    return response.json();
  }

  async function load() {
    if (loading) return;
    loading = true;
    notices.replaceChildren();
    if (!currentData) {
      content.innerHTML =
        '<div class="achievement-state" role="status"><span class="achievement-loader"></span>' +
        "<p>正在翻阅你的成就册…</p></div>";
    }
    try {
      const data = await request();
      currentData = data;
      setBadge(data.summary.unseen);
      render();
      if (data.summary.unseen > 0) {
        try {
          await markRead();
        } catch {
          // The badge will clear on a later successful refresh.
        }
      }
    } catch (error) {
      setUnavailable(error.message || "请稍后重试");
    } finally {
      loading = false;
    }
  }

  async function refreshBadge() {
    try {
      const data = await request();
      setBadge(data.summary.unseen);
    } catch {
      // Navigation remains usable while the achievements endpoint is unavailable.
    }
  }

  function notify(items) {
    if (!Array.isArray(items) || !items.length) return;
    items.slice(0, 3).forEach((item, index) => {
      const card = document.createElement("div");
      card.className = "achievement-notice rarity--" + item.rarity;
      card.innerHTML =
        '<span class="achievement-notice__icon">' + icon(item.icon) + "</span>" +
        '<span><small>成就解锁 · +' + item.points + '</small><strong>' +
        escapeHtml(item.title) + "</strong></span>";
      card.style.setProperty("--notice-delay", index * 90 + "ms");
      notices.append(card);
      window.setTimeout(() => card.classList.add("is-leaving"), 4300 + index * 250);
      window.setTimeout(() => card.remove(), 4850 + index * 250);
    });
    window.setTimeout(refreshBadge, 120);
  }

  content.addEventListener("click", event => {
    const retry = event.target.closest('[data-action="retry-achievements"]');
    if (retry) {
      currentData = null;
      load();
    }
  });

  window.Achievements = { load, notify, refreshBadge };
})();
