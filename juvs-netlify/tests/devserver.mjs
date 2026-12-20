// Serveur local de test : sert la boutique et branche les vraies fonctions Netlify (stockage en mémoire, faux CinetPay).
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setStoreFactory } from "../lib/core.mjs";
import pub from "../netlify/functions/api-public.mjs";
import adm from "../netlify/functions/api-admin.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public");
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png" };
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";

class Mem {
  constructor() { this.m = new Map(); }
  async set(key, value, opts = {}) {
    await null;
    if (opts.onlyIfNew && this.m.has(key)) return { modified: false };
    const buf = typeof value === "string" ? Buffer.from(value) : Buffer.from(value instanceof ArrayBuffer ? new Uint8Array(value) : value);
    this.m.set(key, { buf, metadata: opts.metadata || {} }); return { modified: true };
  }
  async get(key, o = {}) { const e = await this.getWithMetadata(key, o); return e ? e.data : null; }
  async getWithMetadata(key, { type } = {}) {
    await null; const e = this.m.get(key); if (!e) return null; let data;
    if (type === "json") data = JSON.parse(e.buf.toString()); else if (type === "arrayBuffer") data = e.buf.buffer.slice(e.buf.byteOffset, e.buf.byteOffset + e.buf.byteLength);
    else if (type === "stream") data = new Response(e.buf).body; else data = e.buf.toString();
    return { data, metadata: e.metadata };
  }
  async delete(key) { this.m.delete(key); }
  async list({ prefix = "" } = {}) { await null; return { blobs: [...this.m.keys()].filter((k) => k.startsWith(prefix)).sort().map((key) => ({ key })), directories: [] }; }
}

export async function startDev(port = 0) {
  const stores = new Map();
  setStoreFactory((n) => { if (!stores.has(n)) stores.set(n, new Mem()); return stores.get(n); });
  const server = http.createServer(async (req, res) => {
    try {
      const u = new URL(req.url, "http://x");
      const isApi = /^\/(api\/|download\/|cover\/)/.test(u.pathname);
      if (isApi) {
        const chunks = []; for await (const c of req) chunks.push(c);
        const body = chunks.length ? Buffer.concat(chunks) : undefined;
        const r = new Request(`http://127.0.0.1:${server.address().port}${req.url}`, { method: req.method, headers: req.headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : body, duplex: "half" });
        const fn = u.pathname.startsWith("/api/admin/") ? adm : pub;
        const out = await fn(r, { ip: req.socket.remoteAddress + (req.headers["x-test-ip"] || "") });
        const headers = {}; out.headers.forEach((v, k) => { if (k !== "set-cookie") headers[k] = v; });
        const sc = out.headers.getSetCookie ? out.headers.getSetCookie() : []; if (sc.length) headers["set-cookie"] = sc;
        res.writeHead(out.status, headers); res.end(Buffer.from(await out.arrayBuffer())); return;
      }
      let p = u.pathname;
      if (p === "/admin") { res.writeHead(301, { location: "/admin/" }); return res.end(); }
      if (p.startsWith("/commande/")) p = "/index.html";
      if (p.endsWith("/")) p += "index.html";
      const f = path.join(ROOT, p);
      if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end("404"); }
      res.writeHead(200, { "content-type": MIME[path.extname(f)] || "application/octet-stream", "content-security-policy": CSP, "x-content-type-options": "nosniff" });
      res.end(fs.readFileSync(f));
    } catch (e) { console.error(e); res.writeHead(500); res.end("erreur"); }
  });
  await new Promise((r) => server.listen(port, "127.0.0.1", r));
  return { server, base: `http://127.0.0.1:${server.address().port}`, stores, stop: () => new Promise((r) => server.close(r)) };
}
