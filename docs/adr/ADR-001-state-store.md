## ADR-001: Centralize application state in a Zustand store
Context: v2.0 uses a monolithic App.tsx router with 22 conditional renders and per-component local state; undo/redo (B6) and toolbar reactivity are broken because history lives outside a single source of truth.
Decision: Introduce src/state/store.ts (Zustand) with document/ui/history slices; components subscribe, engine mutates via store actions.
Alternatives: React Context (re-render cost), Redux (boilerplate), useReducer in App (still monolithic).
Consequences: Enables reactive canUndo/canRedo; reduces prop-drilling; requires refactor of App.tsx and workspaces (TASK-206).
