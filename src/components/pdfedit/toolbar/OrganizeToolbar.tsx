'use client';

// Organize tab toolbar. Split verbatim from Toolbars.tsx (tech-debt #4).

import { Crop, Eye, FileOutput, Images, Scissors } from 'lucide-react';
import { store, useAppStore } from '@/state/store';
import { CropMarginsPanel } from '../CropMarginsPanel';
import { Dropdown } from './shared';

export function OrganizeToolbar() {
  const { currentPageIndex, pages } = useAppStore();
  const hasCrop = pages.some((p) => p.crop);
  return (
    <div className="toolbar" role="toolbar" aria-label="Organize tools">
      {/* No-repeat mandate (audit duplicates #2/#3/#4): insert blank, delete
          page and rotation live ONLY on the page bar (Viewport PageBar) —
          repeating them here duplicated the page-bar controls
          (user-reported). */}
      <div className="toolbar-group">
        <button className="tool-btn" onClick={() => store.openModal('reorganizer')}>
          <Eye size={15} /> Organize pages
        </button>
        <button className="tool-btn" onClick={() => store.openModal('merge')}>
          <Images size={15} /> Merge PDF
        </button>
        <button className="tool-btn" onClick={() => store.openModal('split')} title="Split into multiple PDFs (zip)">
          <Scissors size={15} /> Split PDF
        </button>
        <button className="tool-btn" onClick={() => store.openModal('compress')} title="Reduce file size">
          <FileOutput size={15} /> Compress
        </button>
        <Dropdown label="Crop margins" icon={<Crop size={15} />} active={hasCrop}>
          {(close) => <CropMarginsPanel currentPageIndex={currentPageIndex} onDone={close} />}
        </Dropdown>
        {hasCrop && (
          <button className="tool-btn" onClick={() => store.clearAllCrops()} title="Remove crop from all pages">
            <Crop size={15} /> Reset crop
          </button>
        )}
      </div>
    </div>
  );
}
