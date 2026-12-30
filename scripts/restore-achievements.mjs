// Audit a pre-launch day against the original achievement backfill snapshot.
// Only the missing practice and unfinished daily counters are additive.
// Never replay a finish, an anonymous total, or an already imported day.
import { createHmac } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { ACHIEVEMENTS, cumulativeAwards } from "../server/achievements.mjs";
import { auditNeverGiveUp } from "./audit-never-give-up.mjs";
import { validLogin } from "../server/identity.mjs";

export function restoreAchievements(source, initial, target, day, apply = false) {
  const date = new Date(day + "T00:00:00Z");
  if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== day || !existsSync(target)) {
    throw Error("Invalid date or missing target");
  }
  const input = new DatabaseSync(source, { readOnly: true });
  let base, db;
  try {
    base = new DatabaseSync(initial, { readOnly: true });
    db = new DatabaseSync(target, { readOnly: !apply });
    input.exec("BEGIN");
    base.exec("BEGIN");
    db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000");
    db.exec(apply ? "BEGIN IMMEDIATE" : "BEGIN");
    const seed = conn => Buffer.from(conn.prepare("SELECT seed FROM identity_seed WHERE id=1").get().seed);
    const key = seed(input);
    const series = conn => Buffer.from(conn.prepare("SELECT secret FROM achievement_secret WHERE id=1").get().secret);
    if (!key.equals(seed(base)) || !key.equals(seed(db)) || !series(base).equals(series(db))) {
      throw Error("Unrelated snapshots");
    }
    const start = base.prepare(`SELECT min(day) day FROM (
      SELECT day FROM daily_practice UNION ALL SELECT day FROM attempts)`).get().day;
    if (!start || day >= start ||
        input.prepare("SELECT 1 FROM sqlite_schema WHERE name='achievement_profiles'").get() ||
        base.prepare("SELECT 1 FROM achievement_days WHERE day=? AND (practice_win OR NOT daily_win)").get(day)) {
      throw Error("Expected a missing pre-launch date");
    }
    // Aggregate counters cannot prove a long win. Report existing evidence
    // separately without granting or revoking this badge during a day import.
    const neverGiveUp = auditNeverGiveUp(db);
    if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name='achievement_imports'").get() &&
        db.prepare("SELECT 1 FROM achievement_imports WHERE day=?").get(day)) {
      return { day, alreadyImported: true, neverGiveUp };
    }
    const rows = input.prepare(`SELECT s.staffname,p.browser_key,r.guesses,r.wins,
      (SELECT count(*) FROM attempts t WHERE t.day=s.day AND t.player=s.player) AS pending
      FROM daily_staff s JOIN players p ON p.id=s.player
      LEFT JOIN daily_practice r ON r.day=s.day AND r.player=s.player
      WHERE s.day=?`).all(day);
    const lookup = conn => conn.prepare(`SELECT p.id,a.total_guesses,a.practice_wins,
      f.guesses finished,d.daily_win,d.practice_win,
      (SELECT count(*) FROM achievement_days WHERE player=p.id) days
      FROM players p JOIN achievement_profiles a ON a.player=p.id
      LEFT JOIN finishes f ON f.player=p.id AND f.day=$day
      LEFT JOIN achievement_days d ON d.player=p.id AND d.day=$day
      WHERE p.browser_key=$key`);
    const original = lookup(base), current = lookup(db);
    const has = db.prepare("SELECT 1 FROM player_achievements WHERE player=? AND achievement=?");
    const result = { day, neverGiveUp, applied: apply, players: 0, practice: 0, wins: 0, unfinished: 0,
      addedDays: 0, recipients: 0, badges: {}, points: 0, unverifiedLabels: 0 };
    const now = Date.now();
    for (const row of rows) {
      if (!validLogin(row.staffname) ||
          "staff:" + createHmac("sha256", key).update(row.staffname).digest("hex") !== row.browser_key) {
        result.unverifiedLabels++;
        continue;
      }
      const params = { day, key: row.browser_key };
      const before = original.get(params), player = current.get(params);
      if (!before || !player || before.finished !== player.finished ||
          Boolean(player.daily_win) !== Boolean(player.finished) || player.practice_win ||
          (!player.finished && player.daily_win !== null) ||
          player.total_guesses < before.total_guesses || player.practice_wins < before.practice_wins) {
        throw Error("Unexpected player history");
      }
      const practice = row.guesses ?? 0, wins = row.wins ?? 0;
      const unfinished = player.finished ? 0 : row.pending;
      if (![practice, wins, unfinished].every(n => Number.isSafeInteger(n) && n >= 0) || wins > practice) {
        throw Error("Invalid counters");
      }
      if (!practice && !unfinished) continue;
      result.players++;
      result.practice += practice;
      result.wins += wins;
      result.unfinished += unfinished;
      result.addedDays += Number(!player.finished);
      const grants = cumulativeAwards(player.total_guesses + practice + unfinished,
        player.practice_wins + wins, player.days + Number(!player.finished));
      if (unfinished) grants.push("daily-first");
      if (wins && player.finished) grants.push("double-line");
      if ([0, 6].includes(date.getUTCDay())) grants.push("weekend-player");
      const missing = grants.filter(id => !has.get(player.id, id));
      if (missing.length) result.recipients++;
      for (const id of missing) {
        result.badges[id] = (result.badges[id] ?? 0) + 1;
        result.points += ACHIEVEMENTS.find(a => a.id === id).points;
      }
      if (!apply) continue;
      db.prepare(`UPDATE achievement_profiles SET total_guesses=total_guesses+?,
        practice_wins=practice_wins+? WHERE player=?`).run(practice + unfinished, wins, player.id);
      db.prepare(`INSERT INTO achievement_days(player,day,participated,practice_win) VALUES(?,?,1,?)
        ON CONFLICT(player,day) DO UPDATE SET participated=1,practice_win=excluded.practice_win`)
        .run(player.id, day, Number(wins > 0));
      for (const id of missing) {
        db.prepare("INSERT INTO player_achievements(player,achievement,unlocked_at,seen) VALUES(?,?,?,1)")
          .run(player.id, id, now);
      }
    }
    if (!result.players) throw Error("No matching account activity");
    if (apply) {
      db.exec("CREATE TABLE IF NOT EXISTS achievement_imports(day TEXT PRIMARY KEY)");
      db.prepare("INSERT INTO achievement_imports VALUES(?)").run(day);
      if (db.prepare("PRAGMA foreign_key_check").get()) throw Error("Integrity failure");
      db.exec("COMMIT");
    }
    return result;
  } finally {
    db?.close();
    base?.close();
    input.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const [source, initial, target, day, flag, ...extra] = process.argv.slice(2);
  if (!day || (flag !== undefined && flag !== "--apply") || extra.length) {
    throw Error("Usage: node scripts/restore-achievements.mjs BACKUP INITIAL TARGET YYYY-MM-DD [--apply]");
  }
  console.log(JSON.stringify(restoreAchievements(source, initial, target, day, flag === "--apply")));
}
