/**
 * Benchmark for SentrySort file I/O.
 *
 * Builds a synthetic Downloads folder in the OS temp directory and compares:
 *   1. Directory listing: sync opendir listing vs streaming async listing
 *   2. Organize: sequential (sync) vs parallel worker pool at several concurrencies
 *   3. End-to-end streaming: listing and moving overlapped via organizeStream
 *
 * Fixture creation is excluded from timings. Every run also checks that each
 * matched file landed in its target directory; the process exits with code 1
 * if any run loses or misplaces files. Timings are informational only.
 *
 * Usage: npm run benchmark
 * Env:   SENTRYSORT_BENCH_FILES (default 2000), SENTRYSORT_BENCH_RUNS (default 3),
 *        SENTRYSORT_BENCH_FILE_KB (default 4)
 */

import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { FileInfo, OrganizeResult } from './organize';
import { MatchRule } from './rules';
import { preview } from './preview';
import {
  listFilesParallel,
  listFilesStreaming,
  organizeParallel,
  organizeSequential,
  organizeStream,
  streamFiles,
} from './parallel';

// ─── Configuration ────────────────────────────────────────────────────────────

function envInt(name: string, fallback: number): number {
  const value = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

const NUM_FILES = envInt('SENTRYSORT_BENCH_FILES', 2000);
const RUNS = envInt('SENTRYSORT_BENCH_RUNS', 3);
const FILE_KB = envInt('SENTRYSORT_BENCH_FILE_KB', 4);
const CONCURRENCY_LEVELS = [4, 8, 16];
const EXTENSIONS = ['jpg', 'png', 'pdf', 'docx', 'xlsx', 'mp3', 'mp4', 'zip', 'txt', 'csv', 'bin'];
const CATEGORY_BY_EXT: Record<string, string> = {
  jpg: 'Images',
  png: 'Images',
  pdf: 'Documents',
  docx: 'Documents',
  xlsx: 'Documents',
  mp3: 'Media',
  mp4: 'Media',
  zip: 'Archives',
  txt: 'Text',
  csv: 'Text',
};

const root = mkdtempSync(join(tmpdir(), 'sentrysort-bench-'));
const content = Buffer.alloc(FILE_KB * 1024, 'x');
let failures = 0;

// ─── Fixtures ─────────────────────────────────────────────────────────────────

function fileNames(count: number): string[] {
  return Array.from({ length: count }, (_, i) => `file_${String(i).padStart(6, '0')}.${EXTENSIONS[i % EXTENSIONS.length]}`);
}

function buildRules(targetRoot: string): MatchRule[] {
  return Object.entries(CATEGORY_BY_EXT).map(([ext, category], i) => ({
    id: String(i + 1),
    name: `${category} (${ext})`,
    match: { type: 'extension' as const, value: ext },
    targetDir: join(targetRoot, category),
  }));
}

function toFileInfos(names: string[]): FileInfo[] {
  return names.map((name) => ({
    path: name,
    extension: name.slice(name.lastIndexOf('.') + 1),
    name,
    ageInDays: 0,
  }));
}

interface Fixture {
  sourceDir: string;
  targetRoot: string;
  names: string[];
  files: FileInfo[];
  rules: MatchRule[];
}

let fixtureCounter = 0;

function createFixture(count: number): Fixture {
  const dir = join(root, `run-${fixtureCounter++}`);
  const sourceDir = join(dir, 'Downloads');
  const targetRoot = join(dir, 'Sorted');
  mkdirSync(sourceDir, { recursive: true });
  const names = fileNames(count);
  for (const name of names) {
    writeFileSync(join(sourceDir, name), content);
  }
  return { sourceDir, targetRoot, names, files: toFileInfos(names), rules: buildRules(targetRoot) };
}

function removeFixture(fixture: Fixture): void {
  rmSync(join(fixture.sourceDir, '..'), { recursive: true, force: true });
}

// ─── Verification ─────────────────────────────────────────────────────────────

function verify(label: string, fixture: Fixture, result: OrganizeResult): void {
  const expectedMoved = fixture.names.filter((n) => CATEGORY_BY_EXT[n.slice(n.lastIndexOf('.') + 1)]).length;
  const expectedSkipped = fixture.names.length - expectedMoved;
  const problems: string[] = [];

  if (result.errors.length > 0) {
    problems.push(`${result.errors.length} errors (first: ${result.errors[0].error})`);
  }
  if (result.moved.length !== expectedMoved) {
    problems.push(`moved ${result.moved.length}, expected ${expectedMoved}`);
  }
  if (result.skipped.length !== expectedSkipped) {
    problems.push(`skipped ${result.skipped.length}, expected ${expectedSkipped}`);
  }

  let landed = 0;
  for (const category of new Set(Object.values(CATEGORY_BY_EXT))) {
    const dir = join(fixture.targetRoot, category);
    if (existsSync(dir)) landed += readdirSync(dir).length;
  }
  if (landed !== expectedMoved) {
    problems.push(`${landed} files in target dirs, expected ${expectedMoved}`);
  }
  const leftInSource = readdirSync(fixture.sourceDir).length;
  if (leftInSource !== expectedSkipped) {
    problems.push(`${leftInSource} files left in source, expected ${expectedSkipped}`);
  }

  if (problems.length > 0) {
    failures++;
    console.error(`  ✗ ${label}: ${problems.join('; ')}`);
  }
}

// ─── Timing ───────────────────────────────────────────────────────────────────

interface Stats {
  avg: number;
  min: number;
}

function stats(samples: number[]): Stats {
  return {
    avg: samples.reduce((a, b) => a + b, 0) / samples.length,
    min: Math.min(...samples),
  };
}

function fmt(s: Stats): string {
  return `avg ${s.avg.toFixed(1).padStart(8)}ms  min ${s.min.toFixed(1).padStart(8)}ms`;
}

function throughput(s: Stats, count: number): string {
  return `${Math.round(count / (s.avg / 1000)).toLocaleString()} files/s`;
}

async function timeOrganize(
  label: string,
  run: (fixture: Fixture) => OrganizeResult | Promise<OrganizeResult>,
): Promise<Stats> {
  const samples: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    const fixture = createFixture(NUM_FILES);
    const start = performance.now();
    const result = await run(fixture);
    samples.push(performance.now() - start);
    verify(`${label} run ${i + 1}`, fixture, result);
    removeFixture(fixture);
  }
  return stats(samples);
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  console.log('SentrySort I/O Benchmark');
  console.log('========================');
  console.log(`  Files per run: ${NUM_FILES} x ${FILE_KB}KB`);
  console.log(`  Runs per case: ${RUNS}`);
  console.log(`  Concurrency:   ${CONCURRENCY_LEVELS.join(', ')}`);
  console.log(`  Temp root:     ${root}`);
  console.log();

  // ── 1. Listing ──────────────────────────────────────────────────────────────
  console.log('1. Directory listing');
  const listFixture = createFixture(NUM_FILES);
  const syncSamples: number[] = [];
  const asyncSamples: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    let start = performance.now();
    const syncList = listFilesStreaming(listFixture.sourceDir);
    syncSamples.push(performance.now() - start);

    start = performance.now();
    const asyncList = await listFilesParallel(listFixture.sourceDir);
    asyncSamples.push(performance.now() - start);

    if (syncList.length !== NUM_FILES || asyncList.length !== NUM_FILES) {
      failures++;
      console.error(`  ✗ listing run ${i + 1}: sync=${syncList.length} async=${asyncList.length}, expected ${NUM_FILES}`);
    }
  }
  const syncList = stats(syncSamples);
  const asyncList = stats(asyncSamples);
  console.log(`  sync opendir listing      ${fmt(syncList)}  ${throughput(syncList, NUM_FILES)}`);
  console.log(`  streaming async listing   ${fmt(asyncList)}  ${throughput(asyncList, NUM_FILES)}`);

  const previewStart = performance.now();
  const summary = preview(listFixture.files, listFixture.rules);
  const previewMs = performance.now() - previewStart;
  console.log(`  dry-run preview           ${previewMs.toFixed(1).padStart(8)}ms  (${summary.matchedFiles} matched, ${summary.unmatchedFiles} unmatched)`);
  removeFixture(listFixture);
  console.log();

  // ── 2. Organize ─────────────────────────────────────────────────────────────
  console.log('2. Organize (move files into category folders)');
  const sequential = await timeOrganize('sequential', (f) => organizeSequential(f.files, f.rules, f.sourceDir));
  console.log(`  sequential (sync)         ${fmt(sequential)}  ${throughput(sequential, NUM_FILES)}`);

  const parallelResults: Array<{ concurrency: number; s: Stats }> = [];
  for (const concurrency of CONCURRENCY_LEVELS) {
    const s = await timeOrganize(`parallel x${concurrency}`, (f) =>
      organizeParallel(f.files, f.rules, f.sourceDir, { concurrency }),
    );
    parallelResults.push({ concurrency, s });
    const label = `parallel x${concurrency}`.padEnd(25);
    console.log(`  ${label} ${fmt(s)}  ${throughput(s, NUM_FILES)}  (${(sequential.avg / s.avg).toFixed(2)}x)`);
  }
  console.log();

  // ── 3. End-to-end streaming ─────────────────────────────────────────────────
  console.log('3. End-to-end: list + organize');
  const listThenSeq = await timeOrganize('list+sequential', (f) => {
    const listed = listFilesStreaming(f.sourceDir);
    return organizeSequential(listed, f.rules, undefined);
  });
  console.log(`  list then sequential      ${fmt(listThenSeq)}  ${throughput(listThenSeq, NUM_FILES)}`);

  const best = parallelResults.reduce((a, b) => (b.s.avg < a.s.avg ? b : a));
  const streamed = await timeOrganize('stream+parallel', (f) =>
    organizeStream(streamFiles(f.sourceDir), f.rules, undefined, { concurrency: best.concurrency }),
  );
  const streamLabel = `streamed parallel x${best.concurrency}`.padEnd(25);
  console.log(`  ${streamLabel} ${fmt(streamed)}  ${throughput(streamed, NUM_FILES)}  (${(listThenSeq.avg / streamed.avg).toFixed(2)}x)`);
  console.log();

  // ── Summary ─────────────────────────────────────────────────────────────────
  console.log('Summary');
  console.log('=======');
  console.log(`  Best parallel concurrency: ${best.concurrency} (${(sequential.avg / best.s.avg).toFixed(2)}x vs sequential)`);
  console.log(`  Streamed end-to-end:       ${(listThenSeq.avg / streamed.avg).toFixed(2)}x vs list-then-sequential`);
  console.log('  Speedups depend on disk type, filesystem and antivirus scanning; correctness is what this run asserts.');
  console.log();
}

main()
  .catch((err) => {
    failures++;
    console.error('Benchmark crashed:', err);
  })
  .finally(() => {
    rmSync(root, { recursive: true, force: true });
    if (failures > 0) {
      console.error(`FAILED: ${failures} correctness check(s) failed.`);
      process.exitCode = 1;
    } else {
      console.log('OK: all files organized correctly in every run.');
    }
  });
