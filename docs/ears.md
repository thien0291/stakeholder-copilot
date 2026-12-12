# Feeding a transcript ("ears")

stakeholder-copilot doesn't record audio itself. It reads a plain text file,
`transcripts/live.txt` by default. **Anything** that can write lines to that file can be the ears.
You can also use no ears at all.

## Option 1: type it (no setup)

In the cue card, type a few words of the question, for example `budget fit?`, and press Enter.
Most of the time this is the fastest and most reliable option.

## Option 2: paste captions

Turn on captions in Google Meet, Teams or Zoom, copy the last few lines, and paste them into
**Add to transcript** on the cue card. Then press Enter on an empty question box, and the copilot
answers the latest question aimed at you.

## Option 3: screenpipe (local, no bot)

[screenpipe](https://github.com/screenpipe/screenpipe) records your mic and system audio locally and
works with Claude Code over MCP:

```bash
claude mcp add screenpipe -- npx -y screenpipe-mcp@latest
```

Open your workspace with `claude` and ask, for example: *"Using screenpipe, what did Tom just ask?
Answer with /ask."* Check screenpipe's license if you use it for work. A small adapter that writes
screenpipe's live transcript into `live.txt` is planned for v0.2.

## Option 4: meeting bots (names included)

Open-source bots such as [Vexa](https://github.com/Vexa-ai/vexa) and
[joinly](https://github.com/joinly-ai/joinly) join the call as a visible participant and provide
a live transcript over MCP. A bot can also give real participant names. It can't hear in-room
meetings.

## Option 5: after the meeting

For `/debrief`, any transcript works: export or copy it from your notetaker (Meetily, Granola, Zoom,
Claude Meetings, …), save it as `transcripts/YYYY-MM-DD-<meeting>.txt`, then run:

```bash
stakeholder-copilot debrief transcripts/2026-12-12-weekly.txt
```

## The file format

One line per utterance. Timestamp and speaker are optional, but speakers make answers much better:

```text
[10:03:05] Tom Okafor: Are we still inside the fifty thousand?
[10:03:12] Me: So the forecast model has several components…
```

Set your own name (the speaker label used for you) in `copilot.config.json` → `"me"`.
If your tool puts your mic on its own channel, label it with that name.
