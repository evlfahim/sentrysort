import { FileInfo } from './organize';

export type MatchType = 'extension' | 'name' | 'age';

export interface MatchRule {
  id: string;
  name: string;
  match: {
    type: MatchType;
    value: string;
  };
  targetDir: string;
}

/**
 * Parse an age threshold string like "30d", "2w", "3m", "1y" into days.
 * Plain numbers are treated as days.
 */
export function parseAgeThreshold(value: string): number {
  const match = value.match(/^(\d+)\s*(d|w|m|y)?$/);
  if (!match) return parseInt(value, 10);

  const days = parseInt(match[1], 10);
  const unit = match[2];

  switch (unit) {
    case 'w':
      return days * 7;
    case 'm':
      return days * 30;
    case 'y':
      return days * 365;
    default:
      return days;
  }
}

/**
 * Check if a file extension is in a list of extensions (comma-separated or single).
 */
function extensionMatches(fileExtension: string, ruleValue: string): boolean {
  const ruleExtensions = ruleValue.split(',').map((e) => e.trim().toLowerCase());
  return ruleExtensions.includes(fileExtension.toLowerCase());
}

/**
 * Check if a file matches a single rule.
 */
export function matchFile(file: FileInfo, rule: MatchRule): boolean {
  switch (rule.match.type) {
    case 'extension':
      return extensionMatches(file.extension, rule.match.value);
    case 'name':
      try {
        const regex = new RegExp(rule.match.value);
        return regex.test(file.name);
      } catch {
        return false;
      }
    case 'age': {
      const threshold = parseAgeThreshold(rule.match.value);
      return file.ageInDays >= threshold;
    }
    default:
      return false;
  }
}

/**
 * Find the first matching rule for a file.
 * Returns the matching rule or null if no rule matches.
 */
export function findMatchingRule(file: FileInfo, rules: MatchRule[]): MatchRule | null {
  for (const rule of rules) {
    if (matchFile(file, rule)) {
      return rule;
    }
  }
  return null;
}
