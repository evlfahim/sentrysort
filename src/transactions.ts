import { MatchRule } from './organize';

/**
 * A single recorded move operation within a transaction.
 */
export interface TransactionEntry {
  /** Unique ID for this transaction entry */
  id: string;
  /** Source file path (absolute) */
  sourcePath: string;
  /** Target file path (absolute) */
  targetPath: string;
  /** The rule that caused this move (if any) */
  rule?: MatchRule;
  /** Timestamp when the transaction was recorded (ISO string) */
  timestamp: string;
  /** Whether this entry has been undone */
  undone: boolean;
}

/**
 * A batch of transactions that can be committed or rolled back together.
 */
export interface TransactionBatch {
  /** Unique batch ID */
  batchId: string;
  /** All entries in this batch */
  entries: TransactionEntry[];
  /** Whether this batch has been committed */
  committed: boolean;
  /** Whether this batch has been rolled back */
  rolledBack: boolean;
}

/**
 * Full state of the transaction log.
 */
export interface TransactionLogState {
  /** All batches ever created, in order */
  batches: TransactionBatch[];
  /** Total number of entries across all batches */
  totalEntries: number;
  /** Number of entries in committed batches */
  committedEntries: number;
  /** Number of entries in rolled-back batches */
  rolledBackEntries: number;
}

/**
 * Generate a unique batch ID.
 */
function generateBatchId(): string {
  return `txn-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * Generate a unique entry ID.
 */
function generateEntryId(): string {
  return `entry-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * Transaction logger that records file move operations and supports
 * commit and rollback of batches of moves.
 */
export class TransactionLogger {
  private batches: TransactionBatch[];

  constructor() {
    this.batches = [];
  }

  /**
   * Start a new transaction batch.
   * @returns The batch ID for the new batch.
   */
  startBatch(): string {
    const batchId = generateBatchId();
    this.batches.push({
      batchId,
      entries: [],
      committed: false,
      rolledBack: false,
    });
    return batchId;
  }

  /**
   * Record a move operation within the most recent (uncommitted) batch.
   * If no uncommitted batch exists, a new one is created automatically.
   *
   * @param sourcePath - The source file path.
   * @param targetPath - The target file path.
   * @param rule - Optional rule that caused this move.
   * @returns The entry ID for the recorded move.
   */
  recordMove(sourcePath: string, targetPath: string, rule?: MatchRule): string {
    // Find the most recent uncommitted batch
    let batch: TransactionBatch | undefined;
    for (let i = this.batches.length - 1; i >= 0; i--) {
      if (!this.batches[i].committed && !this.batches[i].rolledBack) {
        batch = this.batches[i];
        break;
      }
    }

    if (!batch) {
      // Auto-create a new batch if none exists
      batch = {
        batchId: generateBatchId(),
        entries: [],
        committed: false,
        rolledBack: false,
      };
      this.batches.push(batch);
    }

    const entry: TransactionEntry = {
      id: generateEntryId(),
      sourcePath,
      targetPath,
      rule,
      timestamp: new Date().toISOString(),
      undone: false,
    };

    batch.entries.push(entry);
    return entry.id;
  }

  /**
   * Record multiple move operations within the most recent batch.
   *
   * @param moves - Array of { sourcePath, targetPath, rule? } objects.
   * @returns Array of entry IDs for the recorded moves.
   */
  recordMoves(moves: { sourcePath: string; targetPath: string; rule?: MatchRule }[]): string[] {
    return moves.map((m) => this.recordMove(m.sourcePath, m.targetPath, m.rule));
  }

  /**
   * Commit the most recent uncommitted batch.
   * Returns true if a batch was committed, false if no uncommitted batch exists.
   *
   * @returns The committed batch or null.
   */
  commit(): TransactionBatch | null {
    let batch: TransactionBatch | undefined;
    for (let i = this.batches.length - 1; i >= 0; i--) {
      if (!this.batches[i].committed && !this.batches[i].rolledBack) {
        batch = this.batches[i];
        break;
      }
    }
    if (!batch) return null;

    batch.committed = true;
    return batch;
  }

  /**
   * Commit all uncommitted batches.
   *
   * @returns Number of batches committed.
   */
  commitAll(): number {
    let count = 0;
    for (const batch of this.batches) {
      if (!batch.committed && !batch.rolledBack) {
        batch.committed = true;
        count++;
      }
    }
    return count;
  }

  /**
   * Roll back the most recent uncommitted or committed batch.
   * A rolled-back batch is marked as such but its entries remain in the log
   * for audit purposes.
   *
   * @returns The rolled-back batch or null.
   */
  rollback(): TransactionBatch | null {
    // Prefer rolling back the most recent committed batch first,
    // then the most recent uncommitted batch.
    let batch: TransactionBatch | undefined;
    for (let i = this.batches.length - 1; i >= 0; i--) {
      if (this.batches[i].committed && !this.batches[i].rolledBack) {
        batch = this.batches[i];
        break;
      }
    }
    if (batch) {
      batch.rolledBack = true;
      return batch;
    }

    for (let i = this.batches.length - 1; i >= 0; i--) {
      if (!this.batches[i].committed && !this.batches[i].rolledBack) {
        batch = this.batches[i];
        break;
      }
    }
    if (batch) {
      batch.rolledBack = true;
      return batch;
    }

    return null;
  }

  /**
   * Roll back all batches (committed or not).
   *
   * @returns Number of batches rolled back.
   */
  rollbackAll(): number {
    let count = 0;
    for (const batch of this.batches) {
      if (!batch.rolledBack) {
        batch.rolledBack = true;
        count++;
      }
    }
    return count;
  }

  /**
   * Get all entries from all batches, in order.
   *
   * @returns All transaction entries.
   */
  getAllEntries(): TransactionEntry[] {
    const entries: TransactionEntry[] = [];
    for (const batch of this.batches) {
      entries.push(...batch.entries);
    }
    return entries;
  }

  /**
   * Get all entries from committed batches only (excluding undone entries).
   *
   * @returns Committed transaction entries that haven't been undone.
   */
  getCommittedEntries(): TransactionEntry[] {
    const entries: TransactionEntry[] = [];
    for (const batch of this.batches) {
      if (batch.committed && !batch.rolledBack) {
        for (const entry of batch.entries) {
          if (!entry.undone) {
            entries.push(entry);
          }
        }
      }
    }
    return entries;
  }

  /**
   * Get all entries from rolled-back batches.
   *
   * @returns Rolled-back transaction entries.
   */
  getRolledBackEntries(): TransactionEntry[] {
    const entries: TransactionEntry[] = [];
    for (const batch of this.batches) {
      if (batch.rolledBack) {
        entries.push(...batch.entries);
      }
    }
    return entries;
  }

  /**
   * Get entries from a specific batch.
   *
   * @param batchId - The batch ID.
   * @returns Entries in the batch, or empty array if not found.
   */
  getBatchEntries(batchId: string): TransactionEntry[] {
    const batch = this.batches.find((b) => b.batchId === batchId);
    return batch ? [...batch.entries] : [];
  }

  /**
   * Get the full state of the transaction log.
   *
   * @returns A snapshot of the current log state.
   */
  getState(): TransactionLogState {
    let totalEntries = 0;
    let committedEntries = 0;
    let rolledBackEntries = 0;

    for (const batch of this.batches) {
      totalEntries += batch.entries.length;
      if (batch.committed && !batch.rolledBack) {
        committedEntries += batch.entries.length;
      }
      if (batch.rolledBack) {
        rolledBackEntries += batch.entries.length;
      }
    }

    return {
      batches: this.batches.map((b) => ({ ...b, entries: [...b.entries] })),
      totalEntries,
      committedEntries,
      rolledBackEntries,
    };
  }

  /**
   * Clear all batches and entries from the log.
   */
  clear(): void {
    this.batches = [];
  }

  /**
   * Get the number of batches.
   */
  getBatchCount(): number {
    return this.batches.length;
  }

  /**
   * Get the number of entries in a specific batch.
   *
   * @param batchId - The batch ID.
   * @returns Number of entries, or 0 if batch not found.
   */
  getEntryCount(batchId: string): number {
    const batch = this.batches.find((b) => b.batchId === batchId);
    return batch ? batch.entries.length : 0;
  }

  /**
   * Get the most recent batch.
   *
   * @returns The most recent batch or null.
   */
  getLastBatch(): TransactionBatch | null {
    return this.batches.length > 0 ? this.batches[this.batches.length - 1] : null;
  }

  /**
   * Check if a batch exists by ID.
   *
   * @param batchId - The batch ID to check.
   * @returns True if the batch exists.
   */
  hasBatch(batchId: string): boolean {
    return this.batches.some((b) => b.batchId === batchId);
  }

  /**
   * Mark a specific batch as rolled back.
   *
   * @param batchId - The batch ID to mark as rolled back.
   * @returns True if the batch was found and marked, false otherwise.
   */
  markBatchRolledBack(batchId: string): boolean {
    const batch = this.batches.find((b) => b.batchId === batchId);
    if (batch && !batch.rolledBack) {
      batch.rolledBack = true;
      return true;
    }
    return false;
  }

  /**
   * Mark a specific entry as undone.
   *
   * @param entryId - The entry ID to mark as undone.
   * @returns True if the entry was found and marked, false otherwise.
   */
  markEntryUndone(entryId: string): boolean {
    for (const batch of this.batches) {
      for (const entry of batch.entries) {
        if (entry.id === entryId) {
          entry.undone = true;
          return true;
        }
      }
    }
    return false;
  }

  /**
   * Get the most recent entry across all batches.
   *
   * @returns The most recent entry or null.
   */
  getLastEntry(): TransactionEntry | null {
    for (let i = this.batches.length - 1; i >= 0; i--) {
      const batch = this.batches[i];
      if (batch.entries.length > 0) {
        return batch.entries[batch.entries.length - 1];
      }
    }
    return null;
  }
}

/**
 * Create a new transaction logger instance.
 */
export function createTransactionLogger(): TransactionLogger {
  return new TransactionLogger();
}
