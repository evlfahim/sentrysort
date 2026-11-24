import { existsSync, statSync } from 'node:fs';
import { extname, basename, dirname, resolve, join } from 'node:path';
import os from 'node:os';

/**
 * Extract the file extension (without dot, lowercase) from a file path.
 * Returns an empty string if there is no extension.
 */
export function getExtension(filePath: string): string {
  const ext = extname(filePath);
  if (ext === '') return '';
  return ext.slice(1).toLowerCase();
}

/**
 * Extract the file name (with extension) from a file path.
 */
export function getFileName(filePath: string): string {
  return basename(filePath);
}

/**
 * Extract the directory name from a file path.
 */
export function getDirectory(filePath: string): string {
  return dirname(filePath);
}

/**
 * Calculate the age of a file in days based on its modification time.
 * Falls back to creation time (birth time) on macOS/BSD if available.
 * Returns -1 if the file does not exist.
 */
export function getAgeInDays(filePath: string): number {
  if (!existsSync(filePath)) return -1;

  const now = Date.now();
  let mtimeMs: number;

  try {
    const stats = statSync(filePath);
    // Prefer modification time; fall back to birth time if available
    mtimeMs = stats.mtimeMs;
    if (stats.birthtimeMs && stats.birthtimeMs > 0) {
      // Use birth time on platforms that support it
      mtimeMs = stats.birthtimeMs;
    }
  } catch {
    return -1;
  }

  const ageMs = now - mtimeMs;
  return Math.floor(ageMs / (1000 * 60 * 60 * 24));
}

/**
 * Resolve a file path to an absolute path.
 * Returns the original path if it cannot be resolved.
 */
export function resolvePath(filePath: string): string {
  try {
    return resolve(filePath);
  } catch {
    return filePath;
  }
}

/**
 * Build a FileInfo object from a file system path.
 * Reads the file's metadata from disk.
 * Returns null if the file does not exist.
 */
export function extractFileInfo(filePath: string): { path: string; extension: string; name: string; ageInDays: number } | null {
  const resolved = resolvePath(filePath);
  if (!existsSync(resolved)) return null;

  return {
    path: resolved,
    extension: getExtension(resolved),
    name: getFileName(resolved),
    ageInDays: getAgeInDays(resolved),
  };
}

/**
 * Build a FileInfo object from a path string without reading the filesystem.
 * Useful for dry-run scenarios where files may not actually exist.
 */
export function buildFileInfo(path: string): { path: string; extension: string; name: string; ageInDays: number } {
  return {
    path,
    extension: getExtension(path),
    name: getFileName(path),
    ageInDays: 0, // Unknown without reading the filesystem
  };
}

/**
 * Build a FileInfo object from a path string with a known modification age.
 * Useful for testing and simulation.
 */
export function buildFileInfoWithAge(
  path: string,
  ageInDays: number,
): { path: string; extension: string; name: string; ageInDays: number } {
  return {
    path,
    extension: getExtension(path),
    name: getFileName(path),
    ageInDays,
  };
}

/**
 * Expand `~` (tilde) in a path to the user's home directory.
 * For example, "~/Documents/Images" becomes "/home/user/Documents/Images".
 */
export function expandHome(path: string): string {
  if (path.startsWith('~/')) {
    return join(os.homedir(), path.slice(2));
  }
  return path;
}
