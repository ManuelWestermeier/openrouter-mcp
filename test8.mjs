import w from "./src/index.js";
const kv = new Map();
const ACCOUNTS = { get: async (k, t) => { const v = kv.get(k) ?? null; return t === "json" && v ? JSON.parse(v) : v; }, put: async (k, v) => void kv.set(k, v), delete: async (k) => void kv.delete(k) };
const env = { MCP_TOKEN: "owner-secret", ACCOUNTS, ENC_KEY: btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))) };
const files = new Map(); const seen = [];
globalThis.fetch = async (u, init = {}) => {
  u = String(u); const h = init.headers instanceof Headers ? Object.fromEntries(init.headers) : (init.headers || {});
  seen.push([u.replace("https://openrouter.ai/api/v1", "OR:").replace("https://api.github.com", "GH:"), h.authorization]);
  if (u.endsWith("/key")) return h.authorization.includes("bad") ? new Response("no", { status: 401 }) : Response.json({ data: {} });
  if (u === "https://api.github.com/user") return h.authorization.includes("bad") ? new Response("no", { status: 401 }) : Response.json({ login: "x" });
  if (u.includes("api.github.com/repos/")) {
    const path = new URL(u).pathname;
    if (init.method === "PUT") { const b = JSON.parse(init.body); files.set(path, b.content); return Response.json({ content: { html_url: "https://gh/" + path } }); }
    if (!files.has(path)) return new Response("nf", { status: 404 });
    return new Response(Uint8Array.from(atob(files.get(path)), c => c.charCodeAt(0)));
  }
  if (u.endsWith("/chat/completions")) { const body = JSON.parse(init.body); seen.push(["BODY", JSON.stringify(body).slice(0, 400)]); return Response.json({ model: "m", choices: [{ message: { content: "ok" } }], usage: {} }); }
  return Response.json({});
};
const post = (p, b) => w.fetch(new Request("https://w" + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }), env);
const call = async (t, name, args) => (await (await post("/mcp/" + t, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })).json()).result;
console.log("signup ohne GitHub abgelehnt:", (await post("/signup", { openrouter_key: "sk-or-T" })).status === 400);
const s = await (await post("/signup", { openrouter_key: "sk-or-T", github_token: "ghOLD" })).json();
const bytes = Uint8Array.from([1, 2, 3, 250, 251, 252]);
const b64 = btoa(String.fromCharCode(...bytes));
let r = await call(s.token, "file_put", { repo: "me/x", path: "voice/a.wav", content_base64: b64 });
console.log("file_put", !r.isError, r.content[0].text.includes("github:me/x/voice/a.wav"));
r = await call(s.token, "file_get", { source: "me/x/voice/a.wav" });
console.log("file_get audio", r.content[1]?.type === "audio", r.content[1]?.data === b64);
r = await call(s.token, "file_get", { source: "me/x/voice/a.wav", as: "base64" });
console.log("file_get base64", r.content[0].text.endsWith(b64));
await call(s.token, "file_put", { repo: "me/x", path: "n.txt", text: "hallo" });
r = await call(s.token, "file_get", { source: "me/x/n.txt" });
console.log("file_get text", r.content[0].text.endsWith("hallo"));
r = await call(s.token, "ask_model", { model: "a/b", prompt: "hi", media: [{ url: "github:me/x/voice/a.wav" }] });
console.log("github: Eingabe", !r.isError, seen.some(x => x[0] === "BODY" && x[1].includes("input_audio")));
console.log("cred leer", (await post("/api/credentials", { token: s.token })).status);
console.log("cred bad gh", (await post("/api/credentials", { token: s.token, github_token: "ghbad" })).status);
seen.length = 0;
console.log("cred ok", (await (await post("/api/credentials", { token: s.token, github_token: "ghNEW", openrouter_key: "sk-or-NEW" })).json()).ok);
await call(s.token, "file_put", { repo: "me/x", path: "k.txt", text: "y" });
console.log("neues GH-Token genutzt", seen.some(x => x[0].startsWith("GH:/repos") && x[1] === "Bearer ghNEW"));
await call(s.token, "ask_model", { model: "a/b", prompt: "hi" });
console.log("neuer OR-Key genutzt", seen.some(x => x[0] === "OR:/chat/completions" && x[1] === "Bearer sk-or-NEW"), "URL gleich:", (await (await post("/api/state", { token: s.token })).json()).url.endsWith(s.token));
console.log("owner cred", (await post("/api/credentials", { token: "owner-secret", github_token: "x" })).status);
console.log("tools/list", (await (await post("/mcp/" + s.token, { jsonrpc: "2.0", id: 2, method: "tools/list" })).json()).result.tools.map(t => t.name).join(","));
