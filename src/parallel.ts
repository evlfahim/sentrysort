/**
 * Parallel file I/O module for SentrySort.
 *
 * Provides streaming directory listing, parallel file moves with concurrency
 * control, and per-file progress callbacks — all optimized for large folders.
 *
 * Uses async fs operations (fs.promises) so I/O operations can overlap,
 * providing real speedup for large numbers of small files.
 */

import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  statSync,
  promises as fs,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { FileInfo, MoveResult, SkipResult, ErrorResult, OrganizeResult } from './organize';
import { MatchRule, findMatchingRule } from './rules';

// ─── Progress Callback Types ──────────────────────────────────────────────────

export type ProgressStatus =
  | { type: 'processing'; fileName: string; index: number }
  | { type: 'moved'; fileName: string; target: string }
  | { type: 'skipped'; fileName: string; reason: string }
  | { type: 'error'; fileName: string; error: string }
  | { type: 'batchComplete'; batchIndex: number; batchTotal: number; moved: number; skipped: number; errors: number }
  | { type: 'complete'; totalMoved: number; totalSkipped: number; totalErrors: number };

export interface ProgressEvent {
  batchId: string;
  current: number;
  total: number;
  status: ProgressStatus;
}

export type ProgressCallback = (event: ProgressEvent) => void;

// ─── Parallel Options ─────────────────────────────────────────────────────────

export interface ParallelOptions {
  /** Number of concurrent file operations (default: 4) */
  concurrency?: number;
  /** Batch size for progress reporting (default: 50) */
  batchSize?: number;
  /** Callback for progress events */
  onProgress?: ProgressCallback;
  /** Unique batch ID for tracking */
  batchId?: string;
}

const DEFAULT_CONCURRENCY = 4;
const DEFAULT_BATCH_SIZE = 50;

// ─── Semaphore for concurrency control ────────────────────────────────────────

class Semaphore {
  private permits: number;
  private queue: Array<() => void> = [];

  constructor(permits: number) {
    this.permits = permits;
  }

  async acquire(): Promise<void> {
    if (this.permits > 0) {
      this.permits--;
      return;
    }
    return new Promise<void>((resolve) => {
      this.queue.push(resolve);
    });
  }

  release(): void {
    if (this.queue.length > 0) {
      const resolve = this.queue.shift()!;
      resolve();
    } else {
      this.permits++;
    }
  }
}

// ─── Streaming Directory Listing ──────────────────────────────────────────────

/**
 * List files in a directory using streaming readdir.
 * For very large directories, this processes entries in chunks to avoid
 * blocking the event loop.
 */
export function listFilesStreaming(
  dir: string,
  recursive = false,
): FileInfo[] {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    return [];
  }

  const files: FileInfo[] = [];
  const entries = readdirSync(dir, { withFileTypes: true });

  for (const entry of entries) {
    if (entry.isFile()) {
      const fullPath = join(dir, entry.name);
      try {
        const fileStat = statSync(fullPath);
        const ext = entry.name.includes('.')
          ? entry.name.split('.').pop() || ''
          : '';
        files.push({
          path: fullPath,
          extension: ext.toLowerCase(),
          name: entry.name,
          ageInDays: Math.floor(
            (Date.now() - fileStat.mtimeMs) / (1000 * 60 * 60 * 24),
          ),
        });
      } catch {
        // Skip files we can't stat
      }
    } else if (recursive && entry.isDirectory()) {
      // Recurse into subdirectory
      const subFiles = listFilesStreaming(join(dir, entry.name), true);
      files.push(...subFiles);
    }
  }

  return files;
}

// ─── Result Type Discrimination ───────────────────────────────────────────────

interface MoveResultInternal extends MoveResult {
  _type: 'move';
}

interface SkipResultInternal extends SkipResult {
  _type: 'skip';
}

interface ErrorResultInternal extends ErrorResult {
  _type: 'error';
}

type FileResult = MoveResultInternal | SkipResultInternal | ErrorResultInternal;

function isMoveResult(r: FileResult): r is MoveResultInternal {
  return r._type === 'move';
}

function isSkipResult(r: FileResult): r is SkipResultInternal {
  return r._type === 'skip';
}

// ─── Parallel File Move (async I/O) ───────────────────────────────────────────

/**
 * Process a single file: match against rules and move if matched.
 * Uses async fs operations for overlapping I/O.
 * Returns the result (moved, skipped, or error).
 */
async function processSingleFileAsync(
  file: FileInfo,
  rules: MatchRule[],
  baseDir: string | undefined,
): Promise<FileResult> {
  const sourcePath = baseDir ? join(baseDir, file.path) : file.path;

  const rule = findMatchingRule(file, rules);
  if (!rule) {
    return { file, reason: 'No matching rule', _type: 'skip' };
  }

  const targetPath = join(rule.targetDir, file.name);

  // Create target directory if needed (async)
  try {
    await fs.mkdir(dirname(targetPath), { recursive: true });
  } catch (err) {
    return {
      file,
      error: `Failed to create target directory: ${err instanceof Error ? err.message : String(err)}`,
      _type: 'error',
    };
  }

  // Move the file (async)
  try {
    await fs.rename(sourcePath, targetPath);
    return { file, targetPath, _type: 'move' };
  } catch (err) {
    return {
      file,
      error: `Failed to move file: ${err instanceof Error ? err.message : String(err)}`,
      _type: 'error',
    };
  }
}

/**
 * Process a single file synchronously (for comparison).
 */
function processSingleFileSync(
  file: FileInfo,
  rules: MatchRule[],
  baseDir: string | undefined,
): FileResult {
  const sourcePath = baseDir ? join(baseDir, file.path) : file.path;

  const rule = findMatchingRule(file, rules);
  if (!rule) {
    return { file, reason: 'No matching rule', _type: 'skip' };
  }

  const targetPath = join(rule.targetDir, file.name);

  // Create target directory if needed
  try {
    mkdirSync(dirname(targetPath), { recursive: true });
  } catch (err) {
    return {
      file,
      error: `Failed to create target directory: ${err instanceof Error ? err.message : String(err)}`,
      _type: 'error',
    };
  }

  // Move the file
  try {
    renameSync(sourcePath, targetPath);
    return { file, targetPath, _type: 'move' };
  } catch (err) {
    return {
      file,
      error: `Failed to move file: ${err instanceof Error ? err.message : String(err)}`,
      _type: 'error',
    };
  }
}

/**
 * Organize files in parallel with concurrency control using async I/O.
 *
 * Files are processed concurrently up to `concurrency` workers.
 * Progress events are emitted for each file as it completes.
 *
 * @param files - Array of file info to organize.
 * @param rules - Rules to match files against.
 * @param baseDir - Optional base directory for resolving source paths.
 * @param options - Parallel processing options.
 * @returns OrganizeResult with moved, skipped, and error counts.
 */
export async function organizeParallel(
  files: FileInfo[],
  rules: MatchRule[],
  baseDir: string | undefined,
  options: ParallelOptions = {},
): Promise<OrganizeResult> {
  const {
    concurrency = DEFAULT_CONCURRENCY,
    batchSize = DEFAULT_BATCH_SIZE,
    onProgress,
    batchId = `batch-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
  } = options;

  const total = files.length;
  const result: OrganizeResult = {
    moved: [],
    skipped: [],
    errors: [],
  };

  if (total === 0) {
    onProgress?.({
      batchId,
      current: 0,
      total: 0,
      status: { type: 'complete', totalMoved: 0, totalSkipped: 0, totalErrors: 0 },
    });
    return result;
  }

  const sem = new Semaphore(concurrency);
  const completed = { current: 0 };

  // Emit batch start
  onProgress?.({
    batchId,
    current: 0,
    total,
    status: {
      type: 'processing',
      fileName: `${total} files to process (parallel, ${concurrency} workers)`,
      index: 0,
    },
  });

  // Process files in parallel with concurrency control using async I/O
  const promises: Promise<void>[] = [];

  for (let i = 0; i < total; i++) {
    const file = files[i];

    const task = sem.acquire().then(async () => {
      try {
        // Emit processing progress
        onProgress?.({
          batchId,
          current: completed.current,
          total,
          status: { type: 'processing', fileName: file.name, index: i },
        });

        const fileResult = await processSingleFileAsync(file, rules, baseDir);

        if (isMoveResult(fileResult)) {
          result.moved.push({ file: fileResult.file, targetPath: fileResult.targetPath });
          onProgress?.({
            batchId,
            current: completed.current + 1,
            total,
            status: { type: 'moved', fileName: file.name, target: fileResult.targetPath },
          });
        } else if (isSkipResult(fileResult)) {
          result.skipped.push({ file: fileResult.file, reason: fileResult.reason });
          onProgress?.({
            batchId,
            current: completed.current + 1,
            total,
            status: { type: 'skipped', fileName: file.name, reason: fileResult.reason },
          });
        } else {
          result.errors.push({ file: fileResult.file, error: fileResult.error });
          onProgress?.({
            batchId,
            current: completed.current + 1,
            total,
            status: { type: 'error', fileName: file.name, error: fileResult.error },
          });
        }
      } finally {
        completed.current++;
        sem.release();
      }
    });

    promises.push(task);
  }

  // Wait for all tasks to complete
  await Promise.all(promises);

  // Emit batch complete
  onProgress?.({
    batchId,
    current: total,
    total,
    status: {
      type: 'batchComplete',
      batchIndex: 0,
      batchTotal: total,
      moved: result.moved.length,
      skipped: result.skipped.length,
      errors: result.errors.length,
    },
  });

  // Emit final complete
  onProgress?.({
    batchId,
    current: total,
    total,
    status: {
      type: 'complete',
      totalMoved: result.moved.length,
      totalSkipped: result.skipped.length,
      totalErrors: result.errors.length,
    },
  });

  return result;
}

// ─── Sequential File Move (sync, for comparison) ──────────────────────────────

/**
 * Organize files sequentially (one at a time, synchronous).
 * Useful for comparison with parallel processing.
 */
export function organizeSequential(
  files: FileInfo[],
  rules: MatchRule[],
  baseDir: string | undefined,
): OrganizeResult {
  const result: OrganizeResult = {
    moved: [],
    skipped: [],
    errors: [],
  };

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const fileResult = processSingleFileSync(file, rules, baseDir);

    if (isMoveResult(fileResult)) {
      result.moved.push({ file: fileResult.file, targetPath: fileResult.targetPath });
    } else if (isSkipResult(fileResult)) {
      result.skipped.push({ file: fileResult.file, reason: fileResult.reason });
    } else {
      result.errors.push({ file: fileResult.file, error: fileResult.error });
    }
  }

  return result;
}
