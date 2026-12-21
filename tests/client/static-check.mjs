import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const read = (path) => readFile(resolve(root, path), 'utf8');
const [index, launcher, app, fixture, exporter, css] = await Promise.all([
  read('index.html'), read('src/launcher.js'), read('src/client/app.js'),
  read('src/client/fixture.js'), read('src/client/report-export.js'),
  Promise.all(['tokens', 'client/app', 'client/responsive', 'client/evidence', 'client/calculation', 'client/process']
    .map((name) => read('assets/css/' + name + '.css'))).then((parts) => parts.join('\n'))
]);

// Retain the shared shell and source-integrity checks from the original client.
assert.match(index, /assets\/css\/tokens\.css/);
assert.match(index, /src\/launcher\.js/);
assert.doesNotMatch(index, /boot-screen|正在载入/);
for (const mount of ['app', 'session-menu-root', 'dialog-root', 'overlay-root', 'toast-root']) {
  assert.match(index, new RegExp(`id=["']${mount}["']`), `missing shared mount: ${mount}`);
}
assert.match(launcher, /client:\s*\{/);
assert.match(launcher, /ops:\s*\{/);
assert.doesNotMatch(launcher, /client2:\s*\{/);
for (const module of ['fixture', 'evidence', 'calculation', 'report-export', 'app']) {
  assert.ok(launcher.includes('src/client/' + module + '.js'));
}
assert.match(launcher, /src\/ops\/namespace\.js/);
assert.match(launcher, /reload\(\)/);
for (const directory of ['user-client', 'ops-console', 'src/client2', 'assets/css/client2', 'assets/vendor/client2', 'tests/client2']) {
  assert.equal(existsSync(resolve(root, directory)), false, `retired duplicate directory: ${directory}`);
}
assert.doesNotMatch(launcher + app, /\.\.\/(?:ops-console|user-client)\//);
assert.doesNotMatch(app, /route-unavailable|进入轻量用户端|renderUnavailableRoute/);
assert.doesNotMatch(app, /#\/templates(?:[/'"]|$)|outputProfiles|data-template-/);
assert.doesNotMatch(app + fixture, /MCP/);
assert.doesNotMatch(app, /\bfetch\s*\(/, 'the demo application must not call a live backend');
assert.doesNotMatch(app, /type=["']module["']/);
assert.doesNotMatch(app, /用户端 2|查看原版/);
assert.ok(fixture.includes('agentApiAccess') && fixture.includes('analysisRun'));
for (const pattern of [/\.markdown-body/, /\.composer\s*\{/, /\.analysis-flow/, /\.source-drawer/, /prefers-reduced-motion/]) {
  assert.match(css, pattern);
}
for (const asset of ['pdf-lib.min.js', 'fontkit.umd.min.js', 'NotoSansSC-Regular.ttf']) {
  assert.equal(existsSync(resolve(root, 'assets/vendor/client', asset)), true, `missing report-export dependency: ${asset}`);
}
assert.match(exporter, /assets\/vendor\/client\/NotoSansSC-Regular\.ttf/);
assert.doesNotMatch(exporter, /assets\/vendor\/client2\//);

console.log('client static-check: passed (shared shell, canonical assets, report dependencies)');
