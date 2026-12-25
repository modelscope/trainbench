// Copyright (c) ModelScope Contributors. All rights reserved.
// Run from webui with node --experimental-strip-types --test tests/researchEval.test.mjs

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { listTrainCheckpoints } from '../server/checkpoints.ts';
import { preserveResearchResult, readEvalReport, researchMetric } from '../server/evalReport.ts';

const root = mkdtempSync(join(tmpdir(), 'research-'));
after(() => rmSync(root, { recursive: true, force: true }));
const file = join(root, 'results.jsonl');
const id = { name: 'accuracy', aggregation: 'mean', dimensions: {} };
const row = {
  dataset_name: 'dev', schema_version: 2, primary_metric_identity: id,
  metrics: [{ identity: id, score: 0.5, num: 12, semantics: { direction: 'higher_is_better' } }],
};

function metric(rows, key = 'score', direction = 'higher') {
  writeFileSync(file, JSON.stringify({ Native: rows }) + '\n');
  return researchMetric(readEvalReport(file), 'dev', key, direction);
}

test('v2 selects the full declared identity, independent of dataset and metric order', () => {
  const other = { identity: { ...id, dimensions: { k: 2 } }, score: 1, num: 12 };
  const native = [{ dataset_name: 'other', score: 1 }, { ...row, metrics: [other, ...row.metrics] }];
  assert.deepEqual(metric(native), { metric: 'accuracy:mean', score: 0.5, num: 12 });
  assert.equal(readEvalReport(file)[1].rows[0].score, 0.5);
  assert.equal(metric(native, 'accuracy'), undefined);
  assert.equal(metric(native, 'accuracy:mean[k=2]').score, 1);
  assert.equal(metric(native, 'mean_acc').score, 0.5);
  assert.equal(metric(native, 'score', 'lower'), undefined);
});

test('no first-row, diagnostic, incomplete, or missing-primary fallback', () => {
  assert.equal(metric([row, row]), undefined);
  assert.equal(metric([{ ...row, primary_metric_identity: null, score: 1 }]), undefined);
  assert.equal(metric([{ ...row, metrics: [{ identity: id, score: 1, semantics: { kind: 'diagnostic' } }] }]), undefined);
  assert.equal(metric([{ ...row, execution_summary: { incomplete: true } }]), undefined);
  assert.equal(metric([{ ...row, metrics: [{ identity: id, score: 1, num: 0 }] }]), undefined);
  assert.equal(metric([row], 'missing'), undefined);
});

test('legacy scores preserve true zero without converting null, blank or boolean to zero', () => {
  const legacy = { dataset_name: 'dev', score: 0, metrics: [{ name: 'mean_acc', score: 0.25 }] };
  assert.equal(metric([legacy], 'score', 'lower').score, 0);
  assert.equal(metric([legacy], 'mean_acc').score, 0.25);
  for (const score of [null, undefined, '', false]) assert.equal(metric([{ ...legacy, score }]), undefined);
});

test('two adapters with the same basename cannot share a score', () => {
  const local = { model: 'base', adapters: ['/a/checkpoint-final'] };
  writeFileSync(file, JSON.stringify({ ...local, Native: [row] }));
  assert.equal(readEvalReport(file, local)[0].rows[0].score, 0.5);
  for (const target of [{ model: 'base' }, { ...local, model: 'other' }, { ...local, adapters: ['/b/checkpoint-final'] }]) {
    assert.throws(() => readEvalReport(file, target), /model or adapters/);
  }
});

test('resolve flat and nested artifacts, excluding incomplete saves and version wrappers', () => {
  const save = (name, ...files) => {
    const path = join(root, name);
    mkdirSync(path, { recursive: true });
    for (const f of files) writeFileSync(join(path, f), '');
    return path;
  };
  const adapter = save('v0-1/checkpoint-final', 'adapter_config.json', 'adapter_model.safetensors');
  const full = save('checkpoint-1', 'config.json');
  save('v1-2/checkpoint-3', 'adapter_model.safetensors');
  save('v2-3', 'args.json');
  assert.deepEqual(Object.fromEntries(listTrainCheckpoints(root).map((c) => [c.path, c.kind])), {
    [adapter]: 'lora', [full]: 'full',
  });
});

test('an agent editing notes cannot replace a measured score or move it to a different task', () => {
  const evidence = { checkpoint: '/a', runDir: '/eval', metric: 'accuracy:mean', num: 12 };
  const previous = { index: 1, trainTaskId: 'a', evalTaskId: 'e', score: 0, evidence };
  const next = { index: 1, trainTaskId: 'a', score: 1, note: 'updated' };
  preserveResearchResult(next, previous);
  assert.deepEqual(next, { ...previous, note: 'updated' });
  for (const change of [{ trainTaskId: 'b' }, { trainTaskId: 'a', evalTaskId: 'other' }]) {
    const replacement = { index: 1, score: 1, ...change };
    preserveResearchResult(replacement, previous);
    assert.equal(replacement.score, undefined);
    assert.equal(replacement.evidence, undefined);
  }
});
