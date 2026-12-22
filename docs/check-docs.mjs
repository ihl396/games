#!/usr/bin/env node
// Dependency-free documentation checks. Paths are repository-root relative unless
// explicitly ./ or ../, which resolve beside the referring Markdown document.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => readFileSync(path.join(root, file), 'utf8');
const errors = [];
const report = (file, source, offset, message) => {
  const line = source.slice(0, offset).split('\n').length;
  errors.push(`${file}:${line}: ${message}`);
};

function walk(directory) {
  return readdirSync(path.join(root, directory), { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap(entry => {
      const file = path.posix.join(directory, entry.name);
      return entry.isDirectory() ? walk(file) : entry.isFile() ? [file] : [];
    });
}

// Preserve offsets/line numbers while excluding fenced examples from Markdown
// link and inline-code parsing. Script names are checked inside fences as well.
function withoutFences(source) {
  let fence = null;
  return source.split('\n').map(line => {
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null;
      return ' '.repeat(line.length);
    }
    if (marker) { fence = marker; return ' '.repeat(line.length); }
    return line;
  }).join('\n');
}

function npmMentions(source) {
  return [...source.matchAll(/\bnpm\s+run\s+(?:--\s+)?([\w][\w:.-]*)/g)]
    .map(match => ({ name: match[1].replace(/\.$/, ''), offset: match.index }));
}

// These inline examples are created locally. Links still need real targets.
const localPaths = new Set(['.env', 'playtest-review/ui/index.html', 'playtest-review/ui/scores.json']);

function repositoryPaths(source) {
  const found = [];
  for (const span of withoutFences(source).matchAll(/(?<!`)(`+)([^`\n]+)\1(?!`)/g)) {
    for (const token of span[2].split(/\s+/)) {
      const candidate = token.replace(/^[('"<]+|[)'",;>]+$/g, '');
      if (!candidate || localPaths.has(candidate) || /[:=$*{}|]/.test(candidate) || candidate.includes('://')) continue;
      // Absolute URLs/routes and runtime destinations are not repository paths;
      // an absolute path inside this checkout is still checked.
      if (candidate.startsWith(`${root}/`)) { found.push({ value: candidate, offset: span.index }); continue; }
      if (candidate.startsWith('/') || candidate.startsWith('~')) continue;
      const looksLikePath = /^(?:\.\.?\/)?[\w.@-]+(?:\/[\w.@-]+)+\/?$/.test(candidate)
        || /^(?:[\w.-]+\.(?:[cm]?[jt]sx?|json|md|mdx|txt|csv|tsv|ya?ml|toml|lock|sh|css|html|svg|png|jpe?g|webp|sql|pdf)|Dockerfile|\.env(?:\.[\w.-]+)?|\.gitignore|\.dockerignore|\.nvmrc)$/.test(candidate)
        || /^[\w.-]+\/$/.test(candidate);
      if (looksLikePath) found.push({ value: candidate, offset: span.index });
    }
  }
  return found;
}

function headingIds(source) {
  const result = new Set();
  const counts = new Map();
  const plain = withoutFences(source);
  for (const match of plain.matchAll(/^ {0,3}#{1,6}\s+(.+?)\s*#*\s*$/gm)) {
    const title = match[1].replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/<[^>]*>/g, '');
    const slug = title.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
    const count = counts.get(slug) ?? 0;
    counts.set(slug, count + 1);
    result.add(count ? `${slug}-${count}` : slug);
  }
  for (const match of plain.matchAll(/\b(?:id|name)=["']([^"']+)["']/g)) result.add(match[1]);
  return result;
}

function markdownLinks(source) {
  const plain = withoutFences(source).replace(/(`+)[^`\n]*\1/g, match => ' '.repeat(match.length));
  const links = [];
  const definitions = new Map();
  const normalise = label => label.trim().replace(/\s+/g, ' ').toLowerCase();
  for (const match of plain.matchAll(/<img\b[^>]*?\ssrc\s*=\s*["']([^"']+)["']/gi)) {
    links.push({ target: match[1], offset: match.index });
  }
  for (const match of plain.matchAll(/^ {0,3}\[([^\]\n]+)\]:\s*(?:<([^>\n]+)>|(\S+))/gm)) {
    const target = match[2] ?? match[3];
    definitions.set(normalise(match[1]), target);
    links.push({ target, offset: match.index });
  }
  for (const match of plain.matchAll(/!?\[([^\]\n]*)\]\(\s*(?:<([^>\n]+)>|([^\s)]*(?:\([^)]*\)[^\s)]*)*))\s*(?:["'][^\n]*?["']\s*)?\)/g)) {
    links.push({ target: match[2] ?? match[3], offset: match.index });
  }
  for (const match of plain.matchAll(/!?\[([^\]\n]+)\]\[([^\]\n]*)\]/g)) {
    const label = match[2] || match[1];
    const target = definitions.get(normalise(label));
    links.push({ target, label, offset: match.index });
  }
  for (const match of plain.matchAll(/(?<!!)\[([^\]\n]+)\](?![([:])/g)) {
    const target = definitions.get(normalise(match[1]));
    if (target) links.push({ target, offset: match.index });
  }
  return links;
}

function environmentReads(source, file) {
  const found = new Set();
  if (file.endsWith('.py')) {
    // Ignore assignments made by the worker itself.
    for (const match of source.matchAll(/\bos\.environ\s*\[\s*["']([A-Z][A-Z0-9_]*)["']\s*\](?!\s*=(?!=))/g)) found.add(match[1]);
    return found;
  }
  // readConfig validates a schema rather than accessing each process.env key.
  if (file === 'server/src/config.ts') {
    const schema = /\b(?:const|let)\s+envSchema\s*=\s*z\.object\(\{([\s\S]*?)\}\);/.exec(source)?.[1];
    if (!schema) throw new Error('Cannot locate envSchema in server/src/config.ts; update the documentation reader.');
    for (const match of schema.matchAll(/\b([A-Z][A-Z0-9_]*)\s*:/g)) found.add(match[1]);
  }
  const aliases = new Set(['process.env']);
  for (const match of source.matchAll(/\b([a-zA-Z_$][\w$]*)\s*(?::[^=,;\n]+)?=\s*process\.env\b/g)) aliases.add(match[1]);
  for (const alias of aliases) {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`\\b${escaped}\\s*(?:\\.\\s*([A-Z][A-Z0-9_]*)|\\[\\s*['"]([A-Z][A-Z0-9_]*)['"]\\s*\\])`, 'g');
    for (const match of source.matchAll(pattern)) found.add(match[1] ?? match[2]);
  }
  for (const match of source.matchAll(/\b(?:const|let)\s*\{([^}]+)\}\s*=\s*process\.env\b/g)) {
    for (const field of match[1].split(',')) {
      const name = /^\s*([A-Z][A-Z0-9_]*)\b/.exec(field)?.[1];
      if (name) found.add(name);
    }
  }
  if (file.endsWith('.sh')) {
    for (const match of source.matchAll(/\$(?:\{)?([A-Z][A-Z0-9_]*)/g)) {
      // Bash's own source-stack array is not a user-configurable environment input.
      if (match[1] !== 'BASH_SOURCE') found.add(match[1]);
    }
  }
  return found;
}

function documentedEnvironment(readme, example) {
  const names = new Set();
  // Names in inline code, environment tables, shell assignments, and conventional
  // uppercase-with-underscores prose all count, including commented .env entries.
  for (const match of readme.matchAll(/`([A-Z][A-Z0-9_]*)`|\b([A-Z][A-Z0-9_]*)=/g)) names.add(match[1] ?? match[2]);
  for (const match of readme.matchAll(/^\s*\|\s*([A-Z][A-Z0-9_]*)\s*\|/gm)) names.add(match[1]);
  for (const match of readme.matchAll(/\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b/g)) names.add(match[0]);
  for (const match of example.matchAll(/^\s*(?:#\s*)?(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=/gm)) names.add(match[1]);
  return names;
}

// Exercise the failure-detection parsers on in-memory examples without creating
// temporary repository files or launching any application tests.
function selfCheck() {
  const command = ['npm', 'run', 'absent-script'].join(' ');
  assert.equal(npmMentions(`\x60\x60\x60sh\n${command}\n\x60\x60\x60`)[0]?.name, 'absent-script');
  assert.deepEqual(repositoryPaths('See `docs/missing.md` and `lineup.rounds`.' ).map(item => item.value), ['docs/missing.md']);
  assert.equal(repositoryPaths('Run `node docs/missing.mjs`.')[0]?.value, 'docs/missing.mjs');
  assert.equal(repositoryPaths('Read `missing.txt`.')[0]?.value, 'missing.txt');
  assert.equal(repositoryPaths('```sh\n`docs/missing.md`\n```').length, 0);
  assert.deepEqual(repositoryPaths('`.env` `playtest-review/ui/index.html` `.env.example`').map(item => item.value), ['.env.example']);
  assert.equal(markdownLinks('![TV](docs/screenshots/tv.png)')[0]?.target, 'docs/screenshots/tv.png');
  assert.equal(markdownLinks('<img width="220" src="docs/screenshots/phone.png">')[0]?.target, 'docs/screenshots/phone.png');
  assert.equal(markdownLinks('[guide](missing.md#part)')[0]?.target, 'missing.md#part');
  assert.equal(markdownLinks('[guide][lost]')[0]?.target, undefined);
  assert.equal(markdownLinks('[guide][ref]\n[ref]: missing.md')[1]?.target, 'missing.md');
  assert(headingIds('# A & B\n## A & B').has('a--b-1'));
  const source = 'function config(env = process.env) { return env.NEW_SETTING; }';
  assert(environmentReads(source, 'scripts/example.mjs').has('NEW_SETTING'));
  assert(environmentReads("const { OTHER_SETTING } = process.env; process.env['BRACKET_SETTING'];", 'scripts/example.mjs').has('BRACKET_SETTING'));
  assert(environmentReads('directory="${TMPDIR:-/tmp}"', 'scripts/example.sh').has('TMPDIR'));
  assert.deepEqual(environmentReads('os.environ["LOCAL"] = os.environ["INPUT"]', 'worker.py'), new Set(['INPUT']));
  assert(documentedEnvironment('`UNKNOWN_SETTING`', 'NEW_SETTING=1').has('UNKNOWN_SETTING'));
  assert(documentedEnvironment('| WRONG | unset |', '# OPTIONAL_SETTING=').has('WRONG'));
  assert(documentedEnvironment('Set UNKNOWN_SETTING before starting.', '').has('UNKNOWN_SETTING'));
}

try {
  selfCheck();
  const files = ['README.md', ...walk('docs').filter(file => /\.(?:md|[cm]?[jt]s|sh)$/.test(file))];
  const scripts = JSON.parse(read('package.json')).scripts ?? {};
  for (const file of files) {
    const source = read(file);
    for (const mention of npmMentions(source)) {
      if (!Object.hasOwn(scripts, mention.name)) report(file, source, mention.offset, `npm script "${mention.name}" is absent from package.json`);
    }
    if (!file.endsWith('.md')) continue;
    for (const mention of repositoryPaths(source)) {
      const target = path.resolve(root, mention.value.startsWith('./') || mention.value.startsWith('../') ? path.dirname(file) : '.', mention.value);
      if (!existsSync(target)) report(file, source, mention.offset, `repository path does not exist: ${mention.value}`);
    }
    for (const link of markdownLinks(source)) {
      if (link.target === undefined) { report(file, source, link.offset, `undefined link reference: ${link.label}`); continue; }
      if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(link.target)) continue;
      let target;
      let fragment;
      try {
        const parts = link.target.split('#');
        target = decodeURIComponent(parts[0].split('?')[0]);
        fragment = decodeURIComponent(parts.slice(1).join('#'));
      } catch { report(file, source, link.offset, `malformed relative link: ${link.target}`); continue; }
      const absolute = target.startsWith('/') ? path.join(root, target.slice(1)) : target ? path.resolve(root, path.dirname(file), target) : path.join(root, file);
      if (!existsSync(absolute)) { report(file, source, link.offset, `broken relative link: ${link.target}`); continue; }
      if (fragment && absolute.endsWith('.md') && statSync(absolute).isFile() && !headingIds(readFileSync(absolute, 'utf8')).has(fragment)) {
        report(file, source, link.offset, `missing document heading: ${link.target}`);
      }
    }
  }
  const inputs = ['server/src/config.ts', ...walk('scripts').filter(file => /\.(?:[cm]?[jt]s|sh|py)$/.test(file)), 'simulator/cli.ts'];
  const consumed = new Map();
  for (const file of inputs) for (const name of environmentReads(read(file), file)) {
    const locations = consumed.get(name) ?? [];
    locations.push(file);
    consumed.set(name, locations);
  }
  const documented = documentedEnvironment(read('README.md'), read('.env.example'));
  for (const [name, locations] of consumed) if (!documented.has(name)) errors.push(`Environment: ${name} is read by ${locations.join(', ')} but absent from README.md/.env.example`);
  for (const name of documented) if (!consumed.has(name)) errors.push(`Environment: ${name} is documented but not read by server/src/config.ts or scripts`);
  if (errors.length) {
    console.error(`DOCS CHECK FAILED (${errors.length}):\n${errors.map(error => `- ${error}`).join('\n')}`);
    process.exitCode = 1;
  } else {
    console.log(`DOCS CHECK PASS: ${files.length} files; npm scripts, repository paths, document links and ${consumed.size} environment variables verified.`);
  }
} catch (error) {
  console.error(`DOCS CHECK FAILED: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
