// Copyright (c) ModelScope Contributors. All rights reserved.

import { Cpu } from 'lucide-react';
import { cn } from 'cn';
import anthropic from '@lobehub/icons-static-svg/icons/anthropic.svg?raw';
import baidu from '@lobehub/icons-static-svg/icons/baidu-color.svg?raw';
import cohere from '@lobehub/icons-static-svg/icons/cohere-color.svg?raw';
import deepseek from '@lobehub/icons-static-svg/icons/deepseek-color.svg?raw';
import flux from '@lobehub/icons-static-svg/icons/flux.svg?raw';
import google from '@lobehub/icons-static-svg/icons/google-color.svg?raw';
import huggingface from '@lobehub/icons-static-svg/icons/huggingface-color.svg?raw';
import hunyuan from '@lobehub/icons-static-svg/icons/hunyuan-color.svg?raw';
import ibm from '@lobehub/icons-static-svg/icons/ibm.svg?raw';
import internlm from '@lobehub/icons-static-svg/icons/internlm-color.svg?raw';
import kimi from '@lobehub/icons-static-svg/icons/kimi-color.svg?raw';
import lightricks from '@lobehub/icons-static-svg/icons/lightricks.svg?raw';
import liquid from '@lobehub/icons-static-svg/icons/liquid.svg?raw';
import meta from '@lobehub/icons-static-svg/icons/meta-color.svg?raw';
import microsoft from '@lobehub/icons-static-svg/icons/microsoft-color.svg?raw';
import minimax from '@lobehub/icons-static-svg/icons/minimax-color.svg?raw';
import mistral from '@lobehub/icons-static-svg/icons/mistral-color.svg?raw';
import modelscope from '@lobehub/icons-static-svg/icons/modelscope-color.svg?raw';
import nvidia from '@lobehub/icons-static-svg/icons/nvidia-color.svg?raw';
import ollama from '@lobehub/icons-static-svg/icons/ollama.svg?raw';
import openai from '@lobehub/icons-static-svg/icons/openai.svg?raw';
import qwen from '@lobehub/icons-static-svg/icons/qwen-color.svg?raw';
import tencent from '@lobehub/icons-static-svg/icons/tencent-color.svg?raw';
import vllm from '@lobehub/icons-static-svg/icons/vllm-color.svg?raw';
import xai from '@lobehub/icons-static-svg/icons/xai.svg?raw';
import yi from '@lobehub/icons-static-svg/icons/yi-color.svg?raw';
import zhipu from '@lobehub/icons-static-svg/icons/zhipu-color.svg?raw';

/** One vendor and how a repo id resolves to its logo. */
interface Vendor {
  logo: string;
  /** Repo-name prefixes (after `owner/`), case-sensitive; the first vendor whose prefix matches wins */
  prefixes?: readonly string[];
  /** Case-insensitive word-boundary fallback once every prefix missed. Also how a base URL host or a bare served name resolves */
  stems?: readonly string[];
  /** The vendor's own hub orgs, matched in full and case-insensitively, never as a prefix */
  owners?: readonly string[];
}

/* Declaration order is precedence: a re-upload carrying a second vendor's family name must still show its real owner, so the specific cases come first (NVIDIA's Nemotron/Minitron before Meta's Llama and Mistral, DeepSeek's distills before Qwen). */
const VENDORS: readonly Vendor[] = [
  {
    logo: nvidia,
    prefixes: [
      'Llama-3.1-Nemotron-',
      'Llama-3.3-Nemotron-',
      'Llama-3.1-Minitron-',
      'NVIDIA-Nemotron-',
      'Nemotron-',
      'Minitron-',
      'Mistral-NeMo-',
      'OpenReasoning-Nemotron-',
      'OpenCodeReasoning',
      'Cosmos-',
    ],
    owners: ['nvidia'],
  },
  {
    logo: deepseek,
    prefixes: ['DeepSeek-R1-Distill-', 'DeepSeek-', 'deepseek-'],
    stems: ['deepseek'],
    owners: ['deepseek-ai'],
  },
  {
    logo: microsoft,
    prefixes: ['MAI-DS-R1', 'NextCoder-', 'Phi-3-', 'Phi-3.5-', 'Phi-4', 'phi-1', 'phi-2', 'phi-'],
    owners: ['microsoft'],
  },
  { logo: qwen, prefixes: ['Qwen', 'QwQ-', 'QVQ-'], stems: ['qwen', 'dashscope'], owners: ['Qwen'] },
  { logo: kimi, prefixes: ['Kimi-', 'Moonlight-'], stems: ['moonshot', 'kimi'], owners: ['moonshotai'] },
  {
    logo: zhipu,
    prefixes: ['GLM-', 'glm-', 'chatglm', 'codegeex'],
    stems: ['bigmodel'],
    owners: ['zai-org', 'THUDM'],
  },
  { logo: xai, prefixes: ['grok-'], stems: ['grok', 'x.ai'], owners: ['xai-org'] },
  { logo: minimax, prefixes: ['MiniMax-'], stems: ['minimax'], owners: ['MiniMaxAI'] },
  { logo: liquid, prefixes: ['LFM2', 'LFM-'], owners: ['LiquidAI'] },
  { logo: flux, prefixes: ['FLUX.', 'flux-'], owners: ['black-forest-labs'] },
  { logo: lightricks, prefixes: ['LTX-'], owners: ['Lightricks'] },
  { logo: huggingface, prefixes: ['SmolLM'], stems: ['huggingface'], owners: ['HuggingFaceTB'] },
  { logo: ibm, prefixes: ['granite-', 'granitelib-'], owners: ['ibm-granite'] },
  { logo: cohere, prefixes: ['c4ai-command', 'aya-'], stems: ['cohere'], owners: ['CohereLabs'] },
  { logo: openai, prefixes: ['gpt-oss-', 'gpt-4', 'gpt-3'], stems: ['openai'], owners: ['openai'] },
  {
    logo: google,
    prefixes: [
      'gemma-',
      'codegemma-',
      'recurrentgemma-',
      'shieldgemma-',
      'medgemma-',
      'functiongemma-',
      'translategemma-',
      'alphagenome-',
      't5gemma-',
      'embeddinggemma-',
      'videoprism-',
      'txgemma-',
      'paligemma-',
      'metricx-',
      'bert-',
    ],
    stems: ['gemma', 'gemini', 'googleapis'],
    owners: ['google'],
  },
  {
    logo: mistral,
    prefixes: ['Mistral-', 'Mixtral-', 'Codestral-', 'Pixtral-', 'Devstral-', 'Ministral-', 'Voxtral-', 'Magistral-'],
    stems: ['mistral'],
    owners: ['mistralai'],
  },
  {
    logo: meta,
    prefixes: ['Meta-Llama-', 'Llama-Guard-', 'LlamaGuard-', 'CodeLlama-', 'Llama-', 'llama-', 'meta-', 'Muse-'],
    stems: ['llama'],
    owners: ['meta-models', 'meta-llama', 'facebook'],
  },
  { logo: internlm, prefixes: ['InternLM-', 'internlm-', 'InternVL-', 'internvl-'], owners: ['internlm'] },
  { logo: yi, prefixes: ['Yi-', 'yi-'], stems: ['yi'], owners: ['01-ai', '01ai'] },
  { logo: hunyuan, prefixes: ['Hunyuan-', 'hunyuan-'], stems: ['hunyuan'], owners: ['tencent-hunyuan'] },
  { logo: tencent, prefixes: ['Tencent-', 'tencent-'], owners: ['tencent'] },
  {
    logo: baidu,
    prefixes: ['ERNIE-', 'ernie-', 'Paddle-', 'paddle-'],
    stems: ['ernie', 'paddle'],
    owners: ['baidu', 'PaddlePaddle'],
  },
  { logo: anthropic, prefixes: ['claude-'], stems: ['anthropic', 'claude'], owners: ['anthropic'] },
  { logo: ollama, stems: ['ollama'] },
  { logo: vllm, stems: ['vllm'] },
  /* Last: a hub org hosting another vendor's model must not win over that vendor */
  { logo: modelscope, stems: ['modelscope'], owners: ['modelscope', 'AI-ModelScope'] },
];

/** Stem match at a word boundary on both sides: it separates 'gemma-2' and 'api.openai.com' from a mid-word hit, and keeps 'ollama' from resolving through the 'llama' it contains. */
function stemHit(haystack: string, stem: string): boolean {
  const lower = haystack.toLowerCase();
  for (let at = lower.indexOf(stem); at !== -1; at = lower.indexOf(stem, at + 1)) {
    const before = at === 0 ? undefined : lower[at - 1];
    const after = lower[at + stem.length];
    const edgeBefore = before === undefined || before < 'a' || before > 'z';
    const edgeAfter = after === undefined || after < 'a' || after > 'z';
    if (edgeBefore && edgeAfter) return true;
  }
  return false;
}

/** Reduce an id to what the three layers can match. Callers pass several tokens at once (the picker joins value, hint and display label), a connection arrives as a base URL, and a checkpoint arrives as an absolute path - each token becomes an owner/name pair, a host, or a bare name. */
function candidates(id: string): { owner?: string; name: string }[] {
  return id
    .split(/\s+/)
    .filter(Boolean)
    .map((token) => {
      if (token.includes('://')) return { name: token.replace(/^[a-z]+:\/\//i, '').split('/')[0] };
      const slash = token.indexOf('/');
      if (slash > 0) return { owner: token.slice(0, slash), name: token.slice(slash + 1) };
      return { name: token };
    });
}

function resolveLogo(id: string): string | null {
  const parts = candidates(id);
  for (const vendor of VENDORS) {
    if (vendor.prefixes?.some((p) => parts.some((c) => c.name.startsWith(p)))) return vendor.logo;
  }
  for (const vendor of VENDORS) {
    if (vendor.stems?.some((s) => parts.some((c) => stemHit(c.name, s)))) return vendor.logo;
  }
  for (const vendor of VENDORS) {
    if (vendor.owners?.some((o) => parts.some((c) => c.owner?.toLowerCase() === o.toLowerCase()))) return vendor.logo;
  }
  return null;
}

/** Vendor logo for a model id or a connection endpoint (base URL + served model name). Unknown ids fall back to the generic chip icon. */
export function VendorIcon({ id, className }: { id: string; className?: string }) {
  const logo = resolveLogo(id);
  if (!logo) return <Cpu size={16} className={className} />;
  return (
    <span
      aria-hidden
      className={cn('inline-flex size-4 shrink-0 [&>svg]:size-full', className)}
      dangerouslySetInnerHTML={{ __html: logo }}
    />
  );
}
