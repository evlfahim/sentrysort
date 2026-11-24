# SentrySort

A local, rule-driven desktop organizer that safely moves Downloads files by type, name, and age — with instant previews and full undo history.

## Why SentrySort?

Desktop file-organizing tools like **Hazel**, **Dropzone**, **FileJuggler**, and **AutoSort** are great, but they're either macOS-only, paid, or lack a transparent dry-run preview. SentrySort is:

- **Free and open-source** — MIT-licensed, no paywalls.
- **Cross-platform** — Runs on Linux, macOS, and Windows via Tauri (native, not Electron).
- **Local-only** — Zero cloud dependencies; all processing happens on your machine.
- **Preview-first** — See exactly where every file will go before moving a single byte.
- **Fully undoable** — Every move is logged in a transaction system; one click restores everything.
- **Plugin-ready** — Core logic is a pure TypeScript package you can import into any host app.

## Features

| Feature | Description |
| --- | --- |
| **Rule engine** | Match files by extension, name pattern (regex), or age threshold (`30d`, `2w`, `3m`, `1y`). |
| **Dry-run preview** | Calculates target paths without moving files; shows conflicts and statistics. |
| **Transaction log** | Every move is recorded with source, target, rule, and timestamp. |
| **Undo** | Reverses logged transactions in exact reverse order, one click. |
| **JSON config** | Rules live in `config/rules.json`; hot-reload on save. |
| **Parallel I/O** | Streaming directory listing + fixed-size worker pool for large folders. |
| **Cross-device moves** | Falls back to streamed copy + unlink when source and target are on different drives. |
| **Progress tracking** | Batch-level progress with per-file status updates. |

## Project Structure

```
├── config/
│   └── rules.json          # JSON rule configuration (hot-reloadable)
├── src/
│   ├── main.ts             # Frontend app entry point (Vite)
│   ├── styles.css          # Application styles
│   ├── organize.ts         # Core organize function (plugin API)
│   ├── metadata.ts         # File metadata extraction (extension, name, age)
│   ├── rules.ts            # Rule matching engine (extension, name, age)
│   ├── preview.ts          # Dry-run preview calculator
│   ├── transactions.ts     # Transaction logger (batch commit/rollback)
│   ├── undo.ts             # Undo manager (reverse-order restoration)
│   ├── persistence.ts      # JSON config persistence (load/save rules)
│   ├── parallel.ts         # Parallel I/O (streaming list, worker pool, cross-device)
│   ├── benchmark.ts        # Performance benchmark script
│   ├── integration.test.ts # End-to-end integration tests
│   └── *.test.ts           # Unit tests for each module
├── src-tauri/              # Tauri desktop app (Rust backend)
│   ├── src/
│   │   ├── main.rs         # Tauri entry point
│   │   └── lib.rs          # Backend commands (list_files, preview_organize, etc.)
│   ├── tauri.conf.json     # Tauri app configuration
│   └── icons/              # App icons
├── index.html              # Frontend HTML shell
├── vite.config.ts          # Vite build configuration
├── vitest.config.ts        # Vitest test configuration
├── tsconfig.json           # TypeScript configuration
└── package.json            # Node.js dependencies and scripts
```

## Quick Start

### Prerequisites

- **Node.js 22+** and **npm**
- **Rust toolchain** (for the Tauri desktop app) — install via <https://rustup.rs>
- **Tauri CLI** — installed automatically via `npm install`

### Install

```bash
npm install
```

### Run in Development Mode

```bash
# Start the Tauri desktop app (opens a native window)
npm run tauri dev

# Start the Vite dev server only (browser-based preview)
npm run dev
```

### Build for Production

```bash
# Build the web frontend
npm run build

# Build the desktop app (deb, rpm, AppImage on Linux; .app, .dmg on macOS; .msi on Windows)
npm run tauri build
```

### Run Tests

```bash
# All unit tests
npm test

# Integration tests only
npm run test:integration

# Watch mode
npm run test:watch
```

### Run Benchmarks

```bash
npm run benchmark
```

## How to Use

### 1. Select a Directory

Enter the path to the folder you want to organize (e.g., `~/Downloads`) and click **Load Files**. SentrySort scans the directory and extracts metadata (extension, name, age) for every file.

### 2. Configure Rules

Click **Add Rule** to create a new rule. Each rule has:

| Field | Description |
| --- | --- |
| **Name** | A human-readable label (e.g., "PDF Documents"). |
| **Match Type** | `extension` — exact extension match; `name` — regex pattern on filename; `age` — files older than N days/weeks/months/years. |
| **Value** | For `extension`: comma-separated list (e.g., `pdf,jpg,png`). For `name`: a regex (e.g., `^invoice.*`). For `age`: a threshold like `30d`, `2w`, `3m`, or `1y`. |
| **Target Directory** | The destination folder (e.g., `~/Documents/Images`). |

Rules are evaluated in order; the first matching rule wins.

### 3. Preview

Click **Preview** to see a dry-run of every file's source → destination mapping. The preview shows:

- Total files evaluated
- Matched / unmatched counts
- Conflict warnings (two files mapping to the same target path)
- A grid of source → target pairs

### 4. Organize

Click **Organize** to move files according to the rules. A progress bar tracks each batch. If any file fails to move, it appears in the error panel.

### 5. Undo

Click **Undo** to reverse the last organize operation. Transactions are restored in exact reverse order. The undo history persists across app restarts (loaded from the transaction log).

## Configuration

Rules are stored in `config/rules.json`. The file is hot-reloadable — changes are picked up automatically.

### Example `config/rules.json`

```json
{
  "version": 1,
  "rules": [
    {
      "id": "doc-images",
      "name": "Document Images",
      "match": {
        "type": "extension",
        "value": "pdf,jpg,jpeg,png,gif,webp,bmp"
      },
      "targetDir": "~/Documents/Images"
    },
    {
      "id": "documents",
      "name": "Documents",
      "match": {
        "type": "extension",
        "value": "doc,docx,pdf,txt,rtf,odt,xlsx,csv,ppt,pptx"
      },
      "targetDir": "~/Documents/Documents"
    },
    {
      "id": "audio",
      "name": "Audio Files",
      "match": {
        "type": "extension",
        "value": "mp3,wav,flac,aac,ogg,m4a"
      },
      "targetDir": "~/Documents/Audio"
    },
    {
      "id": "videos",
      "name": "Video Files",
      "match": {
        "type": "extension",
        "value": "mp4,mkv,avi,mov,webm,m4v"
      },
      "targetDir": "~/Documents/Videos"
    },
    {
      "id": "archives",
      "name": "Archives",
      "match": {
        "type": "extension",
        "value": "zip,tar,gz,rar,7z,bz2"
      },
      "targetDir": "~/Documents/Archives"
    },
    {
      "id": "old-files",
      "name": "Old Files (30+ days)",
      "match": {
        "type": "age",
        "value": "30d"
      },
      "targetDir": "~/Documents/Archive"
    },
    {
      "id": "invoices",
      "name": "Invoice Files",
      "match": {
        "type": "name",
        "value": "^(invoice|receipt|statement|bill)"
      },
      "targetDir": "~/Documents/Finance"
    }
  ]
}
```

### Rule Match Types

| Type | Value Format | Example |
| --- | --- | --- |
| `extension` | Comma-separated extensions (no dots) | `pdf,jpg,png` |
| `name` | JavaScript regex | `^invoice.*` |
| `age` | Number + unit (`d`=days, `w`=weeks, `m`=months, `y`=years) | `30d`, `2w`, `3m` |

## Architecture

```
┌─────────────────────────────────────────────────────┐
│                    Frontend (Vite)                   │
│  ┌──────────┐  ┌──────────┐  ┌──────────────────┐  │
│  │ Rule UI  │  │ Preview  │  │  Progress / Undo │  │
│  └──────────┘  └──────────┘  └──────────────────┘  │
│           │                    │                     │
│           └──── invoke() ──────┘                     │
└──────────────────┬──────────────────────────────────┘
                   │ Tauri IPC (core)
┌──────────────────▼──────────────────────────────────┐
│                 Backend (Rust)                       │
│  list_files()  │  preview_organize()  │  organize()  │
└─────────────────────────────────────────────────────┘
                   │
┌──────────────────▼──────────────────────────────────┐
│           Core Logic (TypeScript)                    │
│  ┌──────────┐  ┌──────────┐  ┌──────────────────┐  │
│  │ metadata │  │  rules   │  │     preview      │  │
│  └──────────┘  └──────────┘  └──────────────────┘  │
│  ┌──────────┐  ┌──────────┐  ┌──────────────────┐  │
│  │transaction│  │   undo   │  │   persistence    │  │
│  └──────────┘  └──────────┘  └──────────────────┘  │
│  ┌──────────────────────────────────────────────┐   │
│  │              parallel I/O                     │   │
│  │  streamFiles() │ runPool() │ moveFileAsync() │   │
│  └──────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────┘
                   │
┌──────────────────▼──────────────────────────────────┐
│              File System (Downloads)                 │
└─────────────────────────────────────────────────────┘
```

## Plugin Conversion Guide

SentrySort's core logic is isolated in pure TypeScript modules that have **no Tauri or DOM dependencies**. You can import them into any host application (VS Code extension, Obsidian plugin, CLI tool, etc.).

### Step 1: Install the Core Package

```bash
npm install sentrysort-core   # or link from ./src
```

### Step 2: Import the Core Functions

```typescript
import { organize } from 'sentrysort-core/organize';
import { preview } from 'sentrysort-core/preview';
import { findMatchingRule } from 'sentrysort-core/rules';
import { extractFileInfo, buildFileInfo } from 'sentrysort-core/metadata';
import { TransactionLogger } from 'sentrysort-core/transactions';
import { UndoManager } from 'sentrysort-core/undo';
```

### Step 3: Define Your File List

```typescript
const files = [
  { path: '/path/to/file.pdf', extension: 'pdf', name: 'report.pdf', ageInDays: 5 },
  { path: '/path/to/image.jpg', extension: 'jpg', name: 'photo.jpg', ageInDays: 120 },
];

const rules = [
  {
    id: 'docs',
    name: 'Documents',
    match: { type: 'extension', value: 'pdf' },
    targetDir: '/organized/Documents',
  },
  {
    id: 'old',
    name: 'Old Files',
    match: { type: 'age', value: '90d' },
    targetDir: '/organized/Archive',
  },
];
```

### Step 4: Run the Organize

```typescript
// Dry-run preview
const summary = preview(files, rules, '/Downloads');
console.log(summary.matchedFiles, 'files would be moved');

// Execute the move
const result = organize(files, rules, false);
console.log(result.moved.length, 'files moved');
```

### Step 5: Add Undo Support

```typescript
const logger = new TransactionLogger();
const undoManager = new UndoManager(logger, (src, dest) => {
  // Your file-move implementation
  fs.renameSync(src, dest);
});

// After organizing, record moves in the logger
for (const move of result.moved) {
  logger.recordMove(move.file.path, move.targetPath);
}
logger.commit();

// Undo later
const undoResult = undoManager.undoAll();
console.log(undoResult.success, 'files restored');
```

### Available Plugin Modules

| Module | Exports | Purpose |
| --- | --- | --- |
| `organize.ts` | `organize(files, rules, dryRun)` | Core organize function |
| `metadata.ts` | `extractFileInfo()`, `buildFileInfo()`, `buildFileInfoWithAge()` | File metadata extraction |
| `rules.ts` | `findMatchingRule()`, `matchFile()`, `parseAgeThreshold()` | Rule matching engine |
| `preview.ts` | `preview(files, rules, baseDir)`, `groupByTargetDirectory()` | Dry-run preview |
| `transactions.ts` | `TransactionLogger` class | Transaction logging |
| `undo.ts` | `UndoManager` class | Undo/restore operations |
| `persistence.ts` | `loadRules()`, `saveRules()` | JSON config persistence |
| `parallel.ts` | `streamFiles()`, `listFilesParallel()`, `organizeStream()`, `runPool()` | Parallel I/O |

## Scripts Reference

| Script | Command | Description |
| --- | --- | --- |
| `npm test` | `vitest run` | Run all unit tests |
| `npm run test:watch` | `vitest` | Watch mode for tests |
| `npm run test:integration` | `vitest run src/integration.test.ts` | Run integration tests |
| `npm run dev` | `vite` | Start Vite dev server (browser) |
| `npm run build` | `tsc && vite build` | Build frontend for production |
| `npm run tauri dev` | `tauri dev` | Start Tauri desktop app |
| `npm run tauri build` | `tauri build` | Build platform installers |
| `npm run benchmark` | `tsx src/benchmark.ts` | Run I/O benchmarks |

## License

MIT
