# stakeholder-copilot

**An honest, open-source meeting copilot built on Claude Code.** Know who's in the room and what they
care about, give the answer first, and get a little better after every meeting.

[![CI](https://github.com/thien0291/stakeholder-copilot/actions/workflows/ci.yml/badge.svg)](https://github.com/thien0291/stakeholder-copilot/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

> **This is not a cheating tool.** It has no stealth mode and no hidden overlay. Tell people you use an
> AI note-taker. See [privacy and consent](docs/privacy-and-consent.md).

## New in 0.3: faster, more tactful, and in the room

- **Faster answers:** each card starts from what's already in the prompt (your notes, `facts.md`,
  the project brief and today's prep brief) and searches the project only when that isn't enough.
  First words in about 7 to 10 seconds, or about 2 seconds with **Fastest**.
- **Tactful cards:** every card says what the asker really wants to know, the answer at their level,
  and one tip on how to say it to this person (what to acknowledge first, what to skip).
- **Wrap up:** a nudge when you've talked for about 75 words without a break; the debrief coaches you
  on it.
- **In-person meetings:** **Listen in the room** uses the browser's speech recognition when there's
  no call. You tap who is speaking.

## New in 0.2: live Google Meet and Teams (PoC)

- **Captions in:** a small browser extension reads the meeting's own captions, with speaker names,
  from Google Meet and Teams (web) and sends them only to your cue card on `127.0.0.1`.
- **Your Claude Code project:** connect any project and Claude answers from its files and its
  `CLAUDE.md`, read-only.
- **Live help:**
  - an answer card is ready when someone asks you a question
  - a live read shows what each person cares about right now, plus a coaching tip
  - people are added to the room as they speak
- **Prep and Debrief tabs:** write the brief before the call; after it, end the meeting and get the
  debrief, with profiles and the coaching log updated.

Setup takes about five minutes: [docs/poc.md](docs/poc.md).

## Why

Engineers and other builders often get short questions from stakeholders, such as *"Will it fit the
budget?"* or *"Are we still on for January?"*. The answer is somewhere in the documents, or needs a
quick calculation, or depends on what that person cares about. Under pressure, it comes out long,
deep in detail and in engineer terms.

stakeholder-copilot keeps **one profile per stakeholder** and **your project's key facts** in a
plain-text Claude Code workspace. It helps at three moments:

| Moment | Tool | What you get |
|---|---|---|
| Before the meeting | `/prep` | A one-page brief: the likely questions from each person, two-line answers, and the numbers already worked out |
| During the meeting | cue card or `/ask` | An answer card in seconds: **Say**, **Why it lands**, **If they push**, **Source** |
| After the meeting | `/debrief` | Decisions and action items, updated profiles, and coaching on your own answers |

## How it works

```mermaid
flowchart LR
  ears["Ears<br/>any transcript source,<br/>or just type"] --> live[("transcripts/live.txt")]
  live --> card["Face: cue card<br/>localhost page"]
  card -- "claude -p, read-only" --> brain["Brain: your Claude Code workspace<br/>CLAUDE.md · stakeholders/ · facts.md · skills"]
  brain -- "streamed answer card" --> card
```

- **Brain:** a normal Claude Code workspace made of Markdown files you can read and edit.
- **Ears:** pluggable. Paste captions, type a few words, or point any notetaker at `live.txt`.
  See [feeding a transcript](docs/ears.md).
- **Face:** a small web page served only to your own machine (`127.0.0.1`). It talks to Claude only
  through the official `claude` CLI, signed in as you.

More detail: [live meetings PoC](docs/poc.md) · [architecture](docs/architecture.md) ·
[requirements](docs/requirements.md) · [the research behind it](docs/research.md).

## Quick start

You need **Node.js 20+** and **[Claude Code](https://code.claude.com/docs)**, signed in:

```bash
claude auth login
```

Then try the fictional demo (Project Atlas, with Maya, Tom and Priya):

```bash
git clone https://github.com/thien0291/stakeholder-copilot.git
```

```bash
cd stakeholder-copilot && npm run demo
```

This creates `demo-workspace/` and opens the cue card at <http://127.0.0.1:4317>. Mark who's in the
room, then press **Enter** on an empty box: the copilot answers the latest question in the demo
transcript.

### Your own workspace

```bash
npm link
```

```bash
stakeholder-copilot init ~/my-meetings
```

`npm link` makes the `stakeholder-copilot` command available everywhere. Without it, run
`node bin/stakeholder-copilot.js` from this folder instead. After `init`:

1. Fill in **About me** in `CLAUDE.md`.
2. Put the numbers people ask about in `facts.md`, and keep it to one screen.
3. Copy `stakeholders/_template.md` to `stakeholders/<name>.md` for each person.
4. Run `stakeholder-copilot doctor --workspace ~/my-meetings` to check everything.

Keep the workspace private. It holds notes about real people. Never push it to a public repository.

## Daily use

**Before the meeting.** Open the workspace in Claude Code and run the prep skill:

```bash
cd ~/my-meetings && claude
```

Then type `/prep Weekly sync with Tom and Maya: budget and launch date`. Without opening Claude Code:
`stakeholder-copilot prep agenda.md`.

**During the meeting:**

```bash
stakeholder-copilot serve --workspace ~/my-meetings --open
```

Mark who's in the room, type three words of the question (or leave the box empty to use the
transcript), and press **Enter**. Clicking a person card marks them as the one asking.

**After the meeting.** Save the transcript, then:

```bash
stakeholder-copilot debrief transcripts/2026-12-12-weekly.txt --workspace ~/my-meetings
```

## Commands

| Command | What it does |
|---|---|
| `init [folder] [--demo]` | Create a workspace from the template (never overwrites files) |
| `serve [--port 4317] [--open]` | Start the cue card |
| `ask ["question"] [--who name] [--no-transcript]` | One answer card in the terminal |
| `prep <file or "text">` | Write a meeting brief to `meetings/` |
| `debrief <transcript file>` | Summarize, update profiles, coach, log progress |
| `doctor` | Check Node, Claude Code, login and workspace |
| `extension` | Where the Meet/Teams caption extension is and how to install it |
| `serve --dev` | Also serve practice Meet and Teams pages at `/dev/meet` and `/dev/teams` |

Every command takes `--workspace <folder>` (or set `STAKEHOLDER_COPILOT_WORKSPACE`) and
`--model <name>`. Default models: **Haiku** for live answers, **Opus** for prep and debrief. Change
them in `copilot.config.json`.

## Using your Claude subscription

- The copilot runs the **official `claude` CLI** on your machine, signed in as you. Anthropic says
  `claude -p` uses your plan's normal limits, which assume ordinary individual use.
- It never reads, stores or forwards your Claude login.
- Live answers get read-only tools and no shell, web or MCP access. Prep and debrief may edit files,
  but only inside the workspace.

Details and sources: [research, section 5](docs/research.md#5-claude-code-and-the-claude-subscription).

## The whiteboard

Open [`whiteboard/index.html`](whiteboard/index.html) straight from your disk in any browser. It works
offline, with nothing to install. It lays out the whole idea on a board: the problem, ears/brain/face,
answer rules, before/during/after, a stakeholder card, the market map, guardrails and the roadmap.

- Drag notes, double-click to edit, and double-click the empty board to add a note.
- Press **P** to present frame by frame on a projector (**←** **→**, **Esc** to stop).
- **T** dims the board for dark rooms. **O** shows a text outline.
- Edits stay in your browser. Use **More → Save board file** to share them.

## Privacy, in short

- Everything stays in your workspace, except the prompts the official CLI sends to Claude under your account.
- The cue card server listens only on `127.0.0.1`. It checks the Host header and a per-run token.
- Profiles hold professional facts only. Write them as if the person might read them.

Full guide: [privacy and consent](docs/privacy-and-consent.md).

## Development

```bash
npm test
```

The project has no dependencies and no build step. Tests use a fake Claude CLI
([`test/fixtures/fake-claude.js`](test/fixtures/fake-claude.js)), so they never call Claude. You can
try the cue card with it too:

```bash
STAKEHOLDER_COPILOT_CLAUDE="test/fixtures/fake-claude.js" node bin/stakeholder-copilot.js serve --workspace demo-workspace
```

See [CONTRIBUTING.md](CONTRIBUTING.md) and the [roadmap](docs/roadmap.md). Good first issues: a
screenpipe adapter, a meeting-captions adapter, and a coaching trend chart.

## License

[MIT](LICENSE)
