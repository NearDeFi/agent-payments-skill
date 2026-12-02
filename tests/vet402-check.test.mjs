// Unit tests for vet402-check (x402-pay/scripts/vet402-check.mjs).
// Pure logic and mocked fetch — deterministic where possible.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  recommendationFromBody,
  formatCheckLines,
  formatUncheckedLine,
  fetchVet402Check,
} from '../x402-pay/scripts/vet402-check.mjs';

test('recommendationFromBody: reads ALLOW/WARN/BLOCK', () => {
  assert.equal(recommendationFromBody({ recommendation: 'ALLOW' }), 'ALLOW');
  assert.equal(recommendationFromBody({ recommendation: 'WARN' }), 'WARN');
  assert.equal(recommendationFromBody({ recommendation: 'BLOCK' }), 'BLOCK');
  assert.equal(recommendationFromBody({ recommendation: 'UNKNOWN' }), null);
  assert.equal(recommendationFromBody(null), null);
});

test('formatCheckLines: includes recommendation and reasons', () => {
  const lines = formatCheckLines({
    recommendation: 'WARN',
    canonical_url: 'https://example.test/paid',
    reasons: [{ text: 'No paid delivery in 30 days.' }],
    evidence_age: { text: 'No recent paid test.' },
  });
  assert.ok(lines.some((l) => l.includes('WARN')));
  assert.ok(lines.some((l) => l.includes('https://example.test/paid')));
  assert.ok(lines.some((l) => l.includes('No paid delivery')));
});

test('fetchVet402Check: fail-open on HTTP error body', async () => {
  const fetchImpl = async () => ({
    ok: false,
    status: 503,
    text: async () => '{"recommendation":"ALLOW"}',
  });
  const result = await fetchVet402Check('https://example.test/x', { fetchImpl });
  assert.equal(result.ok, false);
  assert.equal(result.error, 'http_error');
});

test('fetchVet402Check: parses ALLOW', async () => {
  const payload = { recommendation: 'ALLOW', canonical_url: 'https://example.test/x', reasons: [] };
  const fetchImpl = async () => ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify(payload),
  });
  const result = await fetchVet402Check('https://example.test/x', { fetchImpl });
  assert.equal(result.ok, true);
  assert.equal(result.recommendation, 'ALLOW');
});

test('formatUncheckedLine: a URL with no record is not reported as unavailable', async () => {
  const fetchImpl = async () => ({
    ok: true,
    status: 200,
    text: async () => '{"recommendation":null,"not_in_catalog":true}',
  });
  const result = await fetchVet402Check('https://example.test/x', { fetchImpl });
  assert.equal(result.ok, false);
  assert.match(formatUncheckedLine(result), /no record of this URL/);
  assert.match(formatUncheckedLine({ ok: false, error: 'timeout' }), /unavailable \(timeout\)/);
});

test('fetchVet402Check: names itself in User-Agent', async () => {
  let headers;
  const fetchImpl = async (_url, init) => {
    headers = init.headers;
    return { ok: true, status: 200, text: async () => '{"recommendation":"ALLOW"}' };
  };
  await fetchVet402Check('https://example.test/x', { fetchImpl });
  assert.match(headers['User-Agent'], /^near-x402-pay-vet402-check\/\d+\.\d+\.\d+$/);
});
