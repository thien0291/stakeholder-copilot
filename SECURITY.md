# Security policy

stakeholder-copilot runs a small web server on your own machine and starts the Claude Code CLI.
Please report anything that could let one of these read or change your data:

- another website
- another user on the same machine
- something said in a meeting (prompt injection)

## How to report

Use GitHub's private vulnerability reporting: open this repository's **Security** tab and choose
**Report a vulnerability**. Please don't open a public issue for security problems.

## In scope

- The local server (`src/server.js`): Host and token checks, headers, request limits
- The caption endpoint `/api/ingest` (accepts only extension origins or local tools) and the
  browser extension (`extension/`)
- How Claude Code is started (`src/claude.js`): allowed tools, prompt handling
- Prompt injection through transcripts or profiles
- The offline whiteboard (`whiteboard/index.html`)
