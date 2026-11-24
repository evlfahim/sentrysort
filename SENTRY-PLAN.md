# SentrySort

> A local, rule-driven desktop organizer that safely moves Downloads files by type, name, and age with instant previews and full undo history.

Task: File organizer for the Downloads folder: rules by type, name and age, preview before moving, undo of every action #desktop

## Why it is better than what exists
- Hazel
- Dropzone
- FileJuggler
- AutoSort

## Features
- Rule engine matching by file type, name pattern, and age threshold
- Dry-run preview pane showing exact target paths before execution
- Transaction-logged undo system for every single move action
- Local-only processing with zero cloud dependencies
- JSON-configurable rules with hot-reload support
- Parallel file I/O optimized for large Downloads folders
- Cross-platform desktop UI with progress tracking and error handling

## Stack
TypeScript, Node.js, Tauri, Vite, Vitest

## Becoming a plugin
Core logic is isolated in a pure TypeScript package exposing `organize(files, rules, dryRun)`, allowing any host app (VS Code, Obsidian, custom desktop) to import it as a plugin via a thin adapter layer.

## Steps
- [x] 1. Initialize project structure, install dependencies, and configure Vitest with baseline tests, then verify with `npm test`
- [x] 2. Implement file metadata extraction (extension, name, creation/modification age), then verify with `npm test -- src/metadata.test.ts`
- [x] 3. Build the rule engine to match files by type, name pattern, and age threshold, then verify with `npm test -- src/rules.test.ts`
- [x] 4. Create a dry-run preview module that calculates target paths without moving files, then verify with `npm test -- src/preview.test.ts`
- [x] 5. Implement a transaction logger that records every file move operation, then verify with `npm test -- src/transactions.test.ts`
- [x] 6. Build the undo manager that reverses logged transactions in exact reverse order, then verify with `npm test -- src/undo.test.ts`
- [x] 7. Connect the core logic to Tauri backend commands, then verify compilation with `cargo build --release`
- [x] 8. Develop the Vite frontend with a rule configuration panel and live preview grid, then verify with `npm run dev`
- [x] 9. Wire frontend actions to Tauri commands for preview and execution, then verify with `npm run tauri dev`
- [x] 10. Add JSON-based rule persistence and hot-reload on config changes, then verify with `cat config/rules.json`
- [x] 11. Implement batch processing with progress indicators and error handling, then verify with `npm run tauri dev`
- [x] 12. Write end-to-end integration tests simulating a full organize cycle, then verify with `npm run test:integration`
- [x] 13. Optimize file I/O with streaming and parallel processing for large folders, then verify with `npm run benchmark`
- [x] 14. Generate platform-specific desktop installers, then verify with `npm run tauri build`
- [x] 15. Write README with run instructions and plugin conversion guide, then verify with `cat README.md`
- [x] 16. Fix: **Critical: Extension matching broken** — The config/rules.json uses comma-separated extension lists (e.g., "pdf,jpg,jpeg,png,gif,webp,bmp"), but both `src/organize.ts` (line 48: `file.extension === rule.match.value`) and `src-tauri/src/lib.rs` (line 469: `file.extension == rule.value`) do exact string comparison. A file with extension "jpg" will never match a rule with value "pdf,jpg,jpeg,png,gif,webp,bmp". This means the default config rules.json is completely non-functional.
- [ ] 17. Fix: **Critical: `organize()` function ignores name and age match types** — `src/organize.ts` line 48 only checks `rule.match.type === 'extension'`. Rules with `type: "name"` (regex) or `type: "age"` are silently skipped. The `rules.ts` module has correct implementations of `matchFile()` that handle all three types, but `organize.ts` never imports or uses it.
- [ ] 18. Fix: **Bug: `~` (home directory) not expanded in target paths** — Target directories like `~/Documents/Images` are used verbatim without expanding `~` to the user's home directory. This means files would be moved to literal `~/Documents/Images` which is not a valid path.
