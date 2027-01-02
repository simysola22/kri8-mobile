import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { resolveApiConfig } from '../src/config/api';

const PRODUCTION_URL = 'https://kri8-obvh.onrender.com';

test('only production builds may use the production API', () => {
  assert.deepEqual(resolveApiConfig(PRODUCTION_URL, 'production'), { baseUrl: PRODUCTION_URL, error: null });

  for (const appEnv of ['development', 'preview', 'staging', '', undefined]) {
    for (const url of [PRODUCTION_URL, `${PRODUCTION_URL}/`, 'https://KRI8-OBVH.onrender.com.', 'https://api.kri8.space']) {
      const config = resolveApiConfig(url, appEnv);
      assert.ok(config.error, `${url} must be rejected for ${String(appEnv)}`);
      assert.match(config.baseUrl, /\.invalid$/);
    }
  }
});

test('a missing or malformed address fails closed in every environment', () => {
  for (const appEnv of ['development', 'preview', 'production', undefined]) {
    for (const url of [undefined, '', '  ', 'not a url', 'ftp://x.test', 'https://user@x.test', 'https://x.test/api']) {
      const config = resolveApiConfig(url, appEnv);
      assert.ok(config.error);
      assert.match(config.baseUrl, /\.invalid$/);
    }
  }
});

test('local and staging addresses work, with https required outside development', () => {
  assert.equal(resolveApiConfig('http://192.168.1.20:8080/', 'development').baseUrl, 'http://192.168.1.20:8080');
  assert.equal(resolveApiConfig('https://staging.example.com', 'preview').error, null);
  assert.ok(resolveApiConfig('http://staging.example.com', 'preview').error);
  assert.ok(resolveApiConfig('http://kri8-obvh.onrender.com', 'production').error);
});

const root = path.resolve(process.cwd());

test('only the production EAS profile names the production API', () => {
  const eas = JSON.parse(readFileSync(path.join(root, 'eas.json'), 'utf8')) as {
    build: Record<string, { env?: Record<string, string> }>;
  };
  for (const [name, profile] of Object.entries(eas.build)) {
    assert.equal(profile.env?.EXPO_PUBLIC_APP_ENV, name);
    const url = profile.env?.EXPO_PUBLIC_API_BASE_URL;
    if (name === 'production') assert.equal(resolveApiConfig(url, name).error, null);
    else if (url !== undefined) assert.equal(resolveApiConfig(url, name).error, null, `${name} profile`);
  }
});

test('no module bypasses the shared API configuration', () => {
  const offenders = ['app', 'src'].flatMap((directory) =>
    (readdirSync(path.join(root, directory), { recursive: true }) as string[])
      .filter((file) => /\.tsx?$/.test(file))
      .map((file) => path.join(directory, file))
      .filter((file) => file !== path.join('src', 'config', 'api.ts'))
      .filter((file) => /EXPO_PUBLIC_API_BASE_URL\s*\?\?|process\.env\.EXPO_PUBLIC_API|onrender\.com/.test(
        readFileSync(path.join(root, file), 'utf8'),
      )));
  assert.deepEqual(offenders, []);
});
