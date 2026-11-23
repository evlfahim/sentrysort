import { TransactionEntry, TransactionLogger } from './transactions';

/**
 * Result of a single undo operation.
 */
export interface UndoEntryResult {
  /** The transaction entry being undone */
  entry: TransactionEntry;
  /** Whether the undo succeeded */
  success: boolean;
  /** Error message if it failed, or empty string */
  error?: string;
}

/**
 * Summary of an undo operation.
 */
export interface UndoResult {
  /** Total entries attempted */
  total: number;
  /** Number of entries successfully undone */
  success: number;
  /** Number of entries that failed */
  failed: number;
  /** Individual results for each entry */
  results: UndoEntryResult[];
  /** Error messages for failed entries */
  errors: string[];
}

/**
 * A function type for moving a file from one path to another.
 * The actual implementation (fs.rename, etc.) is provided by the caller.
 */
export type MoveFileFn = (sourcePath: string, targetPath: string) => void;

/**
 * Undo manager that reverses logged transactions in exact reverse order.
 *
 * It works with a TransactionLogger to find committed (non-rolled-back) entries
 * and reverses them from last to first, calling a provided move function for each.
 * After successful undo, the corresponding batches are marked as rolled back.
 */
export class UndoManager {
  private logger: TransactionLogger;
  private moveFile: MoveFileFn;

  /**
   * @param logger - The transaction logger to read undo targets from.
   * @param moveFile - A function that moves a file from sourcePath to targetPath.
   */
  constructor(logger: TransactionLogger, moveFile: MoveFileFn) {
    this.logger = logger;
    this.moveFile = moveFile;
  }

  /**
   * Undo all committed (non-rolled-back) transactions in reverse order.
   *
   * @returns UndoResult with summary and per-entry details.
   */
  undoAll(): UndoResult {
    const entries = this.logger.getCommittedEntries();
    return this.undoEntries(entries);
  }

  /**
   * Undo transactions from a specific batch in reverse order.
   *
   * @param batchId - The batch ID to undo.
   * @returns UndoResult with summary and per-entry details.
   */
  undoBatch(batchId: string): UndoResult {
    const entries = this.logger.getBatchEntries(batchId);
    // Only undo entries that are in committed (not rolled-back) batches
    const committedEntries = entries.filter((entry) => {
      const batch = this.logger.getState().batches.find((b) => b.batchId === batchId);
      return batch && batch.committed && !batch.rolledBack;
    });
    return this.undoEntries(committedEntries);
  }

  /**
   * Undo a specific set of entries in reverse order.
   * After successful undo, the corresponding batches are marked as rolled back.
   *
   * @param entries - The entries to undo (will be reversed).
   * @returns UndoResult with summary and per-entry details.
   */
  undoEntries(entries: TransactionEntry[]): UndoResult {
    // Reverse the entries so the last moved file is restored first
    const reversed = [...entries].reverse();
    const results: UndoEntryResult[] = [];
    let successCount = 0;
    let failedCount = 0;
    const errors: string[] = [];

    for (const entry of reversed) {
      try {
        // Move from targetPath back to sourcePath
        this.moveFile(entry.targetPath, entry.sourcePath);
        results.push({ entry, success: true });
        successCount++;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        results.push({ entry, success: false, error: message });
        failedCount++;
        errors.push(`Failed to undo ${entry.sourcePath} → ${entry.targetPath}: ${message}`);
      }
    }

    // Mark the entries as undone in the logger
    this.markEntriesUndone(entries);

    return {
      total: reversed.length,
      success: successCount,
      failed: failedCount,
      results,
      errors,
    };
  }

  /**
   * Mark the given entries as undone in the logger.
   */
  private markEntriesUndone(entries: TransactionEntry[]): void {
    for (const entry of entries) {
      this.logger.markEntryUndone(entry.id);
    }
  }

  /**
   * Get the number of entries that can be undone (committed, not rolled back).
   */
  getUndoableCount(): number {
    return this.logger.getCommittedEntries().length;
  }

  /**
   * Check if there are any undoable transactions.
   */
  canUndo(): boolean {
    return this.getUndoableCount() > 0;
  }
}

/**
 * Create a new UndoManager instance.
 *
 * @param logger - The transaction logger.
 * @param moveFile - A function that moves a file from sourcePath to targetPath.
 * @returns A new UndoManager.
 */
export function createUndoManager(logger: TransactionLogger, moveFile: MoveFileFn): UndoManager {
  return new UndoManager(logger, moveFile);
}
