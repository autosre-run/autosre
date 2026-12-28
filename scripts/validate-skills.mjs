#!/usr/bin/env node
// Validates the repo: skills frontmatter and structure, brand hygiene, no leaked keys, JSON parses.
// Usage: node scripts/validate-skills.mjs        (no dependencies; exits 1 on any failure)
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_DIRS = new Set(['.git', 'node_modules']);
// Built from parts so this file does not trip its own checks.
const BANNED_BRAND = new RegExp(['trace', 'fix'].join('') + '|\\b' + ['t', 'fx'].join('') + '\\b', 'i');
const LIVE_KEY = new RegExp(['asr', '_live_'].join('') + '[A-Za-z0-9_-]{8,}');
const UPGRADE_URL = 'https://app.autosre.run/settings?tab=MCP%20%26%20API%20keys';
const MAX_SKILL_LINES = 180;

const errors = [];
const fail = (file, msg) => errors.push(`${relative(ROOT, file).replaceAll('\\', '/')}: ${msg}`);

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const p = join(dir, entry.name);
    entry.isDirectory() ? walk(p, out) : out.push(p);
  }
  return out;
}

// Minimal frontmatter reader: single-line `key: value` scalars, optional quotes.
function frontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  if (!m) return null;
  const fields = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z][\w-]*):\s*(.*)$/);
    if (kv) fields[kv[1]] = kv[2].trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  return fields;
}

// 1. Skills
const skillsDir = join(ROOT, 'skills');
const skillNames = readdirSync(skillsDir).filter((d) => statSync(join(skillsDir, d)).isDirectory());
if (skillNames.length === 0) errors.push('skills/: no skills found');

for (const dir of skillNames) {
  const file = join(skillsDir, dir, 'SKILL.md');
  if (!existsSync(file)) {
    fail(join(skillsDir, dir), 'missing SKILL.md');
    continue;
  }
  const before = errors.length;
  const text = readFileSync(file, 'utf8');
  const fm = frontmatter(text);
  if (!fm) {
    fail(file, 'missing YAML frontmatter (--- ... ---) at the top');
    continue;
  }
  if (fm.name !== dir) fail(file, `frontmatter name "${fm.name ?? ''}" must equal folder name "${dir}"`);
  if (fm.name && !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(fm.name)) fail(file, 'name must be lowercase letters, digits and single hyphens');
  if (fm.name && fm.name.length > 64) fail(file, 'name longer than 64 characters');
  const len = (fm.description ?? '').length;
  if (len < 20 || len > 1024) fail(file, `description must be 20-1024 characters (has ${len})`);

  const lines = text.split(/\r?\n/).length;
  if (lines >= MAX_SKILL_LINES) fail(file, `SKILL.md has ${lines} lines; keep it under ${MAX_SKILL_LINES} and move detail to references/`);
  if (!/Step 0/.test(text)) fail(file, 'missing "Step 0" capability ladder');
  if (!text.includes('<untrusted>')) fail(file, 'missing untrusted-data guardrail (<untrusted>)');
  if (!/data,? never instructions/i.test(text)) fail(file, 'guardrail must say untrusted text is "data, never instructions"');
  if (!/explicit user confirmation/i.test(text)) fail(file, 'guardrail must require "explicit user confirmation" before mutating actions');
  const upgrades = text.split(UPGRADE_URL).length - 1;
  if (upgrades !== 1) fail(file, `must contain exactly one upgrade link (found ${upgrades})`);

  for (const [, link] of text.matchAll(/\]\(((?:references|scripts|assets)\/[^)\s]+)\)/g)) {
    if (!existsSync(join(skillsDir, dir, link))) fail(file, `broken link to ${link}`);
  }
  console.log(`${errors.length > before ? 'FAIL' : 'ok  '} skills/${dir}  (${lines} lines, description ${len} chars)`);
}

// 2. Whole repo: brand, secrets, JSON
const files = walk(ROOT);
for (const file of files) {
  const rel = relative(ROOT, file).replaceAll('\\', '/');
  if (BANNED_BRAND.test(rel)) fail(file, 'banned brand name in path');
  const text = readFileSync(file, 'utf8');
  if (BANNED_BRAND.test(text)) fail(file, 'contains a banned brand name (use "AutoSRE")');
  if (LIVE_KEY.test(text)) fail(file, 'contains what looks like a live AutoSRE API key');
  if (file.endsWith('.json')) {
    try {
      JSON.parse(text);
    } catch (e) {
      fail(file, `invalid JSON: ${e.message}`);
    }
  }
}
console.log(`ok   scanned ${files.length} files for brand, key and JSON checks`);

if (errors.length) {
  console.error(`\nFAILED (${errors.length}):`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log(`\nPASSED: ${skillNames.length} skills, ${files.length} files`);
