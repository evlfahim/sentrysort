import { describe, it, expect } from 'vitest';
import { organize } from './organize';

describe('organize', () => {
  it('returns an empty result when no files are provided', () => {
    const result = organize([], []);
    expect(result).toEqual({
      moved: [],
      skipped: [],
      errors: [],
    });
  });

  it('returns an empty result when no rules are provided', () => {
    const files = [
      { path: '/tmp/test.txt', extension: 'txt', name: 'test.txt', ageInDays: 1 },
    ];
    const result = organize(files, []);
    expect(result).toEqual({
      moved: [],
      skipped: files.map((f) => ({ file: f, reason: 'No matching rule' })),
      errors: [],
    });
  });

  it('matches a file by extension rule', () => {
    const files = [
      { path: '/tmp/photo.jpg', extension: 'jpg', name: 'photo.jpg', ageInDays: 1 },
    ];
    const rules = [
      {
        id: 'rule-1',
        name: 'Images',
        match: { type: 'extension', value: 'jpg' },
        targetDir: '/tmp/Images',
      },
    ];
    const result = organize(files, rules);
    expect(result.moved).toHaveLength(1);
    expect(result.moved[0].file.name).toBe('photo.jpg');
    expect(result.moved[0].targetPath).toBe('/tmp/Images/photo.jpg');
  });

  it('skips files that do not match any rule', () => {
    const files = [
      { path: '/tmp/unknown.xyz', extension: 'xyz', name: 'unknown.xyz', ageInDays: 1 },
    ];
    const rules = [
      {
        id: 'rule-1',
        name: 'Images',
        match: { type: 'extension', value: 'jpg' },
        targetDir: '/tmp/Images',
      },
    ];
    const result = organize(files, rules);
    expect(result.moved).toHaveLength(0);
    expect(result.skipped).toHaveLength(1);
    expect(result.skipped[0].reason).toBe('No matching rule');
  });
});
