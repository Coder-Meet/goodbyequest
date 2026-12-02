/**
 * What the message box holds around a send. The box stays editable while files upload and while a
 * reply is on its way (CH-15), so the page clears or restores it with these instead of overwriting
 * whatever the student typed meanwhile.
 */

/** The box once its message has gone: empty, or only what the student typed after the message. */
export function draftAfterCommit(current: string, sent: string): string {
  if (current === sent) return "";
  return current.startsWith(sent) ? current.slice(sent.length).trimStart() : current;
}

/**
 * The box once a send failed (AI-18, CH-23): the message back, ahead of anything typed since. It may
 * then be longer than one message can be; the composer says so and keeps Send off.
 */
export function draftAfterFailure(current: string, failed: string): string {
  return current.trim() === "" ? failed : `${failed}\n\n${current}`;
}
