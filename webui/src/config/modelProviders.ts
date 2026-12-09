// Copyright (c) ModelScope Contributors. All rights reserved.

/** Vendor presets for the model connection form: picking one fills the Base URL, everything else stays editable. Only the endpoint is preset - the model list is read from that endpoint's own /models, so it never goes stale. */
export interface ModelProvider {
  id: string;
  label: string;
  baseUrl: string;
  docs?: string;
  group: 'cloud' | 'server';
}

export const MODEL_PROVIDERS: ModelProvider[] = [
  { id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', docs: 'https://platform.openai.com/docs/api-reference', group: 'cloud' },
  { id: 'anthropic', label: 'Anthropic', baseUrl: 'https://api.anthropic.com/v1', docs: 'https://docs.anthropic.com/en/api/openai-sdk', group: 'cloud' },
  { id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', docs: 'https://api-docs.deepseek.com', group: 'cloud' },
  { id: 'modelscope', label: 'ModelScope 推理', baseUrl: 'https://api-inference.modelscope.cn/v1', group: 'cloud' },
  { id: 'dashscope', label: '阿里云百炼', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', docs: 'https://help.aliyun.com/zh/model-studio/developer-reference/compatibility-of-openai-with-dashscope', group: 'cloud' },
  { id: 'zhipu', label: '智谱 GLM', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', docs: 'https://docs.bigmodel.cn/cn/guide/develop/openai/introduction', group: 'cloud' },
  { id: 'moonshot', label: '月之暗面 Kimi', baseUrl: 'https://api.moonshot.cn/v1', docs: 'https://platform.moonshot.cn/docs/api/chat', group: 'cloud' },
  { id: 'ark', label: '火山方舟', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', docs: 'https://www.volcengine.com/docs/82379/1298451', group: 'cloud' },
  { id: 'hunyuan', label: '腾讯混元', baseUrl: 'https://api.hunyuan.cloud.tencent.com/v1', group: 'cloud' },
  { id: 'xai', label: 'xAI', baseUrl: 'https://api.x.ai/v1', docs: 'https://docs.x.ai/docs/api-reference', group: 'cloud' },
  { id: 'mistral', label: 'Mistral', baseUrl: 'https://api.mistral.ai/v1', docs: 'https://docs.mistral.ai/api/', group: 'cloud' },
  { id: 'gemini', label: 'Google Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', docs: 'https://ai.google.dev/gemini-api/docs/openai', group: 'cloud' },
  { id: 'vllm', label: 'vLLM', baseUrl: 'http://127.0.0.1:8000/v1', docs: 'https://docs.vllm.ai/en/latest/serving/openai_compatible_server.html', group: 'server' },
  { id: 'sglang', label: 'SGLang', baseUrl: 'http://127.0.0.1:30000/v1', docs: 'https://docs.sglang.ai/backend/openai_api_completions.html', group: 'server' },
  { id: 'ollama', label: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1', docs: 'https://github.com/ollama/ollama/blob/main/docs/openai.md', group: 'server' },
  { id: 'llamacpp', label: 'llama.cpp', baseUrl: 'http://127.0.0.1:8080/v1', docs: 'https://github.com/ggml-org/llama.cpp/tree/master/examples/server', group: 'server' },
  { id: 'lmstudio', label: 'LM Studio', baseUrl: 'http://127.0.0.1:1234/v1', docs: 'https://lmstudio.ai/docs/app/api/endpoints/openai', group: 'server' },
];

/** SelectInput value for a hand-typed endpoint (no preset matched) */
export const CUSTOM_PROVIDER = 'custom';

const normalize = (url: string) => url.trim().replace(/\/+$/, '');

/** The preset a Base URL belongs to, if any: an existing connection keeps showing its vendor without storing one */
export function findProvider(baseUrl: string): ModelProvider | undefined {
  const target = normalize(baseUrl);
  return MODEL_PROVIDERS.find((p) => normalize(p.baseUrl) === target);
}

export function modelsEndpoint(baseUrl: string): string {
  return `${normalize(baseUrl)}/models`;
}
