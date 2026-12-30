import { createHmac, randomBytes } from "node:crypto";

// The gateway must strip client-provided staffname headers before injecting its own.
export function validLogin(value) {
  return typeof value === "string" && /^[a-zA-Z][a-zA-Z0-9._-]{0,63}$/.test(value);
}

export function gatewayLogin(req) {
  const value = req.headers.staffname;
  return validLogin(value) ? value : null;
}

export function openIdentities(db, day) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS identity_seed (
      id INTEGER PRIMARY KEY CHECK(id=1), seed BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS legacy_guess_keys (
      day TEXT NOT NULL, player INTEGER NOT NULL REFERENCES players(id), old_key TEXT NOT NULL,
      PRIMARY KEY(day,player,old_key)
    ) WITHOUT ROWID;
  `);
  db.exec("BEGIN IMMEDIATE");
  try {
    const first = db.prepare("INSERT OR IGNORE INTO identity_seed VALUES(1,?)").run(randomBytes(32)).changes;
    const { seed } = db.prepare("SELECT seed FROM identity_seed WHERE id=1").get();
    // Separate namespace from the hex browser keys. Never send this key to the browser.
    const staffKey = login => "staff:" + createHmac("sha256", seed).update(login).digest("hex");
    if (first) migrateToday(db, day, staffKey);
    db.exec("COMMIT");
    return staffKey;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

// Only today's confirmed labels are available. Keep the best completed run by
// the existing ranking rules, or combine unfinished attempts without replaying them.
function migrateToday(db, day, staffKey) {
  const rows = db.prepare(`
    SELECT s.staffname,p.id,p.browser_key,f.id AS win
    FROM daily_staff s JOIN players p ON p.id=s.player
    LEFT JOIN finishes f ON f.day=s.day AND f.player=p.id
    WHERE s.day=? AND s.staffname IS NOT NULL
    ORDER BY s.staffname, f.id IS NULL, f.guesses, f.finished, f.id, p.id
  `).all(day);
  const rekey = db.prepare("UPDATE players SET browser_key=? WHERE id=?");
  const remember = db.prepare(`
    INSERT INTO legacy_guess_keys SELECT ?,?,? WHERE EXISTS
      (SELECT 1 FROM attempts WHERE day=? AND player=?)
  `);
  const move = db.prepare("UPDATE attempts SET player=? WHERE day=? AND player=?");
  const discard = db.prepare("DELETE FROM attempts WHERE day=? AND player=?");
  const dropWin = db.prepare("DELETE FROM finishes WHERE day=? AND player=?");
  const practice = db.prepare(`
    INSERT INTO daily_practice(day,player,guesses,wins)
    SELECT day,?,guesses,wins FROM daily_practice WHERE day=? AND player=?
    ON CONFLICT(day,player) DO UPDATE SET guesses=guesses+excluded.guesses,wins=wins+excluded.wins
  `);
  const dropPractice = db.prepare("DELETE FROM daily_practice WHERE day=? AND player=?");
  const dropLabel = db.prepare("DELETE FROM daily_staff WHERE day=? AND player=?");
  const moveRound = db.prepare(`
    UPDATE OR REPLACE practice_rounds SET browser_key=? WHERE browser_key=?
      AND updated > coalesce((SELECT updated FROM practice_rounds WHERE browser_key=?),-1)
  `);
  let owner;
  for (const row of rows) {
    const key = staffKey(row.staffname);
    if (owner?.staffname !== row.staffname) {
      owner = row;
      rekey.run(key, owner.id);
    }
    moveRound.run(key, row.browser_key, key);
    if (!owner.win) remember.run(day, owner.id, row.browser_key, day, row.id);
    if (row === owner) continue;
    move.run(owner.id, day, row.id);
    // Delete under the winning player so archive_unfinished cannot count a duplicate.
    if (owner.win) discard.run(day, owner.id);
    if (row.win) dropWin.run(day, row.id);
    practice.run(owner.id, day, row.id);
    dropPractice.run(day, row.id);
    dropLabel.run(day, row.id);
  }
}
