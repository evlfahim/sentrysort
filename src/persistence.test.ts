import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { loadRules, saveRules, getConfigPath, RuleConfig, MatchRule } from './persistence';

// Use a temp directory for all tests
const TEMP_DIR = path.join(require('os').tmpdir(), 'sentrysort-persistence-test');

function getTempPath(filename: string): string {
  return path.join(TEMP_DIR, filename);
}

function ensureTempDir() {
  if (!fs.existsSync(TEMP_DIR)) {
    fs.mkdirSync(TEMP_DIR, { recursive: true });
  }
}

function cleanup() {
  try {
    if (fs.existsSync(TEMP_DIR)) {
      fs.rmSync(TEMP_DIR, { recursive: true, force: true });
    }
  } catch {
    // ignore
  }
}

const SAMPLE_RULES: MatchRule[] = [
  {
    id: 'test-pdf',
    name: 'PDF Files',
    match: { type: 'extension', value: 'pdf' },
    targetDir: '/tmp/PDFs',
  },
  {
    id: 'test-images',
    name: 'Images',
    match: { type: 'extension', value: 'jpg,png' },
    targetDir: '/tmp/Images',
  },
];

describe('persistence — loadRules', () => {
  beforeEach(() => {
    ensureTempDir();
  });

  afterEach(() => {
    cleanup();
  });

  it('returns null when the file does not exist', () => {
    const result = loadRules(getTempPath('nonexistent.json'));
    expect(result).toBeNull();
  });

  it('returns null when the file has invalid JSON', () => {
    fs.writeFileSync(getTempPath('invalid.json'), 'not json {{{', 'utf-8');
    const result = loadRules(getTempPath('invalid.json'));
    expect(result).toBeNull();
  });

  it('returns null when the file is missing required fields', () => {
    fs.writeFileSync(getTempPath('incomplete.json'), JSON.stringify({ rules: [] }), 'utf-8');
    const result = loadRules(getTempPath('incomplete.json'));
    expect(result).toBeNull();
  });

  it('returns null when version is not a number', () => {
    fs.writeFileSync(getTempPath('bad-version.json'), JSON.stringify({ version: 'one', rules: [] }), 'utf-8');
    const result = loadRules(getTempPath('bad-version.json'));
    expect(result).toBeNull();
  });

  it('returns null when rules is not an array', () => {
    fs.writeFileSync(getTempPath('bad-rules.json'), JSON.stringify({ version: 1, rules: 'nope' }), 'utf-8');
    const result = loadRules(getTempPath('bad-rules.json'));
    expect(result).toBeNull();
  });

  it('loads valid rules correctly', () => {
    const config: RuleConfig = {
      version: 1,
      rules: SAMPLE_RULES,
    };
    fs.writeFileSync(getTempPath('valid.json'), JSON.stringify(config, null, 2), 'utf-8');
    const result = loadRules(getTempPath('valid.json'));
    expect(result).not.toBeNull();
    expect(result!.version).toBe(1);
    expect(result!.rules).toHaveLength(2);
    expect(result!.rules[0].id).toBe('test-pdf');
    expect(result!.rules[0].targetDir).toBe('/tmp/PDFs');
    expect(result!.rules[1].match.type).toBe('extension');
    expect(result!.rules[1].match.value).toBe('jpg,png');
  });

  it('loads rules with name pattern and age types', () => {
    const rules: MatchRule[] = [
      {
        id: 'name-rule',
        name: 'Name Match',
        match: { type: 'name', value: '^invoice.*' },
        targetDir: '/tmp/Finance',
      },
      {
        id: 'age-rule',
        name: 'Old Files',
        match: { type: 'age', value: '30d' },
        targetDir: '/tmp/Old',
      },
    ];
    fs.writeFileSync(getTempPath('mixed.json'), JSON.stringify({ version: 1, rules }, null, 2), 'utf-8');
    const result = loadRules(getTempPath('mixed.json'));
    expect(result).not.toBeNull();
    expect(result!.rules).toHaveLength(2);
    expect(result!.rules[0].match.type).toBe('name');
    expect(result!.rules[1].match.type).toBe('age');
  });
});

describe('persistence — saveRules', () => {
  beforeEach(() => {
    ensureTempDir();
  });

  afterEach(() => {
    cleanup();
  });

  it('creates the file with correct content', () => {
    saveRules(SAMPLE_RULES, getTempPath('saved.json'));
    expect(fs.existsSync(getTempPath('saved.json'))).toBe(true);
    const raw = fs.readFileSync(getTempPath('saved.json'), 'utf-8');
    const parsed = JSON.parse(raw) as RuleConfig;
    expect(parsed.version).toBe(1);
    expect(parsed.rules).toHaveLength(2);
    expect(parsed.rules[0].id).toBe('test-pdf');
  });

  it('creates parent directories if they do not exist', () => {
    const nestedPath = getTempPath('nested/deep/rules.json');
    saveRules(SAMPLE_RULES, nestedPath);
    expect(fs.existsSync(nestedPath)).toBe(true);
  });

  it('overwrites existing file', () => {
    saveRules(SAMPLE_RULES, getTempPath('overwrite.json'));
    const fewerRules: MatchRule[] = [SAMPLE_RULES[0]];
    saveRules(fewerRules, getTempPath('overwrite.json'));
    const raw = fs.readFileSync(getTempPath('overwrite.json'), 'utf-8');
    const parsed = JSON.parse(raw) as RuleConfig;
    expect(parsed.rules).toHaveLength(1);
  });

  it('saves empty rules array', () => {
    saveRules([], getTempPath('empty.json'));
    const raw = fs.readFileSync(getTempPath('empty.json'), 'utf-8');
    const parsed = JSON.parse(raw) as RuleConfig;
    expect(parsed.rules).toHaveLength(0);
  });
});

describe('persistence — round-trip', () => {
  beforeEach(() => {
    ensureTempDir();
  });

  afterEach(() => {
    cleanup();
  });

  it('save then load produces identical rules', () => {
    const filePath = getTempPath('roundtrip.json');
    saveRules(SAMPLE_RULES, filePath);
    const loaded = loadRules(filePath);
    expect(loaded).not.toBeNull();
    expect(loaded!.rules).toEqual(SAMPLE_RULES);
  });

  it('save then load with all match types', () => {
    const allTypes: MatchRule[] = [
      { id: 'ext', name: 'Extension', match: { type: 'extension', value: 'pdf' }, targetDir: '/tmp/ext' },
      { id: 'name', name: 'Name', match: { type: 'name', value: '^test' }, targetDir: '/tmp/name' },
      { id: 'age', name: 'Age', match: { type: 'age', value: '7d' }, targetDir: '/tmp/age' },
    ];
    const filePath = getTempPath('alltypes.json');
    saveRules(allTypes, filePath);
    const loaded = loadRules(filePath);
    expect(loaded).not.toBeNull();
    expect(loaded!.rules).toEqual(allTypes);
  });
});

describe('persistence — getConfigPath', () => {
  it('returns default path when no argument given', () => {
    const p = getConfigPath();
    expect(p).toContain('config/rules.json');
  });

  it('returns custom path when given', () => {
    const p = getConfigPath('/custom/path/rules.json');
    expect(p).toBe('/custom/path/rules.json');
  });
});
