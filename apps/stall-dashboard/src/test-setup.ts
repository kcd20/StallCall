// Adds DOM matchers such as toBeInTheDocument() and toHaveTextContent() to expect().
import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear(); // the chosen stall is remembered here
});
