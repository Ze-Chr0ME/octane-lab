'use strict';
// Publishes a release on GitHub, which installed copies pick up as an update.
//   1. raise "version" in package.json, commit and push
//   2. npm run release                 (notes generated from the commits)
//      npm run release -- notes.md     (notes from a file)
// Needs the GitHub CLI, signed in with write access.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { REPO } = require('../src/lib/updater');
const { version } = require('../package.json');
const root = path.join(__dirname, '..'), tag = `v${version}`, notes = process.argv[2];
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8', ...opts });
const fail = message => { console.error(message); process.exit(1); };

const tags = JSON.parse(run('gh', ['release', 'list', '-R', REPO, '--limit', '100', '--json', 'tagName'])).map(r => r.tagName);
if (tags.includes(tag)) fail(`${tag} already exists. Raise "version" in package.json first.`);
if (notes && !fs.existsSync(notes)) fail(`Release notes not found: ${notes}`);
if (run('git', ['status', '--porcelain']).trim()) fail('Commit your changes first.');
run('git', ['fetch', 'origin']);
const head = run('git', ['rev-parse', 'HEAD']).trim();
if (!run('git', ['branch', '-r', '--contains', head]).trim()) fail('Push your commits first.');
if (!fs.existsSync(path.join(root, 'build', 'ffmpeg', 'ffmpeg.exe'))) fail('Put ffmpeg.exe in build\\ffmpeg first, or clips will not record on other PCs.');
run('npm run dist', [], { stdio: 'inherit', shell: true });
run('gh', ['release', 'create', tag, path.join(root, 'dist', `Octane-Lab-Setup-${version}.exe`), '-R', REPO, '--target', head,
  '--title', `Octane Lab ${version}`, ...(notes ? ['--notes-file', notes] : ['--generate-notes'])], { stdio: 'inherit' });
