import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import type { DesignEngine } from '@planform/contracts';
import { interpret, intentJsonSchema, merge, parseIntent, systemPrompt, type DesignIntent, type Planned } from '@planform/design-engine';
import type { SceneDocument } from '@planform/scene-schema';
import { Worker } from 'node:worker_threads';
import { AppError } from '../common/errors';
import { ENV, type Env } from '../config/env';

const MAX_ANSWER = 64 * 1024;
const PLAN_TIMEOUT_MS = 25_000;
const MAX_PARALLEL = 2, MAX_WAITING = 8;

/** Request to intent, and intent to proposals. Nothing here can change a scene. */
@Injectable()
export class InterpreterService {
  private readonly log = new Logger('Design');
  private running = 0;
  private readonly waiting: (() => void)[] = [];
  constructor(@Inject(ENV) private readonly env: Env) {}

  async propose(prompt: string, scene: SceneDocument, roomId: string | null): Promise<{ engine: DesignEngine; intent: DesignIntent; planned: Planned }> {
    const model = this.env.DESIGN_LLM_URL ? await this.ask(prompt, scene.rooms.map((r) => r.name)) : null;
    const intent = model ? merge(model, interpret(prompt)) : null;
    const r = await this.plan({ prompt, intent, scene, roomId });
    return { engine: intent ? 'model' : 'rules', ...r };
  }

  private async plan(data: { prompt: string; intent: DesignIntent | null; scene: SceneDocument; roomId: string | null }) {
    if (this.running >= MAX_PARALLEL) {
      if (this.waiting.length >= MAX_WAITING) throw new AppError(HttpStatus.SERVICE_UNAVAILABLE, 'BUSY', 'Many designs are being made right now. Try again in a minute.');
      await new Promise<void>((go) => this.waiting.push(go));
    }
    this.running++;
    const worker = new Worker(require.resolve('@planform/design-engine/dist/worker.js'), { workerData: data, resourceLimits: { maxOldGenerationSizeMb: 256 } });
    let timer: NodeJS.Timeout | undefined;
    try {
      return await new Promise<{ intent: DesignIntent; planned: Planned }>((resolve, reject) => {
        timer = setTimeout(() => reject(new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'DESIGN_TIMEOUT', 'This took too long. Choose one room, or ask for less at once.')), PLAN_TIMEOUT_MS);
        worker.once('message', resolve);
        worker.once('error', reject);
        worker.once('exit', () => reject(new Error('The planner stopped without an answer')));
      });
    } finally {
      clearTimeout(timer);
      void worker.terminate();
      this.running--;
      this.waiting.shift()?.();
    }
  }

  /** An OpenAI-compatible server on this installation. Any failure means the built-in rules are used instead. */
  private async ask(prompt: string, rooms: string[]): Promise<DesignIntent | null> {
    try {
      const res = await fetch(`${this.env.DESIGN_LLM_URL!.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(this.env.DESIGN_LLM_TIMEOUT_MS),
        headers: { 'content-type': 'application/json', ...(this.env.DESIGN_LLM_KEY ? { authorization: `Bearer ${this.env.DESIGN_LLM_KEY}` } : {}) },
        body: JSON.stringify({
          model: this.env.DESIGN_LLM_MODEL, temperature: 0, max_tokens: 1200,
          messages: [{ role: 'system', content: systemPrompt(rooms) }, { role: 'user', content: prompt }],
          response_format: { type: 'json_schema', json_schema: { name: 'design_intent', strict: true, schema: intentJsonSchema() } },
        }),
      });
      if (!res.ok || !res.body) throw new Error(`status ${res.status}`);
      const chunks: Uint8Array[] = [];
      let size = 0;
      for await (const c of res.body as unknown as AsyncIterable<Uint8Array>) {
        size += c.length;
        if (size > MAX_ANSWER) throw new Error('answer too long');
        chunks.push(c);
      }
      const answer = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { choices?: { message?: { content?: unknown } }[] };
      const text = answer.choices?.[0]?.message?.content;
      const intent = typeof text === 'string' ? parseIntent(text) : null;
      if (!intent) throw new Error('answer is not a valid intent');
      return intent;
    } catch (e) {
      // Never the request itself. It is the user's.
      this.log.warn(`Language model not used: ${(e as Error).message}`);
      return null;
    }
  }
}
