import * as fs from 'fs';
import * as path from 'path';

export interface RuleConfig {
  version: number;
  rules: MatchRule[];
}

export interface MatchRule {
  id: string;
  name: string;
  match: {
    type: 'extension' | 'name' | 'age';
    value: string;
  };
  targetDir: string;
}

const DEFAULT_CONFIG_PATH = path.join(__dirname, '..', '..', 'config', 'rules.json');

/**
 * Load rules from the JSON config file.
 * Returns the parsed RuleConfig or null if the file doesn't exist.
 */
export function loadRules(configPath?: string): RuleConfig | null {
  const filePath = configPath || DEFAULT_CONFIG_PATH;
  try {
    if (!fs.existsSync(filePath)) {
      return null;
    }
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw) as RuleConfig;
    // Validate structure
    if (!parsed || typeof parsed.version !== 'number' || !Array.isArray(parsed.rules)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Save rules to the JSON config file.
 * Creates parent directories if they don't exist.
 */
export function saveRules(rules: MatchRule[], configPath?: string): void {
  const filePath = configPath || DEFAULT_CONFIG_PATH;
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const config: RuleConfig = {
    version: 1,
    rules,
  };
  fs.writeFileSync(filePath, JSON.stringify(config, null, 2), 'utf-8');
}

/**
 * Get the default config path.
 */
export function getConfigPath(configPath?: string): string {
  return configPath || DEFAULT_CONFIG_PATH;
}
