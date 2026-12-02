import w from "./src/index.js";
const env = { MCP_TOKEN: "t", OPENROUTER_API_KEY: "KEY" };
const seen = [];
globalThis.fetch = async (u, init) => {
  u = String(u); seen.push([init?.method || "GET", u, init?.headers instanceof Headers ? init.headers.get("authorization") : init?.headers?.authorization, init?.body]);
  if (u.includes("openrouter.ai/api/v1/credits")) return Response.json({ data: { total_credits: 1 } });
  if (u.includes("/audio/speech/models") || u.includes("/audio/transcriptions/models")) return Response.json({ data: [] });
  if (u.startsWith("https://ex.test/json")) return Response.json({ a: 1 }, { headers: { "set-cookie": "x=1" } });
  if (u.startsWith("https://ex.test/bin")) return new Response(new Uint8Array(10), { headers: { "content-type": "application/octet-stream" } });
  if (u.startsWith("https://ex.test/big")) return new Response(new Uint8Array(2 * 1024 * 1024), { headers: { "content-type": "text/plain" } });
  return new Response("nf", { status: 404, headers: { "content-type": "text/plain" } });
};
const call = async (name, args) => {
  const r = await w.fetch(new Request("https://x/mcp", { method: "POST", headers: { authorization: "Bearer t" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }), env);
  const j = await r.json(); return JSON.stringify(j.result ?? j.error).slice(0, 200);
};
const T = async (l, n, a) => { seen.length = 0; console.log("##", l, "\n ", await call(n, a), "\n  ->", JSON.stringify(seen.map(s => [s[0], s[1], s[2], s[3]]))); };
await T("or credits", "openrouter_request", { path: "/credits" });
await T("or traversal", "openrouter_request", { path: "/../x" });
await T("or no slash", "openrouter_request", { path: "credits" });
await T("http json (kein Key!)", "http_request", { url: "https://ex.test/json", headers: { "x-a": "b", host: "evil", authorization: "Bearer me" } });
await T("http post", "http_request", { url: "https://ex.test/json", method: "POST", body: { q: 1 } });
await T("http bin", "http_request", { url: "https://ex.test/bin" });
await T("http big", "http_request", { url: "https://ex.test/big" });
await T("http 404", "http_request", { url: "https://ex.test/zz" });
await T("http plain", "http_request", { url: "http://ex.test/json" });
