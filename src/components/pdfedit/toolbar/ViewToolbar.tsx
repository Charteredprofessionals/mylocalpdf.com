'use client';

// View tab toolbar. Split verbatim from Toolbars.tsx (tech-debt #4).

import { Droplets, Eye, Minus, PanelLeft, Plus } from 'lucide-react';
import { store, useAppStore } from '@/state/store';
import { Dropdown } from './shared';

export function ViewToolbar() {
  const { zoom, viewMode, theme, sidebarOpen } = useAppStore();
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
        <button className="tool-btn" onClick={store.zoomOut} title="Zoom out (Ctrl+-)" aria-label="Zoom out">
          <Minus size={15} />
        </button>
        <span className="zoom-value" aria-live="polite">{Math.round(zoom * 100)}%</span>
        <button className="tool-btn" onClick={store.zoomIn} title="Zoom in (Ctrl+=)" aria-label="Zoom in">
          <Plus size={15} />
        </button>
        <button
          className="tool-btn"
          onClick={() => store.fitWidth(window.innerWidth - 260)}
          title="Fit width"
        >
          <Eye size={15} /> Fit width
        </button>
        <button className="tool-btn" onClick={() => store.setZoom(1)} title="Actual size (Ctrl+0)">
          1:1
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
