#!/usr/bin/env node
// A Claude Code status-line command. Claude Code pipes a JSON description of the session to it on stdin; this reads
// the 5-hour and weekly usage figures from it, writes them to loop/usage.json (so the loop can check them before a
// run), and prints one line for the status bar. See docs/LOOP.md.
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = fileURLToPath(new URL('../loop/usage.json', import.meta.url));

const pct = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Reads the usage figures from a status-line input (an object or its JSON text). Missing or bad fields give null. */
export function parseUsage(input, now = new Date()) {
  let data = input;
  if (typeof input === 'string') { try { data = JSON.parse(input); } catch { data = null; } }
  const limits = data && typeof data === 'object' ? data.rate_limits : null;
  return {
    fiveHour: pct(limits?.five_hour?.used_percentage),
    sevenDay: pct(limits?.seven_day?.used_percentage),
    at: now.toISOString(),
  };
}

/** The one line shown in the status bar. */
export function statusLine({ fiveHour, sevenDay }) {
  const show = (v) => (v === null ? '?' : `${Math.round(v)}%`);
  return `5h ${show(fiveHour)} · 7d ${show(sevenDay)}`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let text = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) text += chunk;
  const usage = parseUsage(text);
  try {
    mkdirSync(dirname(OUT), { recursive: true });
    writeFileSync(OUT, JSON.stringify(usage) + '\n');
  } catch { /* a status line must never fail loudly */ }
  console.log(statusLine(usage));
}
