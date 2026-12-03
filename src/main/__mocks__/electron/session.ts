import { vi } from 'vitest';

export const defaultSession = {
  // no system proxy is configured
  resolveProxy: vi.fn(async (): Promise<string> => 'DIRECT'),
};
