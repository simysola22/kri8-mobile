import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const readJson = (file: string) => JSON.parse(readFileSync(path.resolve(file), 'utf8'));

// Camera, voice and photo capture are placeholders. When one is built, add its
// library and permission back together and update these lists.
const UNUSED_PERMISSIONS = [
  'CAMERA',
  'RECORD_AUDIO',
  'MODIFY_AUDIO_SETTINGS',
  'READ_EXTERNAL_STORAGE',
  'WRITE_EXTERNAL_STORAGE',
].map((name) => `android.permission.${name}`);

test('the app neither declares nor inherits permissions it does not use', () => {
  const { expo } = readJson('app.json');
  for (const permission of UNUSED_PERMISSIONS) {
    assert.ok(!expo.android.permissions.includes(permission), `${permission} is declared`);
    assert.ok(expo.android.blockedPermissions.includes(permission), `${permission} is not blocked`);
  }
  assert.doesNotMatch(JSON.stringify(expo), /NS(Camera|Microphone|PhotoLibrary)/);
});

test('libraries that add camera, microphone or photo permissions are not installed', () => {
  const { dependencies } = readJson('package.json');
  for (const name of ['expo-camera', 'expo-av', 'expo-audio', 'expo-image-picker', 'expo-media-library']) {
    assert.equal(name in dependencies, false, name);
  }
});

test('app lock keeps its biometric permission', () => {
  const { expo } = readJson('app.json');
  assert.ok(expo.android.permissions.includes('android.permission.USE_BIOMETRIC'));
  assert.match(JSON.stringify(expo.plugins), /faceIDPermission/);
});
