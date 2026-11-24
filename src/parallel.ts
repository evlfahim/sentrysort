/**
 * Parallel file I/O module for SentrySort.
 *
 * Optimized for large Downloads folders:
 * - Streaming directory listing (fs.opendir) that yields entries as they are
 *   read instead of loading the whole directory into memory first, with
 *   bounded-concurrency stat calls.
 * - A fixed-size worker pool for file moves (no per-file promise fan-out, so
 *   memory stays flat for 100k+ files).
 * - Target directories are created once per directory, not once per file.
 * - Cross-device moves (EXDEV) fall back to a streamed copy + unlink, so large
 *   files are never buffered in memory and mtimes are preserved for age rules.
 * - `organizeStream` consumes an async iterable, so listing and moving overlap.
 */

import {
  type Dir,
  copyFileSync,
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  opendirSync,
  renameSync,
  statSync,
  unlinkSync,
  utimesSync,
  promises as fs,
} from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { FileInfo, MoveResult, SkipResult, ErrorResult, OrganizeResult } from './organize';
import { MatchRule, findMatchingRule } from './rules';
import { expandHome } from './metadata';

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
  /** Total number of files, or -1 when unknown (streaming input). */
  total: number;
  status: ProgressStatus;
}

export type ProgressCallback = (event: ProgressEvent) => void;

// ─── Options ──────────────────────────────────────────────────────────────────

export interface ParallelOptions {
  /** Number of concurrent file operations (default: 8) */
  concurrency?: number;
  /** Number of completed files per `batchComplete` progress event (default: 50) */
  batchSize?: number;
  /** Callback for progress events */
  onProgress?: ProgressCallback;
  /** Unique batch ID for tracking */
  batchId?: string;
}

export interface ListOptions {
  /** Descend into subdirectories (default: false) */
  recursive?: boolean;
  /** Number of concurrent stat calls (default: 32) */
  statConcurrency?: number;
}

export const DEFAULT_CONCURRENCY = 8;
export const DEFAULT_BATCH_SIZE = 50;
export const DEFAULT_STAT_CONCURRENCY = 32;

const MS_PER_DAY = 1000 * 60 * 60 * 24;

// ─── Helpers ──────────────────────────────────────────────────────────────────

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function errorCode(err: unknown): string | undefined {
  return (err as NodeJS.ErrnoException | undefined)?.code;
}

function toFileInfo(fullPath: string, name: string, mtimeMs: number): FileInfo {
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot + 1) : name.startsWith('.') ? name.slice(1) : '';
  return {
    path: fullPath,
    extension: ext.toLowerCase(),
    name,
    ageInDays: Math.floor((Date.now() - mtimeMs) / MS_PER_DAY),
  };
}

function resolveSource(file: FileInfo, baseDir: string | undefined): string {
  return baseDir && !isAbsolute(file.path) ? join(baseDir, file.path) : file.path;
}

function newBatchId(): string {
  return `batch-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

// ─── Streaming Directory Listing ──────────────────────────────────────────────

/**
 * List files in a directory synchronously, reading entries incrementally via
 * opendirSync instead of materializing the full readdir array up front.
 */
export function listFilesStreaming(dir: string, recursive = false): FileInfo[] {
  try {
    if (!existsSync(dir) || !statSync(dir).isDirectory()) return [];
  } catch {
    return [];
  }

  const files: FileInfo[] = [];
  const pending: string[] = [dir];

  while (pending.length > 0) {
    const current = pending.pop()!;
    let handle: Dir;
    try {
      handle = opendirSync(current);
    } catch {
      continue;
    }
    try {
      let entry;
      while ((entry = handle.readSync()) !== null) {
        const fullPath = join(current, entry.name);
        if (entry.isFile()) {
          try {
            files.push(toFileInfo(fullPath, entry.name, statSync(fullPath).mtimeMs));
          } catch {
            // File vanished or is unreadable; skip it
          }
        } else if (recursive && entry.isDirectory()) {
          pending.push(fullPath);
        }
      }
    } finally {
      handle.closeSync();
    }
  }

  return files;
}

/**
 * Stream files from a directory as an async iterable.
 *
 * Entries are read lazily with fs.opendir and stat'ed in parallel chunks of
 * `statConcurrency`, so memory use is bounded by the chunk size rather than
 * the directory size. Unreadable entries are skipped.
 */
export async function* streamFiles(dir: string, options: ListOptions = {}): AsyncGenerator<FileInfo> {
  const { recursive = false, statConcurrency = DEFAULT_STAT_CONCURRENCY } = options;
  const chunkSize = Math.max(1, statConcurrency);
  const pending: string[] = [dir];

  while (pending.length > 0) {
    const current = pending.pop()!;
    let handle: Dir;
    try {
      handle = await fs.opendir(current);
    } catch {
      continue;
    }

    let chunk: Array<{ fullPath: string; name: string }> = [];
    const flush = async (): Promise<FileInfo[]> => {
      const stats = await Promise.all(
        chunk.map(async ({ fullPath, name }) => {
          try {
            const s = await fs.stat(fullPath);
            return toFileInfo(fullPath, name, s.mtimeMs);
          } catch {
            return null;
          }
        }),
      );
      chunk = [];
      return stats.filter((f): f is FileInfo => f !== null);
    };

    // The for-await loop closes the Dir handle automatically when it finishes
    for await (const entry of handle) {
      const fullPath = join(current, entry.name);
      if (entry.isFile()) {
        chunk.push({ fullPath, name: entry.name });
        if (chunk.length >= chunkSize) {
          yield* await flush();
        }
      } else if (recursive && entry.isDirectory()) {
        pending.push(fullPath);
      }
    }
    if (chunk.length > 0) {
      yield* await flush();
    }
  }
}

/**
 * List all files in a directory using the streaming async reader.
 */
export async function listFilesParallel(dir: string, options: ListOptions = {}): Promise<FileInfo[]> {
  const files: FileInfo[] = [];
  for await (const file of streamFiles(dir, options)) {
    files.push(file);
  }
  return files;
}

// ─── Move Primitives ──────────────────────────────────────────────────────────

/**
 * Move a file asynchronously. Uses rename when possible; on a cross-device
 * move (EXDEV) it streams the content to the destination, preserves the
 * timestamps, and removes the source.
 */
export async function moveFileAsync(src: string, dest: string): Promise<void> {
  try {
    await fs.rename(src, dest);
    return;
  } catch (err) {
    if (errorCode(err) !== 'EXDEV') throw err;
  }

  const srcStat = await fs.stat(src);
  try {
    await pipeline(createReadStream(src), createWriteStream(dest));
  } catch (err) {
    await fs.rm(dest, { force: true }).catch(() => undefined);
    throw err;
  }
  await fs.utimes(dest, srcStat.atime, srcStat.mtime);
  await fs.unlink(src);
}

/**
 * Synchronous counterpart of moveFileAsync (copyFileSync uses the OS copy
 * primitive, so content is not buffered in JS memory).
 */
export function moveFileSync(src: string, dest: string): void {
  try {
    renameSync(src, dest);
    return;
  } catch (err) {
    if (errorCode(err) !== 'EXDEV') throw err;
  }

  const srcStat = statSync(src);
  try {
    copyFileSync(src, dest);
  } catch (err) {
    try {
      unlinkSync(dest);
    } catch {
      // Destination was never created
    }
    throw err;
  }
  utimesSync(dest, srcStat.atime, srcStat.mtime);
  unlinkSync(src);
}

// ─── Result Type Discrimination ───────────────────────────────────────────────

type FileResult =
  | (MoveResult & { _type: 'move' })
  | (SkipResult & { _type: 'skip' })
  | (ErrorResult & { _type: 'error' });

/**
 * Creates each target directory at most once. Concurrent workers moving into
 * the same directory share the same in-flight mkdir promise.
 */
class DirectoryCache {
  private created = new Map<string, Promise<void>>();

  ensure(dir: string): Promise<void> {
    let p = this.created.get(dir);
    if (!p) {
      p = fs.mkdir(dir, { recursive: true }).then(() => undefined);
      this.created.set(dir, p);
    }
    return p;
  }
}

async function processSingleFileAsync(
  file: FileInfo,
  rules: MatchRule[],
  baseDir: string | undefined,
  dirs: DirectoryCache,
): Promise<FileResult> {
  const rule = findMatchingRule(file, rules);
  if (!rule) {
    return { file, reason: 'No matching rule', _type: 'skip' };
  }

  const sourcePath = resolveSource(file, baseDir);
  const expandedTargetDir = expandHome(rule.targetDir);
  const targetPath = join(expandedTargetDir, file.name);

  try {
    await dirs.ensure(dirname(targetPath));
  } catch (err) {
    return { file, error: `Failed to create target directory: ${errorMessage(err)}`, _type: 'error' };
  }

  try {
    await moveFileAsync(sourcePath, targetPath);
    return { file, targetPath, _type: 'move' };
  } catch (err) {
    return { file, error: `Failed to move file: ${errorMessage(err)}`, _type: 'error' };
  }
}

function processSingleFileSync(
  file: FileInfo,
  rules: MatchRule[],
  baseDir: string | undefined,
  createdDirs: Set<string>,
): FileResult {
  const rule = findMatchingRule(file, rules);
  if (!rule) {
    return { file, reason: 'No matching rule', _type: 'skip' };
  }

  const sourcePath = resolveSource(file, baseDir);
  const expandedTargetDir = expandHome(rule.targetDir);
  const targetPath = join(expandedTargetDir, file.name);
  const targetDir = dirname(targetPath);

  if (!createdDirs.has(targetDir)) {
    try {
      mkdirSync(targetDir, { recursive: true });
      createdDirs.add(targetDir);
    } catch (err) {
      return { file, error: `Failed to create target directory: ${errorMessage(err)}`, _type: 'error' };
    }
  }

  try {
    moveFileSync(sourcePath, targetPath);
    return { file, targetPath, _type: 'move' };
  } catch (err) {
    return { file, error: `Failed to move file: ${errorMessage(err)}`, _type: 'error' };
  }
}

// ─── Worker Pool ──────────────────────────────────────────────────────────────

/**
 * Drive `concurrency` workers over a (possibly async) source of files.
 * Workers pull the next file when they finish the previous one, so at most
 * `concurrency` operations are in flight and no per-file promises are queued.
 */
async function runPool(
  source: Iterable<FileInfo> | AsyncIterable<FileInfo>,
  knownTotal: number,
  rules: MatchRule[],
  baseDir: string | undefined,
  options: ParallelOptions,
): Promise<OrganizeResult> {
  const concurrency = Math.max(1, Math.floor(options.concurrency ?? DEFAULT_CONCURRENCY));
  const batchSize = Math.max(1, Math.floor(options.batchSize ?? DEFAULT_BATCH_SIZE));
  const { onProgress } = options;
  const batchId = options.batchId ?? newBatchId();

  const result: OrganizeResult = { moved: [], skipped: [], errors: [] };
  const dirs = new DirectoryCache();
  const batchTotal = knownTotal >= 0 ? Math.ceil(knownTotal / batchSize) : -1;

  let started = 0;
  let completed = 0;
  let batchMoved = 0;
  let batchSkipped = 0;
  let batchErrors = 0;
  let batchIndex = 0;

  const emitBatchComplete = () => {
    onProgress?.({
      batchId,
      current: completed,
      total: knownTotal,
      status: {
        type: 'batchComplete',
        batchIndex,
        batchTotal,
        moved: batchMoved,
        skipped: batchSkipped,
        errors: batchErrors,
      },
    });
    batchIndex++;
    batchMoved = 0;
    batchSkipped = 0;
    batchErrors = 0;
  };

  onProgress?.({
    batchId,
    current: 0,
    total: knownTotal,
    status: {
      type: 'processing',
      fileName:
        knownTotal >= 0
          ? `${knownTotal} files to process (parallel, ${concurrency} workers)`
          : `streaming files (parallel, ${concurrency} workers)`,
      index: 0,
    },
  });

  const iterator: Iterator<FileInfo> | AsyncIterator<FileInfo> =
    Symbol.asyncIterator in source
      ? (source as AsyncIterable<FileInfo>)[Symbol.asyncIterator]()
      : (source as Iterable<FileInfo>)[Symbol.iterator]();

  // Serialize pulls from the iterator so concurrent workers never call next()
  // at the same time on a sync iterator or an async generator mid-step.
  let pull: Promise<unknown> = Promise.resolve();
  const next = (): Promise<IteratorResult<FileInfo>> => {
    const p = pull.then(() => iterator.next());
    pull = p.catch(() => undefined);
    return p;
  };

  const worker = async () => {
    for (;;) {
      const item = await next();
      if (item.done) return;
      const file = item.value;
      const index = started++;

      onProgress?.({
        batchId,
        current: completed,
        total: knownTotal,
        status: { type: 'processing', fileName: file.name, index },
      });

      const fileResult = await processSingleFileAsync(file, rules, baseDir, dirs);
      completed++;

      if (fileResult._type === 'move') {
        result.moved.push({ file: fileResult.file, targetPath: fileResult.targetPath });
        batchMoved++;
        onProgress?.({
          batchId,
          current: completed,
          total: knownTotal,
          status: { type: 'moved', fileName: file.name, target: fileResult.targetPath },
        });
      } else if (fileResult._type === 'skip') {
        result.skipped.push({ file: fileResult.file, reason: fileResult.reason });
        batchSkipped++;
        onProgress?.({
          batchId,
          current: completed,
          total: knownTotal,
          status: { type: 'skipped', fileName: file.name, reason: fileResult.reason },
        });
      } else {
        result.errors.push({ file: fileResult.file, error: fileResult.error });
        batchErrors++;
        onProgress?.({
          batchId,
          current: completed,
          total: knownTotal,
          status: { type: 'error', fileName: file.name, error: fileResult.error },
        });
      }

      if (completed % batchSize === 0) {
        emitBatchComplete();
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  if (batchMoved + batchSkipped + batchErrors > 0) {
    emitBatchComplete();
  }

  onProgress?.({
    batchId,
    current: completed,
    total: knownTotal >= 0 ? knownTotal : completed,
    status: {
      type: 'complete',
      totalMoved: result.moved.length,
      totalSkipped: result.skipped.length,
      totalErrors: result.errors.length,
    },
  });

  return result;
}

// ─── Public Organize APIs ─────────────────────────────────────────────────────

/**
 * Organize files in parallel with a bounded worker pool using async I/O.
 *
 * @param files - Array of file info to organize.
 * @param rules - Rules to match files against.
 * @param baseDir - Optional base directory for resolving relative source paths.
 * @param options - Parallel processing options.
 * @returns OrganizeResult with moved, skipped, and errored files.
 */
export function organizeParallel(
  files: FileInfo[],
  rules: MatchRule[],
  baseDir: string | undefined,
  options: ParallelOptions = {},
): Promise<OrganizeResult> {
  return runPool(files, files.length, rules, baseDir, options);
}

/**
 * Organize files as they arrive from an async source (e.g. `streamFiles`),
 * so directory listing and file moves overlap. Progress events report
 * `total: -1` until the final `complete` event.
 */
export function organizeStream(
  source: AsyncIterable<FileInfo> | Iterable<FileInfo>,
  rules: MatchRule[],
  baseDir: string | undefined,
  options: ParallelOptions = {},
): Promise<OrganizeResult> {
  return runPool(source, -1, rules, baseDir, options);
}

/**
 * Organize files sequentially (one at a time, synchronous).
 * Baseline for comparison with parallel processing.
 */
export function organizeSequential(
  files: FileInfo[],
  rules: MatchRule[],
  baseDir: string | undefined,
): OrganizeResult {
  const result: OrganizeResult = { moved: [], skipped: [], errors: [] };
  const createdDirs = new Set<string>();

  for (const file of files) {
    const fileResult = processSingleFileSync(file, rules, baseDir, createdDirs);
    if (fileResult._type === 'move') {
      result.moved.push({ file: fileResult.file, targetPath: fileResult.targetPath });
    } else if (fileResult._type === 'skip') {
      result.skipped.push({ file: fileResult.file, reason: fileResult.reason });
    } else {
      result.errors.push({ file: fileResult.file, error: fileResult.error });
    }
  }

  return result;
}
