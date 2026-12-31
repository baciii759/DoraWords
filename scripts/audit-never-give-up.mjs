import { DatabaseSync } from "node:sqlite";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { qualifiesNeverGiveUp, NEVER_GIVE_UP_MIN } from "../server/achievements.mjs";

// Read one snapshot across all dates. Daily totals and in-progress rounds
// cannot prove the count at the moment of a single practice win.
export function auditNeverGiveUp(db) {
  const result = { minimum: NEVER_GIVE_UP_MIN, awarded: 0, verified: 0,
    unverified: 0, belowMinimum: 0, missingAward: 0 };
  const evidence = db.prepare(`SELECT 1 FROM sqlite_schema
    WHERE type='table' AND name='achievement_long_wins'`).get();
  const wins = evidence ? "SELECT player, guesses FROM achievement_long_wins"
    : "SELECT NULL AS player, NULL AS guesses WHERE 0";
  const rows = db.prepare(`
    WITH badges AS (SELECT player FROM player_achievements WHERE achievement='never-give-up')
    SELECT b.player, w.guesses FROM badges b FULL JOIN (${wins}) w ON w.player=b.player`);
  for (const {player, guesses} of rows.iterate()) {
    if (player === null) {
      if (qualifiesNeverGiveUp(guesses)) result.missingAward++;
      continue;
    }
    result.awarded++;
    if (guesses === null) result.unverified++;
    else if (qualifiesNeverGiveUp(guesses)) result.verified++;
    else result.belowMinimum++;
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  if (process.argv.length !== 3) throw Error("Usage: node scripts/audit-never-give-up.mjs DATABASE");
  const db = new DatabaseSync(process.argv[2], { readOnly: true });
  try {
    db.exec("BEGIN");
    const result = auditNeverGiveUp(db);
    console.log(JSON.stringify(result));
    if (result.belowMinimum || result.missingAward) process.exitCode = 1;
  } finally {
    db.close();
  }
}
