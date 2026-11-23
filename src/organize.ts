export interface FileInfo {
  path: string;
  extension: string;
  name: string;
  ageInDays: number;
}

export interface MatchRule {
  id: string;
  name: string;
  match: { type: string; value: string };
  targetDir: string;
}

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

export function organize(
  files: FileInfo[],
  rules: MatchRule[],
  _dryRun = false,
): OrganizeResult {
  const moved: MoveResult[] = [];
  const skipped: SkipResult[] = [];
  const errors: ErrorResult[] = [];

  for (const file of files) {
    let matched = false;
    for (const rule of rules) {
      if (rule.match.type === 'extension' && file.extension === rule.match.value) {
        const targetPath = `${rule.targetDir}/${file.name}`;
        moved.push({ file, targetPath });
        matched = true;
        break;
      }
    }
    if (!matched) {
      skipped.push({ file, reason: 'No matching rule' });
    }
  }

  return { moved, skipped, errors };
}
