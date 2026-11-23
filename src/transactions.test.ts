import { describe, it, expect, beforeEach } from 'vitest';
import {
  TransactionLogger,
  createTransactionLogger,
  type TransactionEntry,
  type TransactionBatch,
} from './transactions';
import type { MatchRule } from './organize';

describe('TransactionLogger', () => {
  let logger: TransactionLogger;

  beforeEach(() => {
    logger = new TransactionLogger();
  });

  describe('constructor', () => {
    it('starts with no batches', () => {
      expect(logger.getBatchCount()).toBe(0);
    });

    it('starts with no entries', () => {
      expect(logger.getLastEntry()).toBeNull();
    });
  });

  describe('startBatch', () => {
    it('creates a new batch and returns its ID', () => {
      const batchId = logger.startBatch();
      expect(typeof batchId).toBe('string');
      expect(batchId).toMatch(/^txn-/);
    });

    it('increments batch count', () => {
      const batchId = logger.startBatch();
      expect(logger.getBatchCount()).toBe(1);
      expect(logger.hasBatch(batchId)).toBe(true);
    });

    it('can create multiple batches', () => {
      const id1 = logger.startBatch();
      const id2 = logger.startBatch();
      expect(logger.getBatchCount()).toBe(2);
      expect(logger.hasBatch(id1)).toBe(true);
      expect(logger.hasBatch(id2)).toBe(true);
    });
  });

  describe('recordMove', () => {
    it('records a move in the most recent batch', () => {
      const batchId = logger.startBatch();
      const entryId = logger.recordMove('/src/file.txt', '/dst/file.txt');

      expect(typeof entryId).toBe('string');
      expect(entryId).toMatch(/^entry-/);
      expect(logger.getEntryCount(batchId)).toBe(1);
    });

    it('records source and target paths', () => {
      const batchId = logger.startBatch();
      logger.recordMove('/src/file.txt', '/dst/file.txt');

      const entry = logger.getBatchEntries(batchId)[0];
      expect(entry.sourcePath).toBe('/src/file.txt');
      expect(entry.targetPath).toBe('/dst/file.txt');
    });

    it('records a timestamp', () => {
      const batchId = logger.startBatch();
      logger.recordMove('/src/file.txt', '/dst/file.txt');

      const entry = logger.getBatchEntries(batchId)[0];
      expect(entry.timestamp).toBeDefined();
      expect(() => new Date(entry.timestamp)).not.toThrow();
    });

    it('records an optional rule', () => {
      const batchId = logger.startBatch();
      const rule: MatchRule = {
        id: 'rule-1',
        name: 'Images',
        match: { type: 'extension', value: 'jpg' },
        targetDir: '/Pictures',
      };
      logger.recordMove('/src/photo.jpg', '/dst/photo.jpg', rule);

      const entry = logger.getBatchEntries(batchId)[0];
      expect(entry.rule).toBeDefined();
      expect(entry.rule!.id).toBe('rule-1');
      expect(entry.rule!.name).toBe('Images');
    });

    it('auto-creates a batch if none exists', () => {
      const entryId = logger.recordMove('/src/file.txt', '/dst/file.txt');
      expect(typeof entryId).toBe('string');
      expect(logger.getBatchCount()).toBe(1);
    });

    it('records in the most recent uncommitted batch', () => {
      const batchId1 = logger.startBatch();
      const batchId2 = logger.startBatch();

      logger.recordMove('/src/file.txt', '/dst/file.txt');

      expect(logger.getEntryCount(batchId1)).toBe(0);
      expect(logger.getEntryCount(batchId2)).toBe(1);
    });

    it('records in a rolled-back batch if no uncommitted batch exists', () => {
      const batchId = logger.startBatch();
      logger.recordMove('/src/file.txt', '/dst/file.txt');
      logger.rollback();

      // After rollback, no uncommitted batch exists, so a new one should be created
      const entryId = logger.recordMove('/src/file2.txt', '/dst/file2.txt');
      expect(typeof entryId).toBe('string');
      expect(logger.getBatchCount()).toBe(2);
      expect(logger.getEntryCount(batchId)).toBe(1);
      expect(logger.getEntryCount(logger.getLastBatch()!.batchId)).toBe(1);
    });
  });

  describe('recordMoves', () => {
    it('records multiple moves at once', () => {
      const batchId = logger.startBatch();
      const moves = [
        { sourcePath: '/src/a.txt', targetPath: '/dst/a.txt' },
        { sourcePath: '/src/b.jpg', targetPath: '/dst/b.jpg' },
        { sourcePath: '/src/c.pdf', targetPath: '/dst/c.pdf' },
      ];
      const entryIds = logger.recordMoves(moves);

      expect(entryIds).toHaveLength(3);
      expect(logger.getEntryCount(batchId)).toBe(3);
    });

    it('records moves with rules', () => {
      const batchId = logger.startBatch();
      const rule: MatchRule = {
        id: 'rule-1',
        name: 'Images',
        match: { type: 'extension', value: 'jpg' },
        targetDir: '/Pictures',
      };
      const moves = [
        { sourcePath: '/src/photo.jpg', targetPath: '/dst/photo.jpg', rule },
        { sourcePath: '/src/doc.txt', targetPath: '/dst/doc.txt' },
      ];
      const entryIds = logger.recordMoves(moves);

      expect(entryIds).toHaveLength(2);
      expect(logger.getEntryCount(batchId)).toBe(2);

      const entries = logger.getBatchEntries(batchId);
      expect(entries[0].rule).toBeDefined();
      expect(entries[1].rule).toBeUndefined();
    });
  });

  describe('commit', () => {
    it('commits the most recent uncommitted batch', () => {
      const batchId = logger.startBatch();
      logger.recordMove('/src/file.txt', '/dst/file.txt');

      const result = logger.commit();

      expect(result).not.toBeNull();
      expect(result!.batchId).toBe(batchId);
      expect(result!.committed).toBe(true);
      expect(result!.rolledBack).toBe(false);
    });

    it('returns null when no uncommitted batch exists', () => {
      expect(logger.commit()).toBeNull();
    });

    it('marks the batch as committed', () => {
      const batchId = logger.startBatch();
      logger.recordMove('/src/file.txt', '/dst/file.txt');
      logger.commit();

      const state = logger.getState();
      const batch = state.batches.find((b) => b.batchId === batchId);
      expect(batch!.committed).toBe(true);
    });

    it('does not affect other batches', () => {
      const batchId1 = logger.startBatch();
      const batchId2 = logger.startBatch();
      logger.recordMove('/src/a.txt', '/dst/a.txt');

      logger.commit();

      const state = logger.getState();
      const batch1 = state.batches.find((b) => b.batchId === batchId1);
      const batch2 = state.batches.find((b) => b.batchId === batchId2);
      expect(batch1!.committed).toBe(false);
      expect(batch2!.committed).toBe(true);
    });
  });

  describe('commitAll', () => {
    it('commits all uncommitted batches', () => {
      const batchId1 = logger.startBatch();
      const batchId2 = logger.startBatch();
      const batchId3 = logger.startBatch();

      const count = logger.commitAll();

      expect(count).toBe(3);
      const state = logger.getState();
      for (const batch of state.batches) {
        expect(batch.committed).toBe(true);
      }
    });

    it('skips already committed batches', () => {
      const batchId1 = logger.startBatch();
      const batchId2 = logger.startBatch();

      logger.commit();
      const count = logger.commitAll();

      expect(count).toBe(1);
    });

    it('skips rolled-back batches', () => {
      const batchId1 = logger.startBatch();
      logger.recordMove('/src/a.txt', '/dst/a.txt');
      logger.commit();
      logger.rollback();

      const count = logger.commitAll();

      expect(count).toBe(0);
    });
  });

  describe('rollback', () => {
    it('rolls back the most recent committed batch', () => {
      const batchId = logger.startBatch();
      logger.recordMove('/src/file.txt', '/dst/file.txt');
      logger.commit();

      const result = logger.rollback();

      expect(result).not.toBeNull();
      expect(result!.batchId).toBe(batchId);
      expect(result!.rolledBack).toBe(true);
    });

    it('rolls back the most recent uncommitted batch if no committed batch exists', () => {
      const batchId = logger.startBatch();
      logger.recordMove('/src/file.txt', '/dst/file.txt');

      const result = logger.rollback();

      expect(result).not.toBeNull();
      expect(result!.batchId).toBe(batchId);
      expect(result!.rolledBack).toBe(true);
    });

    it('prefers committed batches over uncommitted', () => {
      const batchId1 = logger.startBatch();
      const batchId2 = logger.startBatch();

      logger.recordMove('/src/a.txt', '/dst/a.txt');
      logger.commit();

      const result = logger.rollback();
      expect(result!.batchId).toBe(batchId2); // uncommitted batch is more recent
    });

    it('returns null when no batch exists', () => {
      expect(logger.rollback()).toBeNull();
    });

    it('returns null when all batches are already rolled back', () => {
      const batchId = logger.startBatch();
      logger.commit();
      logger.rollback();

      expect(logger.rollback()).toBeNull();
    });
  });

  describe('rollbackAll', () => {
    it('rolls back all batches', () => {
      const batchId1 = logger.startBatch();
      const batchId2 = logger.startBatch();
      const batchId3 = logger.startBatch();

      logger.recordMove('/src/a.txt', '/dst/a.txt');
      logger.commit();

      const count = logger.rollbackAll();

      expect(count).toBe(3);
      const state = logger.getState();
      for (const batch of state.batches) {
        expect(batch.rolledBack).toBe(true);
      }
    });
  });

  describe('getAllEntries', () => {
    it('returns entries from all batches in order', () => {
      const batchId1 = logger.startBatch();
      logger.recordMove('/src/a.txt', '/dst/a.txt');

      const batchId2 = logger.startBatch();
      logger.recordMove('/src/b.txt', '/dst/b.txt');

      const entries = logger.getAllEntries();

      expect(entries).toHaveLength(2);
      expect(entries[0].sourcePath).toBe('/src/a.txt');
      expect(entries[1].sourcePath).toBe('/src/b.txt');
    });

    it('returns empty array when no entries exist', () => {
      expect(logger.getAllEntries()).toHaveLength(0);
    });
  });

  describe('getCommittedEntries', () => {
    it('returns entries from committed, non-rolled-back batches', () => {
      const batchId1 = logger.startBatch();
      logger.recordMove('/src/a.txt', '/dst/a.txt');
      logger.commit();

      const batchId2 = logger.startBatch();
      logger.recordMove('/src/b.txt', '/dst/b.txt');

      const entries = logger.getCommittedEntries();

      expect(entries).toHaveLength(1);
      expect(entries[0].sourcePath).toBe('/src/a.txt');
    });

    it('excludes rolled-back batches', () => {
      const batchId = logger.startBatch();
      logger.recordMove('/src/a.txt', '/dst/a.txt');
      logger.commit();
      logger.rollback();

      const entries = logger.getCommittedEntries();

      expect(entries).toHaveLength(0);
    });
  });

  describe('getRolledBackEntries', () => {
    it('returns entries from rolled-back batches', () => {
      const batchId = logger.startBatch();
      logger.recordMove('/src/a.txt', '/dst/a.txt');
      logger.commit();
      logger.rollback();

      const entries = logger.getRolledBackEntries();

      expect(entries).toHaveLength(1);
      expect(entries[0].sourcePath).toBe('/src/a.txt');
    });

    it('excludes non-rolled-back batches', () => {
      const batchId = logger.startBatch();
      logger.recordMove('/src/a.txt', '/dst/a.txt');
      logger.commit();

      const entries = logger.getRolledBackEntries();

      expect(entries).toHaveLength(0);
    });
  });

  describe('getBatchEntries', () => {
    it('returns entries for a specific batch', () => {
      const batchId1 = logger.startBatch();
      logger.recordMove('/src/a.txt', '/dst/a.txt');

      const batchId2 = logger.startBatch();
      logger.recordMove('/src/b.txt', '/dst/b.txt');

      const entries1 = logger.getBatchEntries(batchId1);
      const entries2 = logger.getBatchEntries(batchId2);

      expect(entries1).toHaveLength(1);
      expect(entries1[0].sourcePath).toBe('/src/a.txt');
      expect(entries2).toHaveLength(1);
      expect(entries2[0].sourcePath).toBe('/src/b.txt');
    });

    it('returns empty array for non-existent batch', () => {
      expect(logger.getBatchEntries('non-existent')).toHaveLength(0);
    });
  });

  describe('getState', () => {
    it('returns correct total entries count', () => {
      const batchId1 = logger.startBatch();
      logger.recordMove('/src/a.txt', '/dst/a.txt');
      logger.recordMove('/src/b.txt', '/dst/b.txt');

      const batchId2 = logger.startBatch();
      logger.recordMove('/src/c.txt', '/dst/c.txt');

      const state = logger.getState();

      expect(state.totalEntries).toBe(3);
      expect(state.batches).toHaveLength(2);
    });

    it('counts committed entries correctly', () => {
      const batchId1 = logger.startBatch();
      logger.recordMove('/src/a.txt', '/dst/a.txt');
      logger.commit();

      const batchId2 = logger.startBatch();
      logger.recordMove('/src/b.txt', '/dst/b.txt');

      const state = logger.getState();

      expect(state.committedEntries).toBe(1);
      expect(state.rolledBackEntries).toBe(0);
    });

    it('counts rolled-back entries correctly', () => {
      const batchId = logger.startBatch();
      logger.recordMove('/src/a.txt', '/dst/a.txt');
      logger.commit();
      logger.rollback();

      const state = logger.getState();

      expect(state.committedEntries).toBe(0);
      expect(state.rolledBackEntries).toBe(1);
    });

    it('returns a deep copy of batches', () => {
      const batchId = logger.startBatch();
      logger.recordMove('/src/a.txt', '/dst/a.txt');

      const state = logger.getState();
      state.batches[0].entries.push({
        id: 'fake',
        sourcePath: '/fake',
        targetPath: '/fake',
        timestamp: new Date().toISOString(),
      });

      // Original logger should not be affected
      expect(logger.getBatchEntries(batchId)).toHaveLength(1);
    });
  });

  describe('clear', () => {
    it('removes all batches and entries', () => {
      const batchId = logger.startBatch();
      logger.recordMove('/src/a.txt', '/dst/a.txt');
      logger.commit();

      logger.clear();

      expect(logger.getBatchCount()).toBe(0);
      expect(logger.getAllEntries()).toHaveLength(0);
      expect(logger.getLastEntry()).toBeNull();
    });
  });

  describe('hasBatch', () => {
    it('returns true for existing batch', () => {
      const batchId = logger.startBatch();
      expect(logger.hasBatch(batchId)).toBe(true);
    });

    it('returns false for non-existent batch', () => {
      expect(logger.hasBatch('non-existent')).toBe(false);
    });
  });

  describe('getEntryCount', () => {
    it('returns correct count for a batch', () => {
      const batchId = logger.startBatch();
      logger.recordMove('/src/a.txt', '/dst/a.txt');
      logger.recordMove('/src/b.txt', '/dst/b.txt');

      expect(logger.getEntryCount(batchId)).toBe(2);
    });

    it('returns 0 for non-existent batch', () => {
      expect(logger.getEntryCount('non-existent')).toBe(0);
    });
  });

  describe('getLastBatch', () => {
    it('returns the most recent batch', () => {
      const batchId1 = logger.startBatch();
      const batchId2 = logger.startBatch();

      const last = logger.getLastBatch();

      expect(last).not.toBeNull();
      expect(last!.batchId).toBe(batchId2);
    });

    it('returns null when no batches exist', () => {
      expect(logger.getLastBatch()).toBeNull();
    });
  });

  describe('getLastEntry', () => {
    it('returns the most recent entry', () => {
      const batchId = logger.startBatch();
      logger.recordMove('/src/a.txt', '/dst/a.txt');
      logger.recordMove('/src/b.txt', '/dst/b.txt');

      const last = logger.getLastEntry();

      expect(last).not.toBeNull();
      expect(last!.sourcePath).toBe('/src/b.txt');
    });

    it('returns null when no entries exist', () => {
      expect(logger.getLastEntry()).toBeNull();
    });

    it('returns the last entry from the most recent batch', () => {
      const batchId1 = logger.startBatch();
      logger.recordMove('/src/a.txt', '/dst/a.txt');

      const batchId2 = logger.startBatch();
      logger.recordMove('/src/b.txt', '/dst/b.txt');

      const last = logger.getLastEntry();

      expect(last!.sourcePath).toBe('/src/b.txt');
    });
  });

  describe('createTransactionLogger', () => {
    it('creates a new logger instance', () => {
      const logger = createTransactionLogger();
      expect(logger).toBeInstanceOf(TransactionLogger);
      expect(logger.getBatchCount()).toBe(0);
    });

    it('creates independent instances', () => {
      const logger1 = createTransactionLogger();
      const logger2 = createTransactionLogger();

      logger1.startBatch();
      logger1.recordMove('/src/a.txt', '/dst/a.txt');

      expect(logger2.getBatchCount()).toBe(0);
      expect(logger2.getLastEntry()).toBeNull();
    });
  });

  describe('full workflow', () => {
    it('simulates a complete organize cycle', () => {
      const rule: MatchRule = {
        id: 'rule-1',
        name: 'Images',
        match: { type: 'extension', value: 'jpg' },
        targetDir: '/Pictures',
      };

      // Start a batch
      const batchId = logger.startBatch();

      // Record moves
      logger.recordMove('/Downloads/photo1.jpg', '/Pictures/photo1.jpg', rule);
      logger.recordMove('/Downloads/photo2.jpg', '/Pictures/photo2.jpg', rule);
      logger.recordMove('/Downloads/doc.txt', '/Documents/doc.txt');

      // Commit
      const committed = logger.commit();
      expect(committed!.batchId).toBe(batchId);

      // Verify state
      const state = logger.getState();
      expect(state.totalEntries).toBe(3);
      expect(state.committedEntries).toBe(3);
      expect(state.rolledBackEntries).toBe(0);

      // Verify committed entries
      const committedEntries = logger.getCommittedEntries();
      expect(committedEntries).toHaveLength(3);
    });

    it('simulates a rollback scenario', () => {
      const batchId = logger.startBatch();
      logger.recordMove('/Downloads/photo.jpg', '/Pictures/photo.jpg');
      logger.commit();

      // Later, user decides to undo
      const rolledBack = logger.rollback();
      expect(rolledBack!.batchId).toBe(batchId);

      const state = logger.getState();
      expect(state.totalEntries).toBe(1);
      expect(state.committedEntries).toBe(0);
      expect(state.rolledBackEntries).toBe(1);
    });

    it('handles multiple independent batches', () => {
      const batchId1 = logger.startBatch();
      logger.recordMove('/Downloads/a.jpg', '/Pictures/a.jpg');
      logger.commit();

      const batchId2 = logger.startBatch();
      logger.recordMove('/Downloads/b.txt', '/Documents/b.txt');
      logger.commit();

      // Roll back only the second batch
      logger.rollback();

      const state = logger.getState();
      expect(state.committedEntries).toBe(1);
      expect(state.rolledBackEntries).toBe(1);
      expect(state.totalEntries).toBe(2);
    });
  });

  describe('entry structure', () => {
    it('records all required fields', () => {
      const batchId = logger.startBatch();
      const rule: MatchRule = {
        id: 'rule-1',
        name: 'Test',
        match: { type: 'extension', value: 'txt' },
        targetDir: '/Test',
      };
      logger.recordMove('/src/file.txt', '/dst/file.txt', rule);

      const entry = logger.getBatchEntries(batchId)[0];

      expect(entry).toHaveProperty('id');
      expect(entry).toHaveProperty('sourcePath');
      expect(entry).toHaveProperty('targetPath');
      expect(entry).toHaveProperty('rule');
      expect(entry).toHaveProperty('timestamp');
      expect(typeof entry.id).toBe('string');
      expect(typeof entry.sourcePath).toBe('string');
      expect(typeof entry.targetPath).toBe('string');
      expect(typeof entry.timestamp).toBe('string');
    });
  });
});
