'use client';
import { useRef, useState, PointerEvent } from 'react';
import { BeforeAfterCaption } from './before-after-caption';
import { BeforeAfterImage } from './before-after-image';

const SIZES = '(max-width: 768px) 100vw, 50vw';

export function BeforeAfterSlider({ antes, depois, titulo, tipoServico, cidade, priority }: {
  antes: string; depois: string; titulo: string;
  tipoServico?: string | null; cidade?: string | null; priority?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState(50);
  const [dragging, setDragging] = useState(false);

  function updateFromClientX(clientX: number) {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect) return;
    const p = ((clientX - rect.left) / rect.width) * 100;
    setPos(Math.max(0, Math.min(100, p)));
  }

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    (e.target as Element).setPointerCapture(e.pointerId);
    setDragging(true);
    updateFromClientX(e.clientX);
    e.stopPropagation();
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    updateFromClientX(e.clientX);
    e.stopPropagation();
  };
  const onUp = (e: PointerEvent<HTMLDivElement>) => {
    setDragging(false);
    (e.target as Element).releasePointerCapture?.(e.pointerId);
  };

  return (
    <div
      ref={ref}
      data-slider
      className="relative aspect-[4/3] w-full overflow-hidden rounded-xl bg-neutral-100 select-none touch-pan-y"
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
    >
      <BeforeAfterImage src={depois} alt={`${titulo} — after`} fill sizes={SIZES}
           className="object-cover" priority={priority} draggable={false} />
      <BeforeAfterImage src={antes} alt={`${titulo} — before`} fill sizes={SIZES}
           className="object-cover"
           style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }}
           draggable={false} />
      <span className="absolute left-3 top-3 rounded-full bg-black/60 px-2 py-0.5 text-xs text-white backdrop-blur">Before</span>
      <span className="absolute right-3 top-3 rounded-full bg-black/60 px-2 py-0.5 text-xs text-white backdrop-blur">After</span>
      <div className="absolute inset-y-0 pointer-events-none" style={{ left: `${pos}%` }}>
        <div className="h-full w-0.5 -translate-x-1/2 bg-white/90 shadow" />
        <div className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow w-10 h-10 flex items-center justify-center">
          <span className="text-neutral-700 text-sm">↔</span>
        </div>
      </div>
      <BeforeAfterCaption titulo={titulo} tipoServico={tipoServico} cidade={cidade} />
    </div>
  );
}
