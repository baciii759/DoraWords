import { accountReport } from "./account-report.mjs";

const dayMs = 86400000;
const dayAt = ms => new Date(ms + 8 * 3600000).toISOString().slice(0, 10);

export function openMetrics(db, startedAt = Date.now(), accountsOnly = false) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS metrics_start (
      id INTEGER PRIMARY KEY CHECK (id=1),
      started INTEGER NOT NULL,
      daily_since TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS practice_totals (
      day TEXT PRIMARY KEY, guesses INTEGER NOT NULL, wins INTEGER NOT NULL
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS archived_attempts (
      day TEXT PRIMARY KEY, players INTEGER NOT NULL, guesses INTEGER NOT NULL
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS admin_day_details (
      day TEXT NOT NULL, accounts_only INTEGER NOT NULL, rows_json TEXT NOT NULL,
      PRIMARY KEY(day, accounts_only)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS daily_staff (
      day TEXT NOT NULL, player INTEGER NOT NULL REFERENCES players(id),
      staffname TEXT, PRIMARY KEY(day,player)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS daily_practice (
      day TEXT NOT NULL, player INTEGER NOT NULL REFERENCES players(id),
      guesses INTEGER NOT NULL, wins INTEGER NOT NULL, PRIMARY KEY(day,player)
    ) WITHOUT ROWID;

    -- A win writes finishes before deleting its attempts. Only archive the
    -- unfinished guesses removed at rollover, counting each player once
    -- when their last fingerprint disappears in the same transaction.
    CREATE TRIGGER IF NOT EXISTS archive_unfinished AFTER DELETE ON attempts
    WHEN NOT EXISTS (SELECT 1 FROM finishes WHERE day=OLD.day AND player=OLD.player)
    BEGIN
      INSERT INTO archived_attempts(day,players,guesses)
      VALUES(OLD.day, NOT EXISTS (
        SELECT 1 FROM attempts WHERE day=OLD.day AND player=OLD.player
      ), 1)
      ON CONFLICT(day) DO UPDATE SET
        players=players+excluded.players, guesses=guesses+1;
    END;
  `);

  // Before installation, clearPast already removed the unfinished rows for
  // dates older than the most recent play. Never present partial totals as zero.
  db.prepare(`
    INSERT OR IGNORE INTO metrics_start(id,started,daily_since)
    VALUES(1,?,coalesce((SELECT min(day) FROM attempts),(SELECT max(day) FROM finishes),?))
  `).run(startedAt, dayAt(startedAt));
  const { started, daily_since: dailySince } = db.prepare(
    "SELECT started,daily_since FROM metrics_start WHERE id=1"
  ).get();
  const practiceDay = dayAt(started);
  // Keep this association separate from permanent player profiles and daily totals.
  const clearStaff = db.prepare("DELETE FROM daily_staff WHERE day < ?");
  const clearPractice = db.prepare("DELETE FROM daily_practice WHERE day < ?");
  const addStaff = db.prepare(`
    INSERT INTO daily_staff(day,player,staffname)
    SELECT $day,p.id,$staffname FROM players p
    WHERE p.browser_key=$key AND (
      EXISTS (SELECT 1 FROM attempts WHERE day=$day AND player=p.id) OR
      EXISTS (SELECT 1 FROM finishes WHERE day=$day AND player=p.id) OR
      EXISTS (SELECT 1 FROM daily_practice WHERE day=$day AND player=p.id)
    )
    -- Conflicting logins on one browser make attribution ambiguous for the rest of the day.
    ON CONFLICT(day,player) DO UPDATE SET staffname=NULL
    WHERE daily_staff.staffname IS NOT NULL AND daily_staff.staffname <> excluded.staffname
  `);
  // Archive only display fields. Never persist the gateway login, player key or guesses themselves.
  const save = db.prepare("INSERT OR IGNORE INTO admin_day_details VALUES (?,?,?)");
  const read = db.prepare("SELECT rows_json FROM admin_day_details WHERE day=? AND accounts_only=?");
  const expire = db.prepare("DELETE FROM admin_day_details WHERE day < ?");
  const guestDays = db.prepare(`
    SELECT day FROM attempts WHERE day >= $start AND day < $end
    UNION SELECT day FROM daily_practice WHERE day >= $start AND day < $end
    UNION SELECT day FROM daily_staff WHERE day >= $start AND day < $end
    EXCEPT SELECT day FROM admin_day_details WHERE accounts_only=0
  `);
  function saveDetails(date, { participants, practiceParticipants }) {
    save.run(date, Number(accountsOnly), JSON.stringify({
      participants: participants.map(({name, guesses, finishedAt, rank}) => ({name, guesses, finishedAt, rank})),
      practiceParticipants: practiceParticipants.map(({name, guesses, wins}) => ({name, guesses, wins}))
    }));
  }

  let accounts;
  let staffDay = "";
  function purgeStaff(day) {
    if (day <= staffDay) return;
    db.exec("SAVEPOINT day_rollover");
    try {
      const start = dayAt(Date.parse(day) - 29 * dayMs);
      if (accounts) accounts.archiveBefore(day, saveDetails);
      else {
        for (const row of guestDays.all({start, end:day})) saveDetails(row.day, details(row.day));
      }
      expire.run(start);
      clearStaff.run(day);
      clearPractice.run(day);
      db.exec("RELEASE day_rollover");
      staffDay = day;
    } catch (error) {
      db.exec("ROLLBACK TO day_rollover; RELEASE day_rollover");
      throw error;
    }
  }

  function enableAccounts(staffKey) {
    accounts = accountReport(db, staffKey, started);
    purgeStaff(dayAt(startedAt));
  }

  function captureStaff(day, key, staffname) {
    purgeStaff(day);
    // Ignore in-flight requests for the previous day and never infer a login from the nickname.
    if (day !== staffDay || typeof key !== "string" || !key ||
        typeof staffname !== "string" || !/^[a-zA-Z][a-zA-Z0-9._-]{0,63}$/.test(staffname)) return false;
    return addStaff.run({ day, key, staffname }).changes === 1;
  }

  const record = db.prepare(`
    INSERT INTO practice_totals(day,guesses,wins) VALUES (?,1,?)
    ON CONFLICT(day) DO UPDATE SET guesses=guesses+1, wins=wins+excluded.wins
  `);
  const recordPlayer = db.prepare(`
    INSERT INTO daily_practice(day,player,guesses,wins)
    SELECT ?,id,1,? FROM players WHERE id=?
    ON CONFLICT(day,player) DO UPDATE SET guesses=guesses+1, wins=wins+excluded.wins
  `);
  const counts = db.prepare(`
    SELECT count(*) AS profiles, (SELECT min(day) FROM finishes) AS firstWin FROM players
  `);
  const activity = db.prepare(`
    WITH totals AS (
      SELECT day,count(*) AS players,count(*) AS finished,sum(guesses) AS guesses
        FROM finishes WHERE day BETWEEN $start AND $end GROUP BY day
      UNION ALL
      SELECT day,count(DISTINCT player),0,count(*)
        FROM attempts WHERE day BETWEEN $start AND $end GROUP BY day
      UNION ALL
      SELECT day,players,0,guesses FROM archived_attempts WHERE day BETWEEN $start AND $end
    )
    SELECT day,sum(players) AS players,sum(finished) AS finished,sum(guesses) AS guesses
      FROM totals GROUP BY day
  `);
  const practice = db.prepare("SELECT day,guesses,wins FROM practice_totals WHERE day BETWEEN ? AND ?");
  const practiceRows = db.prepare(`
    SELECT p.name,s.staffname,r.guesses,r.wins FROM daily_practice r JOIN players p ON p.id=r.player
    LEFT JOIN daily_staff s ON s.day=r.day AND s.player=r.player
    WHERE r.day=? ORDER BY r.guesses DESC,r.player
  `);
  const winners = db.prepare(`
    SELECT p.name,s.staffname,f.guesses,f.finished FROM finishes f JOIN players p ON p.id=f.player
    LEFT JOIN daily_staff s ON s.day=f.day AND s.player=f.player
    WHERE f.day=? ORDER BY f.guesses,f.finished,f.id
  `);
  const remaining = db.prepare(`
    SELECT p.name,s.staffname,count(*) AS guesses FROM attempts a JOIN players p ON p.id=a.player
    LEFT JOIN daily_staff s ON s.day=a.day AND s.player=a.player
    WHERE a.day=? GROUP BY a.player ORDER BY guesses DESC,a.player
  `);

  function details(date) {
    const participants = winners.all(date).map(({ name, staffname, guesses, finished }, index) => ({
      name, staffname, guesses, finishedAt: new Date(finished).toISOString(), rank: index + 1
    }));
    for (const { name, staffname, guesses } of remaining.all(date)) {
      participants.push({ name, staffname, guesses, finishedAt: null, rank: null });
    }
    return {participants, practiceParticipants: practiceRows.all(date).map(row => ({ ...row }))};
  }
  if (!accountsOnly) purgeStaff(dayAt(startedAt));

  function overview(nowMs) {
    const date = dayAt(nowMs);
    purgeStaff(date);
    if (accounts) return accounts.snapshot(nowMs);
    const dates = Array.from({ length: 30 }, (_, i) => dayAt(nowMs - (29 - i) * dayMs));
    const { profiles, firstWin } = counts.get();
    const daily = new Map(activity.all({ $start: dates[0], $end: date }).map(row => [row.day, row]));
    const random = new Map(practice.all(dates[0], date).map(row => [row.day, row]));
    const days = dates.map(day => {
      const d = daily.get(day);
      const r = random.get(day);
      const known = day >= dailySince;
      return {
        date: day,
        players: known ? d?.players ?? 0 : null,
        finished: known || (firstWin && day >= firstWin) ? d?.finished ?? 0 : null,
        guesses: known ? d?.guesses ?? 0 : null,
        practiceGuesses: day >= practiceDay ? r?.guesses ?? 0 : null,
        practiceWins: day >= practiceDay ? r?.wins ?? 0 : null
      };
    });
    return {
      date, generatedAt: new Date(nowMs).toISOString(), practiceSince: new Date(started).toISOString(),
      profileCount: profiles, days, ...details(date)
    };
  }

  function snapshot(nowMs = Date.now(), selectedDate = dayAt(nowMs)) {
    const report = overview(nowMs);
    const summary = report.days.find(row => row.date === selectedDate);
    if (!summary) return null;
    if (selectedDate === report.date) return { ...report, selectedDate };

    const saved = read.get(selectedDate, Number(accountsOnly));
    let rows;
    if (saved) {
      rows = JSON.parse(saved.rows_json);
    } else {
      // Old rollovers kept finishes but discarded attribution. Suppress ambiguous
      // sets when retained account keys cannot reproduce the verified win count.
      const table = accountsOnly ? "account_players" : "players";
      const wins = db.prepare(`
        SELECT p.name,f.guesses,f.finished FROM finishes f JOIN ${table} p ON p.id=f.player
        WHERE f.day=? ORDER BY f.guesses,f.finished,f.id
      `).all(selectedDate);
      const participants = wins.length === summary.finished ? wins.map(({name, guesses, finished}, i) =>
        ({name, guesses, finishedAt:new Date(finished).toISOString(), rank:i+1})) : [];
      rows = {participants, practiceParticipants:[]};
    }
    return { ...report, selectedDate, ...rows,
      dailyComplete: rows.participants.length === summary.players,
      practiceComplete: rows.practiceParticipants.reduce((n,r)=>n+r.guesses,0) === summary.practiceGuesses
    };
  }

  return {
    snapshot,
    enableAccounts,
    captureStaff,
    purgeStaff,
    recordPractice(timestampMs, exact, playerId) {
      const day = dayAt(timestampMs);
      purgeStaff(day);
      const hit = exact === true ? 1 : 0;
      if (day !== staffDay || !Number.isSafeInteger(playerId)) {
        record.run(day, hit);
        return;
      }
      db.exec("SAVEPOINT practice_request");
      try {
        record.run(day, hit);
        recordPlayer.run(day, hit, playerId);
        db.exec("RELEASE practice_request");
      } catch (error) {
        db.exec("ROLLBACK TO practice_request; RELEASE practice_request");
        throw error;
      }
    }
  };
}
