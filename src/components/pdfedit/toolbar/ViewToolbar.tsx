'use client';

// View tab toolbar. Split verbatim from Toolbars.tsx (tech-debt #4).
// No-repeat mandate (audit duplicate #1, Task 92 revision): page navigation,
// zoom −/%/+, Fit width and 1:1 live ONLY on the STATUS BAR — this tab keeps
// the layout controls that have no status-bar home (sidecar, scroll mode,
// two-page spread, reflow view, theme).

import { BookOpen, BookOpenText, Droplets, PanelLeft } from 'lucide-react';
import { store, useAppStore } from '@/state/store';
import { Dropdown } from './shared';

export function ViewToolbar() {
  const { viewMode, theme, sidebarOpen, twoPage, reflowOpen } = useAppStore();
  return (
    <div className="toolbar" role="toolbar" aria-label="View tools">
      <div className="toolbar-group">
        <button
          className={`tool-btn ${sidebarOpen ? 'active' : ''}`}
          onClick={store.toggleSidebar}
          title="Pin/unpin the page sidecar — in flex mode it stays hidden and peeks when the pointer nears the left edge (P)"
          aria-label="Toggle page sidecar"
        >
          <PanelLeft size={15} /> Pages
        </button>
      </div>
      <div className="toolbar-group">
        <button
          className={`tool-btn ${viewMode === 'single' ? 'active' : ''}`}
          onClick={() => store.setViewMode('single')}
        >
          Single page
        </button>
        <button
          className={`tool-btn ${viewMode === 'continuous' ? 'active' : ''}`}
          onClick={() => store.setViewMode('continuous')}
        >
          Continuous
        </button>
        {/* Task 93: book spread — pairs pages (2,3), (4,5)… with the cover
            alone, in both scroll modes. Fit width on the status bar fits the
            SPREAD while this is on. */}
        <button
          className={`tool-btn ${twoPage ? 'active' : ''}`}
          onClick={store.toggleTwoPage}
          title="Two-page book view — pair pages side by side (cover page alone, then 2·3, 4·5 …)"
          aria-pressed={twoPage}
          data-testid="toggle-two-page"
        >
          <BookOpen size={14} /> Two pages
        </button>
      </div>
      <div className="toolbar-group">
        {/* Task 93: reflow reading column — extracts the pages' text into a
            single reflowable view (font size + width adjustable). Reading
            aid only: editing stays on the page canvas. */}
        <button
          className={`tool-btn ${reflowOpen ? 'active' : ''}`}
          onClick={store.toggleReflow}
          title="Reflow view — read the document as one reflowable text column"
          aria-pressed={reflowOpen}
          data-testid="toggle-reflow"
        >
          <BookOpenText size={14} /> Reflow
        </button>
      </div>
      <div className="toolbar-group">
        <Dropdown label="Theme" icon={<Droplets size={14} />}>
          {(close) =>
            (['light', 'sepia', 'nordic', 'dark', 'oled'] as const).map((t) => (
              <button
                key={t}
                className={theme === t ? 'active' : ''}
                onClick={() => {
                  store.setTheme(t);
                  close();
                }}
              >
                <Droplets size={13} /> {t[0].toUpperCase() + t.slice(1)}
              </button>
            ))
          }
        </Dropdown>
      </div>
    </div>
  );
}
