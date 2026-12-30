"use strict";
const $ = id => document.getElementById(id);
const fmt = new Intl.NumberFormat("zh-CN", {maximumFractionDigits: 1});
const clock = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", hourCycle: "h23", hour: "2-digit", minute: "2-digit", second: "2-digit"
});
const calendar = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "long", day: "numeric", weekday: "short"
});
const ranges = [
  {label: "1–3 次", min: 1, max: 3}, {label: "4–6 次", min: 4, max: 6},
  {label: "7–10 次", min: 7, max: 10}, {label: "11–20 次", min: 11, max: 20},
  {label: "21 次以上", min: 21, max: Infinity}
];
const limit = 8;
let data, group = null, order = 0, page = 0, period = 7, selectedDay = null;
let practice = false, practiceOrder = -1;
let automatic = true, timer, pending, midnightTimer;

function text(id, value) { $(id).textContent = value; }
function number(value, unit = "") { return value == null ? "—" : fmt.format(value) + unit; }
function element(tag, content, className) {
  const el = document.createElement(tag);
  if (content != null) el.textContent = content;
  if (className) el.className = className;
  return el;
}
function metric(id, value, unit, note) {
  $(id).replaceChildren(number(value), element("small", value == null ? "" : unit));
  text(id + "Note", note);
}

function avatar(name) {
  let seed = 0;
  for (const c of name) seed = (Math.imul(seed, 31) + c.codePointAt(0)) >>> 0;
  const colors = ["#d7efaa", "#c2e3eb", "#f7d2bd", "#e3d9ff", "#ffe5a6", "#c3e7d8"];
  const svg = document.createElementNS("http://www.w3.org/2000/svg","svg");
  svg.setAttribute("aria-hidden","true");
  svg.setAttribute("viewBox","0 0 32 32");
  const body = colors[seed % colors.length];
  const eye = (seed % 5) + 1;
  const mouth = seed % 2 ? "M12 20q4 4 8 0" : "M13 21h6";
  // Only fixed shapes, palette entries and bounded numeric values are inserted here.
  svg.innerHTML = '<rect rx="11" width="32" height="32" fill="' + body + '"/>' +
    '<g fill="#21392c"><circle cx="' + (12-eye) + '" cy="14" r="1.7"/><circle cx="' + (20+eye) + '" cy="14" r="1.7"/></g>' +
    '<path d="' + mouth + '" stroke="#21392c" stroke-width="1.7" fill="none" stroke-linecap="round"/>';
  return svg;
}

function inRange(value, range) { return value >= range.min && value <= range.max; }

function renderTable() {
  if (!data) return;
  const query = $("filter").value.trim().toLowerCase();
  const status = $("status").value;
  const participants = practice ? data.practiceParticipants : data.participants;
  const rows = participants.filter(r =>
    (practice || status === "all" || (status === "done") === (r.rank != null)) &&
    (r.name.toLowerCase().includes(query) || r.staffname?.toLowerCase().includes(query)) &&
    (practice || !group || inRange(r.guesses,group)));
  const direction = practice ? practiceOrder : order;
  if (direction) rows.sort((a,b) => (a.guesses-b.guesses)*direction);
  $("sort").parentElement.setAttribute("aria-sort",direction===0 ? "none" : direction===1 ? "ascending" : "descending");
  text("sortArrow",direction===0 ? "↕" : direction===1 ? "↑" : "↓");
  text("count", number(rows.length));
  $("removeRange").parentElement.hidden = practice || !group;
  if (group) text("removeRange", group.label + "  ×");
  const pages = Math.max(1, Math.ceil(rows.length/limit));
  page = Math.min(page, pages-1);
  const body = $("rows");
  body.replaceChildren(...rows.slice(page*limit,(page+1)*limit).map(row => {
    const tr = element("tr");
    const player = element("div", null, "person");
    const identity = element("div", null, "identity");
    identity.append(
      element("strong", row.staffname ?? "未获取", row.staffname ? "account" : "unknown"),
      element("span", row.name, "nickname")
    );
    player.append(avatar(row.name), identity);
    tr.insertCell().append(player);
    if (practice) {
      tr.insertCell().textContent = number(row.guesses);
      tr.insertCell().textContent = number(row.wins);
      return tr;
    }
    tr.insertCell().append(element("span", row.rank ? "已通关" : "未通关", "badge" + (row.rank ? " done" : "")));
    tr.insertCell().textContent = number(row.guesses);
    tr.insertCell().textContent = row.finishedAt ? clock.format(new Date(row.finishedAt)) : "—";
    tr.insertCell().append(element("span", row.rank ? "#" + row.rank : "—",row.rank ? "rank" : "muted"));
    return tr;
  }));
  $("empty").hidden = rows.length > 0;
  text("empty", participants.length ? "没有符合条件的玩家" :
    practice ? "今天还没有可显示的随机题明细" : "今天还没有人开始挑战");
  $("pages").hidden = pages < 2;
  text("pageInfo","第 " + (page + 1) + " / " + pages + " 页");
  $("prev").disabled = page === 0;
  $("next").disabled = page === pages-1;
}

function switchDetails(showPractice) {
  practice = showPractice;
  page = 0;
  $("dailyMode").setAttribute("aria-pressed",String(!practice));
  $("practiceMode").setAttribute("aria-pressed",String(practice));
  $("participants").setAttribute("aria-label",practice ? "今日随机题玩家" : "今日每日题玩家");
  $("participants").classList.toggle("randomTable",practice);
  for (const id of ["stateHead","rankHead","status"]) $(id).hidden = practice;
  $("practiceNote").hidden = !practice;
  text("sortName",practice ? "评分" : "猜测");
  text("outcomeHead",practice ? "命中次数" : "通关时间");
  renderTable();
}

const buckets = ranges.map(range => {
  const btn = element("button",null,"bucket");
  btn.type = "button";
  const track = element("i");
  const fill = element("em");
  track.append(fill);
  const total = element("b");
  btn.append(element("span",range.label),track,total);
  btn.addEventListener("click", () => {
    group = group === range ? null : range;
    renderDistribution();
    switchDetails(false);
    if (group && window.matchMedia("(max-width:860px)").matches) $("count").scrollIntoView({block:"center"});
  });
  $("bars").append(btn);
  return {range,btn,fill,total};
});

function renderDistribution() {
  const values = data.participants.map(row => row.guesses).sort((a,b)=>a-b);
  const n = values.length;
  const counts = ranges.map(range => values.filter(v => inRange(v,range)).length);
  const peak = Math.max(...counts,1);
  buckets.forEach(({btn,fill,total,range},i) => {
    const count = counts[i];
    total.textContent = number(count);
    fill.style.width = 100 * count / peak + "%";
    btn.classList.toggle("peak",count === peak);
    btn.setAttribute("aria-pressed",String(group === range));
    btn.setAttribute("aria-label",range.label + "，" + count + " 人，筛选参与明细");
    btn.disabled = !count && group !== range;
    btn.title = count ? "占今日参与人数 " + number(100*count/n,"%") : "暂无玩家";
  });
  text("avg", number(n ? data.days.at(-1).guesses/n : null," 次"));
  text("median", number(n ? (values[Math.floor((n-1)/2)]+values[Math.floor(n/2)])/2 : null," 次"));
  text("max", number(values.at(-1)," 次"));
}

function markDay(d) {
  selectedDay = d.date;
  for (const item of $("chart").children) item.setAttribute("aria-pressed", String(item.dataset.day === d.date));
  $("dayInfo").replaceChildren(
    element("strong", d.date),
    element("span","参与 " + number(d.players, " 人")),
    element("span","通关 " + number(d.finished, " 人")),
    element("span","猜测 " + number(d.guesses, " 次"))
  );
}

function renderTrend() {
  const days = data.days.slice(-period);
  const max = Math.max(1,...days.map(d => Math.max(d.players||0,d.finished||0)));
  const known = days.filter(d=>d.players != null).length;
  text("chartNote", known===period ? "今天截至当前" : "仅 " + known + " 天有完整统计");
  const bars = days.map((day,i) => {
    const button = element("button", null, "bar");
    button.type = "button";
    button.dataset.day = day.date;
    button.setAttribute("aria-label",day.date + "，参与 " + number(day.players) + "，通关 " + number(day.finished));
    if (day.players || day.finished) {
      for (const value of [day.players,day.finished]) {
        const bar = element("i");
        bar.style.height = (value ? Math.max(2,value/max*95) : 0) + "%";
        button.append(bar);
      }
    } else button.append(element("b", day.players == null ? "—" : "0"));
    if (period===7 || i%6===0 || i===period-1) {
      const label = day.date.split("-").slice(1).map(Number).join("/");
      button.append(element("small",i===period-1 ? "今天" : label));
    }
    for (const ev of ["focus","click","mouseenter"]) button.addEventListener(ev,()=>markDay(day));
    return button;
  });
  const focused = $("chart").contains(document.activeElement) && document.activeElement.dataset.day;
  $("chart").replaceChildren(...bars);
  markDay(days.find(d=>d.date===selectedDay) || days.at(-1));
  if (focused) bars.find(b=>b.dataset.day===focused)?.focus({preventScroll:true});
}

function render(snapshot) {
  if (snapshot.date !== data?.date) {
    group = null; selectedDay = null; page = 0;
    $("filter").value = "";
  }
  const unchanged = data && data.date === snapshot.date &&
    JSON.stringify(data.days) === JSON.stringify(snapshot.days) &&
    JSON.stringify(data.participants) === JSON.stringify(snapshot.participants) &&
    JSON.stringify(data.practiceParticipants) === JSON.stringify(snapshot.practiceParticipants) &&
    data.profileCount === snapshot.profileCount;
  data = snapshot;
  $("content").hidden = false;
  $("error").hidden = true;
  document.body.classList.remove("stale");
  const now = new Date(data.generatedAt);
  // Expire the private rows even if automatic refresh is paused or the network drops.
  clearTimeout(midnightTimer);
  const untilMidnight = 86400000 - ((now.getTime() + 28800000) % 86400000);
  midnightTimer = setTimeout(() => {
    clearParticipants();
    text("date","已到新的一天，请刷新查看今日数据");
    if (automatic && !document.hidden) load();
  }, untilMidnight);
  text("date", calendar.format(now) + " · 北京时间");
  text("last", clock.format(now));
  if (unchanged) return;
  const today = data.days.at(-1);
  const {players,guesses,finished} = today;
  const wins = data.participants.filter(p => p.finishedAt);
  metric("players",players,"人",data.accountsOnly ? "今日已猜词的有效账号，按账号去重" : "提交过猜测的玩家");
  metric("guesses",guesses,"次",players ? "人均猜测 " + number(guesses/players," 次") : "等待首个猜测");
  metric("finished",finished,"人",number(players-finished," 人尚未通关"));
  metric("rate",players ? 100*finished/players : null,"%",wins.length ? "最少 " + number(wins[0].guesses," 次猜中") : "暂无通关记录");
  text("practiceGuesses",number(today.practiceGuesses));
  text("practiceWins",number(today.practiceWins));
  const started = new Date(data.practiceSince);
  const sinceDay = new Date(started.getTime()+28800000).toISOString().slice(0,10);
  text("practiceStart", data.accountsOnly ? "仅统计有效账号的评分请求" : sinceDay===data.date ? "今日 " + clock.format(started) + " 起统计" : "自 " + sinceDay + " 起统计");
  text("profiles",number(data.profileCount));
  renderTable();
  renderDistribution();
  renderTrend();
}

function clearParticipants() {
  clearTimeout(midnightTimer);
  $("content").hidden = true;
  $("rows").replaceChildren();
  $("filter").value = "";
  data = null;
}

function reschedule() {
  clearTimeout(timer);
  if (automatic && !document.hidden) timer = setTimeout(load,15000);
}
async function load() {
  if (pending) return;
  const controller = new AbortController();
  pending = controller;
  const timeout = setTimeout(()=>controller.abort(),10000);
  $("reload").setAttribute("aria-busy","true");
  try {
    const response = await fetch("/api/admin/overview",{
      cache:"no-store", credentials:"same-origin", redirect:"error",signal:controller.signal
    });
    if (response.status === 403 || response.status === 404) {
      clearParticipants();
      automatic = false;
      syncAuto();
      throw new Error("denied");
    }
    if (!response.ok) throw new Error("failed");
    const result = await response.json();
    if (pending===controller) render(result);
  } catch (err) {
    if (pending!==controller) return;
    document.body.classList.add("stale");
    if (!data) text("date","暂时无法读取数据");
    text("error",err.message==="denied" ? "当前账号无权访问，请使用看板所有者的账号重新登录。" :
      data ? "刷新失败，当前显示上次成功获取的数据。" : "数据读取失败，请检查登录状态或网络后重试。");
    $("error").hidden = false;
  } finally {
    clearTimeout(timeout);
    if (pending===controller) {
      pending = null;
      $("reload").setAttribute("aria-busy","false");
      reschedule();
    }
  }
}

function syncAuto() {
  $("auto").setAttribute("aria-pressed",String(automatic));
  $("auto").querySelector("span").textContent = automatic ? "自动刷新" : "已暂停";
  $("auto").title = automatic ? "每 15 秒刷新，点击暂停" : "恢复自动刷新";
}
$("reload").addEventListener("click",load);
$("dailyMode").addEventListener("click",()=>switchDetails(false));
$("practiceMode").addEventListener("click",()=>switchDetails(true));
$("auto").addEventListener("click",()=>{
  automatic=!automatic; syncAuto(); reschedule(); if(automatic) load();
});
for (const key of ["filter","status"]) $(key).addEventListener(key==="filter"?"input":"change",()=>{page=0;renderTable();});
$("removeRange").addEventListener("click",()=>{group=null;page=0;renderDistribution();renderTable();});
$("prev").addEventListener("click",()=>{page--;renderTable();});
$("next").addEventListener("click",()=>{page++;renderTable();});
$("sort").addEventListener("click",()=>{
  if (practice) practiceOrder = -practiceOrder;
  else order=order===0 ? -1 : order===-1 ? 1 : 0;
  page=0; renderTable();
});
const periods = [...document.querySelectorAll("[data-days]")];
periods.forEach(button => button.addEventListener("click",()=>{
  period = Number(button.dataset.days);
  periods.forEach(other=>other.setAttribute("aria-pressed",String(other===button)));
  selectedDay=null;
  renderTrend();
}));
document.addEventListener("visibilitychange",()=>{
  clearTimeout(timer);
  if (!document.hidden && automatic) load();
});
window.addEventListener("pagehide", () => {
  clearParticipants();
  if (pending) pending.abort();
  pending=null;
  clearTimeout(timer);
});
window.addEventListener("pageshow", e=>{ if(e.persisted) load(); });
syncAuto();
load();
