# Privacy and consent

stakeholder-copilot is built to make you **clearer**, not sneakier. Please use it the same way.

## Be open about it

- Tell people you use an AI note-taker. Something like:
  *"I use an AI note-taker so I can follow up accurately. Is that OK with everyone?"*
- If someone says no, stop the transcript for that meeting. You can still use the tool by typing questions.
- Follow your company's policy on AI tools and on recording meetings. Rules differ by country and
  company; some places require **everyone's** consent before recording.
- This project will not add "undetectable" or screen-share-hiding features.

## The browser extension

The extension reads the captions Google Meet or Teams already shows you and sends them to the cue
card on `127.0.0.1`, and nowhere else. It doesn't record audio. Everyone in the call can see that
captions are on, but they can't see that the text is being kept, so tell them.

## What leaves your machine

When you ask, prep or debrief, the official `claude` CLI sends a prompt to Anthropic under **your**
Claude account. The prompt can include:

- your question
- highlights from the asker's profile
- recent transcript lines
- `facts.md`
- any workspace files Claude decides to read

Everything else stays in your workspace folder on your computer. The cue card server only listens
on `127.0.0.1`.

Check your Claude privacy settings, for example whether your chats and coding sessions may be used
to improve Anthropic's models, and make sure they match what your company allows.

## What to write in a profile

Write every profile as if the person might read it.

| ✅ Good | ❌ Don't |
|---|---|
| Role, team, what they own | Health, family, religion, politics |
| What they are measured on | Personality labels or diagnoses ("narcissist", "difficult") |
| What they asked and worried about (with a date) | Gossip or things said in confidence |
| The format they prefer ("one number + recommendation") | Anything you wouldn't say to their face |

## Keep data small and private

- Your workspace is **separate from this repository**. Never commit it to a public repo.
- The workspace `.gitignore` excludes `transcripts/` by default.
- Delete transcripts once the debrief is done, unless you really need them.
- If someone asks you to delete your notes about them, do it.
