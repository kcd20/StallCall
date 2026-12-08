// Adds DOM matchers such as toBeInTheDocument() and toHaveTextContent() to expect().
import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';
import { FakeEventSource } from './test-utils.tsx';

// Live update streams go to a fake (see FakeEventSource).
beforeEach(() => {
  FakeEventSource.reset();
  vi.stubGlobal('EventSource', FakeEventSource);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  // Each test starts with nothing remembered on the "device".
  localStorage.clear();
});
