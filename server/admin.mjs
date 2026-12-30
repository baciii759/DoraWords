import { gatewayLogin } from "./identity.mjs";
import { readFileSync } from "node:fs";

const overview = "/api/admin/overview";
const index = { file: "index.html", type: "text/html" };
const assets = new Map([
  ["/admin", index],
  ["/admin/", index],
  ["/admin/admin.css", { file: "admin.css", type: "text/css" }],
  ["/admin/admin.js", { file: "admin.js", type: "text/javascript" }]
]);

// Read on every request so replacing or removing the file takes effect immediately.
function readOwner(file) {
  if (!file) return null;
  try {
    const { login } = JSON.parse(readFileSync(file, "utf8"));
    if (typeof login !== "string" || !/^[a-zA-Z][a-zA-Z0-9._-]{0,63}$/.test(login)) return null;
    return login;
  } catch {
    return null;
  }
}

export function createAdmin({
  accessFile, snapshot, now = Date.now, proxyAddress = process.env.DORAWORDS_ADMIN_PROXY ?? "127.0.0.1"
} = {}) {
  return function handleAdmin(req, res, path) {
    const asset = assets.get(path);
    if (!asset && path !== overview) return false;
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader("Content-Security-Policy",
      "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'");
    const send = (status, body, type = "text/plain") => {
      res.writeHead(status, { "Content-Type": type + "; charset=utf-8" });
      res.end(req.method === "HEAD" ? undefined : body);
      return true;
    };
    const owner = readOwner(accessFile);
    if (!owner) return send(404, "Not found");
    // Trust the gateway's login only on its own connection, never a forwarded client IP.
    if (req.socket.remoteAddress !== proxyAddress) return send(403, "Forbidden");
    if (gatewayLogin(req) !== owner) return send(403, "Forbidden");
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.setHeader("Allow", "GET, HEAD");
      return send(405, "Method not allowed");
    }

    try {
      if (asset) {
        return send(200, readFileSync(new URL("../admin/" + asset.file, import.meta.url)), asset.type);
      }
      const dates = new URL(req.url, "http://localhost").searchParams.getAll("date");
      if (dates.length > 1) return send(400, "Invalid date");
      const report = snapshot(now(), dates[0]);
      if (!report) return send(400, "Invalid date");
      return send(200, JSON.stringify(report), "application/json");
    } catch {
      return send(503, "Service unavailable");
    }
  };
}
