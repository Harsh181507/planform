import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { InjectModel, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { MetricsService } from './metrics.service';

const KEEP_DAYS = 30, MAX_PER_MINUTE = 60, MAX_BROWSER_KINDS = 300;

/** One document per kind of error, with a count. Enough to see what breaks, without a separate service to run. */
@Schema({ collection: 'errorevents' })
export class ErrorEvent {
  @Prop({ type: String, required: true, unique: true }) fingerprint!: string;
  @Prop({ type: String, required: true }) source!: 'api' | 'browser';
  @Prop({ type: String, required: true }) message!: string;
  @Prop({ type: String, default: '' }) stack!: string;
  @Prop({ type: String, default: '' }) where!: string;
  @Prop({ type: String, default: null }) requestId!: string | null;
  @Prop({ type: Number, default: 0 }) count!: number;
  @Prop({ type: Date, required: true }) firstSeen!: Date;
  @Prop({ type: Date, required: true }) lastSeen!: Date;
}
export const ErrorEventSchema = SchemaFactory.createForClass(ErrorEvent);
ErrorEventSchema.index({ lastSeen: 1 }, { expireAfterSeconds: KEEP_DAYS * 24 * 3600 });

/** Emails, long ids, numbers and query strings are taken out: they identify people and split one error into many. */
export const scrub = (s: string) => s
  .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '<email>').replace(/\?[^\s)'"]*/g, '').replace(/\b[0-9a-f]{16,}\b/gi, '<id>')
  .replace(/\b[0-9a-f]{8}-[0-9a-f-]{27}\b/gi, '<id>');

@Injectable()
export class ErrorTracker {
  private readonly log = new Logger('Errors');
  private window = 0;
  private inWindow = 0;
  constructor(@InjectModel(ErrorEvent.name) private readonly events: Model<ErrorEvent>, private readonly metrics: MetricsService) {}

  /** Never throws: reporting a failure must not become another one. */
  async record(e: { source: 'api' | 'browser'; message: string; stack?: string; where?: string; requestId?: string }): Promise<void> {
    this.metrics.error(e.source);
    const minute = Math.floor(Date.now() / 60_000);
    if (minute !== this.window) { this.window = minute; this.inWindow = 0; }
    if (++this.inWindow > MAX_PER_MINUTE) return;
    try {
      const message = scrub(e.message).slice(0, 500), stack = scrub(e.stack ?? '').slice(0, 4000), where = scrub(e.where ?? '').slice(0, 200);
      const frame = stack.split('\n').find((l) => /^\s+at /.test(l) && !l.includes('node_modules')) ?? '';
      const fingerprint = createHash('sha256').update([e.source, message.replace(/\d+/g, '#'), frame.replace(/:\d+:\d+/g, '')].join('\n')).digest('hex').slice(0, 32);
      const now = new Date();
      const known = await this.events.updateOne({ fingerprint }, { $inc: { count: 1 }, $set: { lastSeen: now, stack, where, requestId: e.requestId ?? null } });
      if (known.matchedCount) return;
      // Anyone can send browser errors, so they may not fill the database with invented ones.
      if (e.source === 'browser' && (await this.events.countDocuments({ source: 'browser' })) >= MAX_BROWSER_KINDS) return;
      await this.events.updateOne(
        { fingerprint }, { $inc: { count: 1 }, $set: { lastSeen: now, stack, where, requestId: e.requestId ?? null }, $setOnInsert: { source: e.source, message, firstSeen: now } },
        { upsert: true },
      );
    } catch (err) {
      this.log.warn(`not recorded: ${err instanceof Error ? err.message : err}`);
    }
  }

  list(limit = 50) {
    return this.events.find().sort({ lastSeen: -1 }).limit(limit).lean();
  }
}
