/**
 * Dual-engine chore router:
 * Automatically routes clerical/structural tasks ("杂活累活") to DeepSeek API
 * when `deepseekForChores !== false` and a DeepSeek API key is configured,
 * with transparent fallback to Antigravity when unconfigured or on error.
 */

import { runAgyPrompt } from './agy.mjs';
import { callDeepseekApi } from './deepseek.mjs';
import { loadState } from './state.mjs';

export function shouldUseDeepseekForChore(state, forceEngine = '') {
  if (forceEngine === 'deepseek') return true;
  if (forceEngine === 'antigravity') return false;
  return Boolean(
    state &&
      state.deepseekForChores !== false &&
      typeof state.deepseekApiKey === 'string' &&
      state.deepseekApiKey.trim().length > 0
  );
}

export async function runChoreLlm({
  prompt,
  cwd = '',
  state = null,
  agyModel = '',
  orchestrator = null,
  agyPath = '',
  temperature = 0.35,
  maxTokens = 4096,
  systemPrompt = '',
  agyRunner = runAgyPrompt,
  deepseekRunner = callDeepseekApi,
  onChunk = null,
  signal = null,
  forceEngine = '',
  resumeSessionId = '',
}) {
  const effectiveState = state || loadState();
  const useDs = shouldUseDeepseekForChore(effectiveState, forceEngine);
  let fallbackFrom = '';

  if (useDs) {
    try {
      const dsRes = await deepseekRunner({
        apiKey: effectiveState.deepseekApiKey,
        baseUrl: effectiveState.deepseekBaseUrl || 'https://api.deepseek.com',
        model: effectiveState.deepseekModel || 'deepseek-chat',
        reasoningEffort: effectiveState.deepseekReasoningEffort ?? '',
        systemPrompt,
        prompt,
        temperature,
        maxTokens,
        signal,
        onChunk,
      });
      return {
        text: String(dsRes?.text || ''),
        engine: 'deepseek',
        model: dsRes?.model || effectiveState.deepseekModel || 'deepseek-chat',
        sessionId: '',
        fallbackFrom: '',
      };
    } catch (err) {
      if (err?.name === 'AbortError' || forceEngine === 'deepseek') {
        throw err;
      }
      fallbackFrom = 'deepseek';
    }
  }

  const agRes = await agyRunner({
    prompt,
    cwd: cwd || effectiveState.repoPath,
    model: agyModel || effectiveState.agyModel,
    orchestrator: orchestrator || undefined,
    customPath: agyPath || effectiveState.agyPath,
    resumeSessionId,
    allowTools: false,
    signal,
    onChunk,
  });

  return {
    text: String(agRes?.text || ''),
    engine: 'antigravity',
    model: agyModel || effectiveState.agyModel || '',
    sessionId: agRes?.sessionId || '',
    fallbackFrom,
  };
}
