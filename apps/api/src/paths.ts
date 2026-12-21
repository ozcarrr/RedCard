// Filesystem locations shared by the API. Resolved relative to this file so they
// work both on the host (repo checkout) and in the Docker image, where the repo
// layout is kept under /app (apps/api/src, packages/seed, challenges).
import path from 'node:path';

/** Repository root (…/apps/api/src → …). */
export const REPO_ROOT = path.resolve(import.meta.dirname, '../../..');

/** Committed seed package: data/*.json and badges/*.svg. */
export const SEED_DIR = path.resolve(process.env.SEED_DIR ?? path.join(REPO_ROOT, 'packages/seed'));
export const SEED_DATA_DIR = path.join(SEED_DIR, 'data');
export const SEED_BADGES_DIR = path.join(SEED_DIR, 'badges');

/** Challenge definitions (challenges/*.yaml). */
export const CHALLENGES_DIR = path.resolve(process.env.CHALLENGES_DIR ?? path.join(REPO_ROOT, 'challenges'));
