import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import { NestFactory } from '@nestjs/core';

/** docker compose exec api node dist/cli.js <command>. For whoever runs the server: there is no web page for this. */
const HELP = `reset-password <email>   New random password, shown once. Ends every session.
end-sessions <email>     Signs an account out everywhere.
errors [count]           Latest kinds of errors.
storage                  Space used by uploaded files.`;

async function main() {
  const [command, arg] = process.argv.slice(2);
  // No background work and no metrics port in this second process.
  process.env.RECONCILE_INTERVAL_MS = '0';
  process.env.METRICS_PORT = '0';
  const { AppModule } = await import('./app.module');
  const { AuthService } = await import('./auth/auth.service');
  const { SessionService } = await import('./auth/session.service');
  const { ErrorTracker } = await import('./metrics/error-tracker');
  const { Storage } = await import('./storage/storage');
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  try {
    const user = async () => {
      const u = arg ? await app.get(AuthService).findByEmail(arg) : null;
      if (!u) throw new Error('No account has that email');
      return u.id as string;
    };
    if (command === 'reset-password') {
      const id = await user(), password = randomBytes(15).toString('base64url');
      await app.get(AuthService).setPassword(id, password);
      await app.get(SessionService).endAll(id);
      console.log(`New password: ${password}\nAsk the person to change it after signing in.`);
    } else if (command === 'end-sessions') {
      await app.get(SessionService).endAll(await user());
      console.log('Signed out everywhere.');
    } else if (command === 'errors') {
      for (const e of await app.get(ErrorTracker).list(Math.min(500, Number(arg) || 20))) {
        console.log(`${e.lastSeen.toISOString()}  ${String(e.count).padStart(5)}x  ${e.source}  ${e.where}  ${e.message}${e.requestId ? `  request ${e.requestId}` : ''}`);
      }
    } else if (command === 'storage') {
      const s = await app.get(Storage).space();
      console.log(`${(s.free / 1e9).toFixed(1)} GB free of ${(s.total / 1e9).toFixed(1)} GB`);
    } else {
      console.log(HELP);
      process.exitCode = command ? 1 : 0;
    }
  } finally {
    await app.close();
  }
}
main().then(() => process.exit(process.exitCode ?? 0), (e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
