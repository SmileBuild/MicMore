export function createFlowOwnership() {
  let current = null;
  return Object.freeze({
    current: () => current,
    replace(next) {
      const previous = current;
      current = next;
      return previous;
    },
    owns(candidate) {
      return candidate !== null && current === candidate && candidate.cancelled !== true;
    },
    clear(candidate) {
      if (current !== candidate) return false;
      current = null;
      return true;
    },
  });
}

export function samePreviewIdentity(current, candidate) {
  return Boolean(
    current
    && candidate
    && current.sessionId === candidate.sessionId
    && current.previewId === candidate.previewId,
  );
}
