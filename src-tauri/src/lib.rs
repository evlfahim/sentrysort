//! SentrySort Tauri backend
//!
//! Provides Tauri commands for file organization:
//! - Listing files in a directory
//! - Getting file metadata (extension, name, age)
//! - Previewing organize operations (dry-run)
//! - Executing file moves with transaction logging
//! - Undo support
//! - Batch processing with progress events

use log::{info, warn};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::SystemTime;
use tauri::Emitter;
use tauri::Manager;
use uuid::Uuid;

// ─── Data Types ───────────────────────────────────────────────────────────────

/// Information about a file extracted from the filesystem.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileInfo {
    pub path: String,
    pub extension: String,
    pub name: String,
    pub age_in_days: i64,
}

/// A rule that matches files and determines where to move them.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MatchRule {
    pub id: String,
    pub name: String,
    pub match_type: MatchType,
    pub value: String,
    pub target_dir: String,
}

/// The type of match a rule performs.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MatchType {
    Extension,
    Name,
    Age,
}

/// Result of a file move operation.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MoveResult {
    pub file: FileInfo,
    pub target_path: String,
}

/// Result of a skipped file.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkipResult {
    pub file: FileInfo,
    pub reason: String,
}

/// Result of an error during processing.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ErrorResult {
    pub file: FileInfo,
    pub error: String,
}

/// Full result of an organize operation.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OrganizeResult {
    pub moved: Vec<MoveResult>,
    pub skipped: Vec<SkipResult>,
    pub errors: Vec<ErrorResult>,
}

/// A single preview entry showing source → destination mapping.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PreviewEntry {
    pub source_path: String,
    pub target_path: String,
    pub rule: MatchRule,
    pub conflict: bool,
}

/// Summary statistics for a preview run.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PreviewSummary {
    pub total_files: usize,
    pub matched_files: usize,
    pub unmatched_files: usize,
    pub conflicts: usize,
    pub target_directories: Vec<String>,
    pub previews: Vec<PreviewEntry>,
}

/// A single recorded move operation within a transaction.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TransactionEntry {
    pub id: String,
    pub source_path: String,
    pub target_path: String,
    pub rule: Option<MatchRule>,
    pub timestamp: String,
    pub undone: bool,
}

/// A batch of transactions.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TransactionBatch {
    pub batch_id: String,
    pub entries: Vec<TransactionEntry>,
    pub committed: bool,
    pub rolled_back: bool,
}

/// Full state of the transaction log.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TransactionLogState {
    pub batches: Vec<TransactionBatch>,
    pub total_entries: usize,
    pub committed_entries: usize,
    pub rolled_back_entries: usize,
}

/// Result of a single undo operation.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UndoEntryResult {
    pub entry: TransactionEntry,
    pub success: bool,
    pub error: Option<String>,
}

/// Summary of an undo operation.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UndoResult {
    pub total: usize,
    pub success: usize,
    pub failed: usize,
    pub results: Vec<UndoEntryResult>,
    pub errors: Vec<String>,
}

/// Shared state for the transaction log, wrapped in a Mutex for async safety.
pub type TransactionLog = Mutex<TransactionLogInner>;

/// Inner transaction log data.
pub struct TransactionLogInner {
    pub batches: Vec<TransactionBatch>,
}

impl Default for TransactionLogInner {
    fn default() -> Self {
        Self {
            batches: Vec::new(),
        }
    }
}

impl TransactionLogInner {
    fn start_batch(&mut self) -> String {
        let batch_id = Uuid::new_v4().to_string();
        self.batches.push(TransactionBatch {
            batch_id: batch_id.clone(),
            entries: Vec::new(),
            committed: false,
            rolled_back: false,
        });
        batch_id
    }

    fn record_move(
        &mut self,
        source_path: &str,
        target_path: &str,
        rule: Option<MatchRule>,
    ) -> String {
        // Find the most recent uncommitted batch
        let batch_idx = self
            .batches
            .iter()
            .rev()
            .position(|b| !b.committed && !b.rolled_back)
            .map(|i| self.batches.len() - 1 - i);

        let batch_idx = match batch_idx {
            Some(idx) => idx,
            None => {
                let batch_id = Uuid::new_v4().to_string();
                self.batches.push(TransactionBatch {
                    batch_id: batch_id.clone(),
                    entries: Vec::new(),
                    committed: false,
                    rolled_back: false,
                });
                self.batches.len() - 1
            }
        };

        let entry_id = Uuid::new_v4().to_string();
        let timestamp = chrono::Utc::now().to_rfc3339();

        let entry = TransactionEntry {
            id: entry_id.clone(),
            source_path: source_path.to_string(),
            target_path: target_path.to_string(),
            rule,
            timestamp,
            undone: false,
        };

        self.batches[batch_idx].entries.push(entry);
        entry_id
    }

    fn commit(&mut self) -> Option<TransactionBatch> {
        let batch = self
            .batches
            .iter_mut()
            .rev()
            .find(|b| !b.committed && !b.rolled_back);

        if let Some(batch) = batch {
            batch.committed = true;
            Some(batch.clone())
        } else {
            None
        }
    }

    fn get_committed_entries(&self) -> Vec<&TransactionEntry> {
        let mut entries = Vec::new();
        for batch in &self.batches {
            if batch.committed && !batch.rolled_back {
                for entry in &batch.entries {
                    if !entry.undone {
                        entries.push(entry);
                    }
                }
            }
        }
        entries
    }

    fn mark_entry_undone(&mut self, entry_id: &str) -> bool {
        for batch in &mut self.batches {
            for entry in &mut batch.entries {
                if entry.id == entry_id {
                    entry.undone = true;
                    return true;
                }
            }
        }
        false
    }

    fn get_state(&self) -> TransactionLogState {
        let mut total_entries = 0;
        let mut committed_entries = 0;
        let mut rolled_back_entries = 0;

        for batch in &self.batches {
            total_entries += batch.entries.len();
            if batch.committed && !batch.rolled_back {
                committed_entries += batch.entries.len();
            }
            if batch.rolled_back {
                rolled_back_entries += batch.entries.len();
            }
        }

        TransactionLogState {
            batches: self.batches.clone(),
            total_entries,
            committed_entries,
            rolled_back_entries,
        }
    }
}

// ─── Rule Config Persistence ─────────────────────────────────────────────────

/// A rule config file structure (JSON).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RuleConfig {
    pub version: u32,
    pub rules: Vec<MatchRule>,
}

/// Shared state for the rule config file path and last-modified timestamp.
pub type RuleConfigState = Mutex<RuleConfigStateInner>;

/// Inner rule config state.
pub struct RuleConfigStateInner {
    pub config_path: String,
    pub last_modified: Option<SystemTime>,
}

impl Default for RuleConfigStateInner {
    fn default() -> Self {
        Self {
            config_path: String::new(),
            last_modified: None,
        }
    }
}

/// Load rules from the JSON config file.
fn load_rules_from_file(config_path: &str) -> Result<Vec<MatchRule>, String> {
    let raw = fs::read_to_string(config_path).map_err(|e| format!("Failed to read config: {}", e))?;
    let config: RuleConfig = serde_json::from_str(&raw)
        .map_err(|e| format!("Failed to parse config JSON: {}", e))?;
    if config.version == 0 {
        return Err("Config file has invalid version (must be > 0)".to_string());
    }
    Ok(config.rules)
}

/// Save rules to the JSON config file.
fn save_rules_to_file(config_path: &str, rules: &[MatchRule]) -> Result<(), String> {
    let config = RuleConfig {
        version: 1,
        rules: rules.to_vec(),
    };
    let json = serde_json::to_string_pretty(&config)
        .map_err(|e| format!("Failed to serialize config: {}", e))?;
    // Create parent directories if needed
    if let Some(parent) = Path::new(config_path).parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed to create config directory: {}", e))?;
    }
    fs::write(config_path, json)
        .map_err(|e| format!("Failed to write config: {}", e))?;
    Ok(())
}

/// Check if the config file has been modified since last load.
fn config_file_modified(config_path: &str, last_modified: Option<SystemTime>) -> bool {
    if let Ok(metadata) = fs::metadata(config_path) {
        if let Ok(modified) = metadata.modified() {
            match last_modified {
                Some(prev) => modified > prev,
                None => true,
            }
        } else {
            false
        }
    } else {
        false
    }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/// Extract the file extension (without dot, lowercase) from a file path.
fn get_extension(path: &str) -> String {
    if let Some(ext) = Path::new(path).extension() {
        ext.to_string_lossy().to_lowercase()
    } else {
        String::new()
    }
}

/// Extract the file name (with extension) from a file path.
fn get_name(path: &str) -> String {
    Path::new(path)
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default()
}

/// Calculate the age of a file in days based on its modification time.
fn get_age_in_days(path: &str) -> i64 {
    let file_path = Path::new(path);
    if !file_path.exists() {
        return -1;
    }

    match file_path.metadata() {
        Ok(metadata) => {
            if let Ok(modified) = metadata.modified() {
                let now = SystemTime::now();
                let duration = now.duration_since(modified).unwrap_or_default();
                let days = duration.as_secs() / (24 * 60 * 60);
                days as i64
            } else {
                -1
            }
        }
        Err(_) => -1,
    }
}

/// Build a FileInfo from a file path.
fn build_file_info(path: &str) -> Option<FileInfo> {
    let file_path = Path::new(path);
    if !file_path.exists() {
        return None;
    }

    let absolute_path = file_path
        .canonicalize()
        .unwrap_or_else(|_| file_path.to_path_buf());

    Some(FileInfo {
        path: absolute_path.to_string_lossy().to_string(),
        extension: get_extension(path),
        name: get_name(path),
        age_in_days: get_age_in_days(path),
    })
}

/// List all files in a directory (non-recursive).
pub fn list_files_in_directory(dir: &str) -> Result<Vec<FileInfo>, String> {
    let dir_path = Path::new(dir);
    if !dir_path.exists() || !dir_path.is_dir() {
        return Err(format!("Directory does not exist: {}", dir));
    }

    let mut files = Vec::new();
    let entries = fs::read_dir(dir_path).map_err(|e| format!("Failed to read directory: {}", e))?;

    for entry in entries {
        match entry {
            Ok(entry) => {
                if let Ok(metadata) = entry.metadata() {
                    if metadata.is_file() {
                        if let Some(info) = build_file_info(&entry.path().to_string_lossy()) {
                            files.push(info);
                        }
                    }
                }
            }
            Err(e) => {
                warn!("Failed to read directory entry: {}", e);
            }
        }
    }

    Ok(files)
}

/// Parse an age threshold string like "30d", "2w", "3m", "1y" into days.
fn parse_age_threshold(value: &str) -> i64 {
    let value = value.trim();
    if let Some(last_char) = value.chars().last() {
        let num_part: String = value.chars().take_while(|c| c.is_ascii_digit()).collect();
        if let Ok(days) = num_part.parse::<i64>() {
            return match last_char {
                'd' => days,
                'w' => days * 7,
                'm' => days * 30,
                'y' => days * 365,
                _ => days,
            };
        }
    }
    value.parse::<i64>().unwrap_or(0)
}

/// Check if a file extension is in a list of extensions (comma-separated or single).
fn extension_matches(file_extension: &str, rule_value: &str) -> bool {
    rule_value
        .split(',')
        .map(|e| e.trim().to_lowercase())
        .any(|ext| ext == file_extension.to_lowercase())
}

/// Check if a file matches a single rule.
fn match_file(file: &FileInfo, rule: &MatchRule) -> bool {
    match rule.match_type {
        MatchType::Extension => extension_matches(&file.extension, &rule.value),
        MatchType::Name => {
            if let Ok(regex) = regex::Regex::new(&rule.value) {
                regex.is_match(&file.name)
            } else {
                false
            }
        }
        MatchType::Age => {
            let threshold = parse_age_threshold(&rule.value);
            file.age_in_days >= threshold
        }
    }
}

/// Find the first matching rule for a file.
fn find_matching_rule<'a>(file: &'a FileInfo, rules: &'a [MatchRule]) -> Option<&'a MatchRule> {
    rules.iter().find(|rule| match_file(file, rule))
}

/// Resolve a path to an absolute path.
fn resolve_path(path: &str) -> String {
    Path::new(path)
        .canonicalize()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|_| path.to_string())
}

/// Expand `~` (tilde) in a path to the user's home directory.
/// For example, "~/Documents/Images" becomes "/home/user/Documents/Images".
fn expand_home(path: &str) -> String {
    if let Some(stripped) = path.strip_prefix("~/") {
        if let Ok(home) = std::env::var("HOME") {
            return format!("{}/{}", home, stripped);
        }
    }
    path.to_string()
}

/// Get the directory part of a path.
#[allow(dead_code)]
fn get_directory(path: &str) -> String {
    Path::new(path)
        .parent()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default()
}

// ─── Progress Event Types ────────────────────────────────────────────────────

/// Progress event emitted during batch processing.
#[derive(Debug, Clone, Serialize)]
pub struct BatchProgress {
    pub batch_id: String,
    pub current: usize,
    pub total: usize,
    pub status: BatchProgressStatus,
}

/// Status of a batch processing step.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", content = "data")]
pub enum BatchProgressStatus {
    /// Processing a single file (moving or skipping).
    Processing { file_name: String, file_index: usize },
    /// A file was moved successfully.
    Moved { file_name: String, target: String },
    /// A file was skipped.
    Skipped { file_name: String, reason: String },
    /// An error occurred processing a file.
    Error { file_name: String, error: String },
    /// A batch of files was completed.
    BatchComplete { batch_index: usize, batch_size: usize, moved: usize, skipped: usize, errors: usize },
    /// All processing is complete.
    Complete { total_moved: usize, total_skipped: usize, total_errors: usize },
}

// ─── Tauri Commands ─────────────────────────────────────────────────────────

/// List files in a directory with metadata.
#[tauri::command]
fn list_files(dir: String) -> Result<Vec<FileInfo>, String> {
    list_files_in_directory(&dir)
}

/// Get metadata for a single file.
#[tauri::command]
fn get_file_metadata(path: String) -> Result<Option<FileInfo>, String> {
    Ok(build_file_info(&path))
}

/// Preview an organize operation without moving any files.
#[tauri::command]
fn preview_organize(
    files: Vec<FileInfo>,
    rules: Vec<MatchRule>,
    base_dir: Option<String>,
) -> Result<PreviewSummary, String> {
    let mut previews: Vec<PreviewEntry> = Vec::new();
    let mut matched_count = 0;
    let mut unmatched_count = 0;
    let mut target_dirs = std::collections::HashSet::new();

    // Phase 1: calculate all target paths
    for file in &files {
        let source_path = if let Some(ref base) = base_dir {
            format!("{}/{}", base, file.path)
        } else {
            file.path.clone()
        };
        let source_path = resolve_path(&source_path);

        if let Some(rule) = find_matching_rule(file, &rules) {
            matched_count += 1;
            let target_path = format!("{}/{}", expand_home(&rule.target_dir), file.name);
            target_dirs.insert(expand_home(&rule.target_dir));
            previews.push(PreviewEntry {
                source_path,
                target_path,
                rule: rule.clone(),
                conflict: false,
            });
        } else {
            unmatched_count += 1;
        }
    }

    // Phase 2: detect conflicts
    let mut target_path_count: HashMap<String, usize> = HashMap::new();
    for entry in &previews {
        *target_path_count
            .entry(entry.target_path.clone())
            .or_insert(0) += 1;
    }

    let mut conflict_count = 0;
    for entry in &mut previews {
        let count = target_path_count.get(&entry.target_path).copied().unwrap_or(0);
        if count > 1 {
            entry.conflict = true;
            conflict_count += 1;
        }
    }

    let mut target_directories: Vec<String> = target_dirs.into_iter().collect();
    target_directories.sort();

    Ok(PreviewSummary {
        total_files: files.len(),
        matched_files: matched_count,
        unmatched_files: unmatched_count,
        conflicts: conflict_count,
        target_directories,
        previews,
    })
}

/// Execute an organize operation, moving files according to rules.
/// Processes files in batches with progress events emitted via Tauri events.
#[tauri::command]
async fn organize_files(
    files: Vec<FileInfo>,
    rules: Vec<MatchRule>,
    base_dir: Option<String>,
    log: tauri::State<'_, TransactionLog>,
    app: tauri::AppHandle,
) -> Result<OrganizeResult, String> {
    let mut moved: Vec<MoveResult> = Vec::new();
    let mut skipped: Vec<SkipResult> = Vec::new();
    let mut errors: Vec<ErrorResult> = Vec::new();

    let total = files.len();
    if total == 0 {
        return Ok(OrganizeResult {
            moved: Vec::new(),
            skipped: Vec::new(),
            errors: Vec::new(),
        });
    }

    // Start a transaction batch
    let mut log_guard = log.lock().unwrap();
    let batch_id = log_guard.start_batch();
    info!("Starting organize batch: {} with {} files", batch_id, total);

    // Emit batch start progress
    emit_progress(&app, &batch_id, total, 0, BatchProgressStatus::Processing {
        file_name: format!("{} files to process", total),
        file_index: 0,
    })?;

    // Process files in batches of 50
    let batch_size = 50;

    for batch_start in (0..total).step_by(batch_size) {
        let batch_end = std::cmp::min(batch_start + batch_size, total);
        let batch_files: Vec<&FileInfo> = files[batch_start..batch_end].iter().collect();

        let mut batch_moved = 0usize;
        let mut batch_skipped = 0usize;
        let mut batch_errors = 0usize;

        for (batch_local_idx, file) in batch_files.iter().enumerate() {
            let file_index = batch_start + batch_local_idx;
            let source_path = if let Some(ref base) = base_dir {
                format!("{}/{}", base, file.path)
            } else {
                file.path.clone()
            };

            // Emit processing progress
            emit_progress(&app, &batch_id, total, file_index, BatchProgressStatus::Processing {
                file_name: file.name.clone(),
                file_index: file_index,
            })?;

            if let Some(rule) = find_matching_rule(file, &rules) {
                let target_path = format!("{}/{}", expand_home(&rule.target_dir), file.name);
                let target_dir = Path::new(&target_path).parent().unwrap_or(Path::new(""));
                if let Err(e) = fs::create_dir_all(target_dir) {
                    let err_msg = format!("Failed to create target directory: {}", e);
                    warn!("Error creating dir for {}: {}", source_path, err_msg);
                    errors.push(ErrorResult {
                        file: (*file).clone(),
                        error: err_msg.clone(),
                    });
                    batch_errors += 1;
                    emit_progress(&app, &batch_id, total, file_index, BatchProgressStatus::Error {
                        file_name: file.name.clone(),
                        error: err_msg,
                    })?;
                    continue;
                }

                // Move the file
                match fs::rename(&source_path, &target_path) {
                    Ok(_) => {
                        info!("Moved {} -> {}", source_path, target_path);
                        moved.push(MoveResult {
                            file: (*file).clone(),
                            target_path: target_path.clone(),
                        });
                        log_guard.record_move(&source_path, &target_path, Some(rule.clone()));
                        batch_moved += 1;
                        emit_progress(&app, &batch_id, total, file_index, BatchProgressStatus::Moved {
                            file_name: file.name.clone(),
                            target: target_path,
                        })?;
                    }
                    Err(e) => {
                        let err_msg = e.to_string();
                        warn!("Failed to move {} -> {}: {}", source_path, target_path, err_msg);
                        errors.push(ErrorResult {
                            file: (*file).clone(),
                            error: err_msg.clone(),
                        });
                        batch_errors += 1;
                        emit_progress(&app, &batch_id, total, file_index, BatchProgressStatus::Error {
                            file_name: file.name.clone(),
                            error: err_msg,
                        })?;
                    }
                }
            } else {
                skipped.push(SkipResult {
                    file: (*file).clone(),
                    reason: "No matching rule".to_string(),
                });
                batch_skipped += 1;
                emit_progress(&app, &batch_id, total, file_index, BatchProgressStatus::Skipped {
                    file_name: file.name.clone(),
                    reason: "No matching rule".to_string(),
                })?;
            }

            // Advance to next file
        }

        // Emit batch complete
        emit_progress(&app, &batch_id, total, batch_end, BatchProgressStatus::BatchComplete {
            batch_index: batch_start / batch_size,
            batch_size: batch_end - batch_start,
            moved: batch_moved,
            skipped: batch_skipped,
            errors: batch_errors,
        })?;
    }

    // Commit the batch
    if let Some(_batch) = log_guard.commit() {
        info!("Committed organize batch: {}", batch_id);
    }

    drop(log_guard);

    // Emit final complete
    emit_progress(&app, &batch_id, total, total, BatchProgressStatus::Complete {
        total_moved: moved.len(),
        total_skipped: skipped.len(),
        total_errors: errors.len(),
    })?;

    Ok(OrganizeResult {
        moved,
        skipped,
        errors,
    })
}

/// Emit a batch progress event to the frontend.
fn emit_progress(app: &tauri::AppHandle, batch_id: &str, total: usize, current: usize, status: BatchProgressStatus) -> Result<(), String> {
    let event = BatchProgress {
        batch_id: batch_id.to_string(),
        current,
        total,
        status,
    };
    let json = serde_json::to_string(&event).map_err(|e| format!("Failed to serialize progress: {}", e))?;
    app.emit("batch-progress", json).map_err(|e| format!("Failed to emit progress event: {}", e))?;
    Ok(())
}


/// Extract all entries from a TransactionLogInner (for merging parallel results).
fn cloned_entries_from_inner(inner: &TransactionLogInner) -> Vec<TransactionEntry> {
    let mut entries = Vec::new();
    for batch in &inner.batches {
        for entry in &batch.entries {
            entries.push(entry.clone());
        }
    }
    entries
}

// ─── Parallel Processing ─────────────────────────────────────────────────────

/// Process files in parallel using tokio spawn_blocking.
/// Each file is processed independently, and results are collected and returned.
/// Progress events are emitted for each file as it completes.
async fn organize_files_parallel(
    files: Vec<FileInfo>,
    rules: Vec<MatchRule>,
    base_dir: Option<String>,
    log: tauri::State<'_, TransactionLog>,
    app: tauri::AppHandle,
    concurrency: usize,
) -> Result<OrganizeResult, String> {
    if files.is_empty() {
        return Ok(OrganizeResult {
            moved: Vec::new(),
            skipped: Vec::new(),
            errors: Vec::new(),
        });
    }

    let total = files.len();
    let concurrency = concurrency.max(1).min(total);

    info!("Starting parallel organize with {} files, concurrency={}", total, concurrency);

    // Pre-compute match results for all files (CPU-bound, no I/O)
    let file_matches: Vec<Option<usize>> = files
        .iter()
        .enumerate()
        .map(|(_i, file)| {
            find_matching_rule(file, &rules).map(|matched_rule| {
                rules.iter().position(|rule| std::ptr::eq(rule, matched_rule)).unwrap()
            })
        })
        .collect();

    // Start a transaction batch and clone the log for parallel tasks
    let (batch_id, log_clone) = {
        let mut guard = log.lock().unwrap();
        let batch_id = guard.start_batch();
        let cloned_inner = guard.batches.clone();
        (batch_id, Arc::new(std::sync::Mutex::new(TransactionLogInner { batches: cloned_inner })))
    };
    // log_guard is dropped here

    // Emit batch start progress
    emit_progress(&app, &batch_id, total, 0, BatchProgressStatus::Processing {
        file_name: format!("{} files to process (parallel, {} workers)", total, concurrency),
        file_index: 0,
    })?;

    // Use an atomic counter for tracking progress
    let completed = Arc::new(AtomicUsize::new(0));

    // Process files in parallel chunks
    let chunks: Vec<Vec<(usize, FileInfo, Option<usize>, String)>> = files
        .into_iter()
        .enumerate()
        .map(|(i, file)| {
            let source_path = if let Some(ref base) = base_dir {
                format!("{}/{}", base, file.path)
            } else {
                file.path.clone()
            };
            (i, file, file_matches[i].clone(), source_path)
        })
        .collect::<Vec<_>>()
        .chunks(concurrency)
        .map(|chunk| chunk.to_vec())
        .collect();

    let mut moved: Vec<MoveResult> = Vec::with_capacity(total);
    let mut skipped: Vec<SkipResult> = Vec::new();
    let mut errors: Vec<ErrorResult> = Vec::new();

    // Spawn tasks for each chunk
    let mut handles = Vec::new();

    for chunk in chunks {
        let app_clone = app.clone();
        let batch_id_clone = batch_id.clone();
        let completed_clone = Arc::clone(&completed);
        let log_clone = Arc::clone(&log_clone);

        let rules_clone = rules.clone();
        let handle = tokio::spawn(async move {
            let mut local_moved: Vec<(usize, FileInfo, String)> = Vec::new();
            let mut local_skipped: Vec<(usize, FileInfo, String)> = Vec::new();
            let mut local_errors: Vec<(usize, FileInfo, String)> = Vec::new();

            for (file_index, file, rule_idx, source_path) in &chunk {
                // Emit processing progress
                let _ = emit_progress(&app_clone, &batch_id_clone, total, *file_index, BatchProgressStatus::Processing {
                    file_name: file.name.clone(),
                    file_index: *file_index,
                });

                if let Some(rule_idx) = rule_idx {
                    let rule = &rules_clone[*rule_idx];
                    let target_path = format!("{}/{}", expand_home(&rule.target_dir), file.name);

                    // Create target directory if needed
                    let target_dir = Path::new(&target_path).parent().unwrap_or(Path::new(""));
                    if let Err(e) = fs::create_dir_all(target_dir) {
                        let err_msg = format!("Failed to create target directory: {}", e);
                        warn!("Error creating dir for {}: {}", source_path, err_msg);
                        local_errors.push((*file_index, file.clone(), err_msg.clone()));
                        let _ = emit_progress(&app_clone, &batch_id_clone, total, *file_index, BatchProgressStatus::Error {
                            file_name: file.name.clone(),
                            error: err_msg,
                        });
                        continue;
                    }

                    // Move the file (blocking I/O)
                    match fs::rename(&source_path, &target_path) {
                        Ok(_) => {
                            info!("Moved {} -> {}", source_path, target_path);
                            local_moved.push((*file_index, file.clone(), target_path.clone()));
                            // Record in transaction log
                            {
                                let mut lg = log_clone.lock().unwrap();
                                lg.record_move(&source_path, &target_path, Some(rule.clone()));
                            }
                            let _ = emit_progress(&app_clone, &batch_id_clone, total, *file_index, BatchProgressStatus::Moved {
                                file_name: file.name.clone(),
                                target: target_path,
                            });
                        }
                        Err(e) => {
                            let err_msg = e.to_string();
                            warn!("Failed to move {} -> {}: {}", source_path, target_path, err_msg);
                            local_errors.push((*file_index, file.clone(), err_msg.clone()));
                            let _ = emit_progress(&app_clone, &batch_id_clone, total, *file_index, BatchProgressStatus::Error {
                                file_name: file.name.clone(),
                                error: err_msg,
                            });
                        }
                    }
                } else {
                    local_skipped.push((*file_index, file.clone(), "No matching rule".to_string()));
                    let _ = emit_progress(&app_clone, &batch_id_clone, total, *file_index, BatchProgressStatus::Skipped {
                        file_name: file.name.clone(),
                        reason: "No matching rule".to_string(),
                    });
                }

                // Update progress counter
                completed_clone.fetch_add(1, Ordering::SeqCst);
            }

            (local_moved, local_skipped, local_errors)
        });

        handles.push(handle);
    }

    // Collect results from all parallel tasks
    for handle in handles {
        match handle.await {
            Ok((local_moved, local_skipped, local_errors)) => {
                for (_idx, file, target) in local_moved {
                    moved.push(MoveResult { file, target_path: target });
                }
                for (_idx, file, reason) in local_skipped {
                    skipped.push(SkipResult { file, reason });
                }
                for (_idx, file, error) in local_errors {
                    errors.push(ErrorResult { file, error });
                }
            }
            Err(e) => {
                return Err(format!("Parallel task failed: {}", e));
            }
        }
    }

    // Merge log_clone entries back into the main log and commit
    {
        let mut main_guard = log.lock().unwrap();
        let cloned_entries: Vec<TransactionEntry> = {
            let cloned_guard = log_clone.lock().unwrap();
            cloned_entries_from_inner(&cloned_guard)
        };
        for entry in cloned_entries {
            main_guard.batches.last_mut().unwrap().entries.push(entry);
        }
        main_guard.commit();
    }

    // Emit final complete
    emit_progress(&app, &batch_id, total, total, BatchProgressStatus::Complete {
        total_moved: moved.len(),
        total_skipped: skipped.len(),
        total_errors: errors.len(),
    })?;

    Ok(OrganizeResult {
        moved,
        skipped,
        errors,
    })
}

/// Stream all files from a directory using walkdir for efficient traversal.
/// Returns FileInfo for every file found, reading metadata in a streaming fashion.
pub fn list_files_streaming(dir: &str, recursive: bool) -> Result<Vec<FileInfo>, String> {
    let dir_path = Path::new(dir);
    if !dir_path.exists() || !dir_path.is_dir() {
        return Err(format!("Directory does not exist: {}", dir));
    }

    let mut files = Vec::new();

    if recursive {
        // Use walkdir for streaming recursive directory traversal
        for entry in walkdir::WalkDir::new(dir_path).max_depth(1).into_iter().filter_map(|e| e.ok()) {
            if let Ok(metadata) = entry.metadata() {
                if metadata.is_file() {
                    if let Some(info) = build_file_info(&entry.path().to_string_lossy()) {
                        files.push(info);
                    }
                }
            }
        }
    } else {
        let entries = fs::read_dir(dir_path).map_err(|e| format!("Failed to read directory: {}", e))?;
        for entry in entries {
            match entry {
                Ok(entry) => {
                    if let Ok(metadata) = entry.metadata() {
                        if metadata.is_file() {
                            if let Some(info) = build_file_info(&entry.path().to_string_lossy()) {
                                files.push(info);
                            }
                        }
                    }
                }
                Err(e) => {
                    warn!("Failed to read directory entry: {}", e);
                }
            }
        }
    }

    Ok(files)
}

/// Execute an organize operation with parallel file I/O.
/// Processes files concurrently using the specified concurrency level.
#[tauri::command]
async fn organize_files_parallel_cmd(
    files: Vec<FileInfo>,
    rules: Vec<MatchRule>,
    base_dir: Option<String>,
    log: tauri::State<'_, TransactionLog>,
    app: tauri::AppHandle,
    concurrency: usize,
) -> Result<OrganizeResult, String> {
    organize_files_parallel(files, rules, base_dir, log, app, concurrency).await
}

/// List files in a directory with streaming traversal.
#[tauri::command]
fn list_files_streaming_cmd(dir: String, recursive: bool) -> Result<Vec<FileInfo>, String> {
    list_files_streaming(&dir, recursive)
}

#[tauri::command]
async fn undo_all(log: tauri::State<'_, TransactionLog>) -> Result<UndoResult, String> {
    // First, collect the entries we need to undo (immutable borrow)
    let entries_to_undo: Vec<TransactionEntry> = {
        let log_guard = log.lock().unwrap();
        log_guard
            .get_committed_entries()
            .iter()
            .map(|e| (*e).clone())
            .collect()
    };
    // log_guard is dropped here, so the immutable borrow is released

    let reversed: Vec<TransactionEntry> = entries_to_undo.into_iter().rev().collect();
    let total = reversed.len();

    let mut results: Vec<UndoEntryResult> = Vec::new();
    let mut success_count = 0;
    let mut failed_count = 0;
    let mut errors: Vec<String> = Vec::new();

    for entry in &reversed {
        match fs::rename(&entry.target_path, &entry.source_path) {
            Ok(_) => {
                results.push(UndoEntryResult {
                    entry: entry.clone(),
                    success: true,
                    error: None,
                });
                success_count += 1;
            }
            Err(e) => {
                warn!("Failed to undo {}: {}", entry.source_path, e);
                results.push(UndoEntryResult {
                    entry: entry.clone(),
                    success: false,
                    error: Some(e.to_string()),
                });
                failed_count += 1;
                errors.push(format!(
                    "Failed to undo {} → {}: {}",
                    entry.source_path, entry.target_path, e
                ));
            }
        }
    }

    // Now mark entries as undone (mutable borrow)
    {
        let mut log_guard = log.lock().unwrap();
        for entry in &reversed {
            log_guard.mark_entry_undone(&entry.id);
        }
    }

    Ok(UndoResult {
        total,
        success: success_count,
        failed: failed_count,
        results,
        errors,
    })
}

/// Get the current transaction log state.
#[tauri::command]
fn get_transaction_log(log: tauri::State<'_, TransactionLog>) -> TransactionLogState {
    log.lock().unwrap().get_state()
}

/// Get the number of undoable entries.
#[tauri::command]
fn get_undoable_count(log: tauri::State<'_, TransactionLog>) -> usize {
    log.lock().unwrap().get_committed_entries().len()
}

// ─── Rule Persistence Commands ───────────────────────────────────────────────

/// Load rules from the JSON config file.
#[tauri::command]
fn load_rules(config_path: String) -> Result<Vec<MatchRule>, String> {
    info!("Loading rules from: {}", config_path);
    let rules = load_rules_from_file(&config_path)?;
    info!("Loaded {} rule(s)", rules.len());
    Ok(rules)
}

/// Save rules to the JSON config file.
#[tauri::command]
fn save_rules(config_path: String, rules: Vec<MatchRule>) -> Result<(), String> {
    info!("Saving {} rule(s) to: {}", rules.len(), config_path);
    save_rules_to_file(&config_path, &rules)?;
    info!("Rules saved successfully");
    Ok(())
}

/// Check if the config file has changed and reload if so.
/// Returns the new rule count, or an error if the file is invalid.
#[tauri::command]
fn reload_rules_if_changed(
    config_path: String,
    state: tauri::State<'_, RuleConfigState>,
) -> Result<usize, String> {
    let mut guard = state.lock().unwrap();
    if !config_file_modified(&config_path, guard.last_modified) {
        // No change — return current count from state
        return Ok(0);
    }
    // File changed — reload
    let rules = load_rules_from_file(&config_path)?;
    guard.config_path = config_path.clone();
    if let Ok(metadata) = fs::metadata(&config_path) {
        if let Ok(modified) = metadata.modified() {
            guard.last_modified = Some(modified);
        }
    }
    info!("Hot-reloaded {} rule(s) from {}", rules.len(), config_path);
    Ok(rules.len())
}

/// Get the current config file path from state.
#[tauri::command]
fn get_config_path(state: tauri::State<'_, RuleConfigState>) -> String {
    state.lock().unwrap().config_path.clone()
}

// ─── Main ────────────────────────────────────────────────────────────────────

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_log::Builder::default().build())
        .setup(|app| {
            app.manage(TransactionLog::default());
            app.manage(RuleConfigState::default());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_files,
            get_file_metadata,
            preview_organize,
            organize_files,
            organize_files_parallel_cmd,
            list_files_streaming_cmd,
            undo_all,
            get_transaction_log,
            get_undoable_count,
            load_rules,
            save_rules,
            reload_rules_if_changed,
            get_config_path,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
