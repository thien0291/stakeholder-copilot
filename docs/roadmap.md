# Roadmap

Ideas and help are welcome. Open an issue to discuss before large changes.

## v0.1: the honest core (this release)

- [x] Workspace template: `CLAUDE.md` answer rules, `facts.md`, stakeholder profiles, coaching log
- [x] Skills: `/prep`, `/ask`, `/debrief`
- [x] CLI: `init`, `serve`, `ask`, `prep`, `debrief`, `doctor`
- [x] Cue card: people in the room, live answer streaming, transcript tail, paste-to-transcript
- [x] Fictional demo workspace
- [x] Offline whiteboard of the idea
- [x] Research, requirements and architecture docs

## v0.2: faster and better ears

- [ ] Persistent Claude session (`--input-format stream-json`) to skip start-up time on each question
- [ ] screenpipe adapter: write the live transcript into `live.txt`
- [ ] Meeting-captions adapter (browser extension or userscript) for Meet, Teams and Zoom
- [ ] "Question aimed at me" detector that highlights the moment to press Enter
- [ ] Export a brief as a one-page printable card

## v0.3: deeper integration

- [ ] Claude Code **channel** server: push "question detected" events into a running session that
      already has your project loaded, and reply back to the cue card
- [ ] Speaker names from a meeting bot's participant list (joinly, Vexa)
- [ ] Coaching trends chart from `coaching-log.md`
- [ ] Stakeholder map view (influence × interest) built from profiles

## Later, maybe

- [ ] Optional always-on-top desktop window
- [ ] Team mode: shared, opt-in, reviewed stakeholder notes
- [ ] Translation of answer cards for multilingual meetings

## Won't do

- Stealth, "undetectable" or screen-share-hiding features
- Scraping personal data about people from the web
- Anything that hides from the people in the meeting that AI help is being used
