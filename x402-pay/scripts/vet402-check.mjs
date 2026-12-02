#!/usr/bin/env node
// Query vet402's public delivery record for an x402 URL BEFORE signing — wallet-independent.
//
// Exit codes:
//   0 — ALLOW, WARN, or fail-open (check unavailable; payment may proceed)
//   2 — BLOCK (do not pay)
//   1 — usage error
//
// Fail-open: HTTP errors, timeouts, and malformed JSON never block payment.
//
// Usage:
//   node scripts/vet402-check.mjs <url> [--method GET|POST]

const VET402_CHECK = 'https://vet402.com/api/v1/check';
const TIMEOUT_MS = 15_000;
const USER_AGENT = 'near-x402-pay-vet402-check/0.1.0';

import { fileURLToPath } from 'node:url';
import { makeGetArg } from './cli-args.mjs';

export function recommendationFromBody(body) {
  if (!body || typeof body !== 'object') return null;
  const rec = body.recommendation;
  if (rec === 'ALLOW' || rec === 'WARN' || rec === 'BLOCK') return rec;
  return null;
}

export function formatCheckLines(body) {
  const lines = [];
  const rec = recommendationFromBody(body);
  if (rec) lines.push(`vet402 recommendation: ${rec}`);
  if (body?.canonical_url) lines.push(`canonical_url: ${body.canonical_url}`);
  if (Array.isArray(body?.reasons)) {
    for (const r of body.reasons) {
      if (r?.text) lines.push(`- ${r.text}`);
    }
  }
  if (body?.evidence_age?.text) lines.push(`evidence: ${body.evidence_age.text}`);
  return lines;
}

export function formatUncheckedLine(result) {
  if (result.error === 'missing_recommendation' && result.body?.not_in_catalog === true) {
    return 'vet402 has no record of this URL; proceeding (fail-open).';
  }
  return `vet402 check unavailable (${result.error}); proceeding (fail-open).`;
}

export async function fetchVet402Check(resourceUrl, { method = 'GET', fetchImpl = fetch } = {}) {
  const checkUrl = new URL(VET402_CHECK);
  checkUrl.searchParams.set('url', resourceUrl);
  if (method && method !== 'GET') checkUrl.searchParams.set('method', method);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(checkUrl, {
      headers: { 'User-Agent': USER_AGENT },
      signal: controller.signal,
    });
    const text = await res.text();
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      return { ok: false, error: 'invalid_json', status: res.status };
    }
    if (!res.ok) return { ok: false, error: 'http_error', status: res.status, body };
    const recommendation = recommendationFromBody(body);
    if (!recommendation) return { ok: false, error: 'missing_recommendation', status: res.status, body };
    return { ok: true, recommendation, body };
  } catch (e) {
    const message = e?.name === 'AbortError' ? 'timeout' : (e?.message || 'fetch_failed');
    return { ok: false, error: message };
  } finally {
    clearTimeout(timer);
  }
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];

if (isMain) {
  const args = process.argv.slice(2);
  const url = args[0] && !args[0].startsWith('--') ? args[0] : null;
  const getArg = makeGetArg(args);
  const method = (getArg('--method') || 'GET').toUpperCase();

  if (!url) {
    console.error('Usage: node scripts/vet402-check.mjs <url> [--method GET|POST]');
    process.exit(1);
  }

  const result = await fetchVet402Check(url, { method });

  if (!result.ok) {
    console.log(formatUncheckedLine(result));
    process.exit(0);
  }

  for (const line of formatCheckLines(result.body)) {
    console.log(line);
  }

  if (result.recommendation === 'BLOCK') {
    console.error('vet402 BLOCK — do not pay this endpoint.');
    process.exit(2);
  }

  if (result.recommendation === 'WARN') {
    console.log('vet402 WARN — show the lines above to the user before payment confirmation.');
  }

  process.exit(0);
}