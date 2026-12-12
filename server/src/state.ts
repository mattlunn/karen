import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';

function toFileName(key: string): string {
  return key.replace(/[%/]/g, char => char === '%' ? '%25' : '%2F');
}

function fromFileName(fileName: string): string {
  return fileName.replace(/%(25|2F)/g, (_, code) => code === '25' ? '%' : '/');
}

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

// One file per key, so a write cut short by the process dying can only damage that key.
export class StateStore {
  #directory: string;

  constructor(directory: string) {
    this.#directory = directory;
  }

  // The value is whatever JSON was stored; T only asserts its shape.
  get<T extends JsonValue = JsonValue>(key: string): T | undefined {
    try {
      return JSON.parse(readFileSync(join(this.#directory, toFileName(key)), 'utf8'));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
        return undefined;
      }

      throw e;
    }
  }

  getOrThrow<T extends JsonValue = JsonValue>(key: string): T {
    const value = this.get<T>(key);

    if (value === undefined) {
      throw new Error(`${key} has not been set in ${this.#directory}`);
    }

    return value;
  }

  set(key: string, value: JsonValue): void {
    mkdirSync(this.#directory, { recursive: true, mode: 0o700 });
    writeFileSync(join(this.#directory, toFileName(key)), JSON.stringify(value), { mode: 0o600 });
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
}

export default new StateStore(join(__dirname, '../config/state'));
