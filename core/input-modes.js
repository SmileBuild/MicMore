'use strict';

const BUILTIN_MODES = Object.freeze(require('./input-modes.json'));

const BUILTIN_IDS = new Set(BUILTIN_MODES.map((mode) => mode.id));
const AUTO_MODE_BY_CATEGORY = Object.freeze({
  chat: 'chat',
  email: 'email',
  code: 'developer',
  document: 'formal',
});

function normalizeCustomModes(value) {
  if (!Array.isArray(value)) return [];
  const result = [];
  const ids = new Set();
  for (let index = 0; index < value.length && result.length < 8; index++) {
    const item = value[index] || {};
    const name = String(item.name || '').trim().slice(0, 24);
    const instruction = String(item.instruction || '').trim().slice(0, 500);
    if (!name || !instruction) continue;
    let id = String(item.id || '').trim().toLowerCase();
    if (!/^custom-[a-z0-9-]{1,48}$/.test(id) || ids.has(id) || BUILTIN_IDS.has(id)) {
      id = `custom-${index + 1}`;
      while (ids.has(id)) id += '-x';
    }
    ids.add(id);
    result.push({ id, name, shortName: name.slice(0, 8), description: '自定义表达方式', instruction, custom: true });
  }
  return result;
}

function listInputModes(customModes) {
  return [...BUILTIN_MODES, ...normalizeCustomModes(customModes)];
}

function resolveInputMode(id, customModes) {
  return listInputModes(customModes).find((mode) => mode.id === id)
    || BUILTIN_MODES.find((mode) => mode.id === 'clean');
}

function resolveEffectiveMode({ selectedModeId, customModes, appCategory, autoModeByApp }) {
  const requestedId = autoModeByApp && AUTO_MODE_BY_CATEGORY[appCategory]
    ? AUTO_MODE_BY_CATEGORY[appCategory]
    : selectedModeId;
  return resolveInputMode(requestedId, customModes);
}

module.exports = {
  BUILTIN_MODES,
  AUTO_MODE_BY_CATEGORY,
  normalizeCustomModes,
  listInputModes,
  resolveInputMode,
  resolveEffectiveMode,
};
