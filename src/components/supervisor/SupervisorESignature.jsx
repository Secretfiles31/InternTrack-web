import { useState, useEffect, useRef, useCallback } from 'react';
import { supabase } from '../../api/supabaseClient';
import { useToast } from '../common/ToastProvider';
import { validateImageFile } from '../../utils/fileValidation';
import {
  canvasToPngBlob,
  exportCanvasSignaturePng,
  loadImageFileToCanvas,
  removeBackgroundFromCanvas,
  uploadSignatureToStorage,
} from '../../utils/signatureProcessor';

const INK_COLORS = [
  { key: 'black', label: 'Black Ink', hex: '#0f172a', dot: 'bg-slate-900' },
  { key: 'blue', label: 'Blue Ink', hex: '#1e3a8a', dot: 'bg-blue-900' },
];

const PEN_SIZES = [
  { key: 'thin', label: 'Thin', width: 2.2 },
  { key: 'medium', label: 'Medium', width: 3.6 },
  { key: 'thick', label: 'Thick', width: 5.4 },
];

const CHECKERBOARD_STYLE = {
  backgroundColor: '#ffffff',
  backgroundImage:
    'linear-gradient(45deg, #e2e8f0 25%, transparent 25%), linear-gradient(-45deg, #e2e8f0 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #e2e8f0 75%), linear-gradient(-45deg, transparent 75%, #e2e8f0 75%)',
  backgroundSize: '16px 16px',
  backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0px',
};

const QUICK_SQL_SNIPPET = `ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS esign_url TEXT;
INSERT INTO storage.buckets (id, name, public) VALUES ('signatures', 'signatures', true) ON CONFLICT (id) DO UPDATE SET public = true;`;

function SupervisorESignature({ onNavigate, onSignatureSaved }) {
  const toast = useToast();

  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [userId, setUserId] = useState(null);
  const [savedUrl, setSavedUrl] = useState('');
  const [schemaMissing, setSchemaMissing] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);

  // Mode: 'draw' | 'upload'
  const [mode, setMode] = useState('draw');

  // Draw pad state
  const canvasRef = useRef(null);
  const strokesRef = useRef([]);
  const activeStrokeRef = useRef(null);
  const isDrawingRef = useRef(false);
  const [inkColor, setInkColor] = useState(INK_COLORS[0].hex);
  const [penWidth, setPenWidth] = useState(PEN_SIZES[1].width);
  const [hasStrokes, setHasStrokes] = useState(false);

  // Upload & background-removal state
  const fileInputRef = useRef(null);
  const sourceUploadCanvasRef = useRef(null);
  const processedCanvasRef = useRef(null);
  const [uploadedFileName, setUploadedFileName] = useState('');
  const [uploadPreviewUrl, setUploadPreviewUrl] = useState('');
  const [removeBg, setRemoveBg] = useState(true);
  const [cutoff, setCutoff] = useState(205);
  const [darkenInk, setDarkenInk] = useState(false);
  const [isProcessingUpload, setIsProcessingUpload] = useState(false);

  const loadExistingSignature = useCallback(async () => {
    setIsLoading(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      setUserId(user.id);

      const { data, error } = await supabase
        .from('profiles')
        .select('esign_url')
        .eq('id', user.id)
        .single();

      if (error) {
        const msg = (error.message || '').toLowerCase();
        if (error.code === '42703' || error.code === 'PGRST204' || msg.includes('esign_url')) {
          setSchemaMissing(true);
          setSavedUrl('');
          return;
        }
        throw error;
      }

      setSchemaMissing(false);
      setSavedUrl(data?.esign_url || '');
    } catch (err) {
      toast.error(err?.message || 'Unable to load your saved e-signature.');
    } finally {
      setIsLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    const timer = setTimeout(() => { loadExistingSignature(); }, 0);
    return () => clearTimeout(timer);
  }, [loadExistingSignature]);

  // Smoothly redraw all strokes onto transparent canvas
  const redrawPad = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const allStrokes = activeStrokeRef.current
      ? [...strokesRef.current, activeStrokeRef.current]
      : strokesRef.current;

    allStrokes.forEach((stroke) => {
      const pts = stroke.points;
      if (!pts || pts.length === 0) return;

      ctx.strokeStyle = stroke.color;
      ctx.fillStyle = stroke.color;
      ctx.lineWidth = stroke.width;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      if (pts.length === 1) {
        ctx.beginPath();
        ctx.arc(pts[0].x, pts[0].y, stroke.width / 2, 0, Math.PI * 2);
        ctx.fill();
        return;
      }

      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length - 1; i += 1) {
        const midX = (pts[i].x + pts[i + 1].x) / 2;
        const midY = (pts[i].y + pts[i + 1].y) / 2;
        ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
      }
      const last = pts[pts.length - 1];
      ctx.lineTo(last.x, last.y);
      ctx.stroke();
    });
  }, []);

  const getPointerCoords = (e) => {
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) * canvas.width) / (rect.width || 1),
      y: ((e.clientY - rect.top) * canvas.height) / (rect.height || 1),
    };
  };

  const handlePointerDown = (e) => {
    if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture?.(e.pointerId);

    const pt = getPointerCoords(e);
    isDrawingRef.current = true;
    activeStrokeRef.current = {
      color: inkColor,
      width: penWidth,
      points: [pt],
    };
    redrawPad();
  };

  const handlePointerMove = (e) => {
    if (!isDrawingRef.current || !activeStrokeRef.current) return;
    const pt = getPointerCoords(e);
    const pts = activeStrokeRef.current.points;
    const prev = pts[pts.length - 1];
    const dist = Math.hypot(pt.x - prev.x, pt.y - prev.y);
    if (dist < 1.2) return;
    pts.push(pt);
    redrawPad();
  };

  const finishStroke = (e) => {
    if (!isDrawingRef.current || !activeStrokeRef.current) return;
    canvasRef.current?.releasePointerCapture?.(e.pointerId);
    strokesRef.current = [...strokesRef.current, activeStrokeRef.current];
    activeStrokeRef.current = null;
    isDrawingRef.current = false;
    setHasStrokes(strokesRef.current.length > 0);
    redrawPad();
  };

  const handleUndo = () => {
    if (strokesRef.current.length === 0) return;
    strokesRef.current = strokesRef.current.slice(0, -1);
    setHasStrokes(strokesRef.current.length > 0);
    redrawPad();
  };

  const handleClearPad = () => {
    strokesRef.current = [];
    activeStrokeRef.current = null;
    isDrawingRef.current = false;
    setHasStrokes(false);
    redrawPad();
  };

  const applyUploadProcessing = (sourceCanvas, nextOpts) => {
    if (!sourceCanvas) return;
    const { canvas: trimmed, dataUrl } = removeBackgroundFromCanvas(sourceCanvas, nextOpts);
    processedCanvasRef.current = trimmed;
    setUploadPreviewUrl(dataUrl);
  };

  const handleFileSelected = async (file) => {
    if (!file) return;
    const check = validateImageFile(file);
    if (!check.valid) {
      toast.error(check.error);
      return;
    }

    setIsProcessingUpload(true);
    try {
      const { canvas } = await loadImageFileToCanvas(file, 1200);
      sourceUploadCanvasRef.current = canvas;
      setUploadedFileName(file.name);
      applyUploadProcessing(canvas, { removeBackground: removeBg, cutoff, darkenInk });
    } catch (err) {
      toast.error(err?.message || 'Could not process the uploaded image.');
    } finally {
      setIsProcessingUpload(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleRemoveBgToggle = (checked) => {
    setRemoveBg(checked);
    applyUploadProcessing(sourceUploadCanvasRef.current, {
      removeBackground: checked,
      cutoff,
      darkenInk,
    });
  };

  const handleCutoffChange = (nextCutoff) => {
    setCutoff(nextCutoff);
    applyUploadProcessing(sourceUploadCanvasRef.current, {
      removeBackground: removeBg,
      cutoff: nextCutoff,
      darkenInk,
    });
  };

  const handleDarkenInkToggle = (checked) => {
    setDarkenInk(checked);
    applyUploadProcessing(sourceUploadCanvasRef.current, {
      removeBackground: removeBg,
      cutoff,
      darkenInk: checked,
    });
  };

  const handleClearUpload = () => {
    sourceUploadCanvasRef.current = null;
    processedCanvasRef.current = null;
    setUploadedFileName('');
    setUploadPreviewUrl('');
  };

  const handleSaveSignature = async () => {
    if (!userId) {
      toast.error('Session expired. Please log in again.');
      return;
    }

    if (schemaMissing) {
      toast.error('Please run supabase_setup.sql in Supabase first so esign_url can be saved.');
      return;
    }

    setIsSaving(true);
    try {
      let pngBlob = null;

      if (mode === 'draw') {
        if (!canvasRef.current || strokesRef.current.length === 0) {
          toast.error('Please draw your signature first.');
          setIsSaving(false);
          return;
        }
        const exported = await exportCanvasSignaturePng(canvasRef.current);
        pngBlob = exported.blob;
      } else {
        if (!processedCanvasRef.current) {
          toast.error('Please choose a signature image first.');
          setIsSaving(false);
          return;
        }
        pngBlob = await canvasToPngBlob(processedCanvasRef.current);
      }

      if (!pngBlob) {
        toast.error('Your signature appears empty. Please try again.');
        setIsSaving(false);
        return;
      }

      const { publicUrl } = await uploadSignatureToStorage(supabase, userId, pngBlob, savedUrl);

      const { error: dbError } = await supabase
        .from('profiles')
        .update({ esign_url: publicUrl, updated_at: new Date().toISOString() })
        .eq('id', userId);

      if (dbError) {
        const msg = (dbError.message || '').toLowerCase();
        if (dbError.code === '42703' || dbError.code === 'PGRST204' || msg.includes('esign_url')) {
          setSchemaMissing(true);
          toast.error('Database column esign_url is missing. Please run the updated supabase_setup.sql.');
          return;
        }
        throw dbError;
      }

      setSavedUrl(publicUrl);
      onSignatureSaved && onSignatureSaved(publicUrl);
      handleClearPad();
      handleClearUpload();
      toast.success('Transparent e-signature saved to Supabase!');
    } catch (err) {
      toast.error(err?.message || 'Failed to save e-signature.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleRemoveSavedSignature = async () => {
    if (!userId || !savedUrl) return;
    setIsSaving(true);
    try {
      const match = savedUrl.match(/\/storage\/v1\/object\/public\/(signatures|avatars)\/(.+?)(?:\?.*)?$/);
      if (match) {
        const bucket = match[1];
        const path = decodeURIComponent(match[2]);
        if (path.startsWith(`${userId}/`)) {
          await supabase.storage.from(bucket).remove([path]).catch(() => {});
        }
      }

      const { error } = await supabase
        .from('profiles')
        .update({ esign_url: null, updated_at: new Date().toISOString() })
        .eq('id', userId);

      if (error) throw error;

      setSavedUrl('');
      onSignatureSaved && onSignatureSaved('');
      setIsDeleteModalOpen(false);
      toast.success('Saved e-signature removed.');
    } catch (err) {
      toast.error(err?.message || 'Failed to remove e-signature.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleCopySql = async () => {
    try {
      await navigator.clipboard.writeText(QUICK_SQL_SNIPPET);
      toast.success('SQL copied to clipboard.');
    } catch {
      toast.error('Could not copy SQL automatically.');
    }
  };

  const canSave = mode === 'draw' ? hasStrokes : Boolean(uploadPreviewUrl);

  return (
    <div className="px-4 md:px-8 py-6 flex flex-col gap-6 animate-fade-in max-w-5xl mx-auto w-full">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 pb-1">
        <div>
          <h2 className="text-xl sm:text-2xl font-semibold text-slate-900 tracking-tight">E-Signature</h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Optionally draw or upload your signature with no background. If saved, you can choose whether to attach it when approving student journals.
          </p>
        </div>

        <div className="flex items-center gap-1.5 text-sm font-normal text-slate-500">
          <button
            onClick={() => onNavigate && onNavigate('Dashboard')}
            className="text-emerald-600 hover:text-emerald-700 hover:underline cursor-pointer"
          >
            Dashboard
          </button>
          <span className="text-slate-400">/</span>
          <span className="text-slate-600">E-Signature</span>
        </div>
      </div>

      {/* Missing SQL schema alert */}
      {schemaMissing && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-amber-900">Supabase setup required before saving</h3>
            <p className="text-xs text-amber-800 mt-0.5 leading-relaxed">
              The <code className="px-1 py-0.5 rounded bg-amber-100 font-mono">esign_url</code> column is not in your{' '}
              <code className="px-1 py-0.5 rounded bg-amber-100 font-mono">profiles</code> table yet. Run{' '}
              <code className="px-1 py-0.5 rounded bg-amber-100 font-mono">supabase_setup.sql</code> in Supabase SQL Editor, then refresh.
            </p>
          </div>
          <button
            type="button"
            onClick={handleCopySql}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white shrink-0 cursor-pointer"
          >
            Copy Quick SQL
          </button>
        </div>
      )}

      {/* Currently Saved Signature */}
      <div className="bg-white rounded-xl border border-slate-200/80 p-5 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-2.5">
            <h3 className="text-sm font-semibold text-slate-900">Current Saved E-Signature</h3>
            {savedUrl ? (
              <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200">
                No Background PNG
              </span>
            ) : (
              <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-slate-100 text-slate-500 border border-slate-200">
                Not Set Yet
              </span>
            )}
          </div>

          {savedUrl && (
            <div className="flex items-center gap-2">
              <a
                href={savedUrl}
                target="_blank"
                rel="noopener noreferrer"
                download="supervisor-esign.png"
                className="px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 transition-colors"
              >
                Download PNG
              </a>
              <button
                type="button"
                onClick={() => setIsDeleteModalOpen(true)}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold text-rose-600 bg-rose-50 border border-rose-200 hover:bg-rose-100 transition-colors cursor-pointer"
              >
                Remove
              </button>
            </div>
          )}
        </div>

        {isLoading ? (
          <div className="h-32 flex items-center justify-center">
            <div className="w-6 h-6 border-2 border-slate-200 border-t-emerald-600 rounded-full animate-spin" />
          </div>
        ) : savedUrl ? (
          <div
            style={CHECKERBOARD_STYLE}
            className="rounded-xl border border-slate-200 min-h-[140px] p-6 flex flex-col items-center justify-center relative"
          >
            <img
              src={savedUrl}
              alt="Saved supervisor e-signature"
              className="max-h-32 max-w-full object-contain select-none"
            />
            <span className="mt-3 text-[11px] font-medium text-slate-500 bg-white/90 px-2.5 py-0.5 rounded-full border border-slate-200">
              Checkerboard pattern confirms transparent background
            </span>
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 py-8 px-4 text-center">
            <p className="text-xs font-semibold text-slate-700">No e-signature saved yet</p>
            <p className="text-xs text-slate-500 mt-1">
              Use the pad below to draw your signature or upload a photo — we automatically remove the background.
            </p>
          </div>
        )}
      </div>

      {/* Create / Replace E-Signature Card */}
      <div className="bg-white rounded-xl border border-slate-200/80 p-5 shadow-xs flex flex-col gap-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              {savedUrl ? 'Replace E-Signature' : 'Add Your E-Signature'}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Choose whether to sign directly on screen or upload an image file.
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs font-medium self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setMode('draw')}
              className={`px-3.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                mode === 'draw' ? 'bg-white text-slate-900 shadow-xs font-semibold' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Draw Signature
            </button>
            <button
              type="button"
              onClick={() => setMode('upload')}
              className={`px-3.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                mode === 'upload' ? 'bg-white text-slate-900 shadow-xs font-semibold' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Upload Image
            </button>
          </div>
        </div>

        {mode === 'draw' ? (
          <div className="flex flex-col gap-4">
            {/* Pad controls */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-4">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium text-slate-500">Ink:</span>
                  {INK_COLORS.map((c) => (
                    <button
                      key={c.key}
                      type="button"
                      onClick={() => setInkColor(c.hex)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                        inkColor === c.hex
                          ? 'bg-emerald-50 border-emerald-500 text-emerald-800'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <span className={`w-2.5 h-2.5 rounded-full ${c.dot}`} />
                      {c.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-medium text-slate-500 mr-0.5">Size:</span>
                  {PEN_SIZES.map((s) => (
                    <button
                      key={s.key}
                      type="button"
                      onClick={() => setPenWidth(s.width)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                        penWidth === s.width
                          ? 'bg-emerald-50 border-emerald-500 text-emerald-800'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={!hasStrokes}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                >
                  Undo
                </button>
                <button
                  type="button"
                  onClick={handleClearPad}
                  disabled={!hasStrokes}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                >
                  Clear
                </button>
              </div>
            </div>

            {/* Transparent Draw Canvas over subtle checkerboard */}
            <div
              style={CHECKERBOARD_STYLE}
              className="relative w-full h-60 sm:h-64 rounded-xl border-2 border-dashed border-slate-300 overflow-hidden select-none"
            >
              {!hasStrokes && (
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-slate-400">
                  <p className="text-sm font-medium text-slate-500">Sign here using your mouse, touchpad, or finger</p>
                  <p className="text-[11px] text-slate-400 mt-1">Exported automatically with no background (transparent PNG)</p>
                </div>
              )}

              <div className="pointer-events-none absolute inset-x-10 bottom-10 border-b border-slate-300/80" />

              <canvas
                ref={canvasRef}
                width={800}
                height={260}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={finishStroke}
                onPointerCancel={finishStroke}
                style={{ touchAction: 'none' }}
                className="relative z-10 w-full h-full cursor-crosshair block"
              />
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              onChange={(e) => handleFileSelected(e.target.files?.[0])}
              className="hidden"
            />

            {!uploadedFileName ? (
              <div
                onClick={() => !isProcessingUpload && fileInputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const dropped = e.dataTransfer?.files?.[0];
                  if (dropped) handleFileSelected(dropped);
                }}
                className="rounded-xl border-2 border-dashed border-emerald-300 bg-emerald-50/40 hover:bg-emerald-50 transition-colors p-8 text-center cursor-pointer"
              >
                <div className="w-11 h-11 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto mb-3">
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
                  </svg>
                </div>
                <p className="text-sm font-semibold text-slate-800">
                  {isProcessingUpload ? 'Removing background...' : 'Click to choose a signature photo or drag it here'}
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  Supports PNG, JPG, or WebP. White paper backgrounds are automatically removed.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-5 gap-4 items-start">
                {/* Preview */}
                <div className="lg:col-span-3 flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-700 truncate">
                      Preview (Transparent Background){uploadedFileName ? ` — ${uploadedFileName}` : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="text-xs font-semibold text-emerald-700 hover:underline cursor-pointer shrink-0"
                    >
                      Choose another file
                    </button>
                  </div>
                  <div
                    style={CHECKERBOARD_STYLE}
                    className="rounded-xl border border-slate-200 min-h-[190px] p-6 flex items-center justify-center"
                  >
                    {uploadPreviewUrl ? (
                      <img
                        src={uploadPreviewUrl}
                        alt="Transparent e-signature preview"
                        className="max-h-36 max-w-full object-contain"
                      />
                    ) : (
                      <p className="text-xs text-slate-600 bg-white/90 px-3 py-2 rounded-lg border border-slate-200 text-center max-w-xs">
                        No ink detected at this cleanup strength. Move the slider right toward &ldquo;Keep light ink&rdquo; or uncheck background removal.
                      </p>
                    )}
                  </div>
                </div>

                {/* Background Removal Controls */}
                <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-slate-50 p-4 flex flex-col gap-3.5">
                  <h4 className="text-xs font-semibold text-slate-800">Background Cleanup</h4>

                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={removeBg}
                      onChange={(e) => handleRemoveBgToggle(e.target.checked)}
                      className="mt-0.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                    />
                    <span className="text-xs text-slate-700 leading-snug">
                      <strong>Remove white / paper background</strong>
                      <span className="block text-[11px] text-slate-500 mt-0.5">
                        Makes the area around your handwriting 100% transparent.
                      </span>
                    </span>
                  </label>

                  {removeBg && (
                    <div>
                      <div className="flex items-center justify-between text-[11px] text-slate-600 mb-1">
                        <span>Cleanup strength</span>
                        <span className="font-semibold">{Math.round(((250 - cutoff) / 110) * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={140}
                        max={242}
                        step={2}
                        value={cutoff}
                        onChange={(e) => handleCutoffChange(Number(e.target.value))}
                        className="w-full accent-emerald-600 cursor-pointer"
                      />
                      <div className="flex justify-between text-[10px] text-slate-400 mt-0.5">
                        <span>More background removed</span>
                        <span>Keep light ink</span>
                      </div>
                    </div>
                  )}

                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={darkenInk}
                      onChange={(e) => handleDarkenInkToggle(e.target.checked)}
                      className="mt-0.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                    />
                    <span className="text-xs text-slate-700 leading-snug">
                      <strong>Make ink crisp black</strong>
                      <span className="block text-[11px] text-slate-500 mt-0.5">
                        Helpful if your uploaded photo looks faint or gray.
                      </span>
                    </span>
                  </label>

                  <button
                    type="button"
                    onClick={handleClearUpload}
                    className="mt-1 px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600 bg-white border border-slate-200 hover:bg-slate-100 cursor-pointer"
                  >
                    Clear Image
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Footer Save Row */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-100">
          <p className="text-xs text-slate-500">
            Saved as a trimmed transparent PNG in Supabase Storage for weekly student journals.
          </p>
          <button
            type="button"
            onClick={handleSaveSignature}
            disabled={isSaving || !canSave}
            className="px-5 py-2.5 rounded-lg text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 shadow-xs transition-colors disabled:opacity-50 cursor-pointer shrink-0"
          >
            {isSaving ? 'Saving E-Signature...' : savedUrl ? 'Update E-Signature' : 'Save E-Signature'}
          </button>
        </div>
      </div>

      {/* Confirm Remove Modal */}
      {isDeleteModalOpen && (
        <div className="fixed inset-0 bg-slate-950/40 backdrop-blur-xs z-50 flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-xs p-6 text-center">
            <h3 className="text-base font-bold text-slate-900 mb-1">Remove E-Signature?</h3>
            <p className="text-xs text-slate-500 mb-5 leading-relaxed">
              This will delete your saved signature image from Supabase Storage. You can always draw or upload a new one anytime.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setIsDeleteModalOpen(false)}
                className="flex-1 py-2 rounded-xl text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleRemoveSavedSignature}
                disabled={isSaving}
                className="flex-1 py-2 rounded-xl text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
              >
                {isSaving ? 'Removing...' : 'Remove'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default SupervisorESignature;
