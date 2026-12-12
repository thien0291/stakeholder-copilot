# Architecture

stakeholder-copilot has three parts: **Ears → Brain → Face**.

- **Ears** produce a transcript. Any tool can be the ears, and so can you, by typing.
- **Brain** is a normal Claude Code workspace: plain Markdown files plus three skills.
- **Face** is a small local web page, the *cue card*, served by a zero-dependency Node.js server.

```mermaid
flowchart LR
  subgraph EARS["Ears (pluggable)"]
    mic["Mic + system audio tool<br/>(screenpipe, Meetily, …)"]
    bot["Meeting bot<br/>(Vexa, joinly)"]
    paste["Paste captions / type"]
  end
  live[("transcripts/live.txt")]
  mic --> live
  bot --> live
  paste --> live

  subgraph FACE["Face: cue card on localhost"]
    ui["Browser page<br/>people cards · ask box · answer"]
    srv["Node server<br/>127.0.0.1 only"]
  end
  live --> srv
  ui <--> srv

  subgraph BRAIN["Brain: your Claude Code workspace"]
    rules["CLAUDE.md<br/>answer rules"]
    people["stakeholders/*.md"]
    facts["facts.md"]
    skills[".claude/skills<br/>prep · ask · debrief"]
  end
  srv -- "claude -p (read-only tools)" --> BRAIN
  BRAIN -- "streamed answer" --> srv
```

## Live meetings (v0.2)

The browser extension is the default ears for online calls. Its content scripts read the caption
text and speaker names that Google Meet and Teams (web) already show, and turn in-place edits into
utterances. Each utterance is sent as partial while it's being spoken, then as final after
2.5 seconds of silence. The extension's background script posts them to `POST /api/ingest`.

| Piece | File | Job |
|---|---|---|
| Caption tracker | `extension/content/captions-core.js` | Partial and final utterances, batching, heartbeat |
| Meet adapter | `extension/content/meet.js` | Caption region, speaker and text, captions on with "c" |
| Teams adapter | `extension/content/teams.js` | `data-tid` author and caption text, captions toggle |
| Live meeting | `src/live.js` | Lines and partials, your own lines, archive on a new meeting, `live.meta.json` |
| Orchestrator | `src/copilot.js` | Answer cards (typed and automatic), live read, prep, debrief, people, settings, project |
| Projects | `src/projects.js` | Recent Claude Code projects from `~/.claude.json` |
| Live read | `src/insights.js` | Small custom system prompt, JSON out, parsed and validated |

The cue card receives everything live over `GET /api/events` (server-sent events).

**The connected project** is passed to Claude as `--add-dir <project>`, with
`CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1` so its CLAUDE.md is loaded. Every call uses
`--permission-mode dontAsk`:

- Live answers start with a quick pass that has no tools at all. Only the project search after it
  has Read, Grep and Glob.
- Prep and debrief are also allowed `Edit(//<workspace>/**)` and `Write(//<workspace>/**)`, so the
  project stays read-only.

## The three moments

| Moment | Skill | Model (default) | Tools Claude may use | Output |
|---|---|---|---|---|
| Before | `/prep` | `opus` | Read, Grep, Glob, Edit, Write (workspace only) | `meetings/YYYY-MM-DD-<slug>-brief.md` |
| During | `/ask` | `haiku` | None in the quick pass; Read, Grep, Glob in the project search | An answer card in the browser or terminal |
| After | `/debrief` | `opus` | Read, Grep, Glob, Edit, Write (workspace only) | Debrief file, updated profiles, a new `coaching-log.md` row |

All three work in two ways:

- **Inside Claude Code**: open the workspace with `claude` and type `/prep`, `/ask` or `/debrief`.
- **From the CLI or cue card**: they run `claude -p` in the workspace, giving it the skill text plus your input.

## Live ask, step by step

```mermaid
sequenceDiagram
  participant U as You
  participant C as Cue card (browser)
  participant S as Local server
  participant CC as claude -p
  U->>C: types "budget?" (or presses Enter on an empty box)
  C->>S: POST /api/ask (question, who, use transcript)
  S->>S: load ask skill, facts.md, my notes, project brief, today's prep brief,<br/>asker's profile, last N transcript lines
  S->>CC: quick pass: prompt via stdin, no tools, one turn
  CC-->>S: stream-json events
  S-->>C: server-sent events: text, done
  opt the quick card says "not in my notes" (or you press Search the project)
    S->>CC: project search: --tools Read,Grep,Glob, --add-dir your project
    CC-->>S: stream-json events
    S-->>C: deep, text, tool, done
  end
  C-->>U: Heard as / They want to know / Say / How to say it / If they push / Source
```

Everything the quick pass needs is already in the prompt, so most answers need one call and no file
reads. Most of the remaining time is the model thinking before it writes: **Answer speed** in
Settings picks Haiku at low effort (Balanced), Haiku 4.5 with thinking off (Fastest), or the full
default (Thorough).

**In the room:** the cue card page itself can listen through the microphone with the browser's
speech recognition (`SpeechRecognition`), and posts what it hears to `/api/ingest` as platform
`room`. The browser can't tell voices apart, so you tap who is speaking.

## Workspace layout

Created by `stakeholder-copilot init <folder>`. Keep it **outside** this code repository, and never
commit it to a public repo.

```text
my-meetings/
├── CLAUDE.md             who you are + answer rules (read by Claude Code automatically)
├── copilot.config.json   your name in transcripts, transcript path, models per task
├── facts.md              numbers and status worked out ahead of time (keep it one screen)
├── stakeholders/
│   ├── _template.md      copy this for each person
│   └── maya-chen.md      one profile per person
├── meetings/             briefs and debriefs
├── transcripts/          raw transcripts; live.txt is the current meeting (git-ignored)
├── coaching-log.md       one row per meeting, added by /debrief
└── .claude/skills/       prep · ask · debrief (SKILL.md each)
```

### Stakeholder profile schema

Front matter (all optional except `name`):

| Field | Values | Used for |
|---|---|---|
| `name` | text | Matching "who asked" |
| `role` | text | Card + framing |
| `cares_about` | list, for example `[date, cost, risk]` | Framing the answer |
| `measured_on` | text | What success means for them |
| `detail_level` | `headline` · `summary` · `deep` | How long the answer should be |
| `preferred_format` | text | For example "one number + recommendation" |
| `influence`, `interest` | `high` · `medium` · `low` | Power/interest grid |
| `stance` | `supportive` · `neutral` · `skeptical` · `unknown` | Card colour + prep |

Body sections the tools read: `## Context`, `## What they usually ask`, `## Open concerns`,
`## How to answer them`, `## History` (dated, newest last).

### Transcript format

One line per utterance. Timestamp and speaker are optional:

```text
[10:03:05] Tom Okafor: Are we still inside the fifty thousand?
[10:03:12] Me: So the forecast model has several components…
```

## Configuration

`copilot.config.json` in the workspace:

```json
{
  "me": "Me",
  "transcriptFile": "transcripts/live.txt",
  "askTranscriptLines": 20,
  "models": { "ask": "haiku", "prep": "opus", "debrief": "opus" }
}
```

Model values are Claude Code model aliases (`haiku`, `sonnet`, `opus`, …) or full model names.

## Security model

| Threat | Mitigation |
|---|---|
| Another website calls the local server (CSRF) | Each server run creates a random token and puts it in the page. Every API call must send it. The server sends no CORS headers, and POSTs must be JSON. |
| DNS rebinding | Requests whose `Host` isn't `127.0.0.1:<port>`, `localhost:<port>` or `[::1]:<port>` are rejected. |
| Remote access | The server only listens on 127.0.0.1. |
| Script injection in the page | Strict Content-Security-Policy, no inline scripts, all text inserted with `textContent`. |
| Shell injection | `claude` is started without a shell. User text goes through **stdin**, never the command line. |
| Prompt injection from what people say in meetings | Transcripts are wrapped in `<transcript>` tags and labelled as data. Live asks get read-only tools, no shell, no web, and no MCP servers (`--strict-mcp-config`). |
| Credentials | The tool never touches Claude credentials. The official CLI uses its own login. |

## Latency budget (rough)

| Step | Time |
|---|---|
| Start `claude -p` | ~1–2 s |
| First words from a fast model | ~1–3 s |
| Each file read (if needed) | ~1–3 s |

Keep `facts.md` short and current, so most answers need no file reads at all.
v0.2 plans a persistent session to remove the start-up cost.

## Code map

| Path | Purpose |
|---|---|
| `bin/stakeholder-copilot.js` | CLI entry |
| `src/cli.js` | Argument parsing and commands |
| `src/server.js` | Cue card server (static UI + JSON API + server-sent events) |
| `src/claude.js` | Starts `claude -p`, parses `stream-json` |
| `src/prompts.js` | Builds the ask, prep and debrief inputs |
| `src/stakeholders.js` | Front matter + section parsing for profiles |
| `src/transcript.js` | Reads and appends `live.txt` |
| `src/workspace.js` | `init`, finding the workspace, reading skills and facts |
| `src/doctor.js` | Environment checks |
| `ui/` | Cue card page (plain HTML, CSS, JavaScript) |
| `template/` | What `init` copies into a new workspace |
| `examples/demo-workspace/` | Fictional demo data |
| `whiteboard/index.html` | Offline whiteboard of the idea |
