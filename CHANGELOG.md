# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] — 2026-11-24

### Added

- **Rule engine** — Match files by extension, name pattern (regex), or age threshold (`30d`, `2w`, `3m`, `1y`).
- **Dry-run preview** — Calculates target paths without moving files; shows conflicts and statistics.
- **Transaction log** — Every move is recorded with source, target, rule, and timestamp.
- **Full undo** — Reverses logged transactions in exact reverse order, one click.
- **JSON config** — Rules stored in `config/rules.json` with hot-reload on save.
- **Parallel I/O** — Streaming directory listing + fixed-size worker pool for large folders.
- **Cross-device moves** — Falls back to streamed copy + unlink when source and target are on different drives.
- **Progress tracking** — Batch-level progress with per-file status updates.
- **Tauri desktop app** — Native window with rule configuration panel and live preview grid.
- **Vite frontend** — Browser-based preview with rule editor and file grid.
- **Plugin API** — Core logic exposed as pure TypeScript modules importable by any host app.
- **~ expansion** — Target directories like `~/Documents/Images` correctly expand to the user's home directory.

### Changed

- Extension matching now correctly handles comma-separated extension lists (e.g., `pdf,jpg,png`).
- `organize()` function now uses the full rule matching engine, supporting all three match types (extension, name, age).

### Fixed

- Extension matching: comma-separated extension lists in config now correctly match individual file extensions.
- Name and age match types are no longer silently skipped in the `organize()` function.
- Home directory (`~`) is expanded in all target paths.

### Testing

- 222 unit tests across 9 test files.
- Integration tests simulating a full organize cycle.
- Benchmarks for parallel I/O performance.
