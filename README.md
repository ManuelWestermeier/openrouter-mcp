# openrouter-mcp

Eigener MCP-Server auf Cloudflare Workers. Verbindet claude.ai / Claude Code mit OpenRouter (alle Modelle: Text, Audio, Video, Bild) plus allgemeinem HTTP-Proxy. Mehrere Accounts möglich: Der Account-Schlüssel ist der SHA-256-Hash des OpenRouter-Keys.

```
claude.ai / Claude Code
   │  https://<worker>/mcp/<token>
   ▼
Worker ── KV (AES-GCM: OpenRouter-Key + GitHub-Token pro Account)
   ├─► OpenRouter   (Key des Accounts)
   └─► GitHub       (Dateiaustausch, Token des Accounts)
```

## Tools

- `ask_model` – Text, TTS, STT; wählt den Endpunkt automatisch
- `list_models` – Modelle und Anbieter
- `openrouter_request` – beliebiger OpenRouter-Endpunkt
- `http_request` – allgemeiner HTTP-Proxy (OpenRouter-Key wird nie mitgesendet)
- `file_put` – Datei (Base64 oder Text) in ein GitHub-Repo schreiben (Claude → OpenRouter)
- `file_get` – Datei aus GitHub lesen (OpenRouter → Claude): Audio/Bild als Medium, Text als Text, sonst Base64 (max. 1 MB inline)
- Ausgabe in GitHub speichern: Parameter `save_to {repo, path, branch, message}` bei jedem Tool
- Eingabe aus GitHub: `github:owner/repo/pfad[@ref]` als Medien-URL, `@github:` / `@github-data:` als Platzhalter

Dateiaustausch, Beispiel Stimmklon:

```
Claude ──file_put──► GitHub-Repo ◄──save_to── OpenRouter
   │                    │ ▲
   │                    ▼ │
   └─ ask_model (media: github:owner/repo/voice/a.wav)
Claude ◄──file_get── GitHub-Repo (Ergebnis-Audio)
```

Das GitHub-Token ist beim Anlegen des Accounts Pflicht (Dateiaustausch läuft darüber).

## In claude.ai einbinden

Was in den Dialog gehört:

| Feld | Wert |
|---|---|
| Name | `OpenRouter` (frei) |
| URL | `https://openrouter-mcp.mxw.workers.dev/mcp/<token>` |
| Auth | keine. OAuth-Client-ID und -Secret leer lassen. Das Token steckt in der URL. |

`<token>` = SHA-256-Hash deines OpenRouter-Keys. Du bekommst die fertige URL (mit Token) angezeigt, sobald du auf https://openrouter-mcp.mxw.workers.dev/ einen Account anlegst. Dort kopieren, nicht selbst bauen.

Schritte:

1. Account anlegen (Abschnitt „Als Nutzer“) und die angezeigte Connector-URL kopieren
2. claude.ai → Einstellungen → Connectors → „Benutzerdefinierten Connector hinzufügen“
3. Name und URL aus der Tabelle eintragen, OAuth-Felder leer lassen, speichern
4. Neuen Chat öffnen, Connector über das „+“-Menü aktivieren
5. Nach Code-Updates: Connector entfernen und neu hinzufügen, damit neue Tools erscheinen

Claude Code:

```
claude mcp add --transport http openrouter https://<worker>.workers.dev/mcp/<token>
```

Statt Pfad-Token geht auch der Header `Authorization: Bearer <token>`.

Die URL ist das Passwort. Nicht weitergeben.

## Als Nutzer: Startseite und Dashboard

Startseite des Workers öffnen. Die Seite führt in 4 Schritten: OpenRouter-Key, GitHub-Token, Connector in claude.ai einbauen, Testen. Danach erscheint alles auf einer Seite:

- Connector-URL zum Kopieren
- Nutzung: heute, Monat, gesamt (Aufrufe, Kosten, Tokens), Modelle, letzte Aufrufe
- Limits: $ pro Tag, $ pro Monat, Aufrufe pro Tag. Leer = kein Limit. Bei Überschreitung antwortet der Server mit „Limit erreicht“.
- Zugangsdaten ändern: neuer OpenRouter-Key und/oder neues GitHub-Token, die Connector-URL bleibt gleich
- Abmelden / Account löschen (löscht auch die Nutzungsdaten)

Der Browser merkt sich den Zugang. Wiederkehrend öffnest du einfach die Startseite. Auf einem anderen Gerät: `https://<worker>/#<token>` (Fragment geht nie an den Server).

Hinweise:
- Kosten stammen aus der `usage`-Angabe in OpenRouter-Antworten. Fehlt sie (z. B. manche Audio-Modelle), zählen nur Aufrufe, und $-Limits greifen dafür nicht.
- Zähler und Limits liegen in KV, Lesen/Schreiben ist nicht atomar. Bei vielen parallelen Aufrufen sind sie näherungsweise genau.
- Der Owner-Zugang (`MCP_TOKEN`) hat ebenfalls Dashboard und Limits, ist aber nicht löschbar.

## Als Betreiber: selbst deployen

Voraussetzung: Cloudflare-Account, Node.js, Wrangler.

```
npm i -g wrangler
wrangler kv namespace create ACCOUNTS
```

ID in `wrangler.jsonc` eintragen:

```
"kv_namespaces": [{ "binding": "ACCOUNTS", "id": "<KV-ID>" }]
```

Secrets setzen:

```
openssl rand -base64 32 | wrangler secret put ENC_KEY    # Pflicht, Schlüssel für die Verschlüsselung
wrangler secret put MCP_TOKEN            # eigener Owner-Token
wrangler secret put OPENROUTER_API_KEY   # Key für den Owner-Zugang
wrangler secret put GITHUB_TOKEN         # Token für den Owner-Zugang
wrangler secret put SIGNUP_CODE          # optional: Einladungscode für Signup
wrangler deploy
```

`ENC_KEY` nie ändern oder verlieren, sonst sind gespeicherte Accounts unlesbar.

## Sicherheit

- Keys liegen verschlüsselt im KV. Der Betreiber kann sie trotzdem entschlüsseln.
- Wer die URL kennt, nutzt den Account (inklusive Guthaben und GitHub-Zugriff).
- Signup ohne `SIGNUP_CODE` ist offen. Der Code hat kein Rate-Limit, also lang genug wählen.
- Der Worker setzt keine eigenen Limits. Grenzen: Worker-CPU/RAM, OpenRouter, Client-Timeouts.

## Tests

`node test3.mjs` … `node test8.mjs` (Mock-Umgebung, kein Netzwerk nötig).
