import { mkdtempSync, readdirSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

// For a test's `jest.mock('../state')`, so a restart under jest.isolateModules still finds the same state.
export function createStateDirectory(): string {
  return mkdtempSync(join(tmpdir(), 'karen-state-'));
}

export function emptyStateDirectory(directory: string): void {
  for (const file of readdirSync(directory)) {
    rmSync(join(directory, file));
  }
}

// Drops every pending in-memory timer, as a restart does. clearAllTimers also rewinds the fake clock, which a restart doesn't.
export function stopKaren(): void {
  const now = Date.now();

  jest.clearAllTimers();
  jest.setSystemTime(now);
}
