# SentrySort

A local, rule-driven desktop organizer that safely moves Downloads files by type, name, and age — with instant previews and full undo history.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.5+-3178C6)](https://www.typescriptlang.org/)
[![Tauri](https://img.shields.io/badge/Tauri-2.0+-22C4C8)](https://tauri.app/)
[![Tests](https://github.com/sentrysort/sentrysort/actions/workflows/test.yml/badge.svg)]()

![SentrySort Desktop](docs/screenshots/desktop.png)

## Why SentrySort?

Desktop file-organizing tools are abundant, but each has a notable trade-off. SentrySort aims to close the gaps:

| Feature | SentrySort | Hazel | Dropzone | FileJuggler | AutoSort |
| --- | --- | --- | --- | --- | --- |
| **Platform** | Linux, macOS, Windows | macOS only | macOS only | Windows only | macOS only |
| **Price** | Free (MIT) | $32.99 | $29.99 | Free / Pro $25 | Free |
| **Dry-run preview** | ✅ Built-in | ❌ No | ❌ No | ❌ No | ❌ No |
| **Undo history** | ✅ Full transaction log | ❌ No | ❌ No | ❌ No | ❌ No |
| **Local-only** | ✅ Zero cloud | ✅ | ✅ | ✅ | ✅ |
| **Rule types** | Extension, name regex, age | Extension, name, date | Drag zones | Extension, name, date | Extension, name |
| **Config format** | JSON (hot-reload) | GUI only | GUI only | GUI only | GUI only |
| **Plugin API** | ✅ Core is importable | ❌ | ❌ | ❌ | ❌ |
| **Open source** | ✅ MIT | ❌ | ❌ | ❌ | ✅ |

SentrySort is free, cross-platform, preview-first, and fully undoable — with a core engine you can embed in any host app.

## Features

- **Rule engine** — Match files by extension, name pattern (regex), or age threshold (`30d`, `2w`, `3m`, `1y`).
- **Dry-run preview** — See every source → destination mapping before moving a single file.
- **Transaction log** — Every move is recorded with source, target, rule, and timestamp.
- **Full undo** — Reverse the last organize operation in exact reverse order.
- **JSON config** — Rules live in `config/rules.json` with hot-reload on save.
- **Parallel I/O** — Streaming directory listing + fixed-size worker pool for large folders.
- **Cross-device moves** — Falls back to streamed copy + unlink when source and target are on different drives.
- **Progress tracking** — Batch-level progress with per-file status updates.
- **Plugin-ready** — Core logic is pure TypeScript with no Tauri or DOM dependencies.

## Screenshots

| Desktop | Mobile |
| --- | --- |
| ![Desktop](docs/screenshots/desktop.png) | ![Mobile](docs/screenshots/mobile.png) |

## Install & Run

### Prerequisites

- **Node.js 22+** and **npm**
- **Rust toolchain** — install via <https://rustup.rs>
- **Tauri CLI** — installed automatically via `npm install`

### Setup

```bash
git clone https://github.com/<user>/sentrysort.git
cd sentrysort
npm install
```

### Development

```bash
# Tauri desktop app (native window)
npm run tauri dev

# Vite dev server only (browser)
npm run dev
```

### Production Build

```bash
# Web frontend
npm run build

# Desktop installers (deb, rpm, AppImage on Linux; .dmg on macOS; .msi on Windows)
npm run tauri build
```

## Tests

```bash
# All unit tests (222 tests across 9 files)
npm test

# Integration tests
npm run test:integration

# Watch mode
npm run test:watch
```

## Configuration

Rules are stored in `config/rules.json`. The file is hot-reloadable — changes are picked up automatically by both the desktop app and the Vite dev server.

### Example

```json
{
  "version": 1,
  "rules": [
    {
      "id": "doc-images",
      "name": "Document Images",
      "match": { "type": "extension", "value": "pdf,jpg,jpeg,png,gif,webp,bmp" },
      "targetDir": "~/Documents/Images"
    },
    {
      "id": "invoices",
      "name": "Invoice Files",
      "match": { "type": "name", "value": "^(invoice|receipt|statement|bill)" },
      "targetDir": "~/Documents/Finance"
    },
    {
      "id": "old-files",
      "name": "Old Files (30+ days)",
      "match": { "type": "age", "value": "30d" },
      "targetDir": "~/Documents/Archive"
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

## How to Use

1. **Select a directory** — Enter the path (e.g., `~/Downloads`) and click **Load Files**.
2. **Configure rules** — Add rules with match type, value, and target directory.
3. **Preview** — Click **Preview** to see a dry-run of every file's source → destination mapping.
4. **Organize** — Click **Organize** to move files. A progress bar tracks each batch.
5. **Undo** — Click **Undo** to reverse the last organize operation.

## Plugin Conversion Guide

SentrySort's core logic is isolated in pure TypeScript modules with **no Tauri or DOM dependencies**. You can import them into any host application — VS Code extension, Obsidian plugin, CLI tool, or custom desktop app.

### Step 1: Import the Core Functions

```typescript
import { organize } from './src/organize';
import { preview } from './src/preview';
import { findMatchingRule } from './src/rules';
import { extractFileInfo, buildFileInfo } from './src/metadata';
import { TransactionLogger } from './src/transactions';
import { UndoManager } from './src/undo';
```

### Step 2: Define Your Files and Rules

```typescript
const files = [
  { path: '/Downloads/report.pdf', extension: 'pdf', name: 'report.pdf', ageInDays: 5 },
  { path: '/Downloads/photo.jpg', extension: 'jpg', name: 'photo.jpg', ageInDays: 120 },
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

### Step 3: Preview and Organize

```typescript
// Dry-run preview
const summary = preview(files, rules, '/Downloads');
console.log(summary.matchedFiles, 'files would be moved');

// Execute the move
const result = organize(files, rules, false);
console.log(result.moved.length, 'files moved');
```

### Step 4: Add Undo Support

```typescript
const logger = new TransactionLogger();
const undoManager = new UndoManager(logger, (src, dest) => {
  // Your file-move implementation
  fs.renameSync(src, dest);
});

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
│  metadata │ rules │ preview │ transactions │ undo    │
│  persistence │ parallel I/O                       │
└─────────────────────────────────────────────────────┘
                    │
┌──────────────────▼──────────────────────────────────┐
│              File System (Downloads)                 │
└─────────────────────────────────────────────────────┘
```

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
