import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Download, Share2, X } from 'lucide-react';
import { renderShareCardBlob } from '../lib/shareCard';
import type { RoomState } from '../types/game';
import './Lobby.css';
import './TableView.css';

export interface ShareCardSheetProps {
  open: boolean;
  room: RoomState;
  onClose: () => void;
}

export function ShareCardSheet({ open, room, onClose }: ShareCardSheetProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [rendering, setRendering] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    if (open) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }
    let cancelled = false;
    let objectUrl: string | null = null;
    setRendering(true);
    setError(null);

    renderShareCardBlob(room)
      .then((rendered) => {
        if (cancelled) {
          return;
        }
        objectUrl = URL.createObjectURL(rendered);
        setBlob(rendered);
        setPreviewUrl(objectUrl);
        setRendering(false);
      })
      .catch((err) => {
        if (cancelled) {
          return;
        }
        setError(err instanceof Error ? err.message : 'Unable to generate share card.');
        setRendering(false);
      });

    return () => {
      cancelled = true;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [open, room]);

  async function handleShare() {
    if (!blob) {
      return;
    }
    const filename = `monopoly-${room.meta.code.toLowerCase()}-result.png`;
    const file = new File([blob], filename, { type: 'image/png' });
    const nav = navigator as Navigator & {
      canShare?: (data: ShareData) => boolean;
      share?: (data: ShareData) => Promise<void>;
    };

    if (typeof nav.share === 'function' && (!nav.canShare || nav.canShare({ files: [file] }))) {
      try {
        await nav.share({
          files: [file],
          title: `Game Result #${room.meta.code}`,
        });
        return;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          return;
        }
      }
    }
    handleDownload();
  }

  function handleDownload() {
    if (!previewUrl) {
      return;
    }
    const link = document.createElement('a');
    link.href = previewUrl;
    link.download = `monopoly-${room.meta.code.toLowerCase()}-result.png`;
    link.click();
  }

  return (
    <dialog
      ref={dialogRef}
      className="share-dialog"
      aria-labelledby="share-card-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === dialogRef.current) {
          onClose();
        }
      }}
    >
      <div className="stack-md">
        <div className="row-between">
          <h2 id="share-card-title">Share Story card</h2>
          <button
            type="button"
            className="btn btn-ghost btn-compact"
            onClick={onClose}
            aria-label="Close share preview"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="share-card-preview-box">
          {rendering && <p className="text-sm text-muted">Generating 9:16 card…</p>}
          {!rendering && previewUrl && (
            <img
              src={previewUrl}
              alt={`Final game standings share card for room ${room.meta.code}`}
              className="share-card-preview-img"
            />
          )}
        </div>

        {error && (
          <div className="table-inline-alert" role="alert">
            <AlertTriangle size={16} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <div className="row-wrap">
          <button
            type="button"
            className="btn btn-primary"
            disabled={rendering || !blob}
            onClick={() => void handleShare()}
          >
            <Share2 size={18} aria-hidden="true" />
            <span>Share to Story</span>
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={rendering || !previewUrl}
            onClick={handleDownload}
          >
            <Download size={18} aria-hidden="true" />
            <span>Save PNG</span>
          </button>
        </div>
      </div>
    </dialog>
  );
}
