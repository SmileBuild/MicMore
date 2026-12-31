function defaultClone(value) {
  if (value === undefined || value === null || typeof value !== 'object') return value;
  return structuredClone(value);
}

function defaultEquals(left, right) {
  if (Object.is(left, right)) return true;
  if (
    (left !== null && typeof left === 'object')
    || (right !== null && typeof right === 'object')
  ) {
    try {
      return JSON.stringify(left) === JSON.stringify(right);
    } catch {
      return false;
    }
  }
  return false;
}

export function applySaveResponseState({
  submitted = sent,
  sent,
  applied,
  current,
  baseline,
  equals = defaultEquals,
  clone = defaultClone,
}) {
  for (const key of Object.keys(sent)) {
    const normalized = Object.prototype.hasOwnProperty.call(applied, key)
      ? clone(applied[key])
      : clone(sent[key]);
    // A response may arrive after the user has edited the same field again.
    // Only replace the visible value if it still equals the submitted snapshot.
    if (equals(current[key], submitted[key])) current[key] = clone(normalized);
    baseline[key] = clone(normalized);
  }
}

export function applyExternalPatchState({
  patch,
  current,
  baseline,
  editableKeys,
  equals = defaultEquals,
  clone = defaultClone,
}) {
  const editable = new Set(editableKeys);
  let conflict = false;
  for (const key of Object.keys(patch)) {
    if (!editable.has(key)) continue;
    const wasDirty = !equals(current[key], baseline[key]);
    if (!wasDirty) current[key] = clone(patch[key]);
    else if (!equals(current[key], patch[key])) conflict = true;
    baseline[key] = clone(patch[key]);
  }
  return { conflict };
}
