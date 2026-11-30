import { z } from 'zod';

/** Zod 4 numbers already reject NaN and Infinity. */
export const num = z.number();
export const positive = num.positive();
export const unit = num.min(0).max(1);

/** Largest coordinate the scene accepts, in meters. Guards against unit mistakes such as millimeters. */
export const MAX_COORD = 2000;
export const coord = num.min(-MAX_COORD).max(MAX_COORD);

export const vec2 = z.tuple([coord, coord]);
export const vec3 = z.tuple([coord, coord, coord]);
export const polygon = z.array(vec2).min(3).max(2000);
export type Vec2 = z.infer<typeof vec2>;
export type Vec3 = z.infer<typeof vec3>;

export const id = (kind: string) => z.string().regex(new RegExp(`^${kind}_[0-9a-z]{16,32}$`), `expected ${kind}_<id>`);

export const SOURCES = ['measured', 'calibrated', 'user', 'estimated', 'default'] as const;
export const measured = (value: z.ZodNumber = num) => z.strictObject({ value, source: z.enum(SOURCES), confidence: unit });
export type Measured = z.infer<ReturnType<typeof measured>>;

export const isEstimate = (m: Measured) => m.source === 'estimated' || m.source === 'default';

/** How an element came to exist. */
export const provenance = z.strictObject({
  origin: z.enum(['plan-cv', 'plan-cad', 'photo-single', 'photo-multi', 'user', 'design-ai', 'template']),
  assetId: z.string().max(64).optional(),
  confidence: unit,
  /** Set when a person edited or confirmed the element. */
  confirmed: z.boolean().default(false),
});

export const color = z.string().regex(/^#[0-9a-f]{6}$/i);
