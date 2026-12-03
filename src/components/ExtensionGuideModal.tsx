import { Check, FolderOpen, Headphones, KeyRound, Terminal, X } from 'lucide-react';

interface ExtensionGuideModalProps {
  open: boolean;
  onClose: () => void;
}

export function ExtensionGuideModal({ open, onClose }: ExtensionGuideModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Chrome Extension Setup Guide"
    >
      <div className="w-full max-w-xl cr-card overflow-hidden">
        <div className="px-6 py-4 bg-[#FFF6A8] border-b-2 border-[#111111] flex items-center justify-between">
          <h2 className="font-heading text-xl font-bold text-[#111111]">
            Load the Chrome Extension
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close guide"
            className="w-10 h-10 inline-flex items-center justify-center rounded-full border-2 border-[#111111] bg-[#FFFFFF] hover:bg-[#FFE600] cursor-pointer"
          >
            <X className="w-4 h-4 text-[#111111]" />
          </button>
        </div>

        <div className="p-6 space-y-4 font-body text-[#111111]">
          <div className="flex items-start gap-3">
            <Terminal className="w-5 h-5 text-[#111111] shrink-0 mt-0.5" />
            <div>
              <p className="font-heading font-bold">1. Install and start the local server</p>
              <p className="text-sm mt-1">
                Run <code className="bg-[#FFF6A8] px-1.5 py-0.5 rounded">npm install</code>, add your
                key to <code className="bg-[#FFF6A8] px-1.5 py-0.5 rounded">.env</code>, then run{' '}
                <code className="bg-[#FFF6A8] px-1.5 py-0.5 rounded">npm run build && npm start</code>.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <KeyRound className="w-5 h-5 text-[#111111] shrink-0 mt-0.5" />
            <div>
              <p className="font-heading font-bold">2. Single API key setup</p>
              <p className="text-sm mt-1">
                Set <code className="bg-[#FFF6A8] px-1.5 py-0.5 rounded">GEMINI_API_KEY</code> in{' '}
                <code className="bg-[#FFF6A8] px-1.5 py-0.5 rounded">.env</code> (no other keys are
                needed). Models can be swapped anytime in{' '}
                <code className="bg-[#FFF6A8] px-1.5 py-0.5 rounded">models.config.json</code>.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <FolderOpen className="w-5 h-5 text-[#111111] shrink-0 mt-0.5" />
            <div>
              <p className="font-heading font-bold">3. Load unpacked in Chrome</p>
              <p className="text-sm mt-1">
                Open <code className="bg-[#FFF6A8] px-1.5 py-0.5 rounded">chrome://extensions</code>,
                enable <strong>Developer mode</strong>, click <strong>Load unpacked</strong>, and
                select the <code className="bg-[#FFF6A8] px-1.5 py-0.5 rounded">extension/</code>{' '}
                folder.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <Check className="w-5 h-5 text-[#111111] shrink-0 mt-0.5" />
            <div>
              <p className="font-heading font-bold">4. Open the Side Panel on BlueDot</p>
              <p className="text-sm mt-1">
                Visit any BlueDot lesson page and click the yellow Chidera-Odesigo toolbar icon.
              </p>
            </div>
          </div>

          <div className="cr-card-soft p-3.5 flex items-start gap-2.5 text-sm">
            <Headphones className="w-5 h-5 shrink-0 mt-0.5" />
            <span>
              <strong>Headphones recommended:</strong> Voice recognition runs with{' '}
              <code>echoCancellation</code> enabled; headphones keep TTS audio out of the mic.
            </span>
          </div>
        </div>

        <div className="px-6 py-4 border-t border-[#F2F2EE] flex justify-end">
          <button type="button" onClick={onClose} className="cr-btn-primary">
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
