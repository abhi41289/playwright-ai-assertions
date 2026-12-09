import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect as playwrightExpect } from '@playwright/test';
import { aiMatchers, configureJudge, expect, test } from '../src/index.js';

// Exercises the real Ollama judge code path end to end, against a local mock of Ollama's /api/chat.
let server: Server;
let baseUrl: string;
let requests = 0;
const temperatures: unknown[] = [];
const cacheDir = mkdtempSync(join(tmpdir(), 'ai-judge-e2e-'));

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk: Buffer) => (body += chunk.toString()));
    req.on('end', () => {
      requests++;
      const prompt = JSON.parse(body) as {
        model: string;
        format: string;
        options?: { temperature?: number };
        messages: Array<{ content: string }>;
      };
      temperatures.push(prompt.options?.temperature);
      const userPrompt = prompt.messages[1]?.content ?? '';
      const score = userPrompt.includes('Ravi') ? 0.92 : 0.1;
      res.setHeader('content-type', 'application/json');
      res.end(
        JSON.stringify({
          model: prompt.model,
          message: { role: 'assistant', content: JSON.stringify({ score, reasoning: `mock ollama, format=${prompt.format}` }) },
          prompt_eval_count: 150,
          eval_count: 18,
        }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

test.afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  rmSync(cacheDir, { recursive: true, force: true });
});

test('record: first run calls Ollama and saves the verdict', async ({}, testInfo) => {
  configureJudge({ provider: 'ollama', model: 'llama3.1:8b', baseUrl, cache: 'record', cacheDir });
  await expect('Transferred ₹500 to Ravi').toMatchMeaning('the transfer to Ravi worked');
  expect(requests).toBe(1);
  expect(readdirSync(cacheDir)).toHaveLength(1);

  const record = JSON.parse(String(testInfo.attachments.at(-1)?.body)) as Record<string, any>;
  expect(record).toMatchObject({
    judge: 'ollama:llama3.1:8b',
    fromCache: false,
    score: 0.92,
    verdict: { reasoning: 'mock ollama, format=json', usage: { inputTokens: 150, outputTokens: 18 } },
  });
});

test('record: second run reuses the saved verdict without calling Ollama', async () => {
  configureJudge({ provider: 'ollama', model: 'llama3.1:8b', baseUrl, cache: 'record', cacheDir });
  await expect('Transferred ₹500 to Ravi').toMatchMeaning('the transfer to Ravi worked');
  expect(requests).toBe(1);
});

test('replay: works from saved verdicts even with Ollama unreachable, fails clearly on a miss', async () => {
  configureJudge({ provider: 'ollama', model: 'llama3.1:8b', baseUrl: 'http://127.0.0.1:9', cache: 'replay', cacheDir });
  await expect('Transferred ₹500 to Ravi').toMatchMeaning('the transfer to Ravi worked');

  const error = await expect('A different reply')
    .toMatchMeaning('the transfer to Ravi worked')
    .then(() => undefined, (e: Error) => e);
  expect(error?.message).toMatch(/No saved verdict for this assertion \(cache mode "replay"/);
});

test('samples: each vote reaches Ollama with the temperature, is saved separately, and replays offline', async ({}, testInfo) => {
  const reply = 'Ravi received the ₹200 refund';
  const before = { requests, files: readdirSync(cacheDir).length };
  temperatures.length = 0;
  configureJudge({ provider: 'ollama', baseUrl, cache: 'record', cacheDir, samples: 3, temperature: 0.7 });
  await expect(reply).toMatchMeaning('the refund to Ravi went through');
  expect(requests - before.requests).toBe(3);
  expect(temperatures).toEqual([0.7, 0.7, 0.7]);
  expect(readdirSync(cacheDir)).toHaveLength(before.files + 3);

  const record = JSON.parse(String(testInfo.attachments.at(-1)?.body)) as Record<string, any>;
  expect(record).toMatchObject({ samples: 3, scores: [0.92, 0.92, 0.92], score: 0.92, cachedSamples: 0, temperature: 0.7 });

  configureJudge({ provider: 'ollama', baseUrl: 'http://127.0.0.1:9', cache: 'replay', cacheDir, samples: 3, temperature: 0.7 });
  await expect(reply).toMatchMeaning('the refund to Ravi went through');
  const replayed = JSON.parse(String(testInfo.attachments.at(-1)?.body)) as Record<string, any>;
  expect(replayed).toMatchObject({ fromCache: true, cachedSamples: 3, scores: [0.92, 0.92, 0.92] });
});

test('an unreachable judge fails the assertion with a clear reason, even under .not', async () => {
  configureJudge({
    provider: 'ollama',
    baseUrl: 'http://127.0.0.1:9',
    cache: 'off',
    requestTimeout: 200,
    retries: 0,
  });
  const error = await expect('anything')
    .not.toMatchMeaning('something else')
    .then(() => undefined, (e: Error) => e);
  expect(error?.message).toMatch(/Could not reach the Ollama judge at http:\/\/127\.0\.0\.1:9\/api\/chat/);
});

test('retries then reports Judge unavailable', async () => {
  configureJudge({
    provider: 'ollama',
    baseUrl: 'http://127.0.0.1:9',
    cache: 'off',
    requestTimeout: 100,
    retries: 2,
    retryBackoffMs: 1,
  });
  const error = await expect('anything')
    .toMatchMeaning('something else')
    .then(() => undefined, (e: Error) => e);
  expect(error?.message).toMatch(/Judge unavailable \(ollama:llama3\.1:8b\) after 3 attempt\(s\)/);
  expect(error?.message).toMatch(/Could not reach the Ollama judge/);
  expect(error?.message).toMatch(/ollama serve/);
});

test('onUnavailable skip stops the test when the judge is down', async () => {
  configureJudge({
    provider: 'ollama',
    baseUrl: 'http://127.0.0.1:9',
    cache: 'off',
    requestTimeout: 100,
    retries: 0,
    onUnavailable: 'skip',
  });
  await expect('anything').toMatchMeaning('something else');
  throw new Error('onUnavailable skip should have stopped this test');
});

test('onUnavailable skip still fails a missing replay verdict', async () => {
  configureJudge({
    provider: 'ollama',
    model: 'llama3.1:8b',
    baseUrl: 'http://127.0.0.1:9',
    cache: 'replay',
    cacheDir,
    retries: 0,
    onUnavailable: 'skip',
  });
  const error = await expect('never recorded')
    .toMatchMeaning('no saved verdict')
    .then(() => undefined, (e: Error) => e);
  expect(error?.message).toMatch(/No saved verdict for this assertion \(cache mode "replay"/);
  expect(test.info().status).toBe('passed');
});

test('soft negated onUnavailable skip does not record a failure', async () => {
  configureJudge({
    provider: 'ollama',
    baseUrl: 'http://127.0.0.1:9',
    cache: 'off',
    requestTimeout: 100,
    retries: 0,
    onUnavailable: 'skip',
  });
  const info = test.info();
  const errorsBefore = info.errors.length;
  await expect.soft('anything').not.toMatchMeaning('something else');
  expect(info.errors.length).toBe(errorsBefore);
  expect(info.status).toBe('skipped');
});

test('a custom expect message does not turn a hard outage into a soft skip', async () => {
  configureJudge({
    provider: 'ollama',
    baseUrl: 'http://127.0.0.1:9',
    cache: 'off',
    requestTimeout: 100,
    retries: 0,
    onUnavailable: 'skip',
  });
  await expect('anything', 'soft semantic check').toMatchMeaning('something else');
  throw new Error('a hard expect should have stopped this test');
});

test('a custom expect message on expect.soft does not record a failure', async () => {
  configureJudge({
    provider: 'ollama',
    baseUrl: 'http://127.0.0.1:9',
    cache: 'off',
    requestTimeout: 100,
    retries: 0,
    onUnavailable: 'skip',
  });
  const info = test.info();
  const errorsBefore = info.errors.length;
  await expect.soft('anything', 'semantic check').not.toMatchMeaning('something else');
  expect(info.errors.length).toBe(errorsBefore);
  expect(info.status).toBe('skipped');
});

test('expect.configure({ soft: true }) does not record a failure on an outage', async () => {
  configureJudge({
    provider: 'ollama',
    baseUrl: 'http://127.0.0.1:9',
    cache: 'off',
    requestTimeout: 100,
    retries: 0,
    onUnavailable: 'skip',
  });
  const info = test.info();
  const errorsBefore = info.errors.length;
  const softExpect = expect.configure({ soft: true });
  await softExpect('anything', 'hard wording').toMatchMeaning('something else');
  expect(info.errors.length).toBe(errorsBefore);
  expect(info.status).toBe('skipped');
});

test('an expect extended with aiMatchers keeps expect.soft on an outage', async () => {
  configureJudge({
    provider: 'ollama',
    baseUrl: 'http://127.0.0.1:9',
    cache: 'off',
    requestTimeout: 100,
    retries: 0,
    onUnavailable: 'skip',
  });
  const extended = playwrightExpect.extend(aiMatchers);
  const info = test.info();
  const errorsBefore = info.errors.length;
  await extended.soft('anything', 'semantic check').toMatchMeaning('something else');
  expect(info.errors.length).toBe(errorsBefore);
  expect(info.status).toBe('skipped');
});

test('soft onUnavailable skip does not record a soft failure', async () => {
  configureJudge({
    provider: 'ollama',
    baseUrl: 'http://127.0.0.1:9',
    cache: 'off',
    requestTimeout: 100,
    retries: 0,
    onUnavailable: 'skip',
  });
  const info = test.info();
  const errorsBefore = info.errors.length;
  await expect.soft('anything').toMatchMeaning('something else');
  expect(info.errors.length).toBe(errorsBefore);
  expect(info.expectedStatus).toBe('skipped');
  await expect('still here').toContain('still');
});
