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
- [ ] 1. Initialize project structure, install dependencies, and configure Vitest with baseline tests, then verify with `npm test`
- [ ] 2. Implement file metadata extraction (extension, name, creation/modification age), then verify with `npm test -- src/metadata.test.ts`
- [ ] 3. Build the rule engine to match files by type, name pattern, and age threshold, then verify with `npm test -- src/rules.test.ts`
- [ ] 4. Create a dry-run preview module that calculates target paths without moving files, then verify with `npm test -- src/preview.test.ts`
- [ ] 5. Implement a transaction logger that records every file move operation, then verify with `npm test -- src/transactions.test.ts`
- [ ] 6. Build the undo manager that reverses logged transactions in exact reverse order, then verify with `npm test -- src/undo.test.ts`
- [ ] 7. Connect the core logic to Tauri backend commands, then verify compilation with `cargo build --release`
- [ ] 8. Develop the Vite frontend with a rule configuration panel and live preview grid, then verify with `npm run dev`
- [ ] 9. Wire frontend actions to Tauri commands for preview and execution, then verify with `npm run tauri dev`
- [ ] 10. Add JSON-based rule persistence and hot-reload on config changes, then verify with `cat config/rules.json`
- [ ] 11. Implement batch processing with progress indicators and error handling, then verify with `npm run tauri dev`
- [ ] 12. Write end-to-end integration tests simulating a full organize cycle, then verify with `npm run test:integration`
- [ ] 13. Optimize file I/O with streaming and parallel processing for large folders, then verify with `npm run benchmark`
- [ ] 14. Generate platform-specific desktop installers, then verify with `npm run tauri build`
- [ ] 15. Write README with run instructions and plugin conversion guide, then verify with `cat README.md`
