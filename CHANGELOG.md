# Changelog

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
