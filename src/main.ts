import { invoke } from '@tauri-apps/api/core';

// ─── Type Aliases (mirroring Rust structs) ──────────────────────────────────

interface FileInfo {
  path: string;
  extension: string;
  name: string;
  age_in_days: number;
}

interface MatchRule {
  id: string;
  name: string;
  match_type: 'extension' | 'name' | 'age';
  value: string;
  target_dir: string;
}

interface PreviewEntry {
  source_path: string;
  target_path: string;
  rule: MatchRule;
  conflict: boolean;
}

interface PreviewSummary {
  total_files: number;
  matched_files: number;
  unmatched_files: number;
  conflicts: number;
  target_directories: string[];
  previews: PreviewEntry[];
}

interface MoveResult {
  file: FileInfo;
  target_path: string;
}

interface SkipResult {
  file: FileInfo;
  reason: string;
}

interface ErrorResult {
  file: FileInfo;
  error: string;
}

interface OrganizeResult {
  moved: MoveResult[];
  skipped: SkipResult[];
  errors: ErrorResult[];
}

interface TransactionEntry {
  id: string;
  source_path: string;
  target_path: string;
  rule: MatchRule | null;
  timestamp: string;
  undone: boolean;
}

interface TransactionBatch {
  batch_id: string;
  entries: TransactionEntry[];
  committed: boolean;
  rolled_back: boolean;
}

interface TransactionLogState {
  batches: TransactionBatch[];
  total_entries: number;
  committed_entries: number;
  rolled_back_entries: number;
}

interface UndoEntryResult {
  entry: TransactionEntry;
  success: boolean;
  error: string | null;
}

interface UndoResult {
  total: number;
  success: number;
  failed: number;
  results: UndoEntryResult[];
  errors: string[];
}

// ─── Progress Event Types ───────────────────────────────────────────────────

interface BatchProgressEvent {
  batch_id: string;
  current: number;
  total: number;
  status: ProcessingStatus | MovedStatus | SkippedStatus | ErrorStatus | BatchCompleteStatus | CompleteStatus;
}

interface ProcessingStatus {
  type: 'Processing';
  data: { file_name: string; file_index: number };
}

interface MovedStatus {
  type: 'Moved';
  data: { file_name: string; target: string };
}

interface SkippedStatus {
  type: 'Skipped';
  data: { file_name: string; reason: string };
}

interface ErrorStatus {
  type: 'Error';
  data: { file_name: string; error: string };
}

interface BatchCompleteStatus {
  type: 'BatchComplete';
  data: { batch_index: number; batch_size: number; moved: number; skipped: number; errors: number };
}

interface CompleteStatus {
  type: 'Complete';
  data: { total_moved: number; total_skipped: number; total_errors: number };
}

// ─── Application State ───────────────────────────────────────────────────────

interface AppState {
  directory: string;
  files: FileInfo[];
  rules: MatchRule[];
  preview: PreviewSummary | null;
  history: TransactionBatch[];
  undoableCount: number;
  isProcessing: boolean;
  tauriAvailable: boolean;
  configPath: string;
  configDirty: boolean;
  // Batch processing state
  currentBatchId: string | null;
  currentFileIndex: number;
  currentTotal: number;
  currentFileName: string;
  progressPercent: number;
  // Error tracking
  errors: ErrorEntry[];
  errorsExpanded: boolean;
}

interface ErrorEntry {
  fileName: string;
  message: string;
}

const state: AppState = {
  directory: '',
  files: [],
  rules: [],
  preview: null,
  history: [],
  undoableCount: 0,
  isProcessing: false,
  tauriAvailable: false,
  configPath: 'config/rules.json',
  configDirty: false,
  currentBatchId: null,
  currentFileIndex: 0,
  currentTotal: 0,
  currentFileName: '',
  progressPercent: 0,
  errors: [],
  errorsExpanded: false,
};

// ─── DOM References ──────────────────────────────────────────────────────────

const directoryInput = document.getElementById('directory-input') as HTMLInputElement;
const browseBtn = document.getElementById('browse-btn') as HTMLButtonElement;
const loadBtn = document.getElementById('load-btn') as HTMLButtonElement;
const addRuleBtn = document.getElementById('add-rule-btn') as HTMLButtonElement;
const rulesList = document.getElementById('rules-list') as HTMLDivElement;
const noRules = document.getElementById('no-rules') as HTMLDivElement;
const previewBtn = document.getElementById('preview-btn') as HTMLButtonElement;
const organizeBtn = document.getElementById('organize-btn') as HTMLButtonElement;
const undoBtn = document.getElementById('undo-btn') as HTMLButtonElement;
const progressBar = document.getElementById('progress-bar') as HTMLDivElement;
const progressFill = document.getElementById('progress-fill') as HTMLDivElement;
const progressText = document.getElementById('progress-text') as HTMLDivElement;
const actionStatus = document.getElementById('action-status') as HTMLDivElement;
const previewGrid = document.getElementById('preview-grid') as HTMLDivElement;
const previewSummary = document.getElementById('preview-summary') as HTMLDivElement;
const noPreview = document.getElementById('no-preview') as HTMLDivElement;
const historyList = document.getElementById('history-list') as HTMLDivElement;
const noHistory = document.getElementById('no-history') as HTMLDivElement;
const clearHistoryBtn = document.getElementById('clear-history-btn') as HTMLButtonElement;

// ─── Config Panel DOM References ──────────────────────────────────────────────

const configPathInput = document.getElementById('config-path-input') as HTMLInputElement;
const loadConfigBtn = document.getElementById('load-config-btn') as HTMLButtonElement;
const saveConfigBtn = document.getElementById('save-config-btn') as HTMLButtonElement;
const reloadConfigBtn = document.getElementById('reload-config-btn') as HTMLButtonElement;
const configStatus = document.getElementById('config-status') as HTMLDivElement;

// ─── Error Panel DOM References ──────────────────────────────────────────────

const errorPanel = document.getElementById('error-panel') as HTMLDivElement;
const errorList = document.getElementById('error-list') as HTMLDivElement;
const errorCount = document.getElementById('error-count') as HTMLSpanElement;
const clearErrorsBtn = document.getElementById('clear-errors-btn') as HTMLButtonElement;
const toggleErrorsBtn = document.getElementById('toggle-errors-btn') as HTMLButtonElement;

// ─── Utility Functions ───────────────────────────────────────────────────────

function generateId(): string {
  return Math.random().toString(36).substring(2, 10);
}

function shortenPath(path: string, maxLen = 60): string {
  if (path.length <= maxLen) return path;
  const parts = path.split('/');
  if (parts.length <= 3) return '...' + path.slice(path.length - maxLen + 3);
  return parts.slice(0, 2).join('/') + '/.../' + parts[parts.length - 1];
}

function setProcessing(processing: boolean) {
  state.isProcessing = processing;
  loadBtn.disabled = processing;
  browseBtn.disabled = processing;
  addRuleBtn.disabled = processing;
  previewBtn.disabled = processing || state.files.length === 0 || state.rules.length === 0;
  organizeBtn.disabled = processing || state.files.length === 0 || state.rules.length === 0;
  undoBtn.disabled = processing || state.undoableCount === 0;
  if (processing) {
    progressBar.classList.remove('hidden');
  } else {
    progressBar.classList.add('hidden');
    progressFill.style.width = '0%';
    progressText.textContent = '';
  }
}

function setStatus(message: string, type: '' | 'success' | 'error' | 'warning' = '') {
  actionStatus.textContent = message;
  actionStatus.className = 'status-bar' + (type ? ` ${type}` : '');
}

// ─── Progress Helpers ────────────────────────────────────────────────────────

function updateProgress(percent: number, fileName: string, index: number, total: number) {
  state.progressPercent = Math.round(percent);
  state.currentFileIndex = index;
  state.currentTotal = total;
  state.currentFileName = fileName;

  progressFill.style.width = `${percent}%`;
  progressText.textContent = `${fileName} (${index + 1}/${total})`;
}

function addErrorEntry(fileName: string, message: string) {
  state.errors.push({ fileName, message });
  renderErrors();
}

function clearErrors() {
  state.errors = [];
  state.errorsExpanded = false;
  renderErrors();
}

function toggleErrors() {
  state.errorsExpanded = !state.errorsExpanded;
  if (toggleErrorsBtn) {
    toggleErrorsBtn.textContent = state.errorsExpanded ? 'Hide Errors' : 'Show Errors';
  }
  if (errorPanel) {
    errorPanel.style.display = state.errorsExpanded ? 'block' : 'none';
  }
}

// ─── Tauri Availability Check ────────────────────────────────────────────────

async function checkTauri(): Promise<boolean> {
  try {
    // In Tauri, __TAURI__ is available on window
    if ((window as any).__TAURI__) {
      state.tauriAvailable = true;
      return true;
    }
  } catch {
    // Not in Tauri
  }
  state.tauriAvailable = false;
  return false;
}

// ─── File Listing ────────────────────────────────────────────────────────────

async function browseDirectory() {
  try {
    const dir = directoryInput.value.trim();
    if (!dir) {
      setStatus('Please enter a directory path.', 'warning');
      return;
    }
    await loadFiles(dir);
  } catch (err) {
    setStatus(`Browse failed: ${err}`, 'error');
  }
}

async function loadFiles(dir: string) {
  setProcessing(true);
  setStatus('Loading files...');
  try {
    if (state.tauriAvailable) {
      const files: FileInfo[] = await invoke('list_files', { dir });
      state.directory = dir;
      state.files = files;
      updateFileCount();
      setStatus(`Loaded ${files.length} file(s) from ${dir}`, 'success');
      updateButtons();
    } else {
      setStatus('Tauri not available. Run with `npm run tauri dev` for full functionality.', 'warning');
    }
  } catch (err) {
    setStatus(`Failed to load files: ${err}`, 'error');
    state.files = [];
    updateFileCount();
    updateButtons();
  } finally {
    setProcessing(false);
  }
}

function updateFileCount() {
  const el = document.getElementById('file-count') as HTMLDivElement;
  if (el) {
    el.textContent = state.files.length > 0
      ? `${state.files.length} file(s) in ${state.directory}`
      : '';
  }
}

// ─── Rule Management ─────────────────────────────────────────────────────────

function createRule(): MatchRule {
  return {
    id: generateId(),
    name: `Rule ${state.rules.length + 1}`,
    match_type: 'extension',
    value: '',
    target_dir: '',
  };
}

function addRule() {
  const rule = createRule();
  state.rules.push(rule);
  renderRules();
  updateButtons();
}

function removeRule(id: string) {
  state.rules = state.rules.filter(r => r.id !== id);
  renderRules();
  updateButtons();
}

function updateRule(id: string, field: 'name' | 'match_type' | 'value' | 'target_dir', value: string) {
  const rule = state.rules.find(r => r.id === id);
  if (rule) {
    (rule as any)[field] = value;
  }
}

function renderRules() {
  if (state.rules.length === 0) {
    rulesList.innerHTML = '';
    noRules.style.display = 'block';
    return;
  }

  noRules.style.display = 'none';
  rulesList.innerHTML = state.rules.map(rule => `
    <div class="rule-card" data-rule-id="${rule.id}">
      <div>
        <input type="text" value="${rule.name}" data-field="name" placeholder="Rule name" />
      </div>
      <div>
        <select data-field="match_type">
          <option value="extension" ${rule.match_type === 'extension' ? 'selected' : ''}>Extension</option>
          <option value="name" ${rule.match_type === 'name' ? 'selected' : ''}>Name Pattern</option>
          <option value="age" ${rule.match_type === 'age' ? 'selected' : ''}>Age</option>
        </select>
      </div>
      <div>
        <input type="text" value="${rule.value}" data-field="value" placeholder="${
          rule.match_type === 'extension' ? 'pdf, jpg, txt' :
          rule.match_type === 'name' ? '^invoice.*' : '30d'
        }" />
      </div>
      <div>
        <input type="text" value="${rule.target_dir}" data-field="target_dir" placeholder="/path/to/target" />
      </div>
      <div class="rule-actions">
        <button class="btn btn-small btn-danger btn-icon" data-action="remove">✕</button>
      </div>
    </div>
  `).join('');

  // Attach event listeners
  rulesList.querySelectorAll('.rule-card').forEach(card => {
    const ruleId = card.getAttribute('data-rule-id')!;

    card.querySelectorAll('input, select').forEach(el => {
      el.addEventListener('input', (e) => {
        const target = e.target as HTMLInputElement | HTMLSelectElement;
        const field = target.getAttribute('data-field') as 'name' | 'match_type' | 'value' | 'target_dir';
        updateRule(ruleId, field, target.value);
        updateButtons();
      });
    });

    card.querySelector('[data-action="remove"]')?.addEventListener('click', () => {
      removeRule(ruleId);
    });
  });
}

// ─── Preview ─────────────────────────────────────────────────────────────────

async function runPreview() {
  if (state.files.length === 0 || state.rules.length === 0) {
    setStatus('Add files and at least one rule before previewing.', 'warning');
    return;
  }

  if (!state.tauriAvailable) {
    setStatus('Tauri not available. Run with `npm run tauri dev` for preview.', 'warning');
    return;
  }

  setProcessing(true);
  setStatus('Running preview...');
  try {
    const summary: PreviewSummary = await invoke('preview_organize', {
      files: state.files,
      rules: state.rules,
      base_dir: state.directory || undefined,
    });
    state.preview = summary;
    renderPreview();
    setStatus(
      `Preview: ${summary.matched_files}/${summary.total_files} files matched, ${summary.conflicts} conflict(s)`,
      summary.conflicts > 0 ? 'warning' : 'success'
    );
  } catch (err) {
    setStatus(`Preview failed: ${err}`, 'error');
  } finally {
    setProcessing(false);
  }
}

function renderPreview() {
  if (!state.preview) {
    noPreview.style.display = 'block';
    previewGrid.innerHTML = '';
    previewSummary.innerHTML = '';
    return;
  }

  noPreview.style.display = 'none';

  previewSummary.innerHTML = `
    <span>${state.preview.total_files}</span> files ·
    <span>${state.preview.matched_files}</span> matched ·
    <span>${state.preview.unmatched_files}</span> unmatched ·
    <span>${state.preview.conflicts}</span> conflict(s)
  `;

  if (state.preview.previews.length === 0) {
    previewGrid.innerHTML = '<div class="empty-state">No files matched any rules.</div>';
    return;
  }

  previewGrid.innerHTML = state.preview.previews.map(entry => `
    <div class="preview-entry${entry.conflict ? ' conflict' : ''}">
      <div class="preview-source" title="${entry.source_path}">
        ${shortenPath(entry.source_path)}
      </div>
      <div class="preview-arrow">→</div>
      <div>
        <div class="preview-target" title="${entry.target_path}">
          ${shortenPath(entry.target_path)}
          ${entry.conflict ? '<span class="preview-conflict-badge">Conflict</span>' : ''}
        </div>
        <div class="preview-rule-tag">${entry.rule.name}</div>
      </div>
    </div>
  `).join('');
}

// ─── Organize ────────────────────────────────────────────────────────────────

async function runOrganize() {
  if (state.files.length === 0 || state.rules.length === 0) {
    setStatus('Add files and at least one rule before organizing.', 'warning');
    return;
  }

  if (!state.tauriAvailable) {
    setStatus('Tauri not available. Run with `npm run tauri dev` to organize.', 'warning');
    return;
  }

  // Reset state for new batch
  state.errors = [];
  state.errorsExpanded = false;
  state.currentBatchId = null;
  state.currentFileIndex = 0;
  state.currentTotal = state.files.length;
  state.progressPercent = 0;

  setProcessing(true);
  progressBar.classList.remove('hidden');
  progressFill.style.width = '0%';
  progressText.textContent = '';
  setStatus(`Organizing ${state.files.length} file(s)...`);

  try {
    const result: OrganizeResult = await invoke('organize_files', {
      files: state.files,
      rules: state.rules,
      base_dir: state.directory || undefined,
    });

    // Refresh file list after organize
    if (state.directory) {
      const refreshed: FileInfo[] = await invoke('list_files', { dir: state.directory });
      state.files = refreshed;
      updateFileCount();
    }

    // Refresh transaction log
    await refreshHistory();

    progressFill.style.width = '100%';

    let statusMsg = `Organized: ${result.moved.length} moved, ${result.skipped.length} skipped`;
    if (result.errors.length > 0) {
      statusMsg += `, ${result.errors.length} error(s)`;
      setStatus(statusMsg, 'warning');
    } else {
      setStatus(statusMsg, 'success');
    }

    // Clear preview after organize
    state.preview = null;
    renderPreview();
    updateButtons();
  } catch (err) {
    setStatus(`Organize failed: ${err}`, 'error');
  } finally {
    setTimeout(() => setProcessing(false), 500);
  }
}

// ─── Undo ────────────────────────────────────────────────────────────────────

async function runUndo() {
  if (!state.tauriAvailable) {
    setStatus('Tauri not available. Run with `npm run tauri dev` to undo.', 'warning');
    return;
  }

  setProcessing(true);
  progressFill.style.width = '10%';
  setStatus('Undoing last operation...');

  try {
    const result: UndoResult = await invoke('undo_all');

    progressFill.style.width = '80%';

    // Refresh file list after undo
    if (state.directory) {
      const refreshed: FileInfo[] = await invoke('list_files', { dir: state.directory });
      state.files = refreshed;
      updateFileCount();
    }

    // Refresh transaction log
    await refreshHistory();

    progressFill.style.width = '100%';

    setStatus(
      `Undo: ${result.success} succeeded, ${result.failed} failed`,
      result.failed > 0 ? 'warning' : 'success'
    );

    // Clear preview after undo
    state.preview = null;
    renderPreview();
    updateButtons();
  } catch (err) {
    setStatus(`Undo failed: ${err}`, 'error');
  } finally {
    setTimeout(() => setProcessing(false), 500);
  }
}

// ─── Transaction History ─────────────────────────────────────────────────────

async function refreshHistory() {
  if (!state.tauriAvailable) return;
  try {
    const logState: TransactionLogState = await invoke('get_transaction_log');
    state.history = logState.batches;
    state.undoableCount = await invoke('get_undoable_count');
    renderHistory();
    updateButtons();
  } catch {
    // Silently fail if no Tauri context
  }
}

function renderHistory() {
  if (state.history.length === 0) {
    noHistory.style.display = 'block';
    historyList.innerHTML = '';
    return;
  }

  noHistory.style.display = 'none';
  historyList.innerHTML = state.history.map(batch => {
    const totalEntries = batch.entries.length;
    const undoneCount = batch.entries.filter(e => e.undone).length;
    const status = batch.rolled_back ? 'Rolled Back' : batch.committed ? 'Committed' : 'Pending';
    const statusColor = batch.rolled_back ? 'var(--danger)' : batch.committed ? 'var(--success)' : 'var(--warning)';

    return `
      <div class="history-entry">
        <div class="history-batch-id">
          Batch ${batch.batch_id.substring(0, 8)} · <span style="color:${statusColor}">${status}</span> · ${totalEntries} entries · ${undoneCount} undone
        </div>
        <div class="history-details">
          ${batch.entries.slice(0, 5).map(e => {
            const ruleName = e.rule ? e.rule.name : '—';
            return `<div>${shortenPath(e.source_path)} → ${shortenPath(e.target_path)} <span style="color:var(--accent)">${ruleName}</span></div>`;
          }).join('')}
          ${totalEntries > 5 ? `<div>... and ${totalEntries - 5} more</div>` : ''}
        </div>
      </div>
    `;
  }).join('');
}

function clearHistory() {
  state.history = [];
  state.undoableCount = 0;
  renderHistory();
  updateButtons();
}

// ─── Error Panel Rendering ───────────────────────────────────────────────────

function renderErrors() {
  if (errorCount) {
    errorCount.textContent = state.errors.length > 0 ? ` (${state.errors.length})` : '';
  }

  if (state.errors.length === 0) {
    errorList.innerHTML = '<div class="empty-state" style="font-size:0.82rem;color:var(--text-muted)">No errors occurred.</div>';
    return;
  }

  errorList.innerHTML = state.errors.map((err, i) => `
    <div class="error-entry">
      <div class="error-filename">⚠ ${shortenPath(err.fileName, 50)}</div>
      <div class="error-message">${err.message}</div>
    </div>
  `).join('');
}

// ─── Button States ───────────────────────────────────────────────────────────

function updateButtons() {
  const hasFiles = state.files.length > 0;
  const hasRules = state.rules.length > 0;
  const canPreview = hasFiles && hasRules;
  const canOrganize = canPreview;
  const canUndo = state.undoableCount > 0;

  previewBtn.disabled = !canPreview || state.isProcessing;
  organizeBtn.disabled = !canOrganize || state.isProcessing;
  undoBtn.disabled = !canUndo || state.isProcessing;
}

// ─── Config Persistence ──────────────────────────────────────────────────────

function setConfigStatus(message: string, type: '' | 'success' | 'error' | 'warning' = '') {
  configStatus.textContent = message;
  configStatus.className = 'status-bar' + (type ? ` ${type}` : '');
}

async function loadConfig() {
  const configPath = configPathInput.value.trim() || state.configPath;
  if (!state.tauriAvailable) {
    setConfigStatus('Tauri not available. Run with `npm run tauri dev`.', 'warning');
    return;
  }
  setProcessing(true);
  try {
    const rules: MatchRule[] = await invoke('load_rules', { config_path: configPath });
    state.rules = rules;
    state.configPath = configPath;
    configPathInput.value = configPath;
    state.configDirty = false;
    renderRules();
    updateButtons();
    setConfigStatus(`Loaded ${rules.length} rule(s) from ${configPath}`, 'success');
  } catch (err) {
    setConfigStatus(`Failed to load config: ${err}`, 'error');
  } finally {
    setProcessing(false);
  }
}

async function saveConfig() {
  const configPath = configPathInput.value.trim() || state.configPath;
  if (!state.tauriAvailable) {
    setConfigStatus('Tauri not available. Run with `npm run tauri dev`.', 'warning');
    return;
  }
  setProcessing(true);
  try {
    await invoke('save_rules', { config_path: configPath, rules: state.rules });
    state.configPath = configPath;
    state.configDirty = false;
    setConfigStatus(`Saved ${state.rules.length} rule(s) to ${configPath}`, 'success');
  } catch (err) {
    setConfigStatus(`Failed to save config: ${err}`, 'error');
  } finally {
    setProcessing(false);
  }
}

async function reloadConfig() {
  const configPath = configPathInput.value.trim() || state.configPath;
  if (!state.tauriAvailable) {
    setConfigStatus('Tauri not available. Run with `npm run tauri dev`.', 'warning');
    return;
  }
  setProcessing(true);
  try {
    const ruleCount: number = await invoke('reload_rules_if_changed', { config_path: configPath });
    if (ruleCount > 0) {
      const rules: MatchRule[] = await invoke('load_rules', { config_path: configPath });
      state.rules = rules;
      state.configPath = configPath;
      configPathInput.value = configPath;
      state.configDirty = false;
      renderRules();
      updateButtons();
      setConfigStatus(`Hot-reloaded ${ruleCount} rule(s) from ${configPath}`, 'success');
    } else {
      setConfigStatus('Config file unchanged.', '');
    }
  } catch (err) {
    setConfigStatus(`Failed to reload config: ${err}`, 'error');
  } finally {
    setProcessing(false);
  }
}

// ─── Event Listeners ─────────────────────────────────────────────────────────

directoryInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    browseDirectory();
  }
});

browseBtn.addEventListener('click', browseDirectory);
loadBtn.addEventListener('click', () => {
  const dir = directoryInput.value.trim();
  if (dir) loadFiles(dir);
});

addRuleBtn.addEventListener('click', addRule);

previewBtn.addEventListener('click', runPreview);
organizeBtn.addEventListener('click', runOrganize);
undoBtn.addEventListener('click', runUndo);
clearHistoryBtn.addEventListener('click', clearHistory);

// ─── Config Event Listeners ──────────────────────────────────────────────────

loadConfigBtn.addEventListener('click', loadConfig);
saveConfigBtn.addEventListener('click', saveConfig);
reloadConfigBtn.addEventListener('click', reloadConfig);

// ─── Error Panel Event Listeners ─────────────────────────────────────────────

if (clearErrorsBtn) {
  clearErrorsBtn.addEventListener('click', clearErrors);
}
if (toggleErrorsBtn) {
  toggleErrorsBtn.addEventListener('click', toggleErrors);
}

// ─── Batch Progress Event Listener ────────────────────────────────────────────

function setupBatchProgressListener() {
  if (!state.tauriAvailable) return;

  try {
    // Use the Tauri event listener API
    const tauri = (window as any).__TAURI__;
    if (tauri && tauri.event) {
      tauri.listen('batch-progress', (event: any) => {
        try {
          const data: BatchProgressEvent = typeof event.payload === 'string'
            ? JSON.parse(event.payload)
            : event.payload;

          state.currentBatchId = data.batch_id;
          const percent = data.total > 0 ? Math.round((data.current / data.total) * 100) : 0;

          switch (data.status.type) {
            case 'Processing':
              updateProgress(percent, data.status.data.file_name, data.status.data.file_index, data.total);
              setStatus(`Processing: ${data.status.data.file_name} (${data.status.data.file_index + 1}/${data.total})`);
              break;

            case 'Moved':
              updateProgress(percent, data.status.data.file_name, data.current, data.total);
              setStatus(`✓ Moved: ${data.status.data.file_name}`, 'success');
              break;

            case 'Skipped':
              updateProgress(percent, data.status.data.file_name, data.current, data.total);
              setStatus(`⊘ Skipped: ${data.status.data.file_name}`, '');
              break;

            case 'Error':
              updateProgress(percent, data.status.data.file_name, data.current, data.total);
              addErrorEntry(data.status.data.file_name, data.status.data.error);
              setStatus(`✕ Error: ${data.status.data.file_name}`, 'error');
              break;

            case 'BatchComplete':
              setStatus(
                `Batch ${data.status.data.batch_index + 1} complete: ${data.status.data.moved} moved, ${data.status.data.skipped} skipped, ${data.status.data.errors} errors`,
                data.status.data.errors > 0 ? 'warning' : 'success'
              );
              break;

            case 'Complete':
              updateProgress(100, 'Complete', data.total, data.total);
              setStatus(
                `Done: ${data.status.data.total_moved} moved, ${data.status.data.total_skipped} skipped, ${data.status.data.total_errors} errors`,
                data.status.data.total_errors > 0 ? 'warning' : 'success'
              );
              break;
          }
        } catch (parseErr) {
          console.warn('Failed to parse batch progress event:', parseErr);
        }
      });
    }
  } catch (err) {
    console.warn('Failed to set up batch progress listener:', err);
  }
}

// ─── Initialize ──────────────────────────────────────────────────────────────

async function init() {
  renderRules();
  renderPreview();
  renderHistory();
  renderErrors();
  updateButtons();

  // Check Tauri availability
  await checkTauri();

  if (state.tauriAvailable) {
    await refreshHistory();
    setupBatchProgressListener();
  }
}

init();
