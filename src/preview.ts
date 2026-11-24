import { FileInfo } from './organize';
import { MatchRule, findMatchingRule } from './rules';
import { resolvePath, getDirectory, expandHome } from './metadata';

/**
 * A single preview entry showing source → destination mapping.
 */
export interface PreviewEntry {
  /** Absolute source file path */
  sourcePath: string;
  /** Calculated target file path (targetDir/filename) */
  targetPath: string;
  /** The rule that caused this mapping */
  rule: MatchRule;
  /** Whether another file also maps to this same targetPath */
  conflict: boolean;
}

/**
 * Summary statistics for a preview run.
 */
export interface PreviewSummary {
  /** Total number of files evaluated */
  totalFiles: number;
  /** Number of files that matched a rule */
  matchedFiles: number;
  /** Number of files that did not match any rule */
  unmatchedFiles: number;
  /** Number of files involved in a path conflict */
  conflicts: number;
  /** Sorted list of unique target directories */
  targetDirectories: string[];
  /** All preview entries in file order */
  previews: PreviewEntry[];
}

/**
 * Group preview entries by their target directory.
 * Returns a map from target directory → entries in that directory.
 */
export function groupByTargetDirectory(entries: PreviewEntry[]): Map<string, PreviewEntry[]> {
  const groups = new Map<string, PreviewEntry[]>();
  for (const entry of entries) {
    const dir = getDirectory(entry.targetPath);
    if (!groups.has(dir)) {
      groups.set(dir, []);
    }
    groups.get(dir)!.push(entry);
  }
  return groups;
}

/**
 * Run a dry-run preview: calculate where every file would go without moving anything.
 *
 * @param files - Array of file info to evaluate.
 * @param rules - Array of rules to match against.
 * @param baseDir - Optional base directory to resolve relative source paths against.
 * @returns A PreviewSummary with all calculated mappings and statistics.
 */
export function preview(
  files: FileInfo[],
  rules: MatchRule[],
  baseDir?: string,
): PreviewSummary {
  const previews: PreviewEntry[] = [];
  let matchedCount = 0;
  let unmatchedCount = 0;
  const targetDirs = new Set<string>();

  // Phase 1: calculate all target paths
  for (const file of files) {
    const sourcePath = baseDir ? resolvePath(`${baseDir}/${file.path}`) : resolvePath(file.path);
    const rule = findMatchingRule(file, rules);

    if (rule) {
      matchedCount++;
      const expandedTargetDir = expandHome(rule.targetDir);
      const targetPath = `${expandedTargetDir}/${file.name}`;
      targetDirs.add(expandedTargetDir);
      previews.push({
        sourcePath,
        targetPath,
        rule,
        conflict: false, // will be resolved in phase 2
      });
    } else {
      unmatchedCount++;
    }
  }

  // Phase 2: detect conflicts (same targetPath from different source files)
  const targetPathCount = new Map<string, number>();
  for (const entry of previews) {
    targetPathCount.set(entry.targetPath, (targetPathCount.get(entry.targetPath) || 0) + 1);
  }

  let conflictCount = 0;
  for (const entry of previews) {
    const count = targetPathCount.get(entry.targetPath) || 0;
    if (count > 1) {
      entry.conflict = true;
      conflictCount++;
    }
  }

  return {
    totalFiles: files.length,
    matchedFiles: matchedCount,
    unmatchedFiles: unmatchedCount,
    conflicts: conflictCount,
    targetDirectories: Array.from(targetDirs).sort(),
    previews,
  };
}
