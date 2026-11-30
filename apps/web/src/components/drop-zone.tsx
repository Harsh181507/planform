'use client';
import { ACCEPTED_BY_SOURCE, acceptAttribute, FILE_KINDS, type SourceType } from '@planform/contracts';
import { Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { cn } from '@/lib/cn';
import { Button } from './ui/button';

export function DropZone({ source, onFiles }: { source: SourceType; onFiles: (f: File[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const formats = ACCEPTED_BY_SOURCE[source].map((m) => FILE_KINDS[m].label).join(', ');
  return (
    <div
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }}
      onDrop={(e) => { e.preventDefault(); setOver(false); onFiles([...e.dataTransfer.files]); }}
      className={cn('grid justify-items-center gap-3 rounded-md border border-dashed border-line-strong px-6 py-10 text-center transition-colors', over && 'border-trace bg-panel')}
    >
      <p className="text-lg">{source === 'FLOOR_PLAN' ? 'Drop your floor plan here' : 'Drop your room photos here'}</p>
      <p className="max-w-[52ch] text-sm text-muted">
        {formats}.{' '}
        {source === 'ROOM_PHOTOS' ? 'Take overlapping photos from several corners of the room. Every wall should appear in at least two.' : 'A drawing with at least one written dimension works best.'}
      </p>
      <Button onClick={() => input.current?.click()}><Upload />Choose files</Button>
      <input ref={input} type="file" multiple hidden accept={acceptAttribute(source)} data-testid="file-input"
        onChange={(e) => { onFiles([...(e.target.files ?? [])]); e.target.value = ''; }} />
    </div>
  );
}
