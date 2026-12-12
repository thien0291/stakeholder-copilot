# Contributing

Thanks for helping. This is a small hobby project, and issues and pull requests are welcome.

## Principles

- **Honest by design.** No stealth, "undetectable" or screen-share-hiding features. Pull requests
  that add them will be closed.
- **Local-first and private.** Nothing leaves the machine except the prompts the official `claude`
  CLI sends.
- **Zero dependencies.** Node.js standard library only, and no build step.
- **Plain words.** UI text and docs use short, clear sentences.

## Getting started

```bash
git clone https://github.com/thien0291/stakeholder-copilot.git
```

```bash
cd stakeholder-copilot && npm test
```

```bash
npm run demo
```

Tests use a fake Claude CLI ([`test/fixtures/fake-claude.js`](test/fixtures/fake-claude.js)), so they
never call Claude. To run the cue card against the fake, set
`STAKEHOLDER_COPILOT_CLAUDE=test/fixtures/fake-claude.js`.

## Pull requests

- One change per pull request, with a test when behaviour changes.
- Run `npm test` before you push.
- Update the README and `docs/` when you change commands, files or behaviour.
- **Never commit real meeting data**: no transcripts, and no profiles of real people.

## Where to start

The [roadmap](docs/roadmap.md) lists open ideas, such as a screenpipe adapter, a meeting-captions
adapter and a coaching trend chart. Open an issue first for anything large.
