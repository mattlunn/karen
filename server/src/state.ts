import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';

function toFileName(key: string): string {
  return key.replace(/[%/]/g, char => char === '%' ? '%25' : '%2F');
}

function fromFileName(fileName: string): string {
  return fileName.replace(/%(25|2F)/g, (_, code) => code === '25' ? '%' : '/');
}

// One file per key, so a write cut short by the process dying can only damage that key.
export class StateStore {
  #directory: string;

  constructor(directory: string) {
    this.#directory = directory;
  }

  get(key: string): string | undefined {
    try {
      return readFileSync(join(this.#directory, toFileName(key)), 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
        return undefined;
      }

      throw e;
    }
  }

  has(key: string): boolean {
    return existsSync(join(this.#directory, toFileName(key)));
  }

  getOrThrow(key: string): string {
    const value = this.get(key);

    if (value === undefined) {
      throw new Error(`${key} has not been set in ${this.#directory}`);
    }

    return value;
  }

  set(key: string, value: string): void {
    mkdirSync(this.#directory, { recursive: true, mode: 0o700 });
    writeFileSync(join(this.#directory, toFileName(key)), value, { mode: 0o600 });
  }

  delete(key: string): void {
    rmSync(join(this.#directory, toFileName(key)), { force: true });
  }

  keysStartingWith(prefix: string): string[] {
    if (!existsSync(this.#directory)) {
      return [];
    }

    return readdirSync(this.#directory).map(fromFileName).filter(key => key.startsWith(prefix));
  }

  importMissingKeysFrom(legacyFilePath: string): void {
    if (!existsSync(legacyFilePath)) {
      return;
    }

    const values: Record<string, string> = JSON.parse(readFileSync(legacyFilePath, 'utf8'));

    for (const [key, value] of Object.entries(values)) {
      if (!this.has(key)) {
        this.set(key, value);
      }
    }
  }
}

export default new StateStore(join(__dirname, '../config/state'));
