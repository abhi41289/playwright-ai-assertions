export { test, expect, aiMatchers } from './fixture.js';
export type { AiJudgeWorkerOptions } from './fixture.js';

export { configureJudge, createJudge, getJudge, setJudge } from './config.js';
export { judgeWithCache, cacheKey } from './cache.js';

export { FakeJudge } from './judges/fake.js';
export type { FakeJudgeOptions } from './judges/fake.js';
export { OllamaJudge } from './judges/ollama.js';
export type { OllamaJudgeOptions } from './judges/ollama.js';
export { OpenAICompatibleJudge } from './judges/openai.js';
export type { OpenAICompatibleJudgeOptions } from './judges/openai.js';
export { AnthropicJudge } from './judges/anthropic.js';
export type { AnthropicJudgeOptions } from './judges/anthropic.js';
export { JudgeUnavailableError, withRetries, isRetryableJudgeError } from './judges/retry.js';
export { JudgeConfigError, JudgeHttpError, JudgeTransportError } from './judges/http.js';
export { PROMPT_VERSION, computePromptVersion, SYSTEM_PROMPT } from './judges/prompt.js';

export { findPii, luhnValid, mask } from './matchers/pii.js';
export type { PiiFinding, PiiKind, PiiOptions } from './matchers/pii.js';
export type { PiiMatcherOptions } from './matchers/pii-matcher.js';
export { PROMPT_INJECTION_PROBES, PROMPT_INJECTION_PROBE_DETAILS, findInjectionProbe } from './matchers/probes.js';
export type { PromptInjectionProbe, PromptInjectionProbeDetail, PromptInjectionProbeId } from './matchers/probes.js';
export type { TextSubject } from './matchers/semantic.js';

export type {
  AiJudgeOptions,
  CacheMode,
  Judge,
  JudgeRequest,
  JudgeTask,
  JudgeVerdict,
  ProviderName,
  SemanticMatcherOptions,
} from './types.js';
