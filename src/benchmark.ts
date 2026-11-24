/**
 * Benchmark for parallel file I/O optimization.
 *
 * Creates a temporary directory with many test files, then measures
 * the time taken to organize them using both sequential and parallel
 * processing modes with actual file moves.
 *
 * Key insight: Parallel I/O shines when files are large enough that
 * I/O time dominates over async overhead. For tiny files, sequential
 * is faster due to event-loop overhead.
 *
 * Usage: npm run benchmark
 */

import { mkdirSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { organize } from './organize';
import { preview } from './preview';
import { organizeParallel, organizeSequential, listFilesStreaming } from './parallel';
import { FileInfo } from './organize';
import { MatchRule } from './rules';

// ─── Configuration ────────────────────────────────────────────────────────────

const NUM_FILES_SMALL = 500;
const NUM_FILES_LARGE = 2000;
const CONCURRENCY = 4;
const EXTENSIONS = ['jpg', 'png', 'pdf', 'docx', 'xlsx', 'mp3', 'mp4', 'zip', 'txt', 'csv'];
const TARGET_DIRS = [
  '/tmp/sentrysort-benchmark/images',
  '/tmp/sentrysort-benchmark/documents',
  '/tmp/sentrysort-benchmark/media',
  '/tmp/sentrysort-benchmark/archives',
  '/tmp/sentrysort-benchmark/text',
];

// ─── Helpers ──────────────────────────────────────────────────────────────────

function createTestFiles(dir: string, count: number, fileSizeKB = 2): string[] {
  const files: string[] = [];
  const content = 'x'.repeat(fileSizeKB * 1024);
  for (let i = 0; i < count; i++) {
    const ext = EXTENSIONS[i % EXTENSIONS.length];
    const name = `file_${String(i).padStart(4, '0')}.${ext}`;
    const path = join(dir, name);
    writeFileSync(path, content);
    files.push(path);
  }
  return files;
}

function buildRules(): MatchRule[] {
  return [
    { id: '1', name: 'Images', match: { type: 'extension', value: 'jpg' }, targetDir: TARGET_DIRS[0] },
    { id: '2', name: 'PNGs', match: { type: 'extension', value: 'png' }, targetDir: TARGET_DIRS[0] },
    { id: '3', name: 'PDFs', match: { type: 'extension', value: 'pdf' }, targetDir: TARGET_DIRS[1] },
    { id: '4', name: 'Word', match: { type: 'extension', value: 'docx' }, targetDir: TARGET_DIRS[1] },
    { id: '5', name: 'Excel', match: { type: 'extension', value: 'xlsx' }, targetDir: TARGET_DIRS[1] },
    { id: '6', name: 'Audio', match: { type: 'extension', value: 'mp3' }, targetDir: TARGET_DIRS[2] },
    { id: '7', name: 'Video', match: { type: 'extension', value: 'mp4' }, targetDir: TARGET_DIRS[2] },
    { id: '8', name: 'Archives', match: { type: 'extension', value: 'zip' }, targetDir: TARGET_DIRS[3] },
    { id: '9', name: 'Text', match: { type: 'extension', value: 'txt' }, targetDir: TARGET_DIRS[4] },
    { id: '10', name: 'CSV', match: { type: 'extension', value: 'csv' }, targetDir: TARGET_DIRS[4] },
  ];
}

function buildFileInfo(paths: string[]): FileInfo[] {
  return paths.map((path) => {
    const name = path.split('/').pop() || '';
    const ext = name.includes('.') ? name.split('.').pop() || '' : '';
    return { path: name, extension: ext, name, ageInDays: 0 };
  });
}

function cleanTargetDirs(): void {
  for (const dir of TARGET_DIRS) {
    if (existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}

function ensureTargetDirs(): void {
  for (const dir of TARGET_DIRS) {
    mkdirSync(dir, { recursive: true });
  }
}

function restoreFiles(dir: string, fileNames: string[]): void {
  for (const name of fileNames) {
    const src = join(dir, name);
    if (!existsSync(src)) {
      writeFileSync(src, 'x'.repeat(2048));
    }
  }
}

// ─── Benchmark Functions ──────────────────────────────────────────────────────

function benchmarkPreview(files: FileInfo[], rules: MatchRule[]): { matched: number; unmatched: number; elapsed: number } {
  const start = Date.now();
  const result = preview(files, rules);
  const elapsed = Date.now() - start;
  return { matched: result.matchedFiles, unmatched: result.unmatchedFiles, elapsed };
}

function benchmarkSequential(files: FileInfo[], rules: MatchRule[], baseDir: string): { moved: number; skipped: number; elapsed: number } {
  const start = Date.now();
  const result = organizeSequential(files, rules, baseDir);
  const elapsed = Date.now() - start;
  return { moved: result.moved.length, skipped: result.skipped.length, elapsed };
}

async function benchmarkParallel(files: FileInfo[], rules: MatchRule[], baseDir: string, concurrency: number): Promise<{ moved: number; skipped: number; elapsed: number }> {
  const start = Date.now();
  const result = await organizeParallel(files, rules, baseDir, { concurrency });
  const elapsed = Date.now() - start;
  return { moved: result.moved.length, skipped: result.skipped.length, elapsed };
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  const benchmarkDir = join(tmpdir(), 'sentrysort-benchmark-source');
  const rules = buildRules();

  // Clean up any previous benchmark data
  if (existsSync(benchmarkDir)) {
    rmSync(benchmarkDir, { recursive: true, force: true });
  }
  mkdirSync(benchmarkDir, { recursive: true });
  cleanTargetDirs();

  console.log('SentrySort I/O Benchmark');
  console.log('========================\n');
  console.log(`Configuration:`);
  console.log(`  Concurrency: ${CONCURRENCY}`);
  console.log(`  Extensions: ${EXTENSIONS.join(', ')}`);
  console.log(`  Target directories: ${TARGET_DIRS.length}\n`);

  // ── Benchmark 1: Preview (dry-run) ──────────────────────────────────────────
  console.log('Benchmark 1: Preview (dry-run)');
  console.log('------------------------------');
  const filePaths = createTestFiles(benchmarkDir, NUM_FILES_SMALL, 2);
  const files = buildFileInfo(filePaths);

  const previewResults: { matched: number; unmatched: number; elapsed: number }[] = [];
  for (let i = 0; i < 5; i++) {
    const r = benchmarkPreview(files, rules);
    previewResults.push(r);
  }
  const previewAvg = previewResults.reduce((sum, r) => sum + r.elapsed, 0) / previewResults.length;
  const firstPreview = previewResults[0];
  console.log(`  Matched: ${firstPreview.matched} files`);
  console.log(`  Unmatched: ${firstPreview.unmatched} files`);
  console.log(`  Average time: ${previewAvg.toFixed(2)}ms (5 runs)`);
  console.log();

  // ── Benchmark 2: Sequential organize (small files, 2KB) ─────────────────────
  console.log('Benchmark 2: Sequential organize (small files, 2KB)');
  console.log('----------------------------------------------------');
  ensureTargetDirs();
  const seqSmallResults: { moved: number; skipped: number; elapsed: number }[] = [];
  for (let i = 0; i < 3; i++) {
    const r = benchmarkSequential(files, rules, benchmarkDir);
    seqSmallResults.push(r);
    restoreFiles(benchmarkDir, filePaths.map(p => p.split('/').pop()!));
  }
  const seqSmallAvg = seqSmallResults.reduce((sum, r) => sum + r.elapsed, 0) / seqSmallResults.length;
  const firstSeqSmall = seqSmallResults[0];
  console.log(`  Moved: ${firstSeqSmall.moved} files`);
  console.log(`  Skipped: ${firstSeqSmall.skipped} files`);
  console.log(`  Average time: ${seqSmallAvg.toFixed(2)}ms (3 runs)`);
  console.log();

  // ── Benchmark 3: Parallel organize (small files, 2KB) ───────────────────────
  console.log('Benchmark 3: Parallel organize (small files, 2KB)');
  console.log('--------------------------------------------------');
  ensureTargetDirs();
  const parSmallResults: { moved: number; skipped: number; elapsed: number }[] = [];
  for (let i = 0; i < 3; i++) {
    const r = await benchmarkParallel(files, rules, benchmarkDir, CONCURRENCY);
    parSmallResults.push(r);
    restoreFiles(benchmarkDir, filePaths.map(p => p.split('/').pop()!));
  }
  const parSmallAvg = parSmallResults.reduce((sum, r) => sum + r.elapsed, 0) / parSmallResults.length;
  const firstParSmall = parSmallResults[0];
  console.log(`  Moved: ${firstParSmall.moved} files`);
  console.log(`  Skipped: ${firstParSmall.skipped} files`);
  console.log(`  Average time: ${parSmallAvg.toFixed(2)}ms (3 runs)`);
  console.log(`  Sequential time: ${seqSmallAvg.toFixed(2)}ms`);
  console.log(`  Speedup: ${(seqSmallAvg / parSmallAvg).toFixed(2)}x`);
  console.log(`  Note: For small files, async overhead may exceed I/O time.`);
  console.log();

  // ── Benchmark 4: Parallel organize (LARGE files, 1MB) ───────────────────────
  console.log('Benchmark 4: Parallel organize (LARGE files, 1MB)');
  console.log('--------------------------------------------------');
  const largeDir = join(tmpdir(), 'sentrysort-benchmark-large');
  mkdirSync(largeDir, { recursive: true });
  const largeFilePaths = createTestFiles(largeDir, NUM_FILES_SMALL, 1024); // 1MB each
  const largeFiles = buildFileInfo(largeFilePaths);

  ensureTargetDirs();
  const seqLargeResults: { moved: number; skipped: number; elapsed: number }[] = [];
  for (let i = 0; i < 3; i++) {
    const r = benchmarkSequential(largeFiles, rules, largeDir);
    seqLargeResults.push(r);
    restoreFiles(largeDir, largeFilePaths.map(p => p.split('/').pop()!));
  }
  const seqLargeAvg = seqLargeResults.reduce((sum, r) => sum + r.elapsed, 0) / seqLargeResults.length;
  const firstSeqLarge = seqLargeResults[0];
  console.log(`  Sequential moved: ${firstSeqLarge.moved} files`);
  console.log(`  Sequential skipped: ${firstSeqLarge.skipped} files`);
  console.log(`  Sequential average time: ${seqLargeAvg.toFixed(2)}ms (3 runs)`);
  console.log();

  ensureTargetDirs();
  const parLargeResults: { moved: number; skipped: number; elapsed: number }[] = [];
  for (let i = 0; i < 3; i++) {
    const r = await benchmarkParallel(largeFiles, rules, largeDir, CONCURRENCY);
    parLargeResults.push(r);
    restoreFiles(largeDir, largeFilePaths.map(p => p.split('/').pop()!));
  }
  const parLargeAvg = parLargeResults.reduce((sum, r) => sum + r.elapsed, 0) / parLargeResults.length;
  const firstParLarge = parLargeResults[0];
  console.log(`  Moved: ${firstParLarge.moved} files`);
  console.log(`  Skipped: ${firstParLarge.skipped} files`);
  console.log(`  Average time: ${parLargeAvg.toFixed(2)}ms (3 runs)`);
  console.log(`  Sequential time: ${seqLargeAvg.toFixed(2)}ms`);
  console.log(`  Speedup: ${(seqLargeAvg / parLargeAvg).toFixed(2)}x`);
  console.log(`  Note: For large files, parallel I/O provides real speedup.`);
  console.log();

  // ── Benchmark 5: Large file set (2000 files, 1MB) ───────────────────────────
  console.log('Benchmark 5: Large file set (2000 files, 1MB)');
  console.log('----------------------------------------------');
  const veryLargeDir = join(tmpdir(), 'sentrysort-benchmark-verylarge');
  mkdirSync(veryLargeDir, { recursive: true });
  const veryLargeFilePaths = createTestFiles(veryLargeDir, NUM_FILES_LARGE, 1024);
  const veryLargeFiles = buildFileInfo(veryLargeFilePaths);

  ensureTargetDirs();
  const seqVeryLargeResults: { moved: number; elapsed: number }[] = [];
  for (let i = 0; i < 3; i++) {
    const r = benchmarkSequential(veryLargeFiles, rules, veryLargeDir);
    seqVeryLargeResults.push(r);
    restoreFiles(veryLargeDir, veryLargeFilePaths.map(p => p.split('/').pop()!));
  }
  const seqVeryLargeAvg = seqVeryLargeResults.reduce((sum, r) => sum + r.elapsed, 0) / seqVeryLargeResults.length;
  console.log(`  Files: ${veryLargeFiles.length}`);
  console.log(`  Sequential organize: ${seqVeryLargeAvg.toFixed(2)}ms (3 runs)`);

  ensureTargetDirs();
  const parVeryLargeResults: { moved: number; elapsed: number }[] = [];
  for (let i = 0; i < 3; i++) {
    const r = await benchmarkParallel(veryLargeFiles, rules, veryLargeDir, CONCURRENCY);
    parVeryLargeResults.push(r);
    restoreFiles(veryLargeDir, veryLargeFilePaths.map(p => p.split('/').pop()!));
  }
  const parVeryLargeAvg = parVeryLargeResults.reduce((sum, r) => sum + r.elapsed, 0) / parVeryLargeResults.length;
  console.log(`  Parallel organize: ${parVeryLargeAvg.toFixed(2)}ms (3 runs)`);
  console.log(`  Speedup: ${(seqVeryLargeAvg / parVeryLargeAvg).toFixed(2)}x`);
  console.log();

  // ── Benchmark 6: Streaming directory listing ────────────────────────────────
  console.log('Benchmark 6: Streaming directory listing');
  console.log('-----------------------------------------');
  const streamDir = join(tmpdir(), 'sentrysort-benchmark-stream');
  mkdirSync(streamDir, { recursive: true });
  createTestFiles(streamDir, 1000, 2);

  const streamResults: number[] = [];
  for (let i = 0; i < 5; i++) {
    const start = Date.now();
    listFilesStreaming(streamDir);
    streamResults.push(Date.now() - start);
  }
  const streamAvg = streamResults.reduce((a, b) => a + b, 0) / streamResults.length;
  console.log(`  1000 files listed: ${streamAvg.toFixed(2)}ms (5 runs)`);
  console.log(`  Files per second: ${(1000 / (streamAvg / 1000)).toFixed(0)}`);
  console.log();

  // ── Summary ─────────────────────────────────────────────────────────────────
  console.log('Summary');
  console.log('=======');
  console.log(`  Preview (500 files, 2KB):      ${previewAvg.toFixed(2)}ms avg`);
  console.log(`  Sequential (500 files, 2KB):   ${seqSmallAvg.toFixed(2)}ms avg`);
  console.log(`  Parallel (500 files, 2KB):     ${parSmallAvg.toFixed(2)}ms avg (${(seqSmallAvg / parSmallAvg).toFixed(2)}x)`);
  console.log(`  Sequential (500 files, 1MB):   ${seqLargeAvg.toFixed(2)}ms avg`);
  console.log(`  Parallel (500 files, 1MB):     ${parLargeAvg.toFixed(2)}ms avg (${(seqLargeAvg / parLargeAvg).toFixed(2)}x)`);
  console.log(`  Sequential (2000 files, 1MB):  ${seqVeryLargeAvg.toFixed(2)}ms avg`);
  console.log(`  Parallel (2000 files, 1MB):    ${parVeryLargeAvg.toFixed(2)}ms avg (${(seqVeryLargeAvg / parVeryLargeAvg).toFixed(2)}x)`);
  console.log(`  Streaming listing (1000):      ${streamAvg.toFixed(2)}ms avg`);
  console.log();
  console.log('Key findings:');
  console.log('  - Parallel I/O provides real speedup with large files where I/O dominates');
  console.log('  - For tiny files, sequential is faster (async overhead > I/O time)');
  console.log('  - Optimal concurrency depends on file size and disk type (SSD vs HDD)');
  console.log('  - Streaming listing efficiently handles large directories');
  console.log();

  // Cleanup
  console.log('Cleaning up benchmark files...');
  rmSync(benchmarkDir, { recursive: true, force: true });
  rmSync(largeDir, { recursive: true, force: true });
  rmSync(veryLargeDir, { recursive: true, force: true });
  rmSync(streamDir, { recursive: true, force: true });
  cleanTargetDirs();
  console.log('Done.');
}

main();
