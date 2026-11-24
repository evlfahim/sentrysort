import { findMatchingRule as findMatchingRuleInternal } from './rules';
import type { MatchRule as MatchRuleType } from './rules';
import { expandHome } from './metadata';

export interface FileInfo {
  path: string;
  extension: string;
  name: string;
  ageInDays: number;
}

// Re-export MatchRule from rules.ts so consumers can use the same type
export type MatchRule = MatchRuleType;

export interface MoveResult {
  file: FileInfo;
  targetPath: string;
}

export interface SkipResult {
  file: FileInfo;
  reason: string;
}

export interface ErrorResult {
  file: FileInfo;
  error: string;
}

export interface OrganizeResult {
  moved: MoveResult[];
  skipped: SkipResult[];
  errors: ErrorResult[];
}

/**
 * Find the first matching rule for a file.
 * Re-exported from rules.ts for convenience.
 */
export function findMatchingRule(file: FileInfo, rules: MatchRule[]): MatchRule | null {
  return findMatchingRuleInternal(file, rules);
}

/**
 * Organize files according to rules.
 * In dry-run mode, calculates target paths without moving files.
 *
 * @param files - Array of file info to organize.
 * @param rules - Array of rules to match against.
 * @param dryRun - If true, only calculates target paths without moving.
 * @returns Result with moved, skipped, and errors arrays.
 */
export function organize(
  files: FileInfo[],
  rules: MatchRule[],
  _dryRun = false,
): OrganizeResult {
  const moved: MoveResult[] = [];
  const skipped: SkipResult[] = [];
  const errors: ErrorResult[] = [];

  for (const file of files) {
    const rule = findMatchingRule(file, rules);
    if (rule) {
      const expandedTargetDir = expandHome(rule.targetDir);
      const targetPath = `${expandedTargetDir}/${file.name}`;
      moved.push({ file, targetPath });
    } else {
      skipped.push({ file, reason: 'No matching rule' });
    }
  }

  return { moved, skipped, errors };
}
