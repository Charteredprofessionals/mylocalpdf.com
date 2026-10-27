'use client';

// Modal switcher — renders the active modal from store.modal.

import { useAppStore } from '@/state/store';
import { SignatureModal } from './modals/SignatureModal';
import { SettingsModal } from './modals/SettingsModal';
import {
  ExtractPagesModal,
  ImageToPdfModal,
  MergeModal,
  PageReorganizerModal,
} from './modals/DocumentModals';
import { BatesModal, LinkModal, TextExtractModal, WatermarkModal, AdvancedOcrModal, PreflightModal } from './modals/ProtectModals';
import {
  CompressModal,
  ExtractImagesModal,
  HeaderFooterModal,
  PasswordModal,
  ProtectModal,
  SplitModal,
} from './modals/AdvancedModals';
import { FormatsModal } from './modals/FormatsModal';
import { ScannedNotice } from './ScannedNotice';

export function Modals() {
  const { modal } = useAppStore();
  if (!modal) return null;
  switch (modal) {
    case 'signature':
      return <SignatureModal />;
    case 'settings':
      return <SettingsModal />;
    case 'reorganizer':
      return <PageReorganizerModal />;
    case 'merge':
      return <MergeModal />;
    case 'extract':
      return <ExtractPagesModal />;
    case 'split':
      return <SplitModal />;
    case 'compress':
      return <CompressModal />;
    case 'protect':
      return <ProtectModal />;
    case 'headerfooter':
      return <HeaderFooterModal />;
    case 'extractimages':
      return <ExtractImagesModal />;
    case 'password':
      return <PasswordModal />;
    case 'watermark':
      return <WatermarkModal />;
    case 'bates':
      return <BatesModal />;
    case 'link':
      return <LinkModal />;
    case 'textextract':
      return <TextExtractModal />;
    case 'imagetopdf':
      // Was missing before the R9 re-audit: the toolbar button set
      // store.modal = 'imagetopdf' but no modal ever rendered (default →
      // null) — the Image → PDF feature was unreachable from the UI.
      return <ImageToPdfModal />;
    case 'formats':
      return <FormatsModal />;
    case 'scanned':
      return <ScannedNotice />;
    case 'advancedocr':
      return <AdvancedOcrModal />;
    case 'preflight':
      return <PreflightModal />;
    default: {
      // Exhaustiveness guard: a new ModalId without a case here is a
      // compile error (build runs with ignoreBuildErrors=false).
      const _exhaustive: never = modal;
      void _exhaustive;
      return null;
    }
  }
}
