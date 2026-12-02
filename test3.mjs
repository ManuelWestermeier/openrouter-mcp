import w from "./src/index.js";
const env = { MCP_TOKEN: "t", OPENROUTER_API_KEY: "k" };
const seen = [];
const sse = (arr) => arr.map((o) => "data: " + JSON.stringify(o)).join("\n\n") + "\n\ndata: [DONE]\n\n";
globalThis.fetch = async (u, init) => {
  u = String(u); const b = init?.body ? JSON.parse(init.body) : null; seen.push([init?.method || "GET", u, b && JSON.stringify(b).slice(0, 230)]);
  if (u.startsWith("https://f.test/")) return new Response(new Uint8Array(100), { headers: { "content-type": u.endsWith("mp3") ? "audio/mpeg" : "video/mp4" } });
  if (u.endsWith("/audio/transcriptions/models")) return Response.json({ data: [{ id: "openai/whisper-1" }] });
  if (u.endsWith("/audio/speech/models")) return Response.json({ data: [{ id: "mistralai/voxtral-mini-tts-2603" }] });
  if (u.endsWith("/audio/transcriptions")) return Response.json({ text: "Hallo Welt" });
  if (u.endsWith("/audio/speech")) return new Response(new Uint8Array(500));
  if (u.includes("/models?")) return Response.json({ data: [{ id: "a/b", context_length: 1, architecture: { input_modalities: ["text", "video"], output_modalities: ["text"] }, pricing: { prompt: "0.000001", completion: "0.000002" } }, { id: "c/d", architecture: { input_modalities: ["text"], output_modalities: ["text"] } }] });
  if (u.endsWith("/chat/completions")) {
    if (b.stream) return new Response(sse([{ choices: [{ delta: { content: "hi" } }] }, { choices: [{ delta: { audio: { data: btoa("\0\0\0\0"), transcript: "hi" } } }] }]));
    if (JSON.stringify(b).includes('"video_url":{"url":"https://f.test/v.mp4"')) return Response.json({ error: { message: "url not supported" } }, { status: 400 });
    return Response.json({ model: b.model, choices: [{ message: { content: "ok", images: b.modalities ? [{ image_url: { url: "data:image/png;base64,QUJD" } }] : undefined } }], usage: { prompt_tokens: 1, completion_tokens: 1 } });
  }
  return new Response("no", { status: 404 });
};
const call = async (name, args) => {
  const r = await w.fetch(new Request("https://x/mcp", { method: "POST", headers: { authorization: "Bearer t" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }), env);
  const j = await r.json(); return JSON.stringify(j.result ?? j.error).slice(0, 190);
};
const T = async (label, n, a) => { seen.length = 0; console.log("##", label, "\n ", await call(n, a)); console.log("  ->", seen.filter(s => s[1].includes("openrouter")&&!s[1].includes("/models")).map(s => s[1].replace(/.*v1/, "") + " " + (s[2]||"")).join("\n     ")); };
await T("text", "ask_model", { model: "openai/gpt-5", prompt: "hi" });
await T("image", "ask_model", { model: "g/x", prompt: "was?", media: [{ url: "https://f.test/a.png", type: "image" }] });
await T("audio", "ask_model", { model: "g/x", prompt: "was?", media: [{ url: "https://f.test/a.mp3" }] });
await T("youtube", "ask_model", { model: "g/x", prompt: "was?", media: [{ url: "https://youtu.be/abc" }] });
await T("video fallback", "ask_model", { model: "g/x", prompt: "was?", media: [{ url: "https://f.test/v.mp4" }] });
await T("pdf", "ask_model", { model: "g/x", prompt: "was?", media: [{ url: "https://f.test/d.pdf" }] });
await T("stt", "ask_model", { model: "openai/whisper-1", media: [{ url: "https://f.test/a.mp3" }], extra: { language: "de" } });
await T("tts", "ask_model", { model: "mistralai/voxtral-mini-tts-2603", prompt: "Hallo" });
await T("img out", "ask_model", { model: "g/img", prompt: "Katze", extra: { modalities: ["image", "text"] } });
await T("audio out", "ask_model", { model: "openai/gpt-audio", prompt: "hi", extra: { modalities: ["text", "audio"], audio: { voice: "alloy", format: "pcm16" } } });
await T("bad url", "ask_model", { model: "g/x", prompt: "x", media: [{ url: "http://f.test/a.mp3" }] });
await T("list video", "list_models", { input: "video" });
