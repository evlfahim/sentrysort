import { describe, it, expect } from 'vitest';
import {
  getExtension,
  getFileName,
  getDirectory,
  getAgeInDays,
  resolvePath,
  extractFileInfo,
  buildFileInfo,
  buildFileInfoWithAge,
  expandHome,
} from './metadata';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

describe('getExtension', () => {
  it('returns the extension without dot and lowercased', () => {
    expect(getExtension('photo.JPG')).toBe('jpg');
    expect(getExtension('document.PDF')).toBe('pdf');
    expect(getExtension('archive.tar.gz')).toBe('gz');
  });

  it('returns empty string for files without extension', () => {
    expect(getExtension('Makefile')).toBe('');
    expect(getExtension('README')).toBe('');
    expect(getExtension('noext')).toBe('');
  });

  it('returns empty string for dotfiles with no real extension', () => {
    expect(getExtension('.gitignore')).toBe('');
  });

  it('handles paths with directories', () => {
    expect(getExtension('/home/user/photo.jpg')).toBe('jpg');
    expect(getExtension('C:\\Users\\user\\photo.jpg')).toBe('jpg');
  });
});

describe('getFileName', () => {
  it('returns the file name with extension', () => {
    expect(getFileName('photo.jpg')).toBe('photo.jpg');
    expect(getFileName('/home/user/document.pdf')).toBe('document.pdf');
  });

  it('handles edge cases', () => {
    expect(getFileName('Makefile')).toBe('Makefile');
    expect(getFileName('.gitignore')).toBe('.gitignore');
  });
});

describe('getDirectory', () => {
  it('returns the directory portion of a path', () => {
    expect(getDirectory('/home/user/photo.jpg')).toBe('/home/user');
    expect(getDirectory('photo.jpg')).toBe('.');
  });
});

describe('getAgeInDays', () => {
  it('returns -1 for non-existent files', () => {
    expect(getAgeInDays('/nonexistent/path/file.txt')).toBe(-1);
  });

  it('returns 0 for a file created just now', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sentrysort-'));
    const filePath = join(dir, 'new-file.txt');
    writeFileSync(filePath, 'test content');
    try {
      const age = getAgeInDays(filePath);
      expect(age).toBeGreaterThanOrEqual(0);
      expect(age).toBeLessThanOrEqual(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('returns -1 for a file that was deleted', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sentrysort-'));
    const filePath = join(dir, 'temp-file.txt');
    writeFileSync(filePath, 'test content');
    rmSync(filePath, { force: true });
    try {
      expect(getAgeInDays(filePath)).toBe(-1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('resolvePath', () => {
  it('resolves relative paths to absolute', () => {
    const resolved = resolvePath('photo.jpg');
    expect(resolved).toMatch(/photo\.jpg$/);
  });

  it('returns the same path for already absolute paths', () => {
    const resolved = resolvePath('/tmp/photo.jpg');
    expect(resolved).toBe('/tmp/photo.jpg');
  });
});

describe('buildFileInfo', () => {
  it('extracts extension and name from a path', () => {
    const info = buildFileInfo('/home/user/photo.jpg');
    expect(info.path).toBe('/home/user/photo.jpg');
    expect(info.extension).toBe('jpg');
    expect(info.name).toBe('photo.jpg');
    expect(info.ageInDays).toBe(0);
  });

  it('handles files without extension', () => {
    const info = buildFileInfo('/home/user/Makefile');
    expect(info.extension).toBe('');
    expect(info.name).toBe('Makefile');
  });

  it('handles dotfiles', () => {
    const info = buildFileInfo('/home/user/.gitignore');
    expect(info.extension).toBe('');
    expect(info.name).toBe('.gitignore');
  });
});

describe('buildFileInfoWithAge', () => {
  it('extracts extension and name with a specified age', () => {
    const info = buildFileInfoWithAge('/home/user/photo.jpg', 30);
    expect(info.path).toBe('/home/user/photo.jpg');
    expect(info.extension).toBe('jpg');
    expect(info.name).toBe('photo.jpg');
    expect(info.ageInDays).toBe(30);
  });

  it('handles zero age', () => {
    const info = buildFileInfoWithAge('/home/user/new.txt', 0);
    expect(info.ageInDays).toBe(0);
  });

  it('handles large age values', () => {
    const info = buildFileInfoWithAge('/home/user/old.txt', 365);
    expect(info.ageInDays).toBe(365);
  });
});

describe('extractFileInfo', () => {
  it('returns null for non-existent files', () => {
    expect(extractFileInfo('/nonexistent/path/file.txt')).toBeNull();
  });

  it('returns full info for an existing file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sentrysort-'));
    const filePath = join(dir, 'existing.txt');
    writeFileSync(filePath, 'test content');
    try {
      const info = extractFileInfo(filePath);
      expect(info).not.toBeNull();
      if (info) {
        expect(info.path).toBe(filePath);
        expect(info.extension).toBe('txt');
        expect(info.name).toBe('existing.txt');
        expect(info.ageInDays).toBeGreaterThanOrEqual(0);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('handles files with various extensions', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sentrysort-'));
    const filePath = join(dir, 'archive.tar.gz');
    writeFileSync(filePath, 'test content');
    try {
      const info = extractFileInfo(filePath);
      expect(info).not.toBeNull();
      if (info) {
        expect(info.extension).toBe('gz');
        expect(info.name).toBe('archive.tar.gz');
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('expandHome', () => {
  it('expands ~/ to the home directory', () => {
    const result = expandHome('~/Documents/Images');
    expect(result).toContain('/Documents/Images');
    expect(result.startsWith('~')).toBe(false);
  });

  it('expands ~/ with nested paths', () => {
    const result = expandHome('~/Downloads/old-files');
    expect(result).toContain('/Downloads/old-files');
    expect(result.startsWith('~')).toBe(false);
  });

  it('returns the path unchanged if it does not start with ~/', () => {
    expect(expandHome('/home/user/Documents')).toBe('/home/user/Documents');
    expect(expandHome('relative/path')).toBe('relative/path');
    expect(expandHome('./relative')).toBe('./relative');
  });

  it('handles ~/ at the end of a path', () => {
    const result = expandHome('~/');
    // ~/ should expand to the home directory
    expect(result.startsWith('~')).toBe(false);
    expect(result.endsWith('/')).toBe(false);
  });
});
