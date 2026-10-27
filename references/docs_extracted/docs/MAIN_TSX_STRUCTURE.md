# main.tsx - Entry Point Structure Blueprint

## Overview
Application entry point that initializes React, sets up the root render, and provides global configuration. Minimal and clean - delegates all business logic to App.tsx.

---

## Component Architecture

```
main.tsx (Entry Point)
└── React.StrictMode
    └── App Component
```

---

## File Structure

### 1. Imports
```typescript
import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import './styles/app.css';
```

### 2. Root Element Selection
```typescript
const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Root element not found. Make sure index.html has a <div id="root"></div>');
}
```

### 3. Create React Root
```typescript
const root = ReactDOM.createRoot(rootElement);
```

### 4. Render Application
```typescript
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
```

---

## Complete main.tsx Code

```typescript
import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import './styles/app.css';

// Get root element from index.html
const rootElement = document.getElementById('root');

if (!rootElement) {
  throw new Error('Root element not found. Make sure index.html has a <div id="root"></div>');
}

// Create React root and render app
const root = ReactDOM.createRoot(rootElement);

root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
```

---

## File Size: ~20 lines

Very minimal - all application logic lives in App.tsx and components.

---

## StrictMode Benefits

### What React.StrictMode Does:
1. **Identifies unsafe lifecycles** - Warns about deprecated methods
2. **Warns about legacy string ref API** - Encourages modern ref usage
3. **Warns about deprecated findDOMNode** - Promotes better patterns
4. **Detects unexpected side effects** - Runs effects twice in dev mode
5. **Warns about legacy context API** - Encourages modern Context API
6. **Ensures reusable state** - Helps with React 18+ features

### Why We Use It:
- Catches bugs early in development
- Prepares codebase for future React versions
- No impact on production builds
- Best practice for React applications

---

## Alternative Configurations (Not Used)

### Option 1: Without StrictMode
```typescript
root.render(<App />);
```
**When to use:** If StrictMode warnings are too noisy during development.

### Option 2: With Error Boundary
```typescript
root.render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
```
**When to use:** If you want to catch and display React errors gracefully.

### Option 3: With React Router
```typescript
root.render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>
);
```
**When to use:** If application has multiple routes/pages.

### Option 4: With Redux Provider
```typescript
root.render(
  <React.StrictMode>
    <Provider store={store}>
      <App />
    </Provider>
  </React.StrictMode>
);
```
**When to use:** If using Redux for global state management.

---

## Current Choice: Keep It Simple

**We use the minimal setup because:**
1. All state management is in App.tsx (no Redux needed)
2. Single-page application (no React Router needed)
3. Error boundaries can be added later if needed
4. StrictMode helps catch issues early

---

## index.html Requirements

The main.tsx file expects this structure in `index.html`:

```html
<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>PdfEditor - Professional PDF Editor</title>
    <link rel="icon" type="image/svg+xml" href="/logo.svg" />
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

### Key Requirements:
- `<div id="root"></div>` must exist
- Script tag loads `/src/main.tsx` as module
- Meta viewport tag for responsive design
- Charset UTF-8 for proper character encoding

---

## Vite Configuration

main.tsx is loaded by Vite as the entry point. Vite configuration in `vite.config.ts`:

```typescript
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
  server: {
    port: 5173,
    open: true,
  },
});
```

### How It Works:
1. Vite loads `index.html`
2. Sees `<script type="module" src="/src/main.tsx"></script>`
3. Transpiles main.tsx and all imports
4. Bundles everything together
5. Serves on http://localhost:5173

---

## Development vs Production

### Development Mode (`npm run dev`)
- Fast HMR (Hot Module Replacement)
- Source maps for debugging
- React.StrictMode runs effects twice
- Detailed error messages
- No code optimization

### Production Build (`npm run build`)
- Code minification
- Tree shaking (removes unused code)
- Code splitting
- Optimized bundle size
- React.StrictMode has no effect
- Source maps optional

---

## Error Handling

### Current Behavior:
```typescript
if (!rootElement) {
  throw new Error('Root element not found...');
}
```

If root element is missing, app throws immediately with clear error message.

### Future Enhancement:
```typescript
if (!rootElement) {
  // Create fallback UI
  document.body.innerHTML = `
    <div style="padding: 20px; color: red; font-family: sans-serif;">
      <h1>Fatal Error</h1>
      <p>Root element not found. Please check index.html.</p>
    </div>
  `;
  throw new Error('Root element not found');
}
```

---

## Testing Considerations

### Unit Testing (Vitest)
```typescript
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { App } from './App';

describe('main.tsx integration', () => {
  it('renders App component', () => {
    const { container } = render(<App />);
    expect(container).toBeTruthy();
  });
});
```

### E2E Testing (Playwright)
```typescript
test('app loads successfully', async ({ page }) => {
  await page.goto('http://localhost:5173');
  await expect(page.locator('#root')).toBeVisible();
});
```

---

## Progressive Web App (PWA) Support

### Service Worker Registration
If we want PWA features (offline support, install prompt), add to main.tsx:

```typescript
// After root.render()
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js')
      .then(registration => console.log('SW registered:', registration))
      .catch(error => console.log('SW registration failed:', error));
  });
}
```

### Current Status:
- PWA service worker exists in `/public/sw.js`
- Not automatically registered (manual opt-in)
- Can be enabled if offline editing is desired

---

## Performance Optimization

### Code Splitting (Future)
```typescript
import { lazy, Suspense } from 'react';

const App = lazy(() => import('./App'));

root.render(
  <React.StrictMode>
    <Suspense fallback={<div>Loading...</div>}>
      <App />
    </Suspense>
  </React.StrictMode>
);
```

Benefits:
- Faster initial load
- App.tsx loaded asynchronously
- Shows loading state while loading

---

## TypeScript Configuration

main.tsx relies on `tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "ES2020",
    "useDefineForClassFields": true,
    "lib": ["ES2020", "DOM", "DOM.Iterable"],
    "module": "ESNext",
    "skipLibCheck": true,
    "moduleResolution": "bundler",
    "allowImportingTsExtensions": true,
    "resolveJsonModule": true,
    "isolatedModules": true,
    "noEmit": true,
    "jsx": "react-jsx",
    "strict": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "noFallthroughCasesInSwitch": true
  },
  "include": ["src"],
  "references": [{ "path": "./tsconfig.node.json" }]
}
```

Key settings:
- `"jsx": "react-jsx"` - Modern JSX transform (no need to import React in every file)
- `"strict": true` - Enables all strict type checking
- `"moduleResolution": "bundler"` - Works with Vite bundler

---

## Dependencies

### Required in package.json:
```json
{
  "dependencies": {
    "react": "^18.2.0",
    "react-dom": "^18.2.0"
  },
  "devDependencies": {
    "@types/react": "^18.2.0",
    "@types/react-dom": "^18.2.0",
    "@vitejs/plugin-react": "^4.2.0",
    "typescript": "^5.3.0",
    "vite": "^5.0.0"
  }
}
```

---

## Common Issues & Solutions

### Issue 1: "Root element not found"
**Cause:** index.html missing `<div id="root"></div>`
**Solution:** Add root div to index.html

### Issue 2: "Cannot find module './App'"
**Cause:** App.tsx doesn't export properly
**Solution:** Ensure App.tsx has `export const App = () => {...}`

### Issue 3: CSS not loading
**Cause:** Import path incorrect
**Solution:** Verify `import './styles/app.css'` path is correct

### Issue 4: StrictMode double-rendering
**Cause:** React.StrictMode intentionally runs effects twice in dev
**Solution:** This is normal behavior, only happens in development

### Issue 5: Vite not finding main.tsx
**Cause:** index.html script tag path wrong
**Solution:** Use `<script type="module" src="/src/main.tsx"></script>`

---

## Migration Notes

### From Create React App:
**Old (CRA):**
```typescript
import ReactDOM from 'react-dom';
ReactDOM.render(<App />, document.getElementById('root'));
```

**New (React 18 + Vite):**
```typescript
import ReactDOM from 'react-dom/client';
const root = ReactDOM.createRoot(document.getElementById('root')!);
root.render(<App />);
```

### From Webpack:
- Change import paths to Vite conventions
- Update vite.config.ts instead of webpack.config.js
- Use Vite's `import.meta.env` instead of `process.env`

---

## Environment Variables

### Vite Environment Variables
Access in code:
```typescript
const isDev = import.meta.env.DEV;
const isProd = import.meta.env.PROD;
const baseUrl = import.meta.env.BASE_URL;
```

Define in `.env`:
```
VITE_APP_TITLE=PdfEditor
VITE_API_URL=https://api.example.com
```

Access:
```typescript
const apiUrl = import.meta.env.VITE_API_URL;
```

---

## Summary

### What main.tsx Does:
1. ✅ Imports React and ReactDOM
2. ✅ Imports App component
3. ✅ Imports global CSS
4. ✅ Finds root DOM element
5. ✅ Creates React root
6. ✅ Renders App in StrictMode

### What main.tsx Does NOT Do:
1. ❌ Business logic (lives in App.tsx)
2. ❌ State management (lives in App.tsx)
3. ❌ Component definitions (live in components/)
4. ❌ Routing (not needed - single page app)
5. ❌ API calls (handled by components)

---

## Next Steps After Documentation

1. ✅ Created main.tsx structure document
2. ✅ Created App.tsx structure document
3. ⏳ Validate index.html has required structure
4. ⏳ Verify all imports are correct
5. ⏳ Write clean main.tsx (very simple)
6. ⏳ Write clean App.tsx following blueprint
7. ⏳ Test build and run

---

**End of main.tsx Structure Blueprint**
