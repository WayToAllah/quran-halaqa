// Run after cap sync. Catch a stale copy or a Pages build in the APK before Gradle.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const assets = 'android/app/src/main/assets';
const root = join(assets, 'public');
const read = (name) => readFileSync(join(assets, name), 'utf8');
const config = JSON.parse(read('capacitor.config.json'));
assert.equal(config.webDir, 'dist-android');
assert.ok(!config.server?.url, 'The APK must load the local bundle.');
assert.ok(!config.server?.allowNavigation, 'External origins must not receive the bridge.');
const plugins = JSON.parse(read('capacitor.plugins.json')).map((entry) => entry.pkg);
for (const pkg of ['@capacitor/app', '@capacitor/share', '@capacitor/filesystem']) {
  assert.ok(plugins.includes(pkg), 'Missing native plugin ' + pkg);
}

const html = read('public/index.html');
assert.match(html, /viewport-fit=auto/);
assert.match(html, /src="\/assets\/[^"]+\.js"/);
assert.doesNotMatch(html, /quran-halaqa\/v\d+\/|https?:\/\/|rel="manifest"/);
for (const webOnly of ['sw.js', 'manifest.webmanifest', 'child.html']) {
  assert.ok(!existsSync(join(root, webOnly)), 'Unexpected web entry ' + webOnly);
}
assert.ok(existsSync(join(root, config.server.errorPath)));
for (const entry of readdirSync(config.webDir, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue;
  const built = join(entry.parentPath, entry.name);
  const installed = join(root, built.slice(config.webDir.length));
  assert.ok(readFileSync(installed).equals(readFileSync(built)), 'Stale asset ' + installed);
}
console.log('Verified local Android assets and Capacitor plugins.');
