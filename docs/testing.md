# Testing Guide

## Test Suite Organization [FACT: `package.json`, `tests/`]

- **Unit & Engine Tests (`tests/engine/`):** Vitest test suite covering export pipelines, redaction, encryption, error propagation, OCR workers, batch sequences, and security sanitization.
- **State Store Tests (`tests/state/`):** Tests verifying history management, store snapshots, and document slices.
- **UI & Accessibility Tests (`tests/ui/`, `tests/a11y/`):** WCAG compliance, virtualized multi-page viewport, and component rendering tests.
- **E2E Tests (`tests/e2e/`):** Playwright automated browser interaction workflows.

## Verification Protocol

Before submitting any code changes, run:
```bash
npm test
```
Ensure all unit and integration test suites pass successfully.
