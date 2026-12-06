import { useEffect, useRef, useState } from 'react';
import { getDefaultDocxPreviewZoom, renderDocxPreview, triggerBlobDownload } from '../../utils/docxGenerator';

function PerformanceDocxPreviewModal({ isOpen, blob, title, record, onClose }) {
  const [zoom, setZoom] = useState(getDefaultDocxPreviewZoom);
  const [prevIsOpen, setPrevIsOpen] = useState(isOpen);
  const previewRef = useRef(null);

  if (isOpen && !prevIsOpen) {
    setPrevIsOpen(true);
    setZoom(getDefaultDocxPreviewZoom());
  } else if (!isOpen && prevIsOpen) {
    setPrevIsOpen(false);
  }

  useEffect(() => {
    if (!isOpen || !blob || !previewRef.current) return;
    const container = previewRef.current;
    renderDocxPreview(blob, container).catch(() => {
      container.innerHTML =
        '<p style="padding:24px;text-align:center;color:#64748b;font-size:12px">Could not render document preview.</p>';
    });
  }, [isOpen, blob]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[110] flex flex-col bg-[#f1f3f4] animate-fade-in">
      <div className="bg-white border-b border-slate-200 px-3 sm:px-4 py-2 flex items-center gap-3 shrink-0 flex-wrap">
        <button
          type="button"
          onClick={() => {
            setZoom(100);
            onClose && onClose();
          }}
          title="Close"
          className="p-2 rounded-full text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
        <div className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-xs">
          <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
          </svg>
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-slate-900 truncate">{title || 'Performance_Rating.docx'}</p>
          <p className="text-[11px] text-slate-500 truncate">
            {record?.student_name} &middot; {record?.course || 'OJT Intern'}
            {Number(record?.overall_average || 0) > 0
              ? ` · Overall Avg: ${Number(record.overall_average).toFixed(2)} (${record.descriptive_rating})`
              : ''}
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            if (blob) {
              triggerBlobDownload(blob, title || 'Performance_Rating.docx');
            }
          }}
          style={{ backgroundColor: '#1e293b', color: '#ffffff' }}
          className="px-4 py-2 rounded-full text-xs font-semibold shadow-2xs hover:brightness-95 transition-all shrink-0 cursor-pointer"
        >
          Download .docx
        </button>
      </div>

      {/* Zoom Bar */}
      <div className="bg-white border-b border-slate-200 px-4 py-1.5 flex items-center justify-center gap-1 shrink-0">
        <button
          type="button"
          onClick={() => setZoom((z) => Math.max(30, z - 10))}
          title="Zoom out"
          className="w-8 h-8 rounded-md text-slate-600 hover:bg-slate-100 text-lg leading-none cursor-pointer"
        >
          &minus;
        </button>
        <button
          type="button"
          onClick={() => setZoom(getDefaultDocxPreviewZoom())}
          title="Reset zoom"
          className="min-w-[56px] h-8 px-2 rounded-md text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
        >
          {zoom}%
        </button>
        <button
          type="button"
          onClick={() => setZoom((z) => Math.min(200, z + 10))}
          title="Zoom in"
          className="w-8 h-8 rounded-md text-slate-600 hover:bg-slate-100 text-lg leading-none cursor-pointer"
        >
          +
        </button>
      </div>

      <div className="flex-1 overflow-auto custom-scrollbar">
        <div ref={previewRef} className="rating-word-preview" style={{ zoom: zoom / 100 }} />
        <style>{`
          .rating-word-preview .docx-wrapper { background: #e2e8f0; padding: 32px 16px 48px; display: flex; flex-direction: column; align-items: center; }
          @media (max-width: 767px) { .rating-word-preview .docx-wrapper { padding: 12px 6px 24px; } }
          .rating-word-preview .docx-wrapper > section.docx { margin-bottom: 24px; background: #ffffff; border: 1px solid #cbd5e1; box-shadow: 0 4px 16px rgba(15,23,42,0.12); border-radius: 4px; }
          .rating-word-preview .docx table { border-collapse: collapse; }
          .rating-word-preview .docx img { vertical-align: bottom; max-width: none; }
          .rating-word-preview .docx-wrapper > section.docx:not(:first-child) table:last-of-type p { margin-top: 0 !important; margin-bottom: 0 !important; line-height: 1.05 !important; position: relative; z-index: 1; }
          .rating-word-preview .docx-wrapper > section.docx:not(:first-child) table:last-of-type img { position: relative !important; top: 16px !important; z-index: 0; }
        `}</style>
      </div>
    </div>
  );
}

export default PerformanceDocxPreviewModal;
