import type pg from 'pg';
import type { Config } from './config.ts';
import type { Clock } from './lib/season-clock.ts';

/** Dependencies handed to every router factory. */
export interface AppContext {
  config: Config;
  db: pg.Pool;
  /** Real-time source for the season clock; defaults to the system clock (tests inject one). */
  now?: Clock;
}
