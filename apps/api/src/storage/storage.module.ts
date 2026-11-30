import { Global, Module } from '@nestjs/common';
import { ENV, type Env } from '../config/env';
import { LocalStorage } from './local-storage';
import { Storage } from './storage';

@Global()
@Module({
  providers: [{ provide: Storage, inject: [ENV], useFactory: (env: Env) => new LocalStorage(env.STORAGE_ROOT) }],
  exports: [Storage],
})
export class StorageModule {}
