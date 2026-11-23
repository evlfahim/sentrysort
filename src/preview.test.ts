import { describe, it, expect } from 'vitest';
import { preview, PreviewEntry, groupByTargetDirectory } from './preview';
import { buildFileInfoWithAge } from './metadata';
import { MatchRule } from './organize';

describe('preview', () => {
  it('returns empty preview for no files', () => {
    const rules: MatchRule[] = [
      { id: '1', name: 'Images', match: { type: 'extension', value: 'jpg' }, targetDir: '/Pictures' },
    ];
    const result = preview([], rules);
    expect(result.totalFiles).toBe(0);
    expect(result.matchedFiles).toBe(0);
    expect(result.unmatchedFiles).toBe(0);
    expect(result.conflicts).toBe(0);
    expect(result.targetDirectories).toEqual([]);
    expect(result.previews).toEqual([]);
  });

  it('returns empty preview for no rules', () => {
    const files = [buildFileInfoWithAge('/Downloads/photo.jpg', 5)];
    const result = preview(files, []);
    expect(result.totalFiles).toBe(1);
    expect(result.matchedFiles).toBe(0);
    expect(result.unmatchedFiles).toBe(1);
    expect(result.conflicts).toBe(0);
    expect(result.targetDirectories).toEqual([]);
    expect(result.previews).toEqual([]);
  });

  it('matches files by extension and calculates target paths', () => {
    const files = [
      buildFileInfoWithAge('/Downloads/photo.jpg', 5),
      buildFileInfoWithAge('/Downloads/scan.pdf', 3),
      buildFileInfoWithAge('/Downloads/image.png', 1),
    ];
    const rules: MatchRule[] = [
      { id: '1', name: 'Images', match: { type: 'extension', value: 'jpg' }, targetDir: '/Pictures/Photos' },
      { id: '2', name: 'PDFs', match: { type: 'extension', value: 'pdf' }, targetDir: '/Documents/PDFs' },
    ];

    const result = preview(files, rules);

    expect(result.totalFiles).toBe(3);
    expect(result.matchedFiles).toBe(2);
    expect(result.unmatchedFiles).toBe(1);
    expect(result.conflicts).toBe(0);
    expect(result.targetDirectories).toEqual(['/Documents/PDFs', '/Pictures/Photos']);
    expect(result.previews).toHaveLength(2);

    const jpgEntry = result.previews.find((e) => e.sourcePath.endsWith('photo.jpg'));
    expect(jpgEntry).toBeDefined();
    expect(jpgEntry!.targetPath).toBe('/Pictures/Photos/photo.jpg');
    expect(jpgEntry!.rule.id).toBe('1');
    expect(jpgEntry!.conflict).toBe(false);

    const pdfEntry = result.previews.find((e) => e.sourcePath.endsWith('scan.pdf'));
    expect(pdfEntry).toBeDefined();
    expect(pdfEntry!.targetPath).toBe('/Documents/PDFs/scan.pdf');
    expect(pdfEntry!.rule.id).toBe('2');
    expect(pdfEntry!.conflict).toBe(false);
  });

  it('matches files by name pattern', () => {
    const files = [
      buildFileInfoWithAge('/Downloads/report-2024.xlsx', 10),
      buildFileInfoWithAge('/Downloads/report-summary.docx', 2),
      buildFileInfoWithAge('/Downloads/invoice.pdf', 5),
    ];
    const rules: MatchRule[] = [
      { id: '1', name: 'Reports', match: { type: 'name', value: '^report' }, targetDir: '/Documents/Reports' },
    ];

    const result = preview(files, rules);

    expect(result.totalFiles).toBe(3);
    expect(result.matchedFiles).toBe(2);
    expect(result.unmatchedFiles).toBe(1);
    expect(result.previews).toHaveLength(2);

    for (const entry of result.previews) {
      expect(entry.targetPath).toBe('/Documents/Reports/' + entry.sourcePath.split('/').pop());
    }
  });

  it('matches files by age threshold', () => {
    const files = [
      buildFileInfoWithAge('/Downloads/old-file.zip', 60),
      buildFileInfoWithAge('/Downloads/recent-file.zip', 5),
      buildFileInfoWithAge('/Downloads/medium-file.zip', 35),
    ];
    const rules: MatchRule[] = [
      { id: '1', name: 'Old files', match: { type: 'age', value: '30d' }, targetDir: '/Archive' },
    ];

    const result = preview(files, rules);

    expect(result.totalFiles).toBe(3);
    expect(result.matchedFiles).toBe(2); // 60 days and 35 days >= 30
    expect(result.unmatchedFiles).toBe(1); // 5 days < 30
    expect(result.previews).toHaveLength(2);

    for (const entry of result.previews) {
      expect(entry.targetPath).toBe('/Archive/' + entry.sourcePath.split('/').pop());
    }
  });

  it('detects conflicts when two files map to the same target path', () => {
    const files = [
      buildFileInfoWithAge('/Downloads/photo.jpg', 5),
      buildFileInfoWithAge('/Downloads/backup/photo.jpg', 10),
    ];
    const rules: MatchRule[] = [
      { id: '1', name: 'Images', match: { type: 'extension', value: 'jpg' }, targetDir: '/Pictures' },
    ];

    const result = preview(files, rules);

    expect(result.totalFiles).toBe(2);
    expect(result.matchedFiles).toBe(2);
    expect(result.conflicts).toBe(2); // both entries are in conflict

    for (const entry of result.previews) {
      expect(entry.conflict).toBe(true);
      expect(entry.targetPath).toBe('/Pictures/photo.jpg');
    }
  });

  it('does not flag conflicts when files have different names', () => {
    const files = [
      buildFileInfoWithAge('/Downloads/photo.jpg', 5),
      buildFileInfoWithAge('/Downloads/image.png', 3),
    ];
    const rules: MatchRule[] = [
      { id: '1', name: 'Media', match: { type: 'extension', value: 'jpg' }, targetDir: '/Pictures' },
      { id: '2', name: 'Images', match: { type: 'extension', value: 'png' }, targetDir: '/Pictures' },
    ];

    const result = preview(files, rules);

    expect(result.totalFiles).toBe(2);
    expect(result.matchedFiles).toBe(2);
    expect(result.conflicts).toBe(0);

    for (const entry of result.previews) {
      expect(entry.conflict).toBe(false);
    }
  });

  it('resolves relative source paths when baseDir is provided', () => {
    const files = [buildFileInfoWithAge('photo.jpg', 5)];
    const rules: MatchRule[] = [
      { id: '1', name: 'Images', match: { type: 'extension', value: 'jpg' }, targetDir: '/Pictures' },
    ];

    const result = preview(files, rules, '/home/user/Downloads');

    expect(result.previews[0].sourcePath).toContain('Downloads/photo.jpg');
    expect(result.previews[0].targetPath).toBe('/Pictures/photo.jpg');
  });

  it('handles files with no extension', () => {
    const files = [
      buildFileInfoWithAge('/Downloads/Makefile', 10),
      buildFileInfoWithAge('/Downloads/.gitignore', 2),
    ];
    const rules: MatchRule[] = [
      { id: '1', name: 'Dotfiles', match: { type: 'name', value: '^\\.' }, targetDir: '/Config' },
    ];

    const result = preview(files, rules);

    expect(result.totalFiles).toBe(2);
    expect(result.matchedFiles).toBe(1);
    expect(result.unmatchedFiles).toBe(1);
    expect(result.previews[0].targetPath).toBe('/Config/.gitignore');
  });

  it('returns sorted target directories', () => {
    const files = [
      buildFileInfoWithAge('/Downloads/photo.jpg', 5),
      buildFileInfoWithAge('/Downloads/scan.pdf', 3),
      buildFileInfoWithAge('/Downloads/script.sh', 1),
    ];
    const rules: MatchRule[] = [
      { id: '1', name: 'Images', match: { type: 'extension', value: 'jpg' }, targetDir: '/Zebra' },
      { id: '2', name: 'PDFs', match: { type: 'extension', value: 'pdf' }, targetDir: '/Alpha' },
      { id: '3', name: 'Scripts', match: { type: 'extension', value: 'sh' }, targetDir: '/Middle' },
    ];

    const result = preview(files, rules);

    expect(result.targetDirectories).toEqual(['/Alpha', '/Middle', '/Zebra']);
  });

  it('preserves file order in previews', () => {
    const files = [
      buildFileInfoWithAge('/Downloads/a.txt', 1),
      buildFileInfoWithAge('/Downloads/b.txt', 2),
      buildFileInfoWithAge('/Downloads/c.txt', 3),
    ];
    const rules: MatchRule[] = [
      { id: '1', name: 'Text', match: { type: 'extension', value: 'txt' }, targetDir: '/TextFiles' },
    ];

    const result = preview(files, rules);

    expect(result.previews).toHaveLength(3);
    expect(result.previews[0].sourcePath.endsWith('a.txt')).toBe(true);
    expect(result.previews[1].sourcePath.endsWith('b.txt')).toBe(true);
    expect(result.previews[2].sourcePath.endsWith('c.txt')).toBe(true);
  });

  it('handles invalid regex in name rule gracefully', () => {
    const files = [
      buildFileInfoWithAge('/Downloads/test.txt', 5),
    ];
    const rules: MatchRule[] = [
      { id: '1', name: 'Bad regex', match: { type: 'name', value: '[' }, targetDir: '/Bad' },
    ];

    const result = preview(files, rules);

    expect(result.matchedFiles).toBe(0);
    expect(result.unmatchedFiles).toBe(1);
    expect(result.previews).toHaveLength(0);
  });

  it('handles mixed match types correctly', () => {
    const files = [
      buildFileInfoWithAge('/Downloads/photo.jpg', 5),
      buildFileInfoWithAge('/Downloads/report-2024.xlsx', 10),
      buildFileInfoWithAge('/Downloads/old-backup.zip', 90),
      buildFileInfoWithAge('/Downloads/new-file.txt', 1),
    ];
    const rules: MatchRule[] = [
      { id: '1', name: 'Images', match: { type: 'extension', value: 'jpg' }, targetDir: '/Pictures' },
      { id: '2', name: 'Reports', match: { type: 'name', value: '^report' }, targetDir: '/Documents' },
      { id: '3', name: 'Old files', match: { type: 'age', value: '60d' }, targetDir: '/Archive' },
    ];

    const result = preview(files, rules);

    expect(result.totalFiles).toBe(4);
    expect(result.matchedFiles).toBe(3);
    expect(result.unmatchedFiles).toBe(1);
    expect(result.conflicts).toBe(0);

    const sources = result.previews.map((e) => e.sourcePath.split('/').pop());
    expect(sources).toContain('photo.jpg');
    expect(sources).toContain('report-2024.xlsx');
    expect(sources).toContain('old-backup.zip');
  });

  it('first rule wins when a file matches multiple rules', () => {
    const files = [buildFileInfoWithAge('/Downloads/photo.jpg', 60)];
    const rules: MatchRule[] = [
      { id: '1', name: 'Images', match: { type: 'extension', value: 'jpg' }, targetDir: '/Pictures' },
      { id: '2', name: 'Old files', match: { type: 'age', value: '30d' }, targetDir: '/Archive' },
    ];

    const result = preview(files, rules);

    expect(result.matchedFiles).toBe(1);
    expect(result.previews[0].rule.id).toBe('1');
    expect(result.previews[0].targetPath).toBe('/Pictures/photo.jpg');
  });
});

describe('groupByTargetDirectory', () => {
  it('groups entries by their target directory', () => {
    const entries: PreviewEntry[] = [
      { sourcePath: '/Downloads/a.jpg', targetPath: '/Pictures/a.jpg', rule: { id: '1', name: 'Img', match: { type: 'extension', value: 'jpg' }, targetDir: '/Pictures' }, conflict: false },
      { sourcePath: '/Downloads/b.jpg', targetPath: '/Pictures/b.jpg', rule: { id: '1', name: 'Img', match: { type: 'extension', value: 'jpg' }, targetDir: '/Pictures' }, conflict: false },
      { sourcePath: '/Downloads/c.pdf', targetPath: '/Docs/c.pdf', rule: { id: '2', name: 'PDF', match: { type: 'extension', value: 'pdf' }, targetDir: '/Docs' }, conflict: false },
    ];

    const groups = groupByTargetDirectory(entries);

    expect(groups.size).toBe(2);
    expect(groups.get('/Pictures')!.length).toBe(2);
    expect(groups.get('/Docs')!.length).toBe(1);
  });

  it('returns empty map for empty input', () => {
    const groups = groupByTargetDirectory([]);
    expect(groups.size).toBe(0);
  });

  it('groups entries with same target directory correctly', () => {
    const entries: PreviewEntry[] = [
      { sourcePath: '/Downloads/a.jpg', targetPath: '/Pictures/a.jpg', rule: { id: '1', name: 'Img', match: { type: 'extension', value: 'jpg' }, targetDir: '/Pictures' }, conflict: false },
      { sourcePath: '/Downloads/b.jpg', targetPath: '/Pictures/b.jpg', rule: { id: '1', name: 'Img', match: { type: 'extension', value: 'jpg' }, targetDir: '/Pictures' }, conflict: false },
    ];

    const groups = groupByTargetDirectory(entries);

    expect(groups.size).toBe(1);
    expect(groups.get('/Pictures')).toEqual(entries);
  });
});
