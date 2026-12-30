import { validLogin } from "./identity.mjs";

const day = ms => new Date(ms + 8 * 3600000).toISOString().slice(0,10);
const sum = (rows, field) => rows.reduce((n, r) => n + r[field], 0);

// These views are connection-local. Leaderboard and dashboard use the same
// eligibility test, and filtering happens before any rank or count is assigned.
export function accountReport(db, staffKey, started) {
  db.function("matches_account", { deterministic: true }, (login, key) =>
    Number(validLogin(login) && staffKey(login) === key));
  db.exec(`
    CREATE TEMP VIEW account_players AS
      SELECT id, name, browser_key FROM main.players
      WHERE length(browser_key)=70 AND substr(browser_key,1,6)='staff:'
        AND substr(browser_key,7) NOT GLOB '*[^a-f0-9]*';
    CREATE TEMP VIEW account_days AS
      SELECT s.day, p.id, p.name, s.staffname FROM main.daily_staff s
      JOIN account_players p ON p.id=s.player
      WHERE matches_account(s.staffname,p.browser_key);
  `);
  // Do not change the live schema at cutover. Create the count-only archive
  // on the first real rollover, in the same transaction as the daily purge.
  const initArchive = `CREATE TABLE IF NOT EXISTS account_day_totals (
      day TEXT PRIMARY KEY, players INTEGER NOT NULL, finished INTEGER NOT NULL,
      guesses INTEGER NOT NULL, practice_guesses INTEGER NOT NULL, practice_wins INTEGER NOT NULL
    ) WITHOUT ROWID;`;
  const wins = db.prepare(`
    SELECT p.id,p.name,p.staffname,f.guesses,f.finished
    FROM finishes f JOIN account_days p ON p.day=f.day AND p.id=f.player
    WHERE f.day=? ORDER BY f.guesses,f.finished,f.id`);
  const remaining = db.prepare(`
    SELECT p.name,p.staffname,count(*) guesses FROM attempts a
    JOIN account_days p ON p.day=a.day AND p.id=a.player
    WHERE a.day=? GROUP BY a.player ORDER BY guesses DESC,a.player`);
  const random = db.prepare(`
    SELECT p.name,p.staffname,r.guesses,r.wins FROM daily_practice r
    JOIN account_days p ON p.day=r.day AND p.id=r.player
    WHERE r.day=? ORDER BY r.guesses DESC,r.player`);
  const profiles = db.prepare("SELECT count(*) n FROM account_players");
  const oldDays = db.prepare("SELECT DISTINCT day FROM daily_staff WHERE day<?");
  const hasArchive = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='account_day_totals'");
  const totals = `SELECT day AS date,players,finished,guesses,practice_guesses AS practiceGuesses,
    practice_wins AS practiceWins FROM account_day_totals WHERE day BETWEEN ? AND ?`;
  // Pre-upgrade archives have no per-player breakdown. Only the winners can
  // be identified by their retained account key. Never count anonymous totals.
  const historicalWins = db.prepare(`SELECT f.day,count(*) n FROM finishes f
    JOIN account_players p ON p.id=f.player WHERE f.day>=? AND f.day<? GROUP BY f.day`);

  function details(date) {
    const completed = wins.all(date);
    const participants = completed.map(({name,staffname,guesses,finished},i) =>
      ({ name, staffname, guesses, finishedAt: new Date(finished).toISOString(), rank:i+1 }));
    for (const row of remaining.all(date)) participants.push({ ...row, finishedAt:null, rank:null });
    const practiceParticipants = random.all(date).map(r=>({...r}));
    const summary = {
      date, players:participants.length, finished:completed.length, guesses:sum(participants,"guesses"),
      practiceGuesses:sum(practiceParticipants,"guesses"), practiceWins:sum(practiceParticipants,"wins")
    };
    return { participants, practiceParticipants, summary };
  }
  return {
    // Persist counts before the existing midnight purge, never the login names.
    archiveBefore(today, saveDetails) {
      const days = oldDays.all(today);
      if (!days.length) return;
      db.exec(initArchive);
      const save = db.prepare("INSERT OR IGNORE INTO account_day_totals VALUES (?,?,?,?,?,?)");
      for (const {day:date} of days) {
        const rows = details(date);
        const r = rows.summary;
        saveDetails(date, rows);
        save.run(date,r.players,r.finished,r.guesses,r.practiceGuesses,r.practiceWins);
      }
    },
    snapshot(nowMs) {
      const date=day(nowMs);
      const {participants,practiceParticipants,summary}=details(date);
      const dates=Array.from({length:30}, (_,i)=>day(nowMs-(29-i)*86400000));
      const history=new Map(hasArchive.get() ? db.prepare(totals).all(dates[0],date).map(r=>[r.date,{...r}]) : []);
      const knownWins=new Map(historicalWins.all(dates[0],date).map(r=>[r.day,r.n]));
      history.set(date,summary);
      const days=dates.map(d=>history.get(d) ?? {
        date:d,players:null,finished:knownWins.get(d)??null,guesses:null,practiceGuesses:null,practiceWins:null
      });
      return {
        accountsOnly:true,date,generatedAt:new Date(nowMs).toISOString(),practiceSince:new Date(started).toISOString(),
        profileCount:profiles.get().n,days,participants,practiceParticipants
      };
    }
  };
}
