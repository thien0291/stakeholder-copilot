# Research: an honest, stakeholder-aware meeting copilot

> **Snapshot: 12 December 2026.** Products in this space change every month. Re-check the linked
> sources before relying on a detail. Anything marked *(vendor claim)* comes from the product's own
> pages and was not tested by us.

## 1. The question

People who build things (engineers, analysts, designers) are often asked questions in meetings by
stakeholders: about dates, cost, risk or scope. The honest answer is often buried in documents. It
may need a quick calculation, or depend on what *that particular person* cares about. Under
pressure, the answer comes out too long, too deep, or framed from the builder's point of view
instead of the asker's.

Apps like Cluely show that a *listen → understand → suggest an answer* loop is easy to build today.
This research asks:

1. Is there an **open-source** version of that loop we can reuse?
2. Has anyone built one that knows **who is in the room**, knows **your project**, and **coaches you** over time?
3. Can it run on top of **Claude Code** and a personal **Claude subscription**?

## 2. How every live meeting assistant works

| Part | Job | Typical options |
|---|---|---|
| **Capture** | Get the audio (sometimes the screen) | Mic + system audio on your laptop, or a bot that joins the call |
| **Transcribe** | Speech → text, ideally with speaker names | On-device Whisper / Parakeet, or a cloud speech API |
| **Think** | Turn the latest question + context into an answer | Any LLM API, local models, or an agent such as Claude Code |
| **Show** | Put the answer in front of you | Always-on-top overlay, side window, phone |

Capture, transcription and overlays are now commodities. The hard part that creates the value is
the **context** in the *think* step:

- what the asker cares about
- the project's real numbers
- how *you* tend to answer, and how to do it better

## 3. What already exists

### 3.1 Built into Claude: Claude Meetings (beta)

- Launched in beta on **12 Nov 2026** for **Team and Enterprise** plans only (not Pro, Max or Ultra).
  Google Meet only for now; other platforms are "coming soon".
- Claude joins the call as a **visible participant** and posts a notice. You can ask it questions by
  saying "Claude…" or by typing in the Meet chat. Its replies in the Meet chat are **visible to
  everyone**. A meeting page, shared inside your organization, shows the live transcript and anything
  Claude made.
- After the call, the meeting page has notes, a summary, action items and the transcript. It keeps
  the transcript, summary and screen descriptions, **not audio**.
- It can use each attendee's connected tools, with that person's permission. Nothing official says
  it can reach Claude Code projects.

**Fit:** the honest, built-in choice for teams that use Google Meet. It is an assistant for the
*room*, not a private coach, and it doesn't know your local project files.

### 3.2 Commercial live assistants

- **Cluely**: a desktop overlay for Mac and Windows that listens to the meeting, watches your screen
  and suggests answers in real time. It is now marketed as a meeting assistant, and being
  "undetectable" is still its core premium feature. Review sites list it at roughly $20–40/month. It
  is closed source and uses its own models.

### 3.3 Cluely-style overlays you can download

| Project | What it is | Works with Claude? | Watch out for |
|---|---|---|---|
| [Pluely](https://github.com/iamsrikanthnani/pluely) | Very small Tauri overlay. Hears mic + system audio. Custom prompts with knowledge files | Can use AI command-line tools you already have, **including Claude Code**. Also API providers | Version 1+ ships as **closed-source** binaries; the older GPL-3 code stays in the history |
| [Natively](https://github.com/Natively-AI-assistant/natively-cluely-ai-assistant) | Electron overlay. Mic and system audio as separate channels. Local vector search over past meetings. Your notes added to live prompts | Claude API key, OpenAI-compatible or custom endpoints, Ollama | **Source-available** personal-use license. MCP server and some context features are paid |
| [Free Cluely](https://github.com/Prat011/free-cluely) | Electron overlay | Gemini and Ollama only | The author says maintenance time is limited |
| Glass (Pickle) | Was a popular open-source meeting assistant | — | Its original repository returned *404* when we checked |

**Takeaway:** these tools give you **capture + overlay**. None of them keep per-person stakeholder
profiles, or work from your project folder the way Claude Code does. Pluely's "connect a CLI"
option is the closest bridge to Claude Code.

### 3.4 Local notetakers and recorders

- **[Meetily](https://github.com/Zackriya-Solutions/meetily)**: popular (~33k stars), MIT license, Tauri + Rust. Transcribes on your device
  with Whisper or Parakeet. Summarizes with Ollama, Claude, or any OpenAI-compatible API. Not an
  overlay. MCP, CLI and webhooks are in the paid tier.
- **[screenpipe](https://github.com/screenpipe/screenpipe)**: records mic + system audio (and the screen) locally, with no bot. Uses local
  Whisper or Deepgram. It plugs into Claude Code with one command:
  `claude mcp add screenpipe -- npx -y screenpipe-mcp@latest`. Its license is source-available:
  free for personal, non-commercial use, while commercial use needs a license.

### 3.5 Meeting bots with live transcripts and MCP

- **[Vexa](https://github.com/Vexa-ai/vexa)** (Apache-2.0): a self-hostable bot for Google Meet, Teams and Zoom. Gives real-time,
  speaker-attributed transcripts and an MCP endpoint. The hosted option is billed per bot hour.
- **[joinly](https://github.com/joinly-ai/joinly)** (MIT): a browser-based bot with MCP tools such as `get_transcript` and
  `get_participants`, plus a live transcript feed. Speaker attribution is still on its roadmap.
- Bots can't hear in-room meetings, and everyone can see them. Being visible is fine, because
  honesty is the point.

### 3.6 Bringing notes into Claude after the meeting

- **Granola, Zoom, Fathom, Read AI and Grain** have connectors in Claude's directory. Zoom's connector
  gives Claude transcripts, AI summaries, next steps and recordings, and works in Claude Code and
  Cowork too. All of these work **after** the meeting, not live.

### 3.7 Live communication coaches

- **Hedy** (real-time talking points, negotiation mode), **Poised** (live feedback on how you speak),
  **Empy.ai** (macOS; warns when you talk too much or when your answer doesn't match the question),
  **LIVE AI Coach** for Zoom.
- None of them know your project or your stakeholders.

### 3.8 Stakeholder intelligence

- Sales tools write pre-meeting briefs on **external** attendees from public data: Airtop's
  DISC briefing template, Brief My Meeting, WhiteBridge, SuperNotes.
- Research supports the idea: an EMNLP 2024 industry paper pulled participant traits (such as project
  interests and knowledge level) out of meetings to personalize summaries, and reported noticeably
  more informative results.
- **We found nothing** that keeps a living profile of your *internal* stakeholders, built from your
  own meetings.

## 4. Gap analysis

| Need | Covered today? |
|---|---|
| Live transcript | ✅ Many tools (screenpipe, Meetily, bots, Claude Meetings) |
| Overlay or side window | ✅ Pluely, Natively, Cluely |
| Answers grounded in *your project's* files | 🟡 Partly: Natively (past meetings), Pluely (knowledge files), Claude Meetings (connected tools) |
| Per-stakeholder profiles that improve after every meeting | ❌ No |
| Answers framed for *the person who asked* | ❌ No (only generic "talking points") |
| Coaching on *your answers* over time | 🟡 Partly: speaking-style coaches only, nothing on whether the answer met the asker's need |
| Runs on Claude Code + your own Claude login | ❌ No (only Pluely's CLI bridge) |

## 5. Claude Code and the Claude subscription

*Not legal advice. Read the linked pages yourself.*

**What the rules say (December 2026):**

- ✅ **Allowed:** your own scripts that call `claude -p` while you are signed in with your plan.
  Anthropic's help center says this counts against your plan's limits. The legal page says
  advertised limits assume ordinary, individual use of Claude Code and the Agent SDK. Using Claude
  Code interactively with MCP servers is normal use.
- 🟡 **Unclear:** a third-party app that drives *your installed* Claude Code CLI (for example
  Pluely). The legal page doesn't cover this case directly. It forbids apps that offer Claude.ai
  login, collect or pass through your credentials, or route requests through your plan on behalf of
  other users.
- ❌ **Not allowed:** putting subscription login tokens into third-party tools or "harnesses".
  Anthropic made this explicit in February 2026.
- 💡 **Simple alternative:** an API key. Since an October 2026 update, Max, Ultra and Team plans include
  a monthly API credit (Max $100, Ultra $200, Team $20–$100 per seat, pooled), claimed by linking a
  Console organization. Pro isn't eligible.

**Claude Code features this project relies on** (checked against the CLI reference and Claude Code 2.1.x):

- `claude -p --output-format stream-json --verbose --include-partial-messages` streams the answer as
  it is written, which is enough for a live cue card.
- `--tools` and `--allowedTools` limit a run to read-only tools. `--model` picks Opus, Sonnet or Haiku
  for each job. `--permission-mode acceptEdits` lets prep/debrief edit files in the workspace only.
- `--input-format stream-json` keeps one session open for many questions (planned, for faster follow-ups).
- **Channels** (research preview) let an MCP server push events into a running, interactive session,
  and Claude can reply through it. Custom channels need `--dangerously-load-development-channels`, and
  on Team/Enterprise plans an admin must turn channels on (planned).
- **Skills** in `.claude/skills/` package workflows you repeat (`/prep`, `/ask`, `/debrief`).

## 6. Recommendation

Build a thin, honest layer instead of another overlay:

1. **Brain = a Claude Code workspace.** It holds `CLAUDE.md` with your answer rules, one file per
   stakeholder in `stakeholders/`, `facts.md`, and three skills.
2. **Ears = any transcript source** that can write to a text file. You can also skip it and just type
   the question.
3. **Face = a local cue card** that streams a short answer framed for the asker.
4. Use **Opus** where depth matters (prep, debrief) and **Haiku or Sonnet** live, where speed matters.
5. Expect most of the value from **preparation and debriefs**. Treat live answers as a safety net.

This is what `stakeholder-copilot` v0.1 implements. See [requirements](requirements.md) and
[architecture](architecture.md).

## 7. Risks and open questions

- **Latency:** a few seconds at best, and longer if Claude has to read documents. Keep `facts.md` short.
- **Consent and policy:** tell people you use an AI note-taker, and check your company's rules before
  sending meeting content to any cloud service. See [privacy and consent](privacy-and-consent.md).
- **Personal data:** profiles describe colleagues. Keep them professional and private.
- **Vendor claims** (stealth, accuracy, speed) were not tested.
- **Prices and plans** change often.

## Sources

**Claude**
- Claude Meetings: [help article](https://support.claude.com/en/articles/18325154-use-claude-meetings) · [announcement](https://claude.com/resources/articles/claude-meetings) · [changelog](https://claude.com/changelog/claude-meetings-beta)
- Subscription rules: [Claude Code legal and compliance](https://code.claude.com/docs/en/legal-and-compliance) · [Use the Agent SDK with your Claude plan](https://support.claude.com/en/articles/15036540-use-the-agent-sdk-with-your-claude-plan) · [Monthly API credits](https://support.claude.com/en/articles/17154008-monthly-api-credits-for-max-ultra-and-team-plans) · [The Register, Feb 2026](https://www.theregister.com/2026/02/20/anthropic_clarifies_ban_third_party_claude_access)
- Claude Code: [CLI reference](https://code.claude.com/docs/en/cli-reference) · [Channels](https://code.claude.com/docs/en/channels) · [Channels reference](https://code.claude.com/docs/en/channels-reference)

**Live assistants and overlays**
- Cluely: [fast.io review](https://fast.io/resources/cluely-ai-review-2026/) · [Dupple comparison](https://dupple.com/learn/cluely-alternatives)
- [Pluely](https://github.com/iamsrikanthnani/pluely) · [Natively](https://github.com/Natively-AI-assistant/natively-cluely-ai-assistant) · [Free Cluely](https://github.com/Prat011/free-cluely) · [Glass](https://github.com/pickle-com/glass) (404 when checked)

**Transcripts, bots and connectors**
- [Meetily](https://github.com/Zackriya-Solutions/meetily) · [screenpipe](https://github.com/screenpipe/screenpipe) · [Vexa](https://github.com/Vexa-ai/vexa) · [joinly](https://github.com/joinly-ai/joinly)
- [Granola connector](https://claude.com/marketplace/connectors/granola) · [Zoom for Claude](https://developers.zoom.us/docs/mcp/plug-ins-and-connectors/claude-connector/) · [Fathom](https://claude.com/connectors/fathom) · [Read AI](https://claude.com/connectors/read-ai) · [Grain](https://claude.com/connectors/grain)

**Coaching and stakeholder intelligence**
- [Hedy (TechRepublic)](https://www.techrepublic.com/article/hedy-ai-meeting-assistant/) · [Poised](https://www.producthunt.com/products/poised) · [Empy.ai](https://www.producthunt.com/posts/empy-ai) · [LIVE AI Coach for Zoom](https://marketplace.zoom.us/apps/iQNesQzgRpKYKumh18TRtQ)
- [Airtop attendee briefing](https://www.airtop.ai/templates/automated-meeting-attendee-intelligence-briefing) · [WhiteBridge](https://workspace.google.com/marketplace/app/whitebridgeai/1024616678748) · [SuperNotes](https://docs.superoffice.com/integrations/supernotes/before-meeting.html)
- [Personalized meeting summarization (EMNLP 2024 industry track)](https://aclanthology.org/2024.emnlp-industry.69.pdf)
- Reference design: [AWS Live Meeting Assistant](https://aws.amazon.com/blogs/machine-learning/live-meeting-assistant-with-amazon-transcribe-amazon-bedrock-and-strands-agents/)
