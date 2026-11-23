import { describe, it, expect } from 'vitest';
import { parseAgeThreshold, matchFile, findMatchingRule } from './rules';
import type { MatchRule } from './rules';
import type { FileInfo } from './organize';

function makeFile(overrides: Partial<FileInfo> = {}): FileInfo {
  return {
    path: '/tmp/test.txt',
    extension: 'txt',
    name: 'test.txt',
    ageInDays: 5,
    ...overrides,
  };
}

describe('parseAgeThreshold', () => {
  it('parses plain number as days', () => {
    expect(parseAgeThreshold('30')).toBe(30);
  });

  it('parses days suffix', () => {
    expect(parseAgeThreshold('30d')).toBe(30);
  });

  it('parses weeks suffix', () => {
    expect(parseAgeThreshold('2w')).toBe(14);
  });

  it('parses months suffix', () => {
    expect(parseAgeThreshold('3m')).toBe(90);
  });

  it('parses years suffix', () => {
    expect(parseAgeThreshold('1y')).toBe(365);
  });

  it('parses single day', () => {
    expect(parseAgeThreshold('1d')).toBe(1);
  });

  it('parses single week', () => {
    expect(parseAgeThreshold('1w')).toBe(7);
  });

  it('parses single month', () => {
    expect(parseAgeThreshold('1m')).toBe(30);
  });

  it('parses single year', () => {
    expect(parseAgeThreshold('1y')).toBe(365);
  });

  it('parses zero', () => {
    expect(parseAgeThreshold('0')).toBe(0);
  });

  it('parses zero with suffix', () => {
    expect(parseAgeThreshold('0d')).toBe(0);
  });
});

describe('matchFile', () => {
  it('matches by extension', () => {
    const file = makeFile({ extension: 'jpg', name: 'photo.jpg' });
    const rule: MatchRule = {
      id: 'rule-1',
      name: 'Images',
      match: { type: 'extension', value: 'jpg' },
      targetDir: '/tmp/Images',
    };
    expect(matchFile(file, rule)).toBe(true);
  });

  it('does not match by extension if different', () => {
    const file = makeFile({ extension: 'png', name: 'photo.png' });
    const rule: MatchRule = {
      id: 'rule-1',
      name: 'Images',
      match: { type: 'extension', value: 'jpg' },
      targetDir: '/tmp/Images',
    };
    expect(matchFile(file, rule)).toBe(false);
  });

  it('matches by name pattern (regex)', () => {
    const file = makeFile({ name: 'report-2024-final.pdf' });
    const rule: MatchRule = {
      id: 'rule-1',
      name: 'Reports',
      match: { type: 'name', value: 'report.*2024' },
      targetDir: '/tmp/Reports',
    };
    expect(matchFile(file, rule)).toBe(true);
  });

  it('does not match by name pattern if no match', () => {
    const file = makeFile({ name: 'invoice-2023.pdf' });
    const rule: MatchRule = {
      id: 'rule-1',
      name: 'Reports',
      match: { type: 'name', value: 'report.*2024' },
      targetDir: '/tmp/Reports',
    };
    expect(matchFile(file, rule)).toBe(false);
  });

  it('handles invalid regex gracefully', () => {
    const file = makeFile({ name: 'test.txt' });
    const rule: MatchRule = {
      id: 'rule-1',
      name: 'Bad Rule',
      match: { type: 'name', value: '[invalid(regex' },
      targetDir: '/tmp/Bad',
    };
    expect(matchFile(file, rule)).toBe(false);
  });

  it('matches by age threshold (>=)', () => {
    const file = makeFile({ ageInDays: 30 });
    const rule: MatchRule = {
      id: 'rule-1',
      name: 'Old Files',
      match: { type: 'age', value: '30d' },
      targetDir: '/tmp/Old',
    };
    expect(matchFile(file, rule)).toBe(true);
  });

  it('does not match by age if file is too young', () => {
    const file = makeFile({ ageInDays: 5 });
    const rule: MatchRule = {
      id: 'rule-1',
      name: 'Old Files',
      match: { type: 'age', value: '30d' },
      targetDir: '/tmp/Old',
    };
    expect(matchFile(file, rule)).toBe(false);
  });

  it('matches by age threshold with weeks', () => {
    const file = makeFile({ ageInDays: 14 });
    const rule: MatchRule = {
      id: 'rule-1',
      name: 'Old Files',
      match: { type: 'age', value: '2w' },
      targetDir: '/tmp/Old',
    };
    expect(matchFile(file, rule)).toBe(true);
  });

  it('matches by age threshold with months', () => {
    const file = makeFile({ ageInDays: 90 });
    const rule: MatchRule = {
      id: 'rule-1',
      name: 'Old Files',
      match: { type: 'age', value: '3m' },
      targetDir: '/tmp/Old',
    };
    expect(matchFile(file, rule)).toBe(true);
  });

  it('matches by age threshold with years', () => {
    const file = makeFile({ ageInDays: 365 });
    const rule: MatchRule = {
      id: 'rule-1',
      name: 'Old Files',
      match: { type: 'age', value: '1y' },
      targetDir: '/tmp/Old',
    };
    expect(matchFile(file, rule)).toBe(true);
  });

  it('matches age with plain number', () => {
    const file = makeFile({ ageInDays: 10 });
    const rule: MatchRule = {
      id: 'rule-1',
      name: 'Old Files',
      match: { type: 'age', value: '10' },
      targetDir: '/tmp/Old',
    };
    expect(matchFile(file, rule)).toBe(true);
  });

  it('does not match age if file is exactly at threshold', () => {
    const file = makeFile({ ageInDays: 30 });
    const rule: MatchRule = {
      id: 'rule-1',
      name: 'Old Files',
      match: { type: 'age', value: '31d' },
      targetDir: '/tmp/Old',
    };
    expect(matchFile(file, rule)).toBe(false);
  });

  it('matches age 0 with threshold 0', () => {
    const file = makeFile({ ageInDays: 0 });
    const rule: MatchRule = {
      id: 'rule-1',
      name: 'Old Files',
      match: { type: 'age', value: '0' },
      targetDir: '/tmp/Old',
    };
    expect(matchFile(file, rule)).toBe(true);
  });

  it('does not match negative age', () => {
    const file = makeFile({ ageInDays: -1 });
    const rule: MatchRule = {
      id: 'rule-1',
      name: 'Old Files',
      match: { type: 'age', value: '1d' },
      targetDir: '/tmp/Old',
    };
    expect(matchFile(file, rule)).toBe(false);
  });
});

describe('findMatchingRule', () => {
  it('returns the first matching rule', () => {
    const file = makeFile({ extension: 'jpg', name: 'photo.jpg' });
    const rules: MatchRule[] = [
      {
        id: 'rule-1',
        name: 'Images',
        match: { type: 'extension', value: 'jpg' },
        targetDir: '/tmp/Images',
      },
      {
        id: 'rule-2',
        name: 'Documents',
        match: { type: 'extension', value: 'txt' },
        targetDir: '/tmp/Documents',
      },
    ];
    const result = findMatchingRule(file, rules);
    expect(result).not.toBeNull();
    expect(result!.id).toBe('rule-1');
  });

  it('returns null when no rule matches', () => {
    const file = makeFile({ extension: 'xyz', name: 'unknown.xyz' });
    const rules: MatchRule[] = [
      {
        id: 'rule-1',
        name: 'Images',
        match: { type: 'extension', value: 'jpg' },
        targetDir: '/tmp/Images',
      },
    ];
    const result = findMatchingRule(file, rules);
    expect(result).toBeNull();
  });

  it('returns null for empty rules array', () => {
    const file = makeFile();
    const result = findMatchingRule(file, []);
    expect(result).toBeNull();
  });

  it('prefers earlier rules over later ones', () => {
    const file = makeFile({ extension: 'jpg', name: 'photo.jpg' });
    const rules: MatchRule[] = [
      {
        id: 'rule-1',
        name: 'All Images',
        match: { type: 'extension', value: 'jpg' },
        targetDir: '/tmp/AllImages',
      },
      {
        id: 'rule-2',
        name: 'Specific Images',
        match: { type: 'extension', value: 'jpg' },
        targetDir: '/tmp/SpecificImages',
      },
    ];
    const result = findMatchingRule(file, rules);
    expect(result!.id).toBe('rule-1');
    expect(result!.targetDir).toBe('/tmp/AllImages');
  });

  it('matches name pattern rule', () => {
    const file = makeFile({ name: 'screenshot-2024.png' });
    const rules: MatchRule[] = [
      {
        id: 'rule-1',
        name: 'Screenshots',
        match: { type: 'name', value: 'screenshot.*' },
        targetDir: '/tmp/Screenshots',
      },
    ];
    const result = findMatchingRule(file, rules);
    expect(result).not.toBeNull();
    expect(result!.id).toBe('rule-1');
  });

  it('matches age threshold rule', () => {
    const file = makeFile({ ageInDays: 60 });
    const rules: MatchRule[] = [
      {
        id: 'rule-1',
        name: 'Old Files',
        match: { type: 'age', value: '30d' },
        targetDir: '/tmp/Old',
      },
    ];
    const result = findMatchingRule(file, rules);
    expect(result).not.toBeNull();
    expect(result!.id).toBe('rule-1');
  });

  it('returns null when only name rule matches but file name does not match', () => {
    const file = makeFile({ name: 'document.pdf' });
    const rules: MatchRule[] = [
      {
        id: 'rule-1',
        name: 'Screenshots',
        match: { type: 'name', value: 'screenshot.*' },
        targetDir: '/tmp/Screenshots',
      },
    ];
    const result = findMatchingRule(file, rules);
    expect(result).toBeNull();
  });
});
