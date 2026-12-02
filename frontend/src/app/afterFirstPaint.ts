/** Runs `callback` once the browser has painted the next frame. Returns a function that cancels it. */
export function afterFirstPaint(callback: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  // An animation frame runs just before the paint; a zero timeout queued from it runs just after.
  const frame = requestAnimationFrame(() => {
    timer = setTimeout(callback, 0);
  });
  return () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
  };
}
