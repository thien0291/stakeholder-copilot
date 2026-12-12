# PoC: live Google Meet and Teams calls

This guide gets the whole loop running in a real call:

- **Captions in:** a small browser extension reads the meeting's own captions, with speaker names.
- **Brain:** your private workspace, plus a Claude Code project you connect.
- **Cue card out:** answer cards (typed or automatic), a live read of the room, then prep and debrief.

> It's a proof of concept. Meet and Teams change their page structure from time to time; if captions
> stop arriving, see [Troubleshooting](#troubleshooting).

## 1. Before you start

- **Node.js 20 or newer.**
- **Claude Code, signed in.** In a terminal, run `claude auth login`, then check with
  `stakeholder-copilot doctor`.
- **Chrome, Edge, Brave or Arc.** For Teams, join from the **browser**. The desktop app can't be read.

## 2. Start the cue card

From this folder:

```bash
npm run poc
```

This creates your private workspace in `my-meetings/` (git-ignored) and opens the cue card at
<http://127.0.0.1:4317>. To keep your workspace somewhere else:

```bash
stakeholder-copilot init ~/meeting-brain
```

```bash
stakeholder-copilot serve --workspace ~/meeting-brain --open
```

## 3. Install the extension (once)

1. Open `chrome://extensions` (Edge: `edge://extensions`).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and choose the `extension` folder of this project.
4. Pin the extension. Its badge shows **ON** (captions flowing), **CC?** (in a call, captions off) or
   **OFF** (the cue card isn't running).

## 4. Set up the cue card (Settings tab)

- **Claude Code project:** pick one of your recent Claude Code projects, or type any folder. Claude
  reads its files and its `CLAUDE.md` to answer questions about the project, and never changes them.
- **You in meetings:** Meet labels your own captions "You". Teams uses your display name, so add it
  under "Other labels for you" so your own lines count as yours.
- **Live help:** automatic answers when someone asks a question, and the live read of the room
  (each is one Claude call on your plan).

## 5. In the meeting

1. Join the call in the browser where the extension is installed.
2. **Captions:** the extension switches them on by itself. If it can't, turn them on yourself:
   - **Google Meet:** press **C**, or use the CC button.
   - **Teams:** choose **More**, then **Language and speech**, then **Show live captions**.
3. Watch the cue card:
   - **People:** they're added to the room when they speak. A new voice shows a **+** chip that
     creates a profile.
   - **Answers:** with automatic answers on, a card is ready when someone asks a question. You can
     also type three words and press Enter.
   - **Live read:** every ~75 seconds, the people cards show what each person cares about right now,
     plus a coaching tip.

## 6. After the meeting

Choose **End meeting and debrief**. The transcript is saved to `transcripts/`. Claude then writes the
debrief, updates each stakeholder's profile and adds a row to `coaching-log.md`.

Before your next meeting, use the **Prep** tab to write a one-page brief.

## Try it without a real call

```bash
npm run dev
```

This starts the cue card with demo data and two practice pages that run the real extension code:

- <http://127.0.0.1:4317/dev/meet>: a fake Google Meet call
- <http://127.0.0.1:4317/dev/teams>: a fake Teams call

To try the whole flow without using your Claude plan, swap in the stand-in for Claude:

```bash
STAKEHOLDER_COPILOT_CLAUDE="$PWD/test/fixtures/fake-claude.js" npm run dev
```

## How it fits together

```mermaid
flowchart LR
  subgraph Browser["Chrome / Edge"]
    meet["Google Meet or Teams tab<br/>captions on"]
    cs["Extension content script<br/>reads speaker + caption text"]
    bg["Extension background<br/>posts to 127.0.0.1"]
    meet --> cs --> bg
  end
  bg -- "POST /api/ingest" --> server["Cue card server<br/>live meeting state"]
  server -- "events" --> ui["Cue card page"]
  server -- "claude -p<br/>--add-dir your project" --> claude["Claude Code<br/>(your login)"]
  claude --> server
```

- The extension only talks to `127.0.0.1`. Captions never go to any other server.
- Finished lines are saved to `transcripts/live.txt` in your workspace. Lines still being spoken show
  in grey until they settle (2.5 seconds of silence).
- Live answers and the live read get no tools that change files. Prep and debrief may edit files in
  your workspace only. Your connected project is read-only.

## Troubleshooting

| What you see | What to do |
|---|---|
| Badge **OFF**, or the popup says the cue card isn't running | Start it with `stakeholder-copilot serve`. Check the address in the popup (default `http://127.0.0.1:4317`). |
| Badge **CC?** | Turn on captions in the call (see step 5). |
| In a Meet call, but no lines arrive | Make sure captions show on screen. Meet may have changed its layout: open an issue with your browser and the date. |
| Teams shows captions, but no lines arrive | Use the web app (teams.microsoft.com or teams.live.com), not the desktop app. |
| Your own lines show under your name instead of "Me" | Add your display name under Settings → You in meetings. |
| Cards say Claude isn't signed in | Run `claude auth login`, then **Check again**. |
| Answers are slow | Keep `facts.md` short, use Haiku for live answers, and connect a smaller project folder. |

## Known limits of the PoC

- Speaker names come from the meeting's captions. In-room meetings aren't covered yet.
- The extension relies on the current Meet and Teams page structure, which can change without notice.
- Each answer starts a new `claude -p` (a few seconds). A persistent session is on the
  [roadmap](roadmap.md).
- Automatic answers trigger on any question from someone else, at most one every 20 seconds.
