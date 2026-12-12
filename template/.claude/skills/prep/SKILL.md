---
name: prep
description: Prepare for a stakeholder meeting. Builds a one-page brief with the questions each attendee is likely to ask and short, answer-first replies with the numbers already worked out. Use before a meeting, given an agenda, an invite or a list of attendees.
---

# Prep a meeting brief

Goal: when I walk into the meeting, every likely question already has a short, honest answer
framed for the person who will ask it.

## Steps
1. **Meeting:** from my message, get the title, date, agenda and attendees. If attendees are
   missing and you can ask me, ask once; otherwise continue with what you have.
2. **People:** for each attendee, read `stakeholders/<name>.md` (match the file name or the
   `name:` field). If someone has no profile, create one from `stakeholders/_template.md` with
   only what you know and `stance: unknown`. Never guess personal details.
3. **Facts:** read `facts.md` and any workspace files the agenda needs. Do the math now and show it
   in one line (inputs → result), so I don't have to calculate during the meeting.
4. **Questions:** for each attendee, list the 2–3 questions they are most likely to ask, based on
   what they care about, their open concerns and the agenda.
5. **Answers:** for each question write:
   - **Say:** the answer first, at most 2 sentences, one number with its source.
   - **If they push:** one more line of detail.
   - **Avoid:** one thing not to say or go deep on with this person.
6. **My 3 messages:** the three points I want everyone to leave with.
7. **Landmines:** risks, open decisions or disagreements to be ready for.
8. **Write** the brief to `meetings/YYYY-MM-DD-<short-slug>-brief.md` (one page; tables welcome).
   Then print a short summary: who's coming, my 3 messages, and the 3 hardest questions.

## Rules
- Follow the answer rules in `CLAUDE.md`.
- Never invent numbers or commitments. If a fact is missing, write `TODO: confirm <what>` and
  list all TODOs at the end of the brief.
- Keep profiles professional. No personality labels or sensitive personal details.
