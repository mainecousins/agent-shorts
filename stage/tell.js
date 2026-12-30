// How a claude.ai page of ours talks to the agent: a comment that wakes its chat. window.claude comes from claude.ai.

/** An error whose text is meant for the person at the page. */
export const plain = (text) => Object.assign(new Error(text), { plain: text });

const orNull = (promise, ms) => Promise.race([promise, new Promise((ok) => setTimeout(ok, ms, null))]);

let api;
/** Asked for early, since the answer can take a while. */
export const ready = () => (api ??= Promise.resolve(window.claude?.use('comments')).catch(() => null));

/** How the messages speak of what is sent. */
export const LOOK = { name: 'Your look', was: 'was', copy: 'it and paste it', copyYours: 'it and paste it' };
export const COMMENTS = {
  name: 'Your comments',
  was: 'were',
  copy: 'them and paste them',
  copyYours: 'your comments and paste them',
};

function explain(error, what) {
  if (error.code === 'consent_required')
    return `${what.name} ${what.was} not sent. This page needs your OK to comment, so press the button again and allow it.`;
  if (error.code === 'forbidden') return `You cannot comment on this page. Copy ${what.copyYours} in the chat.`;
  return `Not everything was sent. Press the button again to go on. (${error.message ?? error.code})`;
}

/**
 * Posts the parts as one thread at an element. True when the agent was woken, false when it could only be left as a comment.
 * going = { thread, next } remembers what was posted, so that trying again goes on from there; step() is called after each part.
 */
export async function tell(parts, element, what, going = { thread: null, next: 0 }, step = () => {}) {
  const comments = await orNull(ready(), 15000);
  if (!comments) throw plain(`${what.name} cannot be sent from here. Copy ${what.copy} in the chat.`);
  const anchor = await comments.anchorFor(element),
    canWake = (await orNull(comments.canSendToClaude(), 8000).catch(() => null)) === 'available';
  const add = async (text) => {
    if (going.thread) await comments.reply(going.thread, text);
    else going.thread = (await comments.create({ anchor, text })).threadId;
  };
  const wake = async (text) => {
    try {
      await comments.sendToClaude(going.thread ? { threadId: going.thread, text } : { anchor, text });
      return true;
    } catch (e) {
      if (e.code !== 'claude_unavailable') throw e;
      await add(text);
      return false;
    }
  };
  let woke = false;
  try {
    while (going.next < parts.length) {
      const text = parts[going.next],
        last = going.next === parts.length - 1;
      if (last && canWake) woke = await wake(text);
      else await add(text);
      going.next++;
      step();
    }
  } catch (e) {
    throw plain(explain(e, what));
  }
  return woke;
}
