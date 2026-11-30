'use client';
import { useEffect, useMemo } from 'react';
import { EdgesGeometry, type BufferGeometry } from 'three';

export function Outline({ geometry }: { geometry: BufferGeometry }) {
  const edges = useMemo(() => new EdgesGeometry(geometry, 20), [geometry]);
  useEffect(() => () => edges.dispose(), [edges]);
  return <lineSegments geometry={edges} raycast={() => null} renderOrder={2}><lineBasicMaterial color="#e4cb8c" depthTest={false} /></lineSegments>;
}
