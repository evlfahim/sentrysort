import { describe, it, expect } from 'vitest';
import { organize, findMatchingRule } from './organize';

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

  it('matches files by comma-separated extension list', () => {
    const files = [
      { path: '/tmp/photo.jpg', extension: 'jpg', name: 'photo.jpg', ageInDays: 1 },
      { path: '/tmp/image.png', extension: 'png', name: 'image.png', ageInDays: 2 },
      { path: '/tmp/doc.pdf', extension: 'pdf', name: 'doc.pdf', ageInDays: 3 },
      { path: '/tmp/other.xyz', extension: 'xyz', name: 'other.xyz', ageInDays: 4 },
    ];
    const rules = [
      {
        id: 'rule-1',
        name: 'Images',
        match: { type: 'extension', value: 'jpg,png,gif' },
        targetDir: '/tmp/Images',
      },
    ];
    const result = organize(files, rules);
    expect(result.moved).toHaveLength(2);
    expect(result.moved.map((m) => m.file.name)).toContain('photo.jpg');
    expect(result.moved.map((m) => m.file.name)).toContain('image.png');
    expect(result.skipped).toHaveLength(2);
    expect(result.skipped.map((s) => s.file.name)).toContain('doc.pdf');
    expect(result.skipped.map((s) => s.file.name)).toContain('other.xyz');
  });

  it('matches files by name pattern (regex)', () => {
    const files = [
      { path: '/tmp/report-2024.pdf', extension: 'pdf', name: 'report-2024.pdf', ageInDays: 10 },
      { path: '/tmp/invoice-2024.pdf', extension: 'pdf', name: 'invoice-2024.pdf', ageInDays: 5 },
      { path: '/tmp/notes.txt', extension: 'txt', name: 'notes.txt', ageInDays: 1 },
    ];
    const rules = [
      {
        id: 'rule-1',
        name: 'Reports',
        match: { type: 'name', value: '^report' },
        targetDir: '/tmp/Reports',
      },
    ];
    const result = organize(files, rules);
    expect(result.moved).toHaveLength(1);
    expect(result.moved[0].file.name).toBe('report-2024.pdf');
    expect(result.moved[0].targetPath).toBe('/tmp/Reports/report-2024.pdf');
    expect(result.skipped).toHaveLength(2);
  });

  it('matches files by age threshold', () => {
    const files = [
      { path: '/tmp/old.zip', extension: 'zip', name: 'old.zip', ageInDays: 60 },
      { path: '/tmp/recent.zip', extension: 'zip', name: 'recent.zip', ageInDays: 5 },
      { path: '/tmp/medium.zip', extension: 'zip', name: 'medium.zip', ageInDays: 35 },
    ];
    const rules = [
      {
        id: 'rule-1',
        name: 'Old files',
        match: { type: 'age', value: '30d' },
        targetDir: '/tmp/Old',
      },
    ];
    const result = organize(files, rules);
    expect(result.moved).toHaveLength(2);
    expect(result.moved.map((m) => m.file.name)).toContain('old.zip');
    expect(result.moved.map((m) => m.file.name)).toContain('medium.zip');
    expect(result.skipped).toHaveLength(1);
    expect(result.skipped[0].file.name).toBe('recent.zip');
  });

  it('first matching rule wins when file matches multiple rules', () => {
    const files = [
      { path: '/tmp/photo.jpg', extension: 'jpg', name: 'photo.jpg', ageInDays: 60 },
    ];
    const rules = [
      {
        id: 'rule-1',
        name: 'Images',
        match: { type: 'extension', value: 'jpg' },
        targetDir: '/tmp/Images',
      },
      {
        id: 'rule-2',
        name: 'Old files',
        match: { type: 'age', value: '30d' },
        targetDir: '/tmp/Old',
      },
    ];
    const result = organize(files, rules);
    expect(result.moved).toHaveLength(1);
    expect(result.moved[0].targetPath).toBe('/tmp/Images/photo.jpg');
  });

  it('findMatchingRule returns the correct rule', () => {
    const file = { path: '/tmp/photo.jpg', extension: 'jpg', name: 'photo.jpg', ageInDays: 1 };
    const rules = [
      { id: 'rule-1', name: 'Images', match: { type: 'extension', value: 'jpg' }, targetDir: '/tmp/Images' },
      { id: 'rule-2', name: 'PDFs', match: { type: 'extension', value: 'pdf' }, targetDir: '/tmp/PDFs' },
    ];
    const rule = findMatchingRule(file, rules);
    expect(rule).not.toBeNull();
    expect(rule!.id).toBe('rule-1');
  });

  it('findMatchingRule returns null when no rule matches', () => {
    const file = { path: '/tmp/unknown.xyz', extension: 'xyz', name: 'unknown.xyz', ageInDays: 1 };
    const rules = [
      { id: 'rule-1', name: 'Images', match: { type: 'extension', value: 'jpg' }, targetDir: '/tmp/Images' },
    ];
    const rule = findMatchingRule(file, rules);
    expect(rule).toBeNull();
  });

  it('expands ~ in targetDir to the home directory', () => {
    const os = require('node:os');
    const homeDir = os.homedir();

    const files = [
      { path: '/tmp/photo.jpg', extension: 'jpg', name: 'photo.jpg', ageInDays: 1 },
    ];
    const rules = [
      {
        id: 'rule-1',
        name: 'Images',
        match: { type: 'extension', value: 'jpg' },
        targetDir: '~/Pictures',
      },
    ];
    const result = organize(files, rules);
    expect(result.moved).toHaveLength(1);
    expect(result.moved[0].targetPath).toBe(`${homeDir}/Pictures/photo.jpg`);
  });

  it('handles targetDir without ~ (absolute path) unchanged', () => {
    const files = [
      { path: '/tmp/photo.jpg', extension: 'jpg', name: 'photo.jpg', ageInDays: 1 },
    ];
    const rules = [
      {
        id: 'rule-1',
        name: 'Images',
        match: { type: 'extension', value: 'jpg' },
        targetDir: '/home/user/Pictures',
      },
    ];
    const result = organize(files, rules);
    expect(result.moved).toHaveLength(1);
    expect(result.moved[0].targetPath).toBe('/home/user/Pictures/photo.jpg');
  });
});
