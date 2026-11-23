import { describe, it, expect, vi } from 'vitest';
import { createTransactionLogger } from './transactions';
import { createUndoManager, UndoResult, UndoEntryResult } from './undo';
import { MatchRule } from './organize';

describe('UndoManager', () => {
  describe('constructor', () => {
    it('creates an undo manager with a logger and move function', () => {
      const logger = createTransactionLogger();
      const moveFile = vi.fn();
      const manager = createUndoManager(logger, moveFile);
      expect(manager).toBeDefined();
      expect(manager.canUndo()).toBe(false);
      expect(manager.getUndoableCount()).toBe(0);
    });
  });

  describe('undoAll', () => {
    it('undoes all committed transactions in reverse order', () => {
      const logger = createTransactionLogger();
      const moves: { from: string; to: string }[] = [];
      const moveFile = vi.fn((from: string, to: string) => {
        moves.push({ from, to });
      });
      const manager = createUndoManager(logger, moveFile);

      // Create a batch and record moves
      const batchId = logger.startBatch();
      logger.recordMove('/downloads/photo.jpg', '/organized/photos/photo.jpg');
      logger.recordMove('/downloads/video.mp4', '/organized/videos/video.mp4');
      logger.recordMove('/downloads/doc.pdf', '/organized/docs/doc.pdf');
      logger.commit();

      const result = manager.undoAll();

      expect(result.total).toBe(3);
      expect(result.success).toBe(3);
      expect(result.failed).toBe(0);
      expect(result.errors).toEqual([]);

      // Verify reverse order: last moved file is restored first
      expect(moves).toEqual([
        { from: '/organized/docs/doc.pdf', to: '/downloads/doc.pdf' },
        { from: '/organized/videos/video.mp4', to: '/downloads/video.mp4' },
        { from: '/organized/photos/photo.jpg', to: '/downloads/photo.jpg' },
      ]);
    });

    it('returns empty result when no committed transactions exist', () => {
      const logger = createTransactionLogger();
      const moveFile = vi.fn();
      const manager = createUndoManager(logger, moveFile);

      const result = manager.undoAll();

      expect(result.total).toBe(0);
      expect(result.success).toBe(0);
      expect(result.failed).toBe(0);
      expect(result.results).toEqual([]);
    });

    it('marks entries as rolled back after undo', () => {
      const logger = createTransactionLogger();
      const moveFile = vi.fn();
      const manager = createUndoManager(logger, moveFile);

      logger.startBatch();
      logger.recordMove('/downloads/a.txt', '/organized/a.txt');
      logger.commit();

      expect(manager.canUndo()).toBe(true);
      expect(manager.getUndoableCount()).toBe(1);

      manager.undoAll();

      // After undo, the batch should be rolled back
      expect(manager.canUndo()).toBe(false);
      expect(manager.getUndoableCount()).toBe(0);
    });

    it('skips already rolled-back batches', () => {
      const logger = createTransactionLogger();
      const moveFile = vi.fn();
      const manager = createUndoManager(logger, moveFile);

      // First batch - will be rolled back
      logger.startBatch();
      logger.recordMove('/downloads/a.txt', '/organized/a.txt');
      logger.commit();
      logger.rollback();

      // Second batch - still committed
      logger.startBatch();
      logger.recordMove('/downloads/b.txt', '/organized/b.txt');
      logger.commit();

      const result = manager.undoAll();

      expect(result.total).toBe(1);
      expect(result.success).toBe(1);
      // Only the second batch should be undone
      expect(moveFile).toHaveBeenCalledWith('/organized/b.txt', '/downloads/b.txt');
    });

    it('handles undo with rule information', () => {
      const logger = createTransactionLogger();
      const moveFile = vi.fn();
      const manager = createUndoManager(logger, moveFile);

      const rule: MatchRule = {
        id: 'rule-1',
        name: 'Photos',
        match: { type: 'extension', value: 'jpg' },
        targetDir: '/organized/photos',
      };

      logger.startBatch();
      logger.recordMove('/downloads/photo.jpg', '/organized/photos/photo.jpg', rule);
      logger.commit();

      const result = manager.undoAll();

      expect(result.total).toBe(1);
      expect(result.success).toBe(1);
      expect(result.results[0].entry.rule).toEqual(rule);
    });
  });

  describe('undoBatch', () => {
    it('undoes only the specified batch', () => {
      const logger = createTransactionLogger();
      const moves: { from: string; to: string }[] = [];
      const moveFile = vi.fn((from: string, to: string) => {
        moves.push({ from, to });
      });
      const manager = createUndoManager(logger, moveFile);

      const batch1 = logger.startBatch();
      logger.recordMove('/downloads/a.txt', '/organized/a.txt');
      logger.commit();

      const batch2 = logger.startBatch();
      logger.recordMove('/downloads/b.txt', '/organized/b.txt');
      logger.commit();

      const result = manager.undoBatch(batch2);

      expect(result.total).toBe(1);
      expect(result.success).toBe(1);
      expect(moves).toEqual([
        { from: '/organized/b.txt', to: '/downloads/b.txt' },
      ]);
      // batch1 should still be undoable
      expect(manager.canUndo()).toBe(true);
      expect(manager.getUndoableCount()).toBe(1);
    });

    it('returns empty result for non-existent batch', () => {
      const logger = createTransactionLogger();
      const moveFile = vi.fn();
      const manager = createUndoManager(logger, moveFile);

      const result = manager.undoBatch('non-existent-batch');

      expect(result.total).toBe(0);
      expect(result.success).toBe(0);
      expect(result.failed).toBe(0);
    });

    it('does not undo rolled-back batches', () => {
      const logger = createTransactionLogger();
      const moveFile = vi.fn();
      const manager = createUndoManager(logger, moveFile);

      const batchId = logger.startBatch();
      logger.recordMove('/downloads/a.txt', '/organized/a.txt');
      logger.commit();
      logger.rollback();

      const result = manager.undoBatch(batchId);

      expect(result.total).toBe(0);
      expect(result.success).toBe(0);
      expect(moveFile).not.toHaveBeenCalled();
    });

    it('undoes multiple entries in a batch in reverse order', () => {
      const logger = createTransactionLogger();
      const moves: { from: string; to: string }[] = [];
      const moveFile = vi.fn((from: string, to: string) => {
        moves.push({ from, to });
      });
      const manager = createUndoManager(logger, moveFile);

      const batchId = logger.startBatch();
      logger.recordMove('/downloads/a.txt', '/organized/a.txt');
      logger.recordMove('/downloads/b.txt', '/organized/b.txt');
      logger.recordMove('/downloads/c.txt', '/organized/c.txt');
      logger.commit();

      const result = manager.undoBatch(batchId);

      expect(result.total).toBe(3);
      expect(result.success).toBe(3);
      expect(moves).toEqual([
        { from: '/organized/c.txt', to: '/downloads/c.txt' },
        { from: '/organized/b.txt', to: '/downloads/b.txt' },
        { from: '/organized/a.txt', to: '/downloads/a.txt' },
      ]);
    });
  });

  describe('undoEntries', () => {
    it('undoes a custom set of entries in reverse order', () => {
      const logger = createTransactionLogger();
      const moves: { from: string; to: string }[] = [];
      const moveFile = vi.fn((from: string, to: string) => {
        moves.push({ from, to });
      });
      const manager = createUndoManager(logger, moveFile);

      logger.startBatch();
      logger.recordMove('/downloads/a.txt', '/organized/a.txt');
      logger.recordMove('/downloads/b.txt', '/organized/b.txt');
      logger.recordMove('/downloads/c.txt', '/organized/c.txt');
      logger.commit();

      const entries = logger.getCommittedEntries();
      // Take only the first two entries
      const subset = entries.slice(0, 2);

      const result = manager.undoEntries(subset);

      expect(result.total).toBe(2);
      expect(result.success).toBe(2);
      // Should be in reverse order of the subset
      expect(moves).toEqual([
        { from: '/organized/b.txt', to: '/downloads/b.txt' },
        { from: '/organized/a.txt', to: '/downloads/a.txt' },
      ]);
    });

    it('handles empty entries array', () => {
      const logger = createTransactionLogger();
      const moveFile = vi.fn();
      const manager = createUndoManager(logger, moveFile);

      const result = manager.undoEntries([]);

      expect(result.total).toBe(0);
      expect(result.success).toBe(0);
      expect(result.results).toEqual([]);
    });
  });

  describe('error handling', () => {
    it('continues on error and reports failures', () => {
      const logger = createTransactionLogger();
      const moveFile = vi.fn((from: string, to: string) => {
        if (from === '/organized/b.txt') {
          throw new Error('File not found');
        }
      });
      const manager = createUndoManager(logger, moveFile);

      logger.startBatch();
      logger.recordMove('/downloads/a.txt', '/organized/a.txt');
      logger.recordMove('/downloads/b.txt', '/organized/b.txt');
      logger.recordMove('/downloads/c.txt', '/organized/c.txt');
      logger.commit();

      const result = manager.undoAll();

      expect(result.total).toBe(3);
      expect(result.success).toBe(2);
      expect(result.failed).toBe(1);
      expect(result.errors.length).toBe(1);
      expect(result.errors[0]).toContain('File not found');

      // Check individual results
      const bResult = result.results.find((r) => r.entry.sourcePath === '/downloads/b.txt');
      expect(bResult?.success).toBe(false);
      expect(bResult?.error).toBe('File not found');
    });

    it('handles non-Error exceptions', () => {
      const logger = createTransactionLogger();
      const moveFile = vi.fn((from: string) => {
        if (from === '/organized/b.txt') {
          throw 'String error';
        }
      });
      const manager = createUndoManager(logger, moveFile);

      logger.startBatch();
      logger.recordMove('/downloads/a.txt', '/organized/a.txt');
      logger.recordMove('/downloads/b.txt', '/organized/b.txt');
      logger.commit();

      const result = manager.undoAll();

      expect(result.total).toBe(2);
      expect(result.success).toBe(1);
      expect(result.failed).toBe(1);
      expect(result.errors[0]).toContain('String error');
    });

    it('reports correct per-entry results for mixed success/failure', () => {
      const logger = createTransactionLogger();
      const moveFile = vi.fn((from: string) => {
        if (from === '/organized/middle.txt') {
          throw new Error('Permission denied');
        }
      });
      const manager = createUndoManager(logger, moveFile);

      logger.startBatch();
      logger.recordMove('/downloads/a.txt', '/organized/a.txt');
      logger.recordMove('/downloads/middle.txt', '/organized/middle.txt');
      logger.recordMove('/downloads/z.txt', '/organized/z.txt');
      logger.commit();

      const result = manager.undoAll();

      expect(result.results.length).toBe(3);

      // Check that all entries have results
      const sources = result.results.map((r) => r.entry.sourcePath);
      expect(sources).toContain('/downloads/z.txt');
      expect(sources).toContain('/downloads/middle.txt');
      expect(sources).toContain('/downloads/a.txt');

      // middle should have failed
      const middleResult = result.results.find((r) => r.entry.sourcePath === '/downloads/middle.txt');
      expect(middleResult?.success).toBe(false);

      // others should have succeeded
      const aResult = result.results.find((r) => r.entry.sourcePath === '/downloads/a.txt');
      expect(aResult?.success).toBe(true);

      const zResult = result.results.find((r) => r.entry.sourcePath === '/downloads/z.txt');
      expect(zResult?.success).toBe(true);
    });
  });

  describe('getUndoableCount and canUndo', () => {
    it('returns 0 and false when no transactions exist', () => {
      const logger = createTransactionLogger();
      const moveFile = vi.fn();
      const manager = createUndoManager(logger, moveFile);

      expect(manager.getUndoableCount()).toBe(0);
      expect(manager.canUndo()).toBe(false);
    });

    it('returns correct count after committing', () => {
      const logger = createTransactionLogger();
      const moveFile = vi.fn();
      const manager = createUndoManager(logger, moveFile);

      logger.startBatch();
      logger.recordMove('/downloads/a.txt', '/organized/a.txt');
      logger.recordMove('/downloads/b.txt', '/organized/b.txt');
      logger.commit();

      expect(manager.getUndoableCount()).toBe(2);
      expect(manager.canUndo()).toBe(true);
    });

    it('returns 0 after rollback', () => {
      const logger = createTransactionLogger();
      const moveFile = vi.fn();
      const manager = createUndoManager(logger, moveFile);

      logger.startBatch();
      logger.recordMove('/downloads/a.txt', '/organized/a.txt');
      logger.commit();
      logger.rollback();

      expect(manager.getUndoableCount()).toBe(0);
      expect(manager.canUndo()).toBe(false);
    });

    it('returns correct count after partial undo', () => {
      const logger = createTransactionLogger();
      const moveFile = vi.fn();
      const manager = createUndoManager(logger, moveFile);

      logger.startBatch();
      logger.recordMove('/downloads/a.txt', '/organized/a.txt');
      logger.recordMove('/downloads/b.txt', '/organized/b.txt');
      logger.commit();

      // Undo only one entry
      const entries = logger.getCommittedEntries();
      manager.undoEntries([entries[0]]);

      // One entry should still be undoable
      expect(manager.getUndoableCount()).toBe(1);
      expect(manager.canUndo()).toBe(true);
    });
  });

  describe('integration: full organize → undo cycle', () => {
    it('simulates a complete organize and undo flow', () => {
      const logger = createTransactionLogger();
      const undoneFiles: { from: string; to: string }[] = [];

      const undoMoveFile = vi.fn((from: string, to: string) => {
        undoneFiles.push({ from, to });
      });

      // Simulate organize phase: record transactions (no actual file moving yet)
      logger.startBatch();
      logger.recordMove('/downloads/photo.jpg', '/organized/photos/photo.jpg');
      logger.recordMove('/downloads/video.mp4', '/organized/videos/video.mp4');
      logger.recordMove('/downloads/doc.pdf', '/organized/docs/doc.pdf');
      logger.commit();

      // Verify transactions were recorded
      const entries = logger.getCommittedEntries();
      expect(entries).toHaveLength(3);

      // Simulate undo phase
      const manager = createUndoManager(logger, undoMoveFile);
      const undoResult = manager.undoAll();

      // Verify undo results
      expect(undoResult.total).toBe(3);
      expect(undoResult.success).toBe(3);
      expect(undoResult.failed).toBe(0);

      // Verify files were moved back in reverse order
      expect(undoneFiles).toEqual([
        { from: '/organized/docs/doc.pdf', to: '/downloads/doc.pdf' },
        { from: '/organized/videos/video.mp4', to: '/downloads/video.mp4' },
        { from: '/organized/photos/photo.jpg', to: '/downloads/photo.jpg' },
      ]);
    });
  });

  describe('edge cases', () => {
    it('handles single entry undo', () => {
      const logger = createTransactionLogger();
      const moveFile = vi.fn();
      const manager = createUndoManager(logger, moveFile);

      logger.startBatch();
      logger.recordMove('/downloads/single.txt', '/organized/single.txt');
      logger.commit();

      const result = manager.undoAll();

      expect(result.total).toBe(1);
      expect(result.success).toBe(1);
      expect(moveFile).toHaveBeenCalledWith('/organized/single.txt', '/downloads/single.txt');
    });

    it('handles entries with no rule', () => {
      const logger = createTransactionLogger();
      const moveFile = vi.fn();
      const manager = createUndoManager(logger, moveFile);

      logger.startBatch();
      logger.recordMove('/downloads/file.txt', '/organized/file.txt'); // no rule
      logger.commit();

      const result = manager.undoAll();

      expect(result.total).toBe(1);
      expect(result.success).toBe(1);
      expect(result.results[0].entry.rule).toBeUndefined();
    });

    it('handles entries with special characters in paths', () => {
      const logger = createTransactionLogger();
      const moveFile = vi.fn();
      const manager = createUndoManager(logger, moveFile);

      logger.startBatch();
      logger.recordMove('/downloads/my file (1).txt', '/organized/my file (1).txt');
      logger.commit();

      const result = manager.undoAll();

      expect(result.total).toBe(1);
      expect(result.success).toBe(1);
      expect(moveFile).toHaveBeenCalledWith(
        '/organized/my file (1).txt',
        '/downloads/my file (1).txt',
      );
    });

    it('handles deeply nested paths', () => {
      const logger = createTransactionLogger();
      const moveFile = vi.fn();
      const manager = createUndoManager(logger, moveFile);

      logger.startBatch();
      logger.recordMove(
        '/downloads/deep/nested/file.txt',
        '/organized/deep/nested/file.txt',
      );
      logger.commit();

      const result = manager.undoAll();

      expect(result.total).toBe(1);
      expect(result.success).toBe(1);
      expect(moveFile).toHaveBeenCalledWith(
        '/organized/deep/nested/file.txt',
        '/downloads/deep/nested/file.txt',
      );
    });
  });
});
