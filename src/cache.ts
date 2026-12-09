import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CacheMode, Judge, JudgeRequest, JudgeVerdict } from './types.js';

export interface CachedVerdict {
  verdict: JudgeVerdict;
  /** True when the verdict came from disk rather than a live judge call. */
  fromCache: boolean;
  key: string;
}

/** Stable key: same text, reference, task, judge model (and optional extras) → same verdict file. */
export function cacheKey(judgeId: string, request: JudgeRequest, extras: Record<string, unknown> = {}): string {
  const payload = JSON.stringify({
    v: 1,
    judge: judgeId,
    task: request.task,
    actual: request.actual,
    reference: request.reference,
    ...extras,
  });
  return createHash('sha256').update(payload).digest('hex').slice(0, 32);
}

export interface JudgeWithCacheOptions {
  /** Extra fields folded into the cache key (e.g. `{ sample: 2 }` for the third majority-vote sample). */
  extras?: Record<string, unknown>;
}

/**
 * Ask the judge, going through the verdict cache.
 * One file per verdict keeps parallel workers from overwriting each other.
 */
export async function judgeWithCache(
  judge: Judge,
  request: JudgeRequest,
  mode: CacheMode,
  dir: string,
  options: JudgeWithCacheOptions = {},
): Promise<CachedVerdict> {
  const promptVersion = judge.promptVersion;
  // Temperature 0 is the deterministic default, so it stays out of the key and older verdicts still match.
  const temperature = request.temperature ?? judge.defaultTemperature;
  const extras: Record<string, unknown> = {
    ...(options.extras ?? {}),
    ...(promptVersion !== undefined ? { promptVersion } : {}),
    ...(temperature ? { temperature } : {}),
  };
  const key = cacheKey(judge.id, request, extras);
  const file = join(dir, `${key}.json`);

  if (mode !== 'off') {
    const saved = await readVerdict(file);
    if (saved) return { verdict: saved, fromCache: true, key };
    if (mode === 'replay') {
      const sample = typeof extras.sample === 'number' ? `, sample ${extras.sample + 1}` : '';
      throw new Error(
        `No saved verdict for this assertion (cache mode "replay", judge "${judge.id}"${sample}, key ${key}).\n` +
          `Run the tests once with cache: 'record' and a judge available, then commit the "${dir}" folder.\n` +
          `A miss can also mean the judge prompt changed (prompt version is part of the cache key); re-record after prompt or model updates.\n` +
          `Raising samples, or changing temperature, also needs a re-record: each sample is saved separately.`,
      );
    }
  }

  const verdict = await judge.evaluate(request);

  if (mode === 'record') {
    await mkdir(dir, { recursive: true });
    const record = {
      judge: judge.id,
      task: request.task,
      actual: request.actual,
      reference: request.reference,
      ...extras,
      verdict,
    };
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmp, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
    await rename(tmp, file);
  }
  return { verdict, fromCache: false, key };
}

async function readVerdict(file: string): Promise<JudgeVerdict | undefined> {
  try {
    const record = JSON.parse(await readFile(file, 'utf8')) as { verdict?: JudgeVerdict };
    return record.verdict;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new Error(`Could not read saved verdict ${file}: ${(error as Error).message}`);
  }
}
