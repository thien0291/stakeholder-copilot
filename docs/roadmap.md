# Roadmap

Ideas and help are welcome. Open an issue to discuss before large changes.

## v0.1: the honest core

- [x] Workspace template: `CLAUDE.md` answer rules, `facts.md`, stakeholder profiles, coaching log
- [x] Skills: `/prep`, `/ask`, `/debrief`
- [x] CLI: `init`, `serve`, `ask`, `prep`, `debrief`, `doctor`
- [x] Cue card: people in the room, live answer streaming, transcript tail, paste-to-transcript
- [x] Fictional demo workspace
- [x] Offline whiteboard of the idea
- [x] Research, requirements and architecture docs

## v0.2: live meetings PoC

- [x] Browser extension that reads Google Meet and Teams (web) captions with speaker names
- [x] Live meeting state: partial and final lines, meetings archived automatically
- [x] Connect a Claude Code project (read-only, with its CLAUDE.md)
- [x] Automatic answer cards when someone asks a question
- [x] Live read of the room per person, with a coaching tip
- [x] Prep and Debrief tabs in the cue card, with new voices turned into profiles
- [x] Practice Meet and Teams pages (`serve --dev`)

## v0.3: faster, more tactful, and in the room (this release)

- [x] Quick answers from what's in the prompt; the project is searched only when needed
- [x] Answer speed setting (Fastest uses Haiku 4.5 with thinking off)
- [x] Today's prep brief feeds the live answers
- [x] Cards framed from the asker's side: what they want to know, and how to say it
- [x] Wrap-up nudge when I talk too long, with talk share in the debrief
- [x] Listen in the room (browser speech recognition) for in-person meetings

## v0.4: wider

- [ ] Telling voices apart in the room (speaker diarization), instead of tapping who is speaking
- [ ] On-device speech recognition, so room audio never leaves the laptop
- [ ] Zoom (web) captions
- [ ] Smarter "question aimed at me" detection (names, follow-ups)
- [ ] Export a brief as a one-page printable card

## v0.5: deeper integration

- [ ] Claude Code **channel** server: push "question detected" events into a running session that
      already has your project loaded, and reply back to the cue card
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
