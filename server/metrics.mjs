const dayMs = 86400000;
const dayAt = ms => new Date(ms + 8 * 3600000).toISOString().slice(0, 10);

export function openMetrics(db, startedAt = Date.now()) {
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
  const record = db.prepare(`
    INSERT INTO practice_totals(day,guesses,wins) VALUES (?,1,?)
    ON CONFLICT(day) DO UPDATE SET guesses=guesses+1, wins=wins+excluded.wins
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
  const winners = db.prepare(`
    SELECT p.name,f.guesses,f.finished FROM finishes f JOIN players p ON p.id=f.player
    WHERE f.day=? ORDER BY f.guesses,f.finished,f.id
  `);
  const remaining = db.prepare(`
    SELECT p.name,count(*) AS guesses FROM attempts a JOIN players p ON p.id=a.player
    WHERE a.day=? GROUP BY a.player ORDER BY guesses DESC,a.player
  `);

  function snapshot(nowMs = Date.now()) {
    const date = dayAt(nowMs);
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
    const participants = winners.all(date).map(({ name, guesses, finished }, index) => ({
      name, guesses, finishedAt: new Date(finished).toISOString(), rank: index + 1
    }));
    for (const { name, guesses } of remaining.all(date)) {
      participants.push({ name, guesses, finishedAt: null, rank: null });
    }
    return {
      date, generatedAt: new Date(nowMs).toISOString(), practiceSince: new Date(started).toISOString(),
      profileCount: profiles, days, participants
    };
  }

  return {
    snapshot,
    recordPractice(timestampMs, exact) {
      record.run(dayAt(timestampMs), exact === true ? 1 : 0);
    }
  };
}
