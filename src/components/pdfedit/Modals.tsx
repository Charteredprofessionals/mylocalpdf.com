'use client';

// Modal switcher — renders the active modal from store.modal.
// Task 51: every modal is next/dynamic — the modal tree statically linked the
// pdf-lib engine chain (merge/split/extract/compress/protect/OCR), which put
// ~half the app bundle into first load for UI the user opens rarely. Chunks
// now load when a modal first opens.

import dynamic from 'next/dynamic';
import { useAppStore } from '@/state/store';

const SignatureModal = dynamic(() => import('./modals/SignatureModal').then((m) => ({ default: m.SignatureModal })));
const SettingsModal = dynamic(() => import('./modals/SettingsModal').then((m) => ({ default: m.SettingsModal })));
const ImageToPdfModal = dynamic(() => import('./modals/DocumentModals').then((m) => ({ default: m.ImageToPdfModal })));
const MergeModal = dynamic(() => import('./modals/DocumentModals').then((m) => ({ default: m.MergeModal })));
const QuickMergeModal = dynamic(() => import('./modals/DocumentModals').then((m) => ({ default: m.QuickMergeModal })));
const PageReorganizerModal = dynamic(() => import('./modals/DocumentModals').then((m) => ({ default: m.PageReorganizerModal })));
const SigWarningModal = dynamic(() => import('./modals/DocumentModals').then((m) => ({ default: m.SigWarningModal })));
const BatesModal = dynamic(() => import('./modals/ProtectModals').then((m) => ({ default: m.BatesModal })));
const LinkModal = dynamic(() => import('./modals/ProtectModals').then((m) => ({ default: m.LinkModal })));
const TextExtractModal = dynamic(() => import('./modals/ProtectModals').then((m) => ({ default: m.TextExtractModal })));
const WatermarkModal = dynamic(() => import('./modals/ProtectModals').then((m) => ({ default: m.WatermarkModal })));
const AdvancedOcrModal = dynamic(() => import('./modals/ProtectModals').then((m) => ({ default: m.AdvancedOcrModal })));
const RedactConfirmModal = dynamic(() => import('./modals/ProtectModals').then((m) => ({ default: m.RedactConfirmModal })));
const PreflightModal = dynamic(() => import('./modals/ProtectModals').then((m) => ({ default: m.PreflightModal })));
const ScanCleanupModal = dynamic(() => import('./modals/ProtectModals').then((m) => ({ default: m.ScanCleanupModal })));
const VerifySigModal = dynamic(() => import('./modals/ProtectModals').then((m) => ({ default: m.VerifySigModal })));
const DscModal = dynamic(() => import('./modals/DscModal').then((m) => ({ default: m.DscModal })));
const CompressModal = dynamic(() => import('./modals/AdvancedModals').then((m) => ({ default: m.CompressModal })));
const ExtractImagesModal = dynamic(() => import('./modals/AdvancedModals').then((m) => ({ default: m.ExtractImagesModal })));
const HeaderFooterModal = dynamic(() => import('./modals/AdvancedModals').then((m) => ({ default: m.HeaderFooterModal })));
const PasswordModal = dynamic(() => import('./modals/AdvancedModals').then((m) => ({ default: m.PasswordModal })));
const ProtectModal = dynamic(() => import('./modals/AdvancedModals').then((m) => ({ default: m.ProtectModal })));
const SplitModal = dynamic(() => import('./modals/AdvancedModals').then((m) => ({ default: m.SplitModal })));
const FormatsModal = dynamic(() => import('./modals/FormatsModal').then((m) => ({ default: m.FormatsModal })));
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
    case 'sigwarning':
      return <SigWarningModal />;
    case 'merge':
      return <MergeModal />;
    case 'quickmerge':
      return <QuickMergeModal />;
    // U-08 — the dead 'extract' case was removed: SplitModal carries its own
    // extract mode, so nothing ever set modal='extract'.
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
    case 'redactconfirm':
      // Task 90 — save-time confirmation when redaction boxes will burn in
      return <RedactConfirmModal />;
    case 'scanclean':
      // Task 91 — Protect → Clean Scan (deskew / whiten / binarize)
      return <ScanCleanupModal />;
    case 'verifysig':
      // Task 91 — Protect → Verify DSC (signature verification panel)
      return <VerifySigModal />;
    case 'preflight':
      return <PreflightModal />;
    case 'dsc':
      return <DscModal />;
    default: {
      // Exhaustiveness guard: a new ModalId without a case here is a
      // compile error (build runs with ignoreBuildErrors=false).
      const _exhaustive: never = modal;
      void _exhaustive;
      return null;
    }
  }
}
