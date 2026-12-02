import * as fs from 'fs';
import * as path from 'path';

/**
 * Deploy-time list of inactive opportunities.
 *
 * Runs at the start of every CDK synth/deploy (bin/app.ts), BEFORE any Lambda is bundled: reads the
 * opportunity assets (venues / events / clubs / routes JSON) and writes every `active: false` record
 * as "{type}#{id}" to app/shared/assets/inactive-opportunities.generated.ts, which esbuild then bundles into
 * the Lambdas. The wishlist API uses it to hide saved items whose opportunity has been deactivated
 * (see WishlistService.getEnrichedItems) — a family can have saved it while it was still live.
 *
 * The file is committed and only changes when the data does (no timestamp), so a deploy without
 * data changes leaves no diff.
 */
const ASSETS_DIR = path.join(__dirname, '../../..', 'app', 'shared', 'assets');
export const INACTIVE_OPPORTUNITIES_FILE = path.join(ASSETS_DIR, 'inactive-opportunities.generated.ts');

const SOURCES = [
  ['venue', 'venues.json'],
  ['event', 'events.json'],
  ['club', 'clubs.json'],
  ['route', 'routes.json'],
] as const;

export function writeInactiveOpportunityList(): string[] {
  const keys: string[] = [];
  for (const [type, file] of SOURCES) {
    const records = JSON.parse(fs.readFileSync(path.join(ASSETS_DIR, file), 'utf8')) as { id?: string; active?: unknown }[];
    for (const r of records) {
      if (r.id && r.active === false) keys.push(`${type}#${r.id}`);
    }
  }
  keys.sort();

  // A .ts module (not .json): the app tsconfig has no resolveJsonModule, and esbuild bundles it as-is.
  const next =
    '// GENERATED at deploy by cdk/lib/utils/inactive-opportunities.ts from the opportunity assets — do not edit.\n' +
    '// Opportunities with `active: false`, as "{type}#{id}". Used by the wishlist API to hide them.\n' +
    `export const INACTIVE_OPPORTUNITY_KEYS: readonly string[] = ${JSON.stringify(keys, null, 2)};\n`;
  const current = fs.existsSync(INACTIVE_OPPORTUNITIES_FILE) ? fs.readFileSync(INACTIVE_OPPORTUNITIES_FILE, 'utf8') : '';
  if (next !== current) fs.writeFileSync(INACTIVE_OPPORTUNITIES_FILE, next);

  console.log(`Inactive opportunities: ${keys.length}${next !== current ? ' (list updated)' : ''}`);
  return keys;
}
