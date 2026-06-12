"use client";

import { useRef, useState, useEffect, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Crop, RotateCcw, Check, ZoomIn, Maximize2 } from "lucide-react";

interface ROI {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Props {
  imageSrc: string;           // URL or object URL of the frame
  onConfirm: (roi: ROI) => void;
  onCancel: () => void;
}

const MAX_W = 1100;
const MAX_H = 620;

export function ROIPicker({ imageSrc, onConfirm, onCancel }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [start, setStart] = useState({ x: 0, y: 0 });
  const [rect, setRect] = useState<ROI | null>(null);      // in canvas pixels
  // The portion of the NATURAL image currently shown on the canvas.
  // Zooming = shrinking this region; coordinates always map back to natural pixels.
  const [view, setView] = useState<ROI | null>(null);
  const [zoomed, setZoomed] = useState(false);

  // Fit a natural-image region onto the canvas
  const fitCanvas = useCallback((region: ROI) => {
    const canvas = canvasRef.current;
    const img = imageRef.current;
    if (!canvas || !img) return;
    const ratio = Math.min(MAX_W / region.width, MAX_H / region.height, 4);
    canvas.width = Math.round(region.width * ratio);
    canvas.height = Math.round(region.height * ratio);
    const ctx = canvas.getContext("2d")!;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(img, region.x, region.y, region.width, region.height, 0, 0, canvas.width, canvas.height);
  }, []);

  // Load image
  useEffect(() => {
    const img = new Image();
    img.onload = () => {
      imageRef.current = img;
      const full = { x: 0, y: 0, width: img.naturalWidth, height: img.naturalHeight };
      setView(full);
      setZoomed(false);
      setRect(null);
      fitCanvas(full);
    };
    img.src = imageSrc;
  }, [imageSrc, fitCanvas]);

  // canvas px → natural px for the current view
  const toNatural = useCallback((r: ROI): ROI => {
    const canvas = canvasRef.current;
    if (!canvas || !view) return r;
    const sx = view.width / canvas.width;
    const sy = view.height / canvas.height;
    return {
      x: Math.round(view.x + r.x * sx),
      y: Math.round(view.y + r.y * sy),
      width: Math.round(r.width * sx),
      height: Math.round(r.height * sy),
    };
  }, [view]);

  const redraw = useCallback((r: ROI | null) => {
    const canvas = canvasRef.current;
    const img = imageRef.current;
    if (!canvas || !img || !view) return;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(img, view.x, view.y, view.width, view.height, 0, 0, canvas.width, canvas.height);
    if (r) {
      // Dim outside
      ctx.fillStyle = "rgba(0,0,0,0.45)";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      // Re-draw selected portion bright
      const n = toNatural(r);
      ctx.drawImage(img, n.x, n.y, n.width, n.height, r.x, r.y, r.width, r.height);
      // Red border + handles
      ctx.strokeStyle = "#ef4444";
      ctx.lineWidth = 2;
      ctx.strokeRect(r.x, r.y, r.width, r.height);
      ctx.fillStyle = "#ef4444";
      [[r.x, r.y], [r.x + r.width, r.y], [r.x, r.y + r.height], [r.x + r.width, r.y + r.height]].forEach(([cx, cy]) => {
        ctx.fillRect(cx - 4, cy - 4, 8, 8);
      });
      ctx.font = "bold 12px monospace";
      ctx.fillText(`x:${n.x} y:${n.y} w:${n.width} h:${n.height}`, r.x + 4, Math.max(r.y - 6, 14));
    }
  }, [view, toNatural]);

  const getPos = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const bounds = canvas.getBoundingClientRect();
    return {
      x: Math.round((e.clientX - bounds.left) * (canvas.width / bounds.width)),
      y: Math.round((e.clientY - bounds.top) * (canvas.height / bounds.height)),
    };
  };

  const onMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const pos = getPos(e);
    setStart(pos);
    setDrawing(true);
    setRect(null);
  };

  const onMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!drawing) return;
    const pos = getPos(e);
    const r = normalizeRect(start.x, start.y, pos.x, pos.y);
    setRect(r);
    redraw(r);
  };

  const onMouseUp = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!drawing) return;
    setDrawing(false);
    const pos = getPos(e);
    const r = normalizeRect(start.x, start.y, pos.x, pos.y);
    if (r.width > 8 && r.height > 8) {
      setRect(r);
      redraw(r);
    } else {
      setRect(null);
      redraw(null);
    }
  };

  const handleZoomIn = () => {
    if (!rect) return;
    // Zoom into the selection with breathing room around it
    const n = toNatural(rect);
    const img = imageRef.current!;
    const padX = Math.max(20, Math.round(n.width * 0.35));
    const padY = Math.max(20, Math.round(n.height * 0.35));
    const rx = Math.max(0, n.x - padX);
    const ry = Math.max(0, n.y - padY);
    const region = {
      x: rx,
      y: ry,
      width: Math.min(img.naturalWidth - rx, n.width + padX * 2),
      height: Math.min(img.naturalHeight - ry, n.height + padY * 2),
    };
    setView(region);
    setZoomed(true);
    setRect(null);
    requestAnimationFrame(() => fitCanvas(region));
  };

  const handleResetView = () => {
    const img = imageRef.current;
    if (!img) return;
    const full = { x: 0, y: 0, width: img.naturalWidth, height: img.naturalHeight };
    setView(full);
    setZoomed(false);
    setRect(null);
    requestAnimationFrame(() => fitCanvas(full));
  };

  const handleConfirm = () => {
    if (!rect) return;
    onConfirm(toNatural(rect));
  };

  const natural = rect ? toNatural(rect) : null;

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 text-xs text-slate-500">
        <Crop className="h-3.5 w-3.5 text-red-500" />
        <span>
          Drag a <span className="text-red-500 font-semibold">red box</span> around the counter.
          Too small to see? Draw a rough box, then click <span className="font-semibold text-blue-600">Zoom In</span> and draw precisely.
          {zoomed && <span className="ml-1 text-blue-600 font-semibold">(zoomed view)</span>}
        </span>
      </div>

      <div className="rounded-lg overflow-auto border border-slate-200 bg-black max-h-[660px]">
        <canvas
          ref={canvasRef}
          onMouseDown={onMouseDown}
          onMouseMove={onMouseMove}
          onMouseUp={onMouseUp}
          className="cursor-crosshair max-w-full block"
          style={{ userSelect: "none" }}
        />
      </div>

      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="text-xs text-slate-400">
          {natural
            ? `Selected: x=${natural.x}, y=${natural.y}, w=${natural.width}, h=${natural.height}`
            : "No selection yet"}
        </div>
        <div className="flex gap-2 flex-wrap">
          {rect && !zoomed && (
            <Button variant="outline" size="sm" onClick={handleZoomIn} className="border-blue-300 text-blue-600 hover:bg-blue-50">
              <ZoomIn className="h-3.5 w-3.5 mr-1" /> Zoom In
            </Button>
          )}
          {zoomed && (
            <Button variant="outline" size="sm" onClick={handleResetView}>
              <Maximize2 className="h-3.5 w-3.5 mr-1" /> Full View
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={() => { setRect(null); redraw(null); }}>
            <RotateCcw className="h-3.5 w-3.5 mr-1" /> Reset
          </Button>
          <Button variant="outline" size="sm" onClick={onCancel}>Cancel</Button>
          <Button size="sm" disabled={!rect} onClick={handleConfirm} className="bg-red-500 hover:bg-red-600 text-white">
            <Check className="h-3.5 w-3.5 mr-1" /> Use this ROI
          </Button>
        </div>
      </div>
    </div>
  );
}

function normalizeRect(x1: number, y1: number, x2: number, y2: number): ROI {
  return {
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    width: Math.abs(x2 - x1),
    height: Math.abs(y2 - y1),
  };
}
