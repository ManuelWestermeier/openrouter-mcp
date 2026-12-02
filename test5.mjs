import w from "./src/index.js";
const env = { MCP_TOKEN: "t", OPENROUTER_API_KEY: "KEY", GITHUB_TOKEN: "GH" };
const seen = [];
const store = {};
globalThis.fetch = async (u, init) => {
  u = String(u); const m = init?.method || "GET";
  const h = init?.headers instanceof Headers ? Object.fromEntries(init.headers) : (init?.headers || {});
  seen.push([m, u.replace("https://api.github.com/repos/", "GH:").replace("https://openrouter.ai/api/v1", "OR:"), h.authorization, typeof init?.body === "string" ? init.body.slice(0, 110) : init?.body]);
  if (u.includes("/audio/speech/models") || u.includes("/audio/transcriptions/models")) return Response.json({ data: m === "GET" ? [{ id: "q/tts" }].filter(() => u.includes("speech")) : [] });
  if (u.endsWith("/audio/speech")) return new Response(new Uint8Array([1, 2, 3, 4]), { headers: { "content-type": "audio/mpeg" } });
  if (u.startsWith("https://api.github.com/repos/me/img2text/contents/")) {
    const p = decodeURIComponent(u.split("/contents/")[1].split("?")[0]);
    if (m === "PUT") { store[p] = JSON.parse(init.body); return Response.json({ content: { html_url: "https://github.com/me/img2text/blob/main/" + p } }); }
    if (p === "voice/probe.wav") return new Response(new Uint8Array([9, 9, 9]), { headers: { "content-type": "application/octet-stream" } });
    if (store[p]) return Response.json({ sha: "abc" });
    return new Response("nf", { status: 404 });
  }
  return new Response("nf", { status: 404 });
};
const call = async (name, args) => {
  const r = await w.fetch(new Request("https://x/mcp", { method: "POST", headers: { authorization: "Bearer t" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }), env);
  const j = await r.json(); return JSON.stringify(j.result ?? j.error).slice(0, 300);
};
const T = async (l, n, a) => { seen.length = 0; console.log("##", l, "\n ", await call(n, a), "\n  ->", JSON.stringify(seen)); };
await T("tts + clone-ref + save", "ask_model", { model: "q/tts", prompt: "Hallo", extra: { ref_audio: "@github:me/img2text/voice/probe.wav" }, save_to: { repo: "me/img2text", path: "audio/out", branch: "main" } });
await T("overwrite (sha)", "ask_model", { model: "q/tts", prompt: "Hallo", save_to: { repo: "me/img2text", path: "audio/out.mp3" } });
console.log("store keys", Object.keys(store), "sha on 2nd:", store["audio/out.mp3"]?.sha);
