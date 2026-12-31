import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildAgyRunArgs, FALLBACK_AGY_MODELS, formatAgyModelLabel, parseAgyModelsOutput, parseAgyUsageOutput } from '../backend/agy.mjs';

test('FALLBACK_AGY_MODELS includes both Orchestrator (交响乐团) models at the top', () => {
  assert.ok(FALLBACK_AGY_MODELS.length >= 23, `expected >=23 fallback models, got ${FALLBACK_AGY_MODELS.length}`);
  assert.equal(FALLBACK_AGY_MODELS[0].id, 'gemini-pro-orchestrator-neon');
  assert.ok(FALLBACK_AGY_MODELS[0].label.includes('交响乐团'));
  assert.equal(FALLBACK_AGY_MODELS[1].id, 'gemini-pro-orchestrator');
  assert.ok(FALLBACK_AGY_MODELS[1].label.includes('交响乐团'));
});

test('parseAgyModelsOutput parses live agy output, strips ANSI, deduplicates, and ranks Orchestrator first', () => {
  const sample = [
    '\u001b[2mFetching available models...\u001b[0m',
    'gemini-4-hydrogen-low\tGemini Hydrogen (Low)',
    'gemini-4-neon-high\tGemini Neon (High)',
    'gemini-pro-orchestrator\tOrchestrator (Carbon)',
    'gemini-pro-orchestrator-neon  Orchestrator (Neon)',
    'gemini-4-neon-high\tDuplicate Should Be Dropped',
    'custom-model-v1\tCustom Model',
  ].join('\n');

  const parsed = parseAgyModelsOutput(sample);
  assert.equal(parsed.length, 5);
  assert.equal(parsed[0].id, 'gemini-pro-orchestrator-neon');
  assert.equal(parsed[0].label, 'Orchestrator (Neon) · 交响乐团');
  assert.equal(parsed[1].id, 'gemini-pro-orchestrator');
  assert.equal(parsed[1].label, 'Orchestrator (Carbon) · 交响乐团');
  assert.equal(parsed[2].id, 'gemini-4-neon-high');
  assert.equal(parsed[2].label, 'Gemini Neon (High)');
  assert.equal(parsed[3].id, 'gemini-4-hydrogen-low');
  assert.equal(parsed[4].id, 'custom-model-v1');
  assert.equal(formatAgyModelLabel('future-orchestrator', 'Future Orchestrator'), 'Future Orchestrator · 交响乐团');
});

test('parseAgyUsageOutput parses live tab-delimited agy usage output with optional resetAt', () => {
  const sample = [
    '\u001b[2mFetching usage...\u001b[0m',
    'Gemini Models\tWeekly Limit Remaining\t70%\t2027-01-06T06:34:32Z',
    'Gemini Models\tFive Hour Limit Remaining\t67%\t2026-12-31T09:08:14Z',
    'Claude and GPT models\tWeekly Limit Remaining\t100%\t',
    'Claude and GPT models\tFive Hour Limit Remaining\t100%\t',
  ].join('\n');

  const parsed = parseAgyUsageOutput(sample);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.groups.length, 2);

  const gm = parsed.groups.find((g) => g.family === 'gemini');
  assert.ok(gm);
  assert.equal(gm.fiveHour.percent, 67);
  assert.equal(gm.fiveHour.resetAt, '2026-12-31T09:08:14Z');
  assert.equal(gm.weekly.percent, 70);
  assert.equal(gm.weekly.resetAt, '2027-01-06T06:34:32Z');

  const cg = parsed.groups.find((g) => g.family === 'claude_gpt');
  assert.ok(cg);
  assert.equal(cg.fiveHour.percent, 100);
  assert.equal(cg.fiveHour.resetAt, '');
  assert.equal(cg.weekly.percent, 100);

  const empty = parseAgyUsageOutput('no valid data here');
  assert.equal(empty.ok, false);
  assert.equal(empty.groups.length, 0);
});

test('buildAgyRunArgs handles Orchestrator --settings, standalone --effort, and tool permission flags', () => {
  const orchArgs = buildAgyRunArgs({
    model: 'gemini-pro-orchestrator-neon',
    effort: 'xhigh', // must be ignored for Orchestrator
    orchestrator: { planner: 'gemini-4-neon-xhigh', executor: 'gemini-helium-high' },
    allowTools: true,
  });
  assert.ok(orchArgs.includes('--model'));
  assert.ok(!orchArgs.includes('--effort'), 'Orchestrator must NEVER receive --effort');
  const settingsIdx = orchArgs.indexOf('--settings');
  assert.ok(settingsIdx !== -1, 'Orchestrator with overrides must pass --settings');
  assert.deepEqual(JSON.parse(orchArgs[settingsIdx + 1]), {
    orchestrator: { planner: 'gemini-4-neon-xhigh', executor: 'gemini-helium-high' },
  });
  assert.ok(orchArgs.includes('--dangerously-skip-permissions'));
  assert.ok(!orchArgs.includes('--sandbox'));

  const bareArgs = buildAgyRunArgs({
    model: 'custom-model',
    effort: 'high',
    allowTools: false,
  });
  assert.equal(bareArgs[bareArgs.indexOf('--effort') + 1], 'high');
  assert.ok(bareArgs.includes('--sandbox'));

  const suffixedArgs = buildAgyRunArgs({
    model: 'gemini-4-neon-xhigh',
    effort: 'low', // already suffixed
    allowTools: false,
  });
  assert.ok(!suffixedArgs.includes('--effort'), 'Already suffixed model ID must not duplicate --effort');
});
