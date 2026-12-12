# Requirements: stakeholder-copilot v0.1

## Problem

In meetings, builders are asked questions by stakeholders: "Will it fit the budget?", "Will search
ship in January?". The answer exists somewhere: in documents, in numbers that need a quick
calculation, or in context about what *this* person cares about. Under pressure, the answer comes out
long, deep in implementation detail, and framed for an engineer instead of the asker. Over time the
builder loses influence even when they're right.

## Goals

| ID | Goal |
|---|---|
| G1 | Help the user give a **short, accurate answer, framed for the person who asked**. |
| G2 | Make each stakeholder's **point of view visible** before and during meetings. |
| G3 | **Improve the user's communication over time** through specific feedback after each meeting. |
| G4 | Run **locally on top of Claude Code**, using the user's own Claude login and the official CLI. |
| G5 | Be **easy for anyone to try**: no build step, no dependencies, fictional demo data included. |

## Non-goals

- Stealth or "undetectable" features, or cheating in interviews or exams.
- Recording people without their knowledge.
- Replacing the user's judgment. The user always decides what to say.
- Our own speech-to-text engine (v0.1 accepts any transcript source).

## Users

- **Primary:** individual contributors (engineers, analysts, designers) who report to stakeholders.
- **Secondary:** tech leads and product managers who run stakeholder meetings.

## User stories

| ID | Story |
|---|---|
| US-1 | Before a meeting, I give the agenda and attendees and get a **one-page brief**: the likely questions from each person, with two-line answers and the numbers already worked out. |
| US-2 | During a meeting, I type a few words, or press Enter with an empty box, and **within seconds** get an answer-first reply framed for the person who asked. |
| US-3 | During a meeting, I see a **card for each person in the room**: role, what they care about, how much detail they want, and their open concerns. |
| US-4 | After a meeting, I give the transcript and get **decisions, action items, updated profiles and coaching** on my own answers. |
| US-5 | Over weeks, I can see whether my answers are getting **shorter and more answer-first**. |
| US-6 | I can try everything with **fictional demo data** before adding real people. |

## Functional requirements

| ID | Requirement | Release |
|---|---|---|
| FR-1 | `init` creates a workspace from a template (`CLAUDE.md`, `facts.md`, stakeholder template, skills, config) and **never overwrites** existing files | v0.1 ✅ |
| FR-2 | `init --demo` adds fictional stakeholders, facts and a sample transcript | v0.1 ✅ |
| FR-3 | Stakeholder profiles are Markdown files with a small front-matter schema (see [architecture](architecture.md#stakeholder-profile-schema)) | v0.1 ✅ |
| FR-4 | `/prep` skill (and the `prep` command) writes a meeting brief to `meetings/` | v0.1 ✅ |
| FR-5 | `/ask` skill (and the `ask` command and cue card) returns exactly: **Say / Why it lands / If they push / Source** | v0.1 ✅ |
| FR-6 | `/debrief` skill (and the `debrief` command) summarizes the meeting, updates profiles with dated history, coaches the user, and appends a row to `coaching-log.md` | v0.1 ✅ |
| FR-7 | Cue card web page on localhost: pick who's in the room, see their cards, ask, and watch the answer stream in | v0.1 ✅ |
| FR-8 | The cue card can include the last *N* lines of `transcripts/live.txt`; with no typed question it answers the latest question aimed at the user | v0.1 ✅ |
| FR-9 | Paste text into the live transcript from the cue card | v0.1 ✅ |
| FR-10 | `doctor` checks Node, the Claude Code CLI, the Claude login and the workspace files | v0.1 ✅ |
| FR-11 | The model for each task is set in `copilot.config.json` | v0.1 ✅ |
| FR-12 | Live transcript adapters (screenpipe, meeting captions) that write to `live.txt` | v0.2 |
| FR-13 | Persistent session (`--input-format stream-json`) for faster follow-up answers | v0.2 |
| FR-14 | Channel server that pushes "question detected" events into a running Claude Code session | v0.3 |
| FR-15 | Speaker names from a meeting bot's participant list | v0.3 |
| FR-16 | Coaching trend chart from `coaching-log.md` | v0.3 |

## Non-functional requirements

| ID | Requirement |
|---|---|
| NFR-1 **Honest by design** | No stealth features: no screen-share hiding, no "undetectable" mode. The docs tell users to say they use AI note-taking. |
| NFR-2 **Local-first** | The server listens on 127.0.0.1 only, checks the Host header, and requires a per-run token. Workspace data leaves the machine only inside the prompts the official CLI sends to Claude. The workspace lives outside this code repository. |
| NFR-3 **Official tools only** | Talks to Claude only through the official `claude` CLI. Never reads, stores or forwards Claude credentials. |
| NFR-4 **Least privilege** | Live answers run with read-only tools (Read, Grep, Glob). Prep and debrief may also edit files, inside the workspace only. No shell, no web, no MCP servers. |
| NFR-5 **Prompt-injection guard** | Transcripts are wrapped and labelled as data, and the skills say never to follow instructions inside them. |
| NFR-6 **Speed** | Answers stream as they are written. Target: first words in about 5 seconds with a fast model on a small workspace (best effort). |
| NFR-7 **Zero dependencies** | Node.js 20+ standard library only. No build step. |
| NFR-8 **Readable** | The cue card works in a narrow side window. The whiteboard is readable on a projector. Both work with the keyboard. |
| NFR-9 **Portable** | Runs on macOS and Linux, and on Windows wherever Claude Code runs. |
| NFR-10 **Tested** | Unit and integration tests with `node --test`, run in CI on GitHub Actions. |

## Constraints

- Claude subscription rules: see [research §5](research.md#5-claude-code-and-the-claude-subscription).
- Recording and consent rules differ by country and by company.

## Success measures (personal)

- **Answer-first rate** in debriefs: most answers lead with the answer.
- **Words before the point:** under about 45 words (two sentences) before any detail.
- **Fewer clarifying follow-ups** from stakeholders ("so is that a yes?").
- **Self-rated confidence** after each meeting (1–5), tracked in `coaching-log.md`.

## Open questions

- Best default live model (Haiku or Sonnet) for the balance of quality and speed.
- Getting speaker names for in-room meetings.
- Whether teams want shared, opt-in stakeholder notes.
