// Remote MCP server (Streamable HTTP, stateless) -> OpenRouter (alle Modelle, alle Modalitäten)
const PROTOCOL = "2025-03-26";
const OR = "https://openrouter.ai/api/v1";

const TOOLS = [
  {
    name: "ask_model",
    description:
      "Universelles Tool für jedes OpenRouter-Modell. Text, Bilder, Audio, Video, PDF rein (per https-URL in 'media', Typ wird erkannt). " +
      "Raus: Text, Bilder oder Audio, je nach Modell. Sprache-zu-Text- und Text-zu-Sprache-Modelle werden automatisch auf den richtigen Endpunkt geleitet " +
      "(STT: media=[Audio], TTS: prompt=Text). Mit 'extra' lassen sich beliebige weitere API-Parameter durchreichen.",
    inputSchema: {
      type: "object",
      properties: {
        model: { type: "string", description: "OpenRouter-Modell-ID, z. B. 'google/gemini-2.5-flash', 'openai/whisper-1'" },
        prompt: { type: "string", description: "Text/Frage/Aufgabe (bei TTS: der zu sprechende Text)" },
        system: { type: "string", description: "Optionaler System-Prompt" },
        messages: { type: "array", description: "Optional: komplette Nachrichtenliste im OpenRouter-Format (ersetzt prompt/system/media)" },
        media: {
          type: "array",
          description: "Eingabedateien als URL. YouTube-Links gelten als Video.",
          items: {
            type: "object",
            properties: {
              url: { type: "string" },
              type: { type: "string", enum: ["image", "audio", "video", "pdf"], description: "Nur nötig, wenn nicht erkennbar" },
            },
            required: ["url"],
          },
        },
        temperature: { type: "number" },
        max_tokens: { type: "integer" },
        extra: {
          type: "object",
          description:
            "Zusatzparameter, ungeprüft an OpenRouter durchgereicht, z. B. {modalities:['text','image']} für Bildausgabe, {modalities:['text','audio'],audio:{voice:'alloy',format:'pcm16'}} für Audioausgabe, {language:'de'} bei STT, {voice:'...'} bei TTS.",
        },
      },
      required: ["model"],
    },
  },
  {
    name: "openrouter_request",
    description:
      "Roher Proxy auf die OpenRouter-API (https://openrouter.ai/api/v1) mit dem Key des Workers. Für alles, was ask_model nicht abdeckt (z. B. /key, /credits, /generation?id=…, /providers, /embeddings, /responses). Audio/Bild-Antworten kommen als Medien zurück.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Pfad ab /api/v1, z. B. '/credits' oder '/models?input_modalities=video'" },
        method: { type: "string", enum: ["GET", "POST", "PUT", "PATCH", "DELETE"], description: "Standard GET" },
        body: { description: "JSON-Body (Objekt) oder String" },
      },
      required: ["path"],
    },
  },
  {
    name: "http_request",
    description:
      "Allgemeiner HTTP-Proxy: führt eine Anfrage an eine beliebige URL vom Cloudflare-Worker aus und gibt Status, Header und Body zurück (Text als Text, Bild/Audio als Medium, sonstige Binärdaten als Base64). Der OpenRouter-Key wird nie mitgesendet.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "URL (http oder https)" },
        method: { type: "string", enum: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"], description: "Standard GET" },
        headers: { type: "object", description: "Request-Header als Schlüssel/Wert" },
        body: { description: "String oder JSON-Objekt (wird als JSON gesendet)" },
        follow_redirects: { type: "boolean", description: "Standard true" },
        body_base64: { type: "string", description: "Binärer Request-Body als Base64 (statt body)" },
        response: { type: "string", enum: ["text", "base64"], description: "Antwort erzwungen als Text oder Base64; Standard automatisch" },
      },
      required: ["url"],
    },
  },
  {
    name: "list_models",
    description: "Listet OpenRouter-Modelle. Filter nach Suchbegriff, Eingabe-/Ausgabe-Modalität (text, image, audio, video, file) oder Typ (chat, stt, tts).",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        input: { type: "string", description: "Modell kann diese Eingabe verarbeiten, z. B. 'video'" },
        output: { type: "string", description: "Modell kann diese Ausgabe erzeugen, z. B. 'image'" },
        type: { type: "string", enum: ["chat", "stt", "tts"], description: "Standard chat" },
        limit: { type: "integer", description: "Optional, Standard: alle Treffer" },
      },
    },
  },
];

for (const t of TOOLS) {
  t.inputSchema.properties.save_to = {
    type: "object",
    description: "Optional: Audio-/Bild-Ausgabe statt in den Chat per GitHub-Commit speichern (braucht ein GitHub-Token im Account). Antwort enthält dann nur den Link. Eingaben aus GitHub: media-URL 'github:owner/repo/pfad[@branch]' oder in extra/body/messages der String '@github:owner/repo/pfad' (Base64) bzw. '@github-data:...' (data-URL).",
    properties: { repo: { type: "string", description: "owner/name" }, path: { type: "string", description: "Zieldatei, z. B. audio/out.mp3 (bei mehreren Ausgaben wird -1, -2 angehängt)" }, branch: { type: "string" }, message: { type: "string" } },
    required: ["repo", "path"],
  };
}

TOOLS.push(
  {
    name: "file_put",
    description: "Datei in ein GitHub-Repo des Accounts schreiben (Dateiaustausch Claude → OpenRouter). Danach per media 'github:owner/repo/pfad' oder '@github:owner/repo/pfad' in ask_model/openrouter_request verwenden. Inhalt als Base64 ('content_base64') oder Text ('text').",
    inputSchema: {
      type: "object",
      properties: {
        repo: { type: "string", description: "owner/name" },
        path: { type: "string", description: "Zieldatei, z. B. voice/sample.wav" },
        content_base64: { type: "string", description: "Dateiinhalt als Base64" },
        text: { type: "string", description: "Alternativ: Textinhalt" },
        branch: { type: "string" },
        message: { type: "string" },
      },
      required: ["repo", "path"],
    },
  },
  {
    name: "file_get",
    description: "Datei aus einem GitHub-Repo des Accounts lesen (Dateiaustausch OpenRouter → Claude, z. B. mit save_to erzeugtes Audio). Audio/Bild kommen als Medium zurück, Text als Text, sonst Base64. 'as': 'base64' erzwingt Base64-Text (max. 1 MB).",
    inputSchema: {
      type: "object",
      properties: {
        source: { type: "string", description: "owner/repo/pfad[@branch]" },
        as: { type: "string", enum: ["auto", "base64", "text"] },
      },
      required: ["source"],
    },
  },
);
const TOOL_NAMES = TOOLS.map((t) => t.name).concat(["list_models"].filter((n) => !TOOLS.some((t) => t.name === n)));
const MAX_PUT = 20 * 1024 * 1024, MAX_INLINE = 1024 * 1024, MAX_MEDIA = 8 * 1024 * 1024;
async function filePut(args, env) {
  if (typeof args.path !== "string" || !args.path || args.path.includes("..")) return toolText("'path' fehlt oder ungültig", true);
  let bin;
  if (typeof args.content_base64 === "string") {
    try { bin = Uint8Array.from(atob(args.content_base64.replace(/^data:[^,]*,/, "").replace(/\s+/g, "")), (c) => c.charCodeAt(0)); } catch { return toolText("content_base64 ist kein gültiges Base64", true); }
  } else if (typeof args.text === "string") bin = new TextEncoder().encode(args.text);
  else return toolText("'content_base64' oder 'text' angeben", true);
  if (bin.length > MAX_PUT) return toolText(`Datei zu groß (${bin.length} Bytes, max. ${MAX_PUT})`, true);
  const link = await ghWrite(env, args.repo, args.path, bin, args.branch, args.message);
  return toolText(`gespeichert: ${args.repo}/${args.path}${args.branch ? "@" + args.branch : ""} (${(bin.length / 1024).toFixed(0)} KB) ${link}\nVerwenden als: github:${args.repo}/${args.path}${args.branch ? "@" + args.branch : ""}`);
}
async function fileGet(args, env) {
  if (typeof args.source !== "string") return toolText("'source' fehlt (owner/repo/pfad[@branch])", true);
  const { buf, path, mime } = await ghRead(env, args.source.replace(/^github:/, ""));
  const n = buf.byteLength, as = args.as || "auto";
  const head = `${args.source} (${mime}, ${n} Bytes)`;
  if (as === "auto" && /^(audio|image)\//.test(mime)) {
    if (n > MAX_MEDIA) return toolText(`${head}: zu groß für Inline-Medium (max. ${MAX_MEDIA}). Mit as=base64 geht bis 1 MB.`, true);
    return { content: [{ type: "text", text: head }, { type: mime.startsWith("audio") ? "audio" : "image", data: toBase64(buf), mimeType: mime }], isError: false };
  }
  if (n > MAX_INLINE) return toolText(`${head}: größer als ${MAX_INLINE} Bytes, nicht inline lesbar`, true);
  if (as === "text" || (as === "auto" && TEXTY.test(mime))) return toolText(`${head}\n${new TextDecoder().decode(buf)}`);
  return toolText(`${head}\n[base64]\n${toBase64(buf)}`);
}

const json = (obj, status = 200, extra = {}) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", ...extra } });
const rpcError = (id, code, message) => json({ jsonrpc: "2.0", id, error: { code, message } });
const toolText = (text, isError = false) => ({ content: [{ type: "text", text }], isError });

function safeEqual(a, b) {
  const enc = new TextEncoder();
  const x = enc.encode(a), y = enc.encode(b);
  if (x.length !== y.length) return false;
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

// ---------- Accounts: Token = SHA-256(OpenRouter-Key); Keys liegen AES-GCM-verschlüsselt in KV ----------
const sha256hex = async (str) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str)))].map((b) => b.toString(16).padStart(2, "0")).join("");
async function aesKey(env) {
  if (!env.ENC_KEY) throw new Error("ENC_KEY fehlt");
  return crypto.subtle.importKey("raw", Uint8Array.from(atob(env.ENC_KEY), (c) => c.charCodeAt(0)), "AES-GCM", false, ["encrypt", "decrypt"]);
}
async function seal(env, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(env), new TextEncoder().encode(JSON.stringify(obj)));
  return toBase64(iv) + "." + toBase64(ct);
}
async function unseal(env, str) {
  const [a, b] = str.split(".");
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64ToBytes(a) }, await aesKey(env), b64ToBytes(b));
  return JSON.parse(new TextDecoder().decode(pt));
}
// ---------- Nutzung & Limits ----------
// Pro Account in KV (u:<id>). Lesen/Schreiben ist nicht atomar: Zahlen und Limits sind bei vielen
// gleichzeitigen Aufrufen näherungsweise genau.
const newM = () => ({ cost: 0, i: 0, o: 0, model: "" });
function meter(env, u, model) {
  if (!env.M || !u || typeof u !== "object") return;
  env.M.cost += Number(u.cost) || 0;
  env.M.i += Number(u.prompt_tokens) || 0;
  env.M.o += Number(u.completion_tokens) || 0;
  if (model && !env.M.model) env.M.model = String(model).slice(0, 80);
}
const emptyUsage = () => ({ t: { c: 0, e: 0, cost: 0, i: 0, o: 0 }, d: {}, m: {}, l: [], lim: {} });
const dayKey = () => new Date().toISOString().slice(0, 10);
async function usageOf(kv, id) {
  try { const u = await kv.get("u:" + id, "json"); return u && u.t ? u : emptyUsage(); } catch { return emptyUsage(); }
}
function monthSum(u) {
  const p = dayKey().slice(0, 7), r = { c: 0, cost: 0, i: 0, o: 0 };
  for (const k in u.d) if (k.startsWith(p)) for (const f in r) r[f] += u.d[k][f] || 0;
  return r;
}
function limitHit(u) {
  const lim = u.lim || {}, d = u.d[dayKey()] || {};
  if (lim.day_calls > 0 && (d.c || 0) >= lim.day_calls) return `Tageslimit ${lim.day_calls} Aufrufe`;
  if (lim.day_usd > 0 && (d.cost || 0) >= lim.day_usd) return `Tageslimit $${lim.day_usd}`;
  if (lim.month_usd > 0 && monthSum(u).cost >= lim.month_usd) return `Monatslimit $${lim.month_usd}`;
  return "";
}
async function recordUsage(env, u, name, isErr) {
  const m = env.M, k = dayKey(), model = m.model || name;
  const add = (o) => { o.c = (o.c || 0) + 1; o.cost = (o.cost || 0) + m.cost; o.i = (o.i || 0) + m.i; o.o = (o.o || 0) + m.o; };
  add(u.t); if (isErr) u.t.e++;
  add((u.d[k] ||= {}));
  add((u.m[model] ||= {}));
  u.l.unshift({ ts: new Date().toISOString(), tool: name, model, cost: m.cost, i: m.i, o: m.o, err: isErr ? 1 : 0 });
  u.l = u.l.slice(0, 20);
  for (const d of Object.keys(u.d).sort().slice(0, -62)) delete u.d[d];
  const ms = Object.entries(u.m);
  if (ms.length > 60) { ms.sort((a, b) => b[1].c - a[1].c); u.m = Object.fromEntries(ms.slice(0, 50)); }
  try { await env.KV.put("u:" + env.ID, JSON.stringify(u)); } catch {}
}
async function idFor(env, token) {
  if (typeof token !== "string" || !token) return null;
  if (env.MCP_TOKEN && safeEqual(token, env.MCP_TOKEN)) return "owner";
  if (/^[0-9a-f]{64}$/.test(token) && env.ACCOUNTS && await env.ACCOUNTS.get("a:" + token)) return token;
  return null;
}
async function handleDash(request, url, env) {
  const hdr = { "cache-control": "no-store" };
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405, hdr);
  let b; try { b = await request.json(); } catch { return json({ error: "Ungültiges JSON" }, 400, hdr); }
  const id = await idFor(env, b?.token);
  if (!id) return json({ error: "Unbekannter Zugang" }, 401, hdr);
  if (url.pathname === "/api/credentials") {
    if (id === "owner") return json({ error: "Owner-Zugang: Secrets im Cloudflare-Dashboard ändern" }, 400, hdr);
    const nk = typeof b.openrouter_key === "string" ? b.openrouter_key.trim() : "";
    const ng = typeof b.github_token === "string" ? b.github_token.trim() : "";
    if (!nk && !ng) return json({ error: "Nichts zu ändern" }, 400, hdr);
    if (nk) {
      if (nk.length > 300) return json({ error: "OpenRouter-Key ungültig" }, 400, hdr);
      const kr = await fetch(OR + "/key", { headers: { authorization: `Bearer ${nk}` } }).catch(() => null);
      if (!kr || !kr.ok) return json({ error: "OpenRouter lehnt den Key ab (ungültig oder gesperrt)" }, 400, hdr);
    }
    if (ng) {
      const g = await fetch("https://api.github.com/user", { headers: { authorization: `Bearer ${ng}`, "user-agent": "openrouter-mcp", accept: "application/vnd.github+json" } }).catch(() => null);
      if (!g || !g.ok) return json({ error: "GitHub lehnt das Token ab (ungültig oder abgelaufen)" }, 400, hdr);
    }
    const cur = await unseal(env, await env.ACCOUNTS.get("a:" + id));
    await env.ACCOUNTS.put("a:" + id, await seal(env, { or: nk || cur.or, gh: ng || cur.gh }));
    return json({ ok: true }, 200, hdr);
  }
  const u = await usageOf(env.ACCOUNTS, id);
  if (url.pathname === "/api/limits") {
    const lim = {};
    for (const f of ["day_usd", "month_usd", "day_calls"]) {
      const x = Number(String(b?.lim?.[f] ?? "").replace(",", "."));
      if (x > 0 && x < 1e9) lim[f] = f === "day_calls" ? Math.floor(x) : x;
    }
    u.lim = lim;
    await env.ACCOUNTS.put("u:" + id, JSON.stringify(u));
    return json({ ok: true }, 200, hdr);
  }
  const models = Object.entries(u.m).sort((a, c) => c[1].c - a[1].c).slice(0, 10);
  return json({ url: `${url.origin}/mcp/${b.token}`, today: u.d[dayKey()] || {}, month: monthSum(u), total: u.t, models, last: u.l, lim: u.lim || {} }, 200, hdr);
}

// Liefert die Zugangsdaten für diese Anfrage: { OPENROUTER_API_KEY, GITHUB_TOKEN } oder null.
async function accountFor(request, url, env) {
  const h = request.headers.get("authorization") || "";
  const m = url.pathname.match(/^\/mcp\/([^/]+)$/); // Token im Pfad für Clients ohne Header-Support (claude.ai)
  const token = h.startsWith("Bearer ") ? h.slice(7) : m ? decodeURIComponent(m[1]) : "";
  if (!token) return null;
  if (env.MCP_TOKEN && safeEqual(token, env.MCP_TOKEN)) return { OPENROUTER_API_KEY: env.OPENROUTER_API_KEY, GITHUB_TOKEN: env.GITHUB_TOKEN, ID: "owner", KV: env.ACCOUNTS, M: newM() };
  if (!/^[0-9a-f]{64}$/.test(token) || !env.ACCOUNTS || !env.ENC_KEY) return null;
  const v = await env.ACCOUNTS.get("a:" + token);
  if (!v) return null;
  try { const a = await unseal(env, v); return { OPENROUTER_API_KEY: a.or, GITHUB_TOKEN: a.gh, ID: token, KV: env.ACCOUNTS, M: newM() }; } catch { return null; }
}

const PAGE = `<!doctype html><html lang="de"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>OpenRouter MCP</title>
<style>
body{font:15px/1.5 ui-monospace,Menlo,Consolas,monospace;background:#fff;color:#000;max-width:560px;margin:40px auto;padding:0 16px}
h1{font-size:20px;margin:0 0 12px}h2{font-size:13px;margin:26px 0 6px;text-transform:uppercase;letter-spacing:.08em;border-bottom:1px solid #000}
a{color:#000}input,button,summary{font:inherit;color:#000}
input{background:#fff;border:1px solid #000;border-radius:0;padding:8px;width:100%;box-sizing:border-box;margin:4px 0 10px}
button{background:#fff;border:1px solid #000;border-radius:0;padding:8px 14px;margin:0 6px 6px 0;cursor:pointer}button:hover{background:#000;color:#fff}
pre{background:#000;color:#fff;padding:10px;margin:6px 0;white-space:pre-wrap;word-break:break-all}
small,#msg{display:block;min-height:1.4em}.r{display:flex;gap:8px}.r div{flex:1}
</style>
<h1>OpenRouter MCP</h1>
<small id="pg"></small>
<div id="s1" class="st">
<h2>1. OpenRouter-Key</h2>
<small>Öffne <a href="https://openrouter.ai/keys" target="_blank" rel="noopener">openrouter.ai/keys</a>, klicke "Create Key" (am besten mit Ausgabenlimit) und füge den Key hier ein.</small>
<input id="or" type="password" placeholder="sk-or-..." autocomplete="off">
<input id="code" placeholder="Einladungscode" hidden>
<button id="n1">Weiter</button><span id="m1"></span>
</div>
<div id="s2" class="st" hidden>
<h2>2. GitHub-Token (Dateiaustausch)</h2>
<small>a) <a href="https://github.com/new" target="_blank" rel="noopener">Neues privates Repo</a> anlegen, z. B. "ai-files".</small>
<small>b) <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">Fine-grained Token</a> erstellen: Repository access = "Only select repositories" und nur dieses Repo. Permissions: Contents = Read and write. Ablaufdatum setzen.</small>
<small>c) Token hier einfügen.</small>
<input id="gh" type="password" placeholder="github_pat_..." autocomplete="off">
<button id="b2">Zurück</button><button id="go">Starten</button><span id="msg"></span>
<small>Beide Keys werden verschlüsselt gespeichert.</small>
</div>
<div id="s3" class="st" hidden>
<h2>3. In claude.ai einbauen</h2>
<small>a) Diese URL kopieren (sie ist dein Passwort):</small>
<pre id="url2"></pre><button id="cp2">Kopieren</button>
<small>b) <a href="https://claude.ai/settings/connectors" target="_blank" rel="noopener">claude.ai/settings/connectors</a> öffnen, "Benutzerdefinierten Connector hinzufügen".</small>
<small>c) Name: OpenRouter. URL einfügen. Auth-Felder leer lassen. Hinzufügen.</small>
<small>d) In einem neuen Chat den Connector einschalten.</small>
<button id="n3">Weiter</button>
</div>
<div id="s4" class="st" hidden>
<h2>4. Testen</h2>
<small>Schreib in einem neuen Chat:</small>
<pre>Nenne mir 5 OpenRouter-Modelle für Text-to-Speech.</pre>
<small>Dateiaustausch testen (Repo-Namen anpassen):</small>
<pre>Lege mit file_put die Datei test.txt mit dem Inhalt "hallo" in dein-name/ai-files ab und lies sie mit file_get zurück.</pre>
<button id="n4">Fertig</button>
</div>
<div id="main" hidden>
<h2>Connector</h2>
<pre id="url"></pre><button id="cp">Kopieren</button><button id="gd">Anleitung</button>
<small>Die URL ist dein Passwort.</small>
<h2>Nutzung</h2>
<pre id="st"></pre>
<h2>Limits (leer = kein Limit)</h2>
<div class="r"><div><small>$ pro Tag</small><input id="ld" inputmode="decimal"></div><div><small>$ pro Monat</small><input id="lm" inputmode="decimal"></div><div><small>Aufrufe pro Tag</small><input id="lc" inputmode="numeric"></div></div>
<button id="sv">Speichern</button><span id="m2"></span>
<small>Kosten kommen aus den Antworten von OpenRouter. Meldet ein Modell keine Kosten, zählen nur Aufrufe.</small>
<h2>Zugangsdaten ändern</h2>
<input id="nor" type="password" placeholder="Neuer OpenRouter-Key (leer = unverändert)" autocomplete="off">
<input id="ngh" type="password" placeholder="Neues GitHub-Token (leer = unverändert)" autocomplete="off">
<button id="ch">Ändern</button><span id="m3"></span>
<small>Die Connector-URL bleibt gleich.</small>
<h2>Konto</h2>
<button id="out">Abmelden</button><button id="del">Account löschen</button>
</div>
<script>
const $=id=>document.getElementById(id);let T="";
const N={login:1,s2:2,s3:3,s4:4};
const show=v=>{$("main").hidden=v!=="main";for(let i=1;i<5;i++)$("s"+i).hidden=N[v]!==i;$("pg").textContent=v==="main"?"":"Schritt "+N[v]+" von 4"};
async function api(p,b){const r=await fetch(p,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(b)});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||r.status);return j}
const f=n=>"$"+(+n||0).toFixed(4);
const row=(l,x)=>l+": "+(x.c||0)+" Aufrufe, "+f(x.cost)+", "+(x.i||0)+" in / "+(x.o||0)+" out";
async function load(setup){try{const s=await api("/api/state",{token:T});
$("url").textContent=s.url;$("url2").textContent=s.url;
const L=String.fromCharCode(10);
let t=[row("Heute",s.today),row("Monat",s.month),row("Gesamt",s.total)];
if(s.total.e)t.push("Fehler gesamt: "+s.total.e);
if(s.models.length){t.push("","Modelle:");s.models.forEach(m=>t.push(" "+m[0]+": "+m[1].c+"x, "+f(m[1].cost)))}
if(s.last.length){t.push("","Zuletzt:");s.last.slice(0,8).forEach(e=>t.push(" "+e.ts.slice(5,16).replace("T"," ")+" "+e.model+" "+f(e.cost)+(e.err?" FEHLER":"")))}
$("st").textContent=t.join(L);
$("ld").value=s.lim.day_usd||"";$("lm").value=s.lim.month_usd||"";$("lc").value=s.lim.day_calls||"";
show(setup?"s3":"main");return true}catch(e){try{localStorage.removeItem("t")}catch(_){}show("login");return false}}
$("go").onclick=async()=>{$("msg").textContent="";try{const j=await api("/signup",{openrouter_key:$("or").value.trim(),github_token:$("gh").value.trim(),code:$("code").value||undefined});T=j.token;try{localStorage.setItem("t",T)}catch(_){}$("or").value="";$("gh").value="";await load(true)}catch(e){$("msg").textContent=" Fehler: "+e.message}};
$("n1").onclick=()=>{if(!$("or").value.trim()){$("m1").textContent=" Key fehlt";return}$("m1").textContent="";show("s2")};
$("b2").onclick=()=>show("login");
$("n3").onclick=()=>show("s4");$("n4").onclick=()=>show("main");$("gd").onclick=()=>show("s3");
$("cp2").onclick=async()=>{try{await navigator.clipboard.writeText($("url2").textContent);$("cp2").textContent="Kopiert"}catch(_){}};
$("ch").onclick=async()=>{try{await api("/api/credentials",{token:T,openrouter_key:$("nor").value.trim()||undefined,github_token:$("ngh").value.trim()||undefined});$("nor").value="";$("ngh").value="";$("m3").textContent=" gespeichert"}catch(e){$("m3").textContent=" Fehler: "+e.message}};
$("cp").onclick=async()=>{try{await navigator.clipboard.writeText($("url").textContent);$("cp").textContent="Kopiert"}catch(_){}};
$("sv").onclick=async()=>{try{await api("/api/limits",{token:T,lim:{day_usd:$("ld").value,month_usd:$("lm").value,day_calls:$("lc").value}});$("m2").textContent=" gespeichert";await load()}catch(e){$("m2").textContent=" Fehler: "+e.message}};
$("out").onclick=()=>{try{localStorage.removeItem("t")}catch(_){}T="";location.hash="";show("login")};
$("del").onclick=async()=>{if(!confirm("Account und Nutzungsdaten endgültig löschen?"))return;try{await api("/account/delete",{token:T});$("out").onclick()}catch(e){$("m2").textContent=" Fehler: "+e.message}};
(async()=>{fetch("/signup-info").then(r=>r.json()).then(j=>{$("code").hidden=!j.code}).catch(()=>{});
let t=location.hash.slice(1);if(!t){try{t=localStorage.getItem("t")||""}catch(_){}}
if(t){T=t;try{localStorage.setItem("t",T)}catch(_){}history.replaceState(null,"",location.pathname);await load()}else show("login")})();
</script>
`;

async function handleAccountApi(request, url, env) {
  const hdr = { "cache-control": "no-store" };
  if (request.method === "GET" && url.pathname === "/signup-info") return json({ code: !!env.SIGNUP_CODE }, 200, hdr);
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405, hdr);
  if (!env.ACCOUNTS || !env.ENC_KEY) return json({ error: "Accounts sind auf diesem Worker nicht eingerichtet" }, 501, hdr);
  let b;
  try { b = await request.json(); } catch { return json({ error: "Ungültiges JSON" }, 400, hdr); }
  if (url.pathname === "/account/delete" && b?.token) {
    const id = await idFor(env, b.token);
    if (!id || id === "owner") return json({ error: "Zugang unbekannt oder nicht löschbar" }, 400, hdr);
    await env.ACCOUNTS.delete("a:" + id); await env.ACCOUNTS.delete("u:" + id);
    return json({ ok: true }, 200, hdr);
  }
  const orKey = typeof b?.openrouter_key === "string" ? b.openrouter_key.trim() : "";
  const gh = typeof b?.github_token === "string" && b.github_token.trim() ? b.github_token.trim() : undefined;
  if (env.SIGNUP_CODE && !safeEqual(String(b?.code || ""), env.SIGNUP_CODE)) return json({ error: "Einladungscode falsch" }, 403, hdr);
  if (!orKey || orKey.length > 300) return json({ error: "OpenRouter-Key fehlt" }, 400, hdr);
  const kr = await fetch(OR + "/key", { headers: { authorization: `Bearer ${orKey}` } }).catch(() => null);
  if (!kr || !kr.ok) return json({ error: "OpenRouter lehnt den Key ab (ungültig oder gesperrt)" }, 400, hdr);
  const hash = await sha256hex(orKey);
  if (!gh && url.pathname === "/signup") return json({ error: "GitHub-Token fehlt (Pflicht für den Dateiaustausch)" }, 400, hdr);
  if (url.pathname === "/account/delete") { await env.ACCOUNTS.delete("a:" + hash); await env.ACCOUNTS.delete("u:" + hash); return json({ ok: true }, 200, hdr); }
  if (gh) {
    const g = await fetch("https://api.github.com/user", { headers: { authorization: `Bearer ${gh}`, "user-agent": "openrouter-mcp", accept: "application/vnd.github+json" } }).catch(() => null);
    if (!g || !g.ok) return json({ error: "GitHub lehnt das Token ab (ungültig oder abgelaufen)" }, 400, hdr);
  }
  await env.ACCOUNTS.put("a:" + hash, await seal(env, { or: orKey, gh }));
  return json({ ok: true, token: hash, url: `${url.origin}/mcp/${hash}`, github: !!gh }, 200, hdr);
}

// ---------- OpenRouter ----------
async function orRaw(env, path, init = {}) {
  if (!env.OPENROUTER_API_KEY) throw new Error("OPENROUTER_API_KEY ist nicht gesetzt");
  return fetch(OR + path, {
    ...init,
    headers: {
      authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
      "content-type": "application/json",
      "x-title": "openrouter-mcp",
    },
  });
}

async function orFetch(env, path, init = {}) {
  const r = await orRaw(env, path, init);
  const text = await r.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 500) }; }
  if (!r.ok) throw new Error(`OpenRouter ${r.status}: ${data?.error?.message || text.slice(0, 300)}`);
  meter(env, data?.usage, data?.model);
  return data;
}

// ---------- Medien ----------
const EXT = {
  image: ["png", "jpg", "jpeg", "gif", "webp"],
  audio: ["mp3", "wav", "m4a", "aac", "ogg", "flac"],
  video: ["mp4", "mov", "webm", "mpeg", "mpg"],
  pdf: ["pdf"],
};
const AUDIO_MIME = { "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/wav": "wav", "audio/x-wav": "wav", "audio/wave": "wav", "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/aac": "aac", "audio/ogg": "ogg", "audio/flac": "flac", "audio/x-flac": "flac", "audio/webm": "webm" };
const VIDEO_MIME = ["video/mp4", "video/mpeg", "video/mov", "video/webm"];

function checkHttps(u) {
  let url;
  try { url = new URL(u); } catch { throw new Error(`Ungültige URL: ${String(u).slice(0, 80)}`); }
  if (!["https:", "http:", "github:", "data:"].includes(url.protocol)) throw new Error("Nur http(s)-, github:- und data:-URLs erlaubt");
  return url;
}

const isYouTube = (url) => /(^|\.)(youtube\.com|youtu\.be)$/.test(url.hostname);
const extOf = (url) => {
  if (url.protocol === "data:") return "";
  const p = url.protocol === "github:" ? url.pathname.replace(/@[^/]*$/, "") : url.pathname;
  return p.split(".").length > 1 ? p.split(".").pop().toLowerCase() : "";
};
const MIME_BY_EXT = { mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", aac: "audio/aac", ogg: "audio/ogg", flac: "audio/flac", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", mp4: "video/mp4", mov: "video/mov", webm: "video/webm", mpeg: "video/mpeg", mpg: "video/mpeg", pdf: "application/pdf", txt: "text/plain", md: "text/markdown", json: "application/json", csv: "text/csv", html: "text/html" };
const EXT_BY_MIME = { "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/wav": "wav", "audio/L16": "pcm", "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" };

// ---------- GitHub (Datei-Austausch) ----------
const GH = "https://api.github.com";
function ghHeaders(env, accept) {
  if (!env?.GITHUB_TOKEN) throw new Error("Kein GitHub-Token im Account hinterlegt (Account-Seite öffnen, Key + GitHub-Token erneut senden)");
  return { authorization: `Bearer ${env.GITHUB_TOKEN}`, accept, "user-agent": "openrouter-mcp", "x-github-api-version": "2022-11-28" };
}
const ghUrl = (owner, repo, path) => `${GH}/repos/${owner}/${repo}/contents/${path.split("/").map(encodeURIComponent).join("/")}`;
function parseGh(spec) {
  const m = /^([\w.-]+)\/([\w.-]+)\/(.+?)(?:@([^@/]+))?$/.exec(spec);
  if (!m) throw new Error(`Ungültige GitHub-Angabe '${spec}' (Format: owner/repo/pfad[@branch])`);
  return { owner: m[1], repo: m[2], path: m[3], ref: m[4] };
}
async function ghRead(env, spec) {
  const { owner, repo, path, ref } = parseGh(spec);
  const r = await fetch(ghUrl(owner, repo, path) + (ref ? `?ref=${encodeURIComponent(ref)}` : ""), { headers: ghHeaders(env, "application/vnd.github.raw+json") });
  if (!r.ok) throw new Error(`GitHub ${r.status} beim Lesen von ${spec}: ${(await r.text()).slice(0, 200)}`);
  return { buf: await r.arrayBuffer(), path, mime: MIME_BY_EXT[path.split(".").pop().toLowerCase()] || "application/octet-stream" };
}
async function ghWrite(env, repoFull, path, buf, branch, message) {
  const m = /^([\w.-]+)\/([\w.-]+)$/.exec(repoFull || "");
  if (!m) throw new Error("save_to.repo muss 'owner/name' sein");
  const url = ghUrl(m[1], m[2], path);
  const g = await fetch(url + (branch ? `?ref=${encodeURIComponent(branch)}` : ""), { headers: ghHeaders(env, "application/vnd.github+json") });
  let sha;
  if (g.ok) sha = (await g.json()).sha;
  else if (g.status !== 404) throw new Error(`GitHub ${g.status}: ${(await g.text()).slice(0, 200)}`);
  const body = { message: message || `openrouter-mcp: ${path}`, content: toBase64(buf), ...(branch ? { branch } : {}), ...(sha ? { sha } : {}) };
  const r = await fetch(url, { method: "PUT", headers: { ...ghHeaders(env, "application/vnd.github+json"), "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`GitHub ${r.status} beim Schreiben: ${(await r.text()).slice(0, 300)}`);
  const d = await r.json();
  return d.content?.html_url || `https://github.com/${repoFull}/blob/${branch || "HEAD"}/${path}`;
}
async function saveOutputs(env, res, spec) {
  if (!spec || typeof spec !== "object" || res.isError) return res;
  const items = res.content.filter((c) => c.type === "audio" || c.type === "image");
  if (!items.length) return { ...res, content: [...res.content, { type: "text", text: "[save_to: keine Audio-/Bild-Ausgabe zum Speichern]" }] };
  const notes = [];
  for (let i = 0; i < items.length; i++) {
    const ext = EXT_BY_MIME[items[i].mimeType] || items[i].mimeType.split("/")[1] || "bin";
    let path = String(spec.path || `out/${Date.now()}`);
    if (!/\.[A-Za-z0-9]+$/.test(path)) path += "." + ext;
    if (items.length > 1) path = path.replace(/(\.[A-Za-z0-9]+)$/, `-${i + 1}$1`);
    const bin = Uint8Array.from(atob(items[i].data), (c) => c.charCodeAt(0));
    const link = await ghWrite(env, spec.repo, path, bin, spec.branch, spec.message);
    notes.push(`gespeichert: ${spec.repo}/${path}${spec.branch ? "@" + spec.branch : ""} (${(bin.length / 1024).toFixed(0)} KB) ${link}`);
  }
  return { ...res, content: [...res.content.filter((c) => !items.includes(c)), { type: "text", text: notes.join("\n") }] };
}
// Ersetzt Strings '@github:owner/repo/pfad[@branch]' (Base64) bzw. '@github-data:...' (data-URL) in Parametern.
async function resolveRefs(env, v) {
  if (typeof v === "string") {
    const m = /^@github(-data)?:(.+)$/.exec(v);
    if (!m) return v;
    const { buf, mime } = await ghRead(env, m[2]);
    return m[1] ? `data:${mime};base64,${toBase64(buf)}` : toBase64(buf);
  }
  if (Array.isArray(v)) return Promise.all(v.map((x) => resolveRefs(env, x)));
  if (v && typeof v === "object") {
    const o = {};
    for (const [k, x] of Object.entries(v)) o[k] = await resolveRefs(env, x);
    return o;
  }
  return v;
}

async function kindOf(m) {
  if (["image", "audio", "video", "pdf"].includes(m.type)) return m.type;
  const url = checkHttps(m.url);
  if (isYouTube(url)) return "video";
  const ext = extOf(url);
  for (const [k, list] of Object.entries(EXT)) if (list.includes(ext)) return k;
  const r = await fetch(url, { method: "HEAD", redirect: "follow" }).catch(() => null);
  const ct = (r?.headers.get("content-type") || "").toLowerCase();
  if (ct.startsWith("image/")) return "image";
  if (ct.startsWith("audio/")) return "audio";
  if (ct.startsWith("video/")) return "video";
  if (ct.includes("pdf")) return "pdf";
  throw new Error(`Medientyp von ${url.hostname}${url.pathname} nicht erkannt; 'type' angeben`);
}

function toBase64(buf) {
  const b = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return btoa(s);
}

async function download(env, u) {
  const url = checkHttps(u);
  if (url.protocol === "github:") {
    const g = await ghRead(env, url.href.slice(7));
    return { buf: g.buf, mime: g.mime, url };
  }
  if (url.protocol === "data:") {
    const m = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(url.href);
    if (!m) throw new Error("Ungültige data-URL");
    const bin = m[2] ? Uint8Array.from(atob(m[3]), (c) => c.charCodeAt(0)) : new TextEncoder().encode(decodeURIComponent(m[3]));
    return { buf: bin.buffer, mime: m[1].toLowerCase(), url };
  }
  const r = await fetch(url, { redirect: "follow" });
  if (!r.ok) throw new Error(`Download fehlgeschlagen: HTTP ${r.status}`);
  const buf = await r.arrayBuffer();
  return { buf, mime: (r.headers.get("content-type") || "").split(";")[0].trim().toLowerCase(), url };
}

async function loadAudio(env, u) {
  const { buf, mime, url } = await download(env, u);
  const ext = extOf(url);
  const format = AUDIO_MIME[mime] || (EXT.audio.includes(ext) || ext === "webm" ? ext : null);
  if (!format) throw new Error(`Audioformat nicht erkannt (Content-Type '${mime}')`);
  return { data: toBase64(buf), format };
}

// Baut den Content-Part für ein Medium. inlineVideo=true lädt Videos selbst und sendet Base64.
async function buildPart(env, m, kind, inlineVideo) {
  if (kind === "image") return { type: "image_url", image_url: { url: checkHttps(m.url).href } };
  if (kind === "audio") return { type: "input_audio", input_audio: await loadAudio(env, m.url) };
  if (kind === "pdf") {
    const url = checkHttps(m.url);
    return { type: "file", file: { filename: url.pathname.split("/").pop() || "document.pdf", file_data: url.href } };
  }
  const url = checkHttps(m.url);
  if (inlineVideo && !isYouTube(url)) {
    const { buf, mime } = await download(env, url.href);
    return { type: "video_url", video_url: { url: `data:${VIDEO_MIME.includes(mime) ? mime : "video/mp4"};base64,${toBase64(buf)}` } };
  }
  return { type: "video_url", video_url: { url: url.href } };
}

// ---------- STT/TTS-Routing ----------
let sttCache = { t: 0, ids: null }, ttsCache = { t: 0, ids: null };
async function endpointIds(env, path, cache) {
  if (cache.ids && Date.now() - cache.t < 3_600_000) return cache.ids;
  try {
    const d = await orFetch(env, path, { method: "GET" });
    const arr = Array.isArray(d) ? d : d.data || d.models || [];
    cache.ids = new Set(arr.map((x) => (typeof x === "string" ? x : x.id)).filter(Boolean));
    cache.t = Date.now();
  } catch { cache.ids = cache.ids || new Set(); }
  return cache.ids;
}
const STT_HINT = /whisper|transcribe|scribe|chirp|deepgram|voxtral-mini-transcribe|speech-to-text/i;
const TTS_HINT = /(^|[\/\-])tts([\-\d]|$)|text-to-speech|voxtral-mini-tts/i;

async function routeOf(env, model) {
  const [stt, tts] = await Promise.all([endpointIds(env, "/audio/transcriptions/models", sttCache), endpointIds(env, "/audio/speech/models", ttsCache)]);
  if (stt.has(model)) return "stt";
  if (tts.has(model)) return "tts";
  if (!stt.size && STT_HINT.test(model)) return "stt";
  if (!tts.size && TTS_HINT.test(model)) return "tts";
  return "chat";
}

// ---------- Ausgabe ----------
function wavFromPcm16(pcm, rate = 24000) {
  const h = new DataView(new ArrayBuffer(44));
  const w = (o, s) => [...s].forEach((c, i) => h.setUint8(o + i, c.charCodeAt(0)));
  w(0, "RIFF"); h.setUint32(4, 36 + pcm.length, true); w(8, "WAVE"); w(12, "fmt ");
  h.setUint32(16, 16, true); h.setUint16(20, 1, true); h.setUint16(22, 1, true);
  h.setUint32(24, rate, true); h.setUint32(28, rate * 2, true); h.setUint16(32, 2, true); h.setUint16(34, 16, true);
  w(36, "data"); h.setUint32(40, pcm.length, true);
  const out = new Uint8Array(44 + pcm.length);
  out.set(new Uint8Array(h.buffer), 0); out.set(pcm, 44);
  return out;
}
const b64ToBytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

function usageLine(d, model) {
  return d?.usage ? `\n\n[${d.model || model} · ${d.usage.prompt_tokens ?? "?"} in / ${d.usage.completion_tokens ?? "?"} out Tokens]` : "";
}

function collectOutput(msg, d, model, audioB64, transcript) {
  const content = [];
  let text = typeof msg?.content === "string" ? msg.content : Array.isArray(msg?.content) ? msg.content.map((p) => p.text || "").join("") : "";
  if (!text && transcript) text = transcript;
  for (const img of msg?.images || []) {
    const m = /^data:(image\/[\w.+-]+);base64,(.+)$/.exec(img?.image_url?.url || "");
    if (m) content.push({ type: "image", data: m[2], mimeType: m[1] });
    else if (img?.image_url?.url) text += `\n[Bild: ${img.image_url.url}]`;
  }
  const a = audioB64 || msg?.audio?.data;
  if (a) {
    const pcm = b64ToBytes(a);
    content.push({ type: "audio", data: toBase64(wavFromPcm16(pcm)), mimeType: "audio/wav" });
  }
  if (!text && !content.length) return toolText("Leere Antwort vom Modell", true);
  return { content: [{ type: "text", text: (text || "(kein Text)") + usageLine(d, model) }, ...content], isError: false };
}

async function chat(env, model, messages, args, extra) {
  const body = { model, messages, ...extra };
  if (typeof args.temperature === "number") body.temperature = args.temperature;
  if (Number.isInteger(args.max_tokens)) body.max_tokens = args.max_tokens;
  const wantsAudio = Array.isArray(extra.modalities) && extra.modalities.includes("audio");
  if (wantsAudio && body.stream === undefined) body.stream = true; // Audioausgabe geht laut OpenRouter nur gestreamt
  if (body.stream !== true) {
    const d = await orFetch(env, "/chat/completions", { method: "POST", body: JSON.stringify(body) });
    return collectOutput(d.choices?.[0]?.message, d, model);
  }
  const r = await orRaw(env, "/chat/completions", { method: "POST", body: JSON.stringify(body) });
  const raw = await r.text();
  if (!r.ok) throw new Error(`OpenRouter ${r.status}: ${raw.slice(0, 300)}`);
  let text = "", audio = "", transcript = "", usage;
  for (const line of raw.split("\n")) {
    if (!line.startsWith("data: ") || line.includes("[DONE]")) continue;
    let j; try { j = JSON.parse(line.slice(6)); } catch { continue; }
    const dl = j.choices?.[0]?.delta;
    if (dl?.content) text += dl.content;
    if (dl?.audio?.data) audio += dl.audio.data;
    if (dl?.audio?.transcript) transcript += dl.audio.transcript;
    if (j.usage) usage = j.usage;
  }
  meter(env, usage, model);
  return collectOutput({ content: text }, { usage, model }, model, audio, transcript);
}

async function askModel(args, env) {
  const { model, prompt, system } = args;
  if (typeof model !== "string" || !model) return toolText("'model' fehlt", true);
  if (prompt !== undefined && typeof prompt !== "string") return toolText("'prompt' muss ein String sein", true);
  let media = Array.isArray(args.media) ? args.media : [];
  if (media.some((m) => !m || typeof m.url !== "string")) return toolText("Jedes media-Element braucht eine 'url'", true);
  media = await Promise.all(media.map(async (m) => {
    if (!m.url.startsWith("github:")) return m;
    const ext = extOf(new URL(m.url));
    const type = m.type || Object.keys(EXT).find((k) => EXT[k].includes(ext));
    if (type === "audio") return { ...m, type };
    const g = await ghRead(env, m.url.slice(7));
    return { ...m, type, url: `data:${g.mime};base64,${toBase64(g.buf)}` };
  }));
  const extra = args.extra && typeof args.extra === "object" && !Array.isArray(args.extra) ? args.extra : {};

  const route = await routeOf(env, model);
  const kinds = await Promise.all(media.map(kindOf));

  if (route === "stt") {
    const ai = kinds.indexOf("audio");
    if (ai < 0) return toolText("STT-Modell braucht ein Audio in 'media'", true);
    const body = { model, input_audio: await loadAudio(env, media[ai].url), ...extra };
    const d = await orFetch(env, "/audio/transcriptions", { method: "POST", body: JSON.stringify(body) });
    return toolText(d.text || "Leeres Transkript", !d.text);
  }
  if (route === "tts") {
    if (!prompt) return toolText("TTS-Modell braucht 'prompt' (zu sprechender Text)", true);
    const r = await orRaw(env, "/audio/speech", { method: "POST", body: JSON.stringify({ model, input: prompt, response_format: "mp3", ...extra }) });
    if (!r.ok) throw new Error(`OpenRouter ${r.status}: ${(await r.text()).slice(0, 300)}`);
    const buf = await r.arrayBuffer();
    return { content: [{ type: "text", text: `Audio erzeugt (${(buf.byteLength / 1024).toFixed(0)} KB)` }, { type: "audio", data: toBase64(buf), mimeType: extra.response_format === "pcm" ? "audio/L16" : "audio/mpeg" }], isError: false };
  }

  if (!prompt && !media.length && !Array.isArray(args.messages)) return toolText("'prompt', 'media' oder 'messages' nötig", true);
  const messages = [];
  if (typeof system === "string" && system) messages.push({ role: "system", content: system });
  const send = async (inlineVideo) => {
    if (Array.isArray(args.messages)) return args.messages;
    if (!media.length) return [...messages, { role: "user", content: prompt }];
    const parts = await Promise.all(media.map((m, i) => buildPart(env, m, kinds[i], inlineVideo)));
    return [...messages, { role: "user", content: [{ type: "text", text: prompt || "Beschreibe/analysiere den Inhalt." }, ...parts] }];
  };
  const hasPlainVideo = media.some((m, i) => kinds[i] === "video" && !isYouTube(checkHttps(m.url)));
  try {
    return await chat(env, model, await send(false), args, extra);
  } catch (e) {
    if (!hasPlainVideo || /OPENROUTER_API_KEY/.test(String(e.message))) throw e;
    return await chat(env, model, await send(true), args, extra); // Fallback: Video als Base64
  }
}

async function listModels(args, env) {
  const q = typeof args.query === "string" ? args.query.toLowerCase() : "";
  const limit = Number.isInteger(args.limit) && args.limit > 0 ? args.limit : Infinity;
  const p = (x) => (x != null && x !== "" ? (parseFloat(x) * 1e6).toFixed(2) : "?");
  let rows;
  if (args.type === "stt" || args.type === "tts") {
    const d = await orFetch(env, args.type === "stt" ? "/audio/transcriptions/models" : "/audio/speech/models", { method: "GET" });
    const arr = Array.isArray(d) ? d : d.data || d.models || [];
    rows = arr.map((m) => (typeof m === "string" ? { id: m } : m)).filter((m) => !q || String(m.id).toLowerCase().includes(q))
      .slice(0, limit).map((m) => `${m.id}${m.name ? " | " + m.name : ""}`);
  } else {
    const d = await orFetch(env, "/models?output_modalities=all", { method: "GET" });
    const has = (m, side, mod) => !mod || (m.architecture?.[side + "_modalities"] || []).includes(String(mod).toLowerCase());
    rows = (d.data || [])
      .filter((m) => (!q || m.id.toLowerCase().includes(q) || (m.name || "").toLowerCase().includes(q)) && has(m, "input", args.input) && has(m, "output", args.output))
      .slice(0, limit)
      .map((m) => `${m.id} | ctx ${m.context_length} | in:${(m.architecture?.input_modalities || []).join("+")} out:${(m.architecture?.output_modalities || []).join("+")} | $${p(m.pricing?.prompt)} in / $${p(m.pricing?.completion)} out je 1M`);
  }
  return toolText(rows.join("\n") || "Keine Treffer");
}

const TEXTY = /text|json|xml|javascript|html|csv|yaml|x-www-form-urlencoded|svg/i;

async function readCapped(r) {
  const reader = r.body?.getReader();
  if (!reader) return new Uint8Array(0);
  const chunks = []; let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    chunks.push(value);
  }
  const out = new Uint8Array(n); let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

const bodyOf = (b, headers) => {
  if (b === undefined || b === null) return undefined;
  if (typeof b === "string") return b;
  if (!headers.has("content-type")) headers.set("content-type", "application/json");
  return JSON.stringify(b);
};

async function openrouterRequest(args, env) {
  if (typeof args.path !== "string" || !args.path.startsWith("/")) return toolText("'path' muss mit / beginnen", true);
  const url = new URL(OR + args.path);
  if (!url.href.startsWith(OR + "/") || url.pathname.includes("..")) return toolText("Ungültiger Pfad", true);
  const method = String(args.method || "GET").toUpperCase();
  if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method)) return toolText("Methode nicht erlaubt", true);
  const h = new Headers();
  const body = method === "GET" ? undefined : bodyOf(args.body, h);
  const r = await orRaw(env, url.pathname.replace(/^\/api\/v1/, "") + url.search, { method, body });
  const ct = (r.headers.get("content-type") || "").split(";")[0].toLowerCase();
  const buf = await readCapped(r);
  if (ct.includes("json") && buf.length < 2e6) { try { const j = JSON.parse(new TextDecoder().decode(buf)); meter(env, j?.usage, j?.model); } catch {} }
  const head = `HTTP ${r.status}`;
  if (/^(audio|image)\//.test(ct) && r.ok) {
    return { content: [{ type: "text", text: `${head} ${ct} ${buf.length} Bytes` }, { type: ct.startsWith("audio") ? "audio" : "image", data: toBase64(buf), mimeType: ct }], isError: false };
  }
  return toolText(`${head}\n${new TextDecoder().decode(buf)}`, !r.ok);
}

async function httpRequest(args) {
  const url = checkHttps(args.url);
  const method = String(args.method || "GET").toUpperCase();
  if (!["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"].includes(method)) return toolText("Methode nicht erlaubt", true);
  const headers = new Headers();
  for (const [k, v] of Object.entries(args.headers && typeof args.headers === "object" ? args.headers : {})) {
    try { headers.set(k, String(v)); } catch { /* ungültiger Header ignorieren */ }
  }
  const body = method === "GET" || method === "HEAD" ? undefined : typeof args.body_base64 === "string" ? b64ToBytes(args.body_base64) : bodyOf(args.body, headers);
  const r = await fetch(url, { method, headers, body, redirect: args.follow_redirects === false ? "manual" : "follow" });
  const ct = r.headers.get("content-type") || "";
  const keep = ["content-type", "content-length", "location", "etag", "last-modified", "set-cookie", "www-authenticate"]
    .map((k) => (r.headers.get(k) ? `${k}: ${r.headers.get(k)}` : null)).filter(Boolean).join("\n");
  const buf = method === "HEAD" ? new Uint8Array(0) : await readCapped(r);
  const mode = args.response;
  const head = `HTTP ${r.status} ${r.statusText}
${keep}`;
  const mt = ct.split(";")[0].trim().toLowerCase();
  if (mode !== "text" && mode !== "base64" && /^(image|audio)\//.test(mt) && buf.length) {
    return { content: [{ type: "text", text: head }, { type: mt.startsWith("audio") ? "audio" : "image", data: toBase64(buf), mimeType: mt }], isError: r.status >= 400 };
  }
  let text;
  if (!buf.length) text = "(leer)";
  else if (mode === "base64" || (mode !== "text" && ct && !TEXTY.test(ct))) text = `[base64, ${buf.length} Bytes]
${toBase64(buf)}`;
  else text = new TextDecoder().decode(buf);
  return toolText(`${head}

${text}`, r.status >= 400);
}

async function callTool(name, args, env) {
  args = args && typeof args === "object" ? args : {};
  if (!TOOL_NAMES.includes(name)) return null;
  if (env.M) env.M.model = String(args.model || args.body?.model || args.path || name).slice(0, 80);
  if (args.extra) args = { ...args, extra: await resolveRefs(env, args.extra) };
  if (args.messages) args = { ...args, messages: await resolveRefs(env, args.messages) };
  if (args.body && typeof args.body === "object") args = { ...args, body: await resolveRefs(env, args.body) };
  let res;
  if (name === "openrouter_request") res = await openrouterRequest(args, env);
  else if (name === "http_request") res = await httpRequest(args);
  else if (name === "ask_model") res = await askModel(args, env);
  else if (name === "file_put") return filePut(args, env);
  else if (name === "file_get") return fileGet(args, env);
  else res = await listModels(args, env);
  return saveOutputs(env, res, args.save_to);
}

async function handleRpc(msg, env) {
  const { id, method, params } = msg || {};
  if (id === undefined) return null; // Notification
  switch (method) {
    case "initialize":
      return { jsonrpc: "2.0", id, result: { protocolVersion: PROTOCOL, capabilities: { tools: {} }, serverInfo: { name: "openrouter-mcp", version: "3.2.0" } } };
    case "ping":
      return { jsonrpc: "2.0", id, result: {} };
    case "tools/list":
      return { jsonrpc: "2.0", id, result: { tools: TOOLS } };
    case "tools/call": {
      const known = TOOL_NAMES.includes(params?.name);
      const u = known && env.KV ? await usageOf(env.KV, env.ID) : null;
      const hit = u ? limitHit(u) : "";
      if (hit) return { jsonrpc: "2.0", id, result: toolText(`Limit erreicht: ${hit}. Im Dashboard ändern oder warten.`, true) };
      try {
        const r = await callTool(params?.name, params?.arguments, env);
        if (!r) return { jsonrpc: "2.0", id, error: { code: -32602, message: `Unbekanntes Tool: ${params?.name}` } };
        if (u) await recordUsage(env, u, params.name, !!r.isError);
        return { jsonrpc: "2.0", id, result: r };
      } catch (e) {
        if (u) await recordUsage(env, u, params.name, true);
        return { jsonrpc: "2.0", id, result: toolText(String(e.message || e), true) };
      }
    }
    default:
      return { jsonrpc: "2.0", id, error: { code: -32601, message: `Methode nicht unterstützt: ${method}` } };
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health") return new Response("ok");
    if (url.pathname === "/" && request.method === "GET") return new Response(PAGE, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'" } });
    if (url.pathname === "/signup" || url.pathname === "/signup-info" || url.pathname === "/account/delete") return handleAccountApi(request, url, env);
    if (url.pathname === "/api/state" || url.pathname === "/api/limits" || url.pathname === "/api/credentials") return handleDash(request, url, env);
    if (url.pathname !== "/mcp" && !url.pathname.startsWith("/mcp/")) return new Response("Not found", { status: 404 });
    const acct = await accountFor(request, url, env);
    if (!acct) return json({ error: "unauthorized" }, 401, { "www-authenticate": "Bearer" });
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { allow: "POST" } });

    const raw = await request.text();
    let body;
    try { body = JSON.parse(raw); } catch { return rpcError(null, -32700, "Parse error"); }

    if (Array.isArray(body)) {
      const out = (await Promise.all(body.map((m) => handleRpc(m, acct)))).filter(Boolean);
      return out.length ? json(out) : new Response(null, { status: 202 });
    }
    if (!body || body.jsonrpc !== "2.0" || typeof body.method !== "string") return rpcError(body?.id ?? null, -32600, "Invalid Request");
    const res = await handleRpc(body, acct);
    return res ? json(res) : new Response(null, { status: 202 });
  },
};
