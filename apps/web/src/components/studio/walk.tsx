'use client';
import { PLAYER, walk, walkColliders } from '@planform/scene-geometry';
import { useFrame, useThree } from '@react-three/fiber';
import type { Vec2 } from '@planform/scene-schema';
import { useEffect, useMemo, useRef } from 'react';
import { useScene } from '@/lib/scene-store';

/** Shared with the map, which shows where you are and can move you. Kept out of React: it changes every frame. */
export const player = { at: [0, 0] as Vec2, yaw: 0, placed: '' };

const SPEED = 1.9, RUN = 3.6, TURN = 1.8, LOOK = 0.0022, MAX_PITCH = 1.45;
const KEYS: Record<string, string> = { KeyW: 'f', ArrowUp: 'f', KeyS: 'b', ArrowDown: 'b', KeyA: 'l', KeyD: 'r', ArrowLeft: 'tl', ArrowRight: 'tr', KeyQ: 'tl', KeyE: 'tr', ShiftLeft: 'run', ShiftRight: 'run' };

export function Walk({ start }: { start: Vec2 }) {
  const scene = useScene((s) => s.scene!);
  const colliders = useMemo(() => walkColliders(scene), [scene]);
  const camera = useThree((s) => s.camera), gl = useThree((s) => s.gl);
  const held = useRef(new Set<string>()), pitch = useRef(0);

  useEffect(() => {
    if (player.placed !== scene.metadata.projectId) {
      // Nudged out of anything standing there.
      player.at = walk(start, [0.001, 0], colliders);
      player.yaw = 0;
      player.placed = scene.metadata.projectId;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const el = gl.domElement, keys = held.current;
    const typing = (e: KeyboardEvent) => (e.target as HTMLElement).closest?.('input, select, textarea, [role=dialog]');
    const down = (e: KeyboardEvent) => {
      const k = KEYS[e.code];
      if (!k || typing(e) || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      keys.add(k);
    };
    const up = (e: KeyboardEvent) => { const k = KEYS[e.code]; if (k) keys.delete(k); };
    const clear = () => keys.clear();
    let dragging = false;
    const look = (dx: number, dy: number) => {
      player.yaw -= dx * LOOK;
      pitch.current = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, pitch.current - dy * LOOK));
    };
    // Without pointer lock, as on touch screens, dragging looks around.
    const pd = (e: PointerEvent) => { dragging = true; if (e.pointerType === 'mouse') void Promise.resolve(el.requestPointerLock?.()).catch(() => undefined); };
    const pm = (e: PointerEvent) => { if (document.pointerLockElement === el || dragging) look(e.movementX, e.movementY); };
    const pu = () => { dragging = false; };
    addEventListener('keydown', down);
    addEventListener('keyup', up);
    addEventListener('blur', clear);
    el.addEventListener('pointerdown', pd);
    addEventListener('pointermove', pm);
    addEventListener('pointerup', pu);
    return () => {
      removeEventListener('keydown', down);
      removeEventListener('keyup', up);
      removeEventListener('blur', clear);
      el.removeEventListener('pointerdown', pd);
      removeEventListener('pointermove', pm);
      removeEventListener('pointerup', pu);
      if (document.pointerLockElement === el) document.exitPointerLock();
      clear();
    };
  }, [gl]);

  useFrame((_, delta) => {
    // A stalled tab must not turn into one enormous step.
    const dt = Math.min(delta, 0.1), k = held.current, on = (c: string) => (k.has(c) ? 1 : 0);
    player.yaw += (on('tl') - on('tr')) * TURN * dt;
    const f = on('f') - on('b'), s = on('r') - on('l'), n = Math.hypot(f, s);
    if (n) {
      const v = ((on('run') ? RUN : SPEED) * dt) / n, sin = Math.sin(player.yaw), cos = Math.cos(player.yaw);
      // Facing -Z at zero, turning left as yaw grows.
      player.at = walk(player.at, [(-sin * f + cos * s) * v, (-cos * f - sin * s) * v], colliders);
    }
    camera.position.set(player.at[0], PLAYER.eye, player.at[1]);
    camera.rotation.set(pitch.current, player.yaw, 0, 'YXZ');
  });
  return null;
}
