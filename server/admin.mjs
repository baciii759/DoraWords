import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";

const cookieName = "__Host-dw_admin";
const overview = "/api/admin/overview";
const index = { file: "index.html", type: "text/html" };
const assets = new Map([
  ["/admin", index],
  ["/admin/", index],
  ["/admin/admin.css", { file: "admin.css", type: "text/css" }],
  ["/admin/admin.js", { file: "admin.js", type: "text/javascript" }]
]);

// Read on every request so replacing or removing the file takes effect immediately.
function readAccess(file) {
  if (!file) return null;
  try {
    const { login, devices } = JSON.parse(readFileSync(file, "utf8"));
    if (typeof login !== "string" || !/^[a-zA-Z][a-zA-Z0-9._-]{0,63}$/.test(login)) return null;
    if (!Array.isArray(devices) ||
        !devices.every(id => typeof id === "string" && /^[a-f0-9]{32}$/.test(id))) return null;
    return { login, devices };
  } catch {
    return null;
  }
}

function readCookie(header = "") {
  const matches = header.split(";").map(s => s.trim()).filter(s => s.startsWith(cookieName + "="));
  if (matches.length !== 1) return null;
  const value = matches[0].slice(cookieName.length + 1);
  return /^[a-f0-9]{64}$/.test(value) ? value : null;
}

function deviceId(value) {
  return createHash("sha256").update(value).digest("hex").slice(0, 32);
}

const pendingStyle = `body{background:#f5f6ee;color:#14221b;margin:10vh auto;padding:0 24px;
max-width:34rem;font:16px/1.75 system-ui,sans-serif}h1{font-size:1.6rem}
code{display:block;padding:14px;background:#fff;border-radius:10px;overflow-wrap:anywhere;user-select:all}`;
const styleHash = createHash("sha256").update(pendingStyle).digest("base64");

function pendingPage(id) {
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>DoraWords · 设备授权</title><style>${pendingStyle}</style>
<main><strong>DoraWords</strong><h1>此浏览器尚未获得查看权限</h1>
<p>请将下方设备编号交给管理员。授权后，使用当前浏览器刷新此页。</p>
<code>${id}</code><p>设备编号仅用于识别浏览器，不能用来登录。清除 Cookie 或更换浏览器后需要重新授权。</p>
</main></html>`;
}

export function createAdmin({ accessFile, snapshot, now = Date.now } = {}) {
  return function handleAdmin(req, res, path) {
    const asset = assets.get(path);
    if (!asset && path !== overview) return false;
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader("Content-Security-Policy",
      "default-src 'self'; connect-src 'self'; style-src 'self' 'sha256-" + styleHash +
      "'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'");
    const send = (status, body, type = "text/plain") => {
      res.writeHead(status, { "Content-Type": type + "; charset=utf-8" });
      res.end(req.method === "HEAD" ? undefined : body);
      return true;
    };
    const access = readAccess(accessFile);
    if (!access) return send(404, "Not found");
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.setHeader("Allow", "GET, HEAD");
      return send(405, "Method not allowed");
    }

    // A forwarded username alone is insufficient. The device must be approved out of band.
    if (req.headers.staffname !== access.login) return send(403, "Forbidden");
    const token = readCookie(req.headers.cookie);
    if (!token || !access.devices.includes(deviceId(token))) {
      if (asset !== index || req.method !== "GET") return send(403, "Forbidden");
      const value = token || randomBytes(32).toString("hex");
      if (!token) {
        res.setHeader("Set-Cookie", cookieName + "=" + value +
          "; HttpOnly; Secure; Path=/; SameSite=Lax; Max-Age=7776000");
      }
      return send(200, pendingPage(deviceId(value)), index.type);
    }

    try {
      if (asset) {
        return send(200, readFileSync(new URL("../admin/" + asset.file, import.meta.url)), asset.type);
      }
      return send(200, JSON.stringify(snapshot(now())), "application/json");
    } catch {
      return send(503, "Service unavailable");
    }
  };
}
