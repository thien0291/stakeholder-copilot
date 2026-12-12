export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const firstLine = (text) => text.split('\n').find((line) => line.trim()) ?? text;

/** Turn raw Claude Code / system errors into a message with a next step. */
export function friendlyError(message) {
  const text = String(message ?? '').trim() || 'Something went wrong.';
  if (/cannot be launched inside another Claude Code session/i.test(text)) {
    return 'Claude Code refused to start inside another Claude Code session.\n→ Start stakeholder-copilot from a normal terminal.';
  }
  if (/failed to authenticate|not logged in|authentication_failed|invalid api key|please run \/login|claude auth login/i.test(text)) {
    return `${firstLine(text)}\n→ Sign in to Claude Code in a terminal: claude auth login`;
  }
  if (/error_max_turns|max(imum)? (number of )?turns/i.test(text)) {
    return 'Claude needed too many steps for a live answer.\n→ Put the key numbers in facts.md, or ask a narrower question.';
  }
  return text;
}
