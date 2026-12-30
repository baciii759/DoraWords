// Restore one missing owner-only archive from a trusted same-day SQLite backup.
// Never run the game against the original backup: startup performs daily cleanup.
import { createHmac } from "node:crypto";
import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { accountReport } from "../server/account-report.mjs";

const dayAt = ms => new Date(ms + 28800000).toISOString().slice(0, 10);
const seedOf = db => db.prepare("SELECT seed FROM identity_seed WHERE id=1").get().seed;
const sum = (rows, key) => rows.reduce((n, row) => n + row[key], 0);

export function restorePractice(source, target, day, {apply = false, now = Date.now()} = {}) {
  const noon = Date.parse(day + "T12:00:00+08:00");
  if (!Number.isFinite(noon) || dayAt(noon) !== day || day >= dayAt(now) || day < dayAt(now - 29 * 86400000)) {
    throw Error("Expected a previous Beijing date in the dashboard window");
  }
  if (!existsSync(target)) throw Error("Missing target database");
  const input = new DatabaseSync(source, {readOnly:true});
  let db;
  try {
    input.exec("BEGIN");
    const seed = seedOf(input);
    const staffKey = login => "staff:" + createHmac("sha256", seed).update(login).digest("hex");
    const records = accountReport(input, staffKey, noon).snapshot(noon).practiceParticipants;
    const practiceParticipants = records.map(({name, guesses, wins}) => ({name, guesses, wins}));
    if (!records.length || records.some(r => !Number.isSafeInteger(r.guesses) || r.guesses < 1 ||
      !Number.isSafeInteger(r.wins) || r.wins < 0 || r.wins > r.guesses)) throw Error("Invalid or empty snapshot");
    const guesses = sum(records,"guesses"), wins = sum(records,"wins");

    db = new DatabaseSync(target, {readOnly:!apply});
    db.exec(apply ? "BEGIN IMMEDIATE" : "BEGIN");
    if (!Buffer.from(seed).equals(seedOf(db))) throw Error("Unrelated databases");
    if (db.prepare("SELECT 1 FROM admin_day_details WHERE day=? AND accounts_only=1").get(day)) {
      throw Error("Archive already exists");
    }
    const totals = db.prepare("SELECT * FROM account_day_totals WHERE day=?").get(day);
    if (!totals || guesses > totals.practice_guesses || wins > totals.practice_wins ||
        guesses-wins > totals.practice_guesses-totals.practice_wins) throw Error("Snapshot conflicts with totals");

    // Preserve the same verified daily winners shown by the old-date fallback in metrics.mjs.
    accountReport(db, staffKey, noon);
    const daily = db.prepare(`
      SELECT p.name,f.guesses,f.finished FROM finishes f JOIN account_players p ON p.id=f.player
      WHERE f.day=? ORDER BY f.guesses,f.finished,f.id
    `).all(day);
    if (daily.length !== totals.finished) throw Error("Cannot verify daily standings");
    const participants = daily.map(({name,guesses,finished}, i) =>
      ({name, guesses, finishedAt:new Date(finished).toISOString(), rank:i+1}));
    if (apply) {
      const encoded = JSON.stringify({participants, practiceParticipants});
      db.prepare("INSERT INTO admin_day_details(day,accounts_only,rows_json) VALUES (?,1,?)").run(day,encoded);
      if (db.prepare("SELECT total_changes() n").get().n !== 1 ||
          db.prepare("SELECT rows_json FROM admin_day_details WHERE day=? AND accounts_only=1").get(day)?.rows_json !== encoded) {
        throw Error("Unexpected archive write");
      }
    }
    db.exec("COMMIT");
    return {day, applied:apply, daily:daily.length, players:records.length, guesses, wins,
      totalGuesses:totals.practice_guesses, totalWins:totals.practice_wins};
  } finally {
    db?.close(); // Closing rolls back any uncommitted insert.
    input.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [source,target,day,flag,...extra] = process.argv.slice(2);
  if (!day || (flag !== undefined && flag !== "--apply") || extra.length) {
    throw Error("Usage: node scripts/restore-practice.mjs BACKUP TARGET YYYY-MM-DD [--apply]");
  }
  console.log(JSON.stringify(restorePractice(source,target,day,{apply:flag === "--apply"})));
}
