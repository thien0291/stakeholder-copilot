# Changelog

## 0.3.0 (2026-12-12): faster, more tactful, and in the room

- Answers start with a quick pass that has no tools and everything in the prompt; the project is
  searched only when the quick card says "not in my notes", or with **Search the project**
- Answer speed setting: Balanced (Haiku at low effort, default), Fastest (Haiku 4.5 with thinking
  off), Thorough
- Today's prep brief is included in live answers; Vietnamese questions get Vietnamese cards
- New card: Heard as, They want to know, Say, How to say it, If they push, Source, with a playbook
  for answering by role (executives, finance, technical leads, clients)
- Wrap-up nudge after about 75 of my words without a break; talk share shown live and used in the
  debrief coaching
- **Listen in the room** for in-person meetings, with "Speaking now" chips; English questions without
  a question mark are detected
- Caption lines ending in "?" settle after 1.2 seconds instead of 2.5
- The unauthenticated `/api/ping` no longer includes the meeting key

## 0.2.0 (2026-12-12): live meetings PoC

- Browser extension (Chrome, Edge) that reads Google Meet and Teams (web) captions, with speaker
  names, switches captions on, and sends them to the local cue card
- Live meeting state: in-progress and final lines, your own lines recognized, meetings archived
  automatically, transcript kept across restarts
- Connect a Claude Code project: listed from your recent projects, read-only through `--add-dir`,
  with the project's CLAUDE.md loaded
- Automatic answer cards when someone asks a question; a live read of the room with a coaching tip
- Cue card tabs: Live, Prep, Debrief and Settings; new voices become profiles in one click
- Stricter permissions: live calls are read-only (`dontAsk`), prep and debrief may edit only the workspace
- `serve --dev` practice pages for Meet and Teams; `npm run poc` and `npm run dev`

## 0.1.0 (2026-12-12)

First release.

- Workspace template: `CLAUDE.md` answer rules, `facts.md`, stakeholder profiles, coaching log
- Claude Code skills: `/prep`, `/ask`, `/debrief`
- CLI: `init`, `serve`, `ask`, `prep`, `debrief`, `doctor`
- Cue card web page: people in the room, streaming answer cards, transcript tail, paste to transcript
- Fictional demo workspace (Project Atlas)
- Offline whiteboard of the idea, with a present mode for projectors
- Docs: research, requirements, architecture, feeding a transcript, privacy and consent, roadmap
