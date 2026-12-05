#!/usr/bin/env node
// The loop's guard (PLAN.md section 6): prints GO or STOP <reason> before any agent starts, and exits 0 either way.
//   node scripts/guard.mjs         the verdict
//   node scripts/guard.mjs --why   also the numbers it used
// Limits come from loop/limits.json. See docs/LOOP.md.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DAY = 86400000;

/** True when the board's Gate line says a review is open. */
export function gateOpen(board) {
  return /\*\*Gate:\*\*\s*open/i.test(board);
}

/** The task lines (`- T-123 · ...`) under the board's "Queue" heading. */
export function queueTasks(board) {
  const m = /^##\s+Queue\s*$([\s\S]*?)(?=^##\s|(?![\s\S]))/m.exec(board);
  return m ? m[1].split('\n').filter((l) => /^\s*[-*]\s+T-\d+/.test(l)) : [];
}

/** One token figure in a log line: `186k tokens`, `2.8M`, `213,000 tokens`. Null when there is none. */
export function parseTokens(line) {
  const m = /(\d[\d,]*(?:\.\d+)?)\s*([kKmM])\b(?:\s*(?:subagent\s+)?tokens?)?|(\d[\d,]*(?:\.\d+)?)\s*(?:subagent\s+)?tokens?\b/.exec(line);
  if (!m) return null;
  const unit = m[2]?.toLowerCase();
  const n = Number((m[1] ?? m[3]).replace(/,/g, ''));
  return Math.round(unit === 'm' ? n * 1e6 : unit === 'k' ? n * 1e3 : n);
}

/** The log's entries: lines that start with a date, with their date and token figure (null if none). */
export function parseLog(text) {
  return text.split('\n').flatMap((line) => {
    const d = /^(\d{4}-\d{2}-\d{2})\b/.exec(line.trim());
    return d ? [{ date: d[1], tokens: parseTokens(line), line }] : [];
  });
}

const dayNumber = (iso) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY);
const today = (now) => now.toISOString().slice(0, 10);

/** Runs logged today. A line that names a task (T-123) is a run; owner decisions and totals are not. */
export function runsToday(entries, now) {
  return entries.filter((e) => e.date === today(now) && /\bT-\d+/.test(e.line.replace(/^\S+/, '')) && !/\bno-op\b/.test(e.line)).length;
}

/** Tokens logged on the last seven days, today included. */
export function weekTokens(entries, now) {
  const t = dayNumber(today(now));
  return entries.filter((e) => e.tokens != null && dayNumber(e.date) > t - 7 && dayNumber(e.date) <= t).reduce((s, e) => s + e.tokens, 0);
}

/** Decides. `usage` is the parsed loop/usage.json or null. Returns { go, reason, facts }. */
export function decide({ board, log, limits, usage = null, now = new Date() }) {
  const entries = parseLog(log);
  const tasks = queueTasks(board).length, runs = runsToday(entries, now), tokens = weekTokens(entries, now);
  const age = usage?.at ? now - Date.parse(usage.at) : Infinity;
  const fresh = age >= 0 && age < 2 * 3600000 && typeof usage.sevenDay === 'number';
  const facts = {
    gateOpen: gateOpen(board), queued: tasks, runsToday: runs, runsPerDay: limits.runsPerDay,
    weekTokens: tokens, tokensPerWeek: limits.tokensPerWeek,
    sevenDayPercent: fresh ? usage.sevenDay : null, usagePercentStop: limits.usagePercentStop,
  };
  const stop = (reason) => ({ go: false, reason, facts });
  if (facts.gateOpen) return stop('a review gate is open on the board');
  if (!tasks) return stop('the queue has no tasks');
  if (tokens >= limits.tokensPerWeek) return stop(`${tokens.toLocaleString('en')} tokens in the last seven days, limit ${limits.tokensPerWeek.toLocaleString('en')}`);
  if (runs >= limits.runsPerDay) return stop(`${runs} runs today, limit ${limits.runsPerDay}`);
  if (fresh && usage.sevenDay >= limits.usagePercentStop) return stop(`weekly usage ${usage.sevenDay}%, limit ${limits.usagePercentStop}%`);
  return { go: true, reason: '', facts };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const read = (f) => readFileSync(new URL(f, `file://${ROOT}`), 'utf8');
  try {
    const usagePath = `${ROOT}loop/usage.json`;
    let usage = null;
    if (existsSync(usagePath)) { try { usage = JSON.parse(readFileSync(usagePath, 'utf8')); } catch { /* ignored */ } }
    const r = decide({ board: read('loop/BOARD.md'), log: read('loop/LOG.md'), limits: JSON.parse(read('loop/limits.json')), usage });
    console.log(r.go ? 'GO' : `STOP ${r.reason}`);
    if (process.argv.includes('--why')) for (const [k, v] of Object.entries(r.facts)) console.log(`  ${k}: ${v}`);
  } catch (err) {
    console.log(`STOP guard could not read its files: ${err.message}`);
  }
}
