// Copyright (c) ModelScope Contributors. All rights reserved.

import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** Keep the existing top-level pruning unit (a whole version, or a flat checkpoint). */
export function listTrainOutputs(outputDir: string) {
  try {
    return readdirSync(outputDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && (/^v\d+(-|$)/.test(d.name) || d.name.startsWith('checkpoint')))
      .map((d) => ({ name: d.name, mtimeMs: statSync(join(outputDir, d.name)).mtimeMs }))
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
  } catch {
    return [];
  }
}

/** Resolve artifacts relative to one training task. A Swift version directory alone is not a model. */
export function listTrainCheckpoints(outputDir: string) {
  return listTrainOutputs(outputDir).flatMap((run) => {
    const prefix = run.name.startsWith('checkpoint') ? '' : run.name;
    const children = prefix ? listTrainOutputs(join(outputDir, prefix)) : [run];
    return children.flatMap((child) => {
      const name = join(prefix, child.name);
      const path = join(outputDir, name);
      const adapter = existsSync(join(path, 'adapter_config.json')) &&
        ['adapter_model.safetensors', 'adapter_model.bin'].some((file) => existsSync(join(path, file)));
      if (!adapter && !existsSync(join(path, 'config.json'))) return [];
      const kind: 'lora' | 'full' = adapter ? 'lora' : 'full';
      return [{ name, path, mtimeMs: child.mtimeMs, kind }];
    });
  });
}
