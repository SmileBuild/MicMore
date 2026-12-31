'use strict';

const TYPE_TITLES = Object.freeze({ todo: '待办', event: '日程', note: '笔记' });

function dueLabel(due) {
  return due ? due.replace('T', ' ') : '';
}

// 导出为 Markdown：按类型分组，待办用任务列表，便于粘贴到笔记软件。
function memosToMarkdown(entries) {
  const lines = ['# 随口记', ''];
  for (const type of ['todo', 'event', 'note']) {
    const group = (Array.isArray(entries) ? entries : []).filter((entry) => entry.type === type);
    if (!group.length) continue;
    lines.push(`## ${TYPE_TITLES[type]}`, '');
    for (const entry of group) {
      const due = dueLabel(entry.due);
      const tags = (entry.tags || []).map((tag) => `#${tag}`).join(' ');
      const suffix = [due && (type === 'todo' ? `截止 ${due}` : due), tags].filter(Boolean).join(' · ');
      const head = type === 'todo' ? `- [${entry.done ? 'x' : ' '}] ${entry.title}` : `- ${entry.title}`;
      lines.push(suffix ? `${head}（${suffix}）` : head);
      const content = String(entry.content || '').trim();
      if (content && content !== entry.title) {
        for (const line of content.split(/\r?\n/)) lines.push(`  ${line}`);
      }
    }
    lines.push('');
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

function escapeIcsText(value) {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

// RFC 5545：每行不超过 75 个八位字节，续行以一个空格开头；不能把多字节字符切开。
function foldIcsLine(line) {
  const parts = [];
  let current = '';
  let size = 0;
  for (const character of line) {
    const bytes = Buffer.byteLength(character, 'utf8');
    if (size + bytes > (parts.length ? 74 : 75)) {
      parts.push(current);
      current = '';
      size = 0;
    }
    current += character;
    size += bytes;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

function compact(due) {
  return due.replace(/[-:]/g, '');
}

function addHour(due) {
  const date = new Date(due);
  date.setHours(date.getHours() + 1);
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}T${pad(date.getHours())}${pad(date.getMinutes())}00`;
}

function nextDay(due) {
  const date = new Date(`${due}T00:00`);
  date.setDate(date.getDate() + 1);
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
}

/**
 * 把一条带时间的记录导出为 .ics。时间按“浮动本地时间”写入（不带时区），
 * 在哪台电脑导入就是那台电脑的本地时间；只有日期时导出为全天日程。
 */
function memoToIcs(entry, { now = new Date() } = {}) {
  if (!entry?.due) throw new Error('这条记录没有时间，不能导出为日程');
  const stamp = `${now.toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`;
  const timed = entry.due.length > 10;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//micmore//memo//ZH',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${entry.id}@micmore`,
    `DTSTAMP:${stamp}`,
    timed ? `DTSTART:${compact(entry.due)}00` : `DTSTART;VALUE=DATE:${compact(entry.due)}`,
    timed ? `DTEND:${addHour(entry.due)}` : `DTEND;VALUE=DATE:${nextDay(entry.due)}`,
    `SUMMARY:${escapeIcsText(entry.title)}`,
    ...(entry.content && entry.content !== entry.title
      ? [`DESCRIPTION:${escapeIcsText(entry.content)}`]
      : []),
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return `${lines.map(foldIcsLine).join('\r\n')}\r\n`;
}

module.exports = { memosToMarkdown, memoToIcs, foldIcsLine, escapeIcsText };
