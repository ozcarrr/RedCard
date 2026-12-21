import type pg from 'pg';
import type { Config } from './config.ts';

/** Dependencies handed to every router factory. */
export interface AppContext {
  config: Config;
  db: pg.Pool;
}
