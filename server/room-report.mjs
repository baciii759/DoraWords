import { validLogin } from "./identity.mjs";

const dateKey = ms => new Date(ms + 28800000).toISOString().slice(0,10);
const sum = (rows, k) => rows.reduce((n,r) => n + r[k],0);

// Count successful transitions, not room snapshots. Short-lived game tables
// are cleared at rematch/exit/expiry, so they cannot serve as a daily ledger.
export function openRoomReport(db, { startedAt, accountsOnly, staffKey }) {
  const scope = Number(accountsOnly);
  db.exec(`
    CREATE TABLE IF NOT EXISTS room_reporting_start (
      accounts_only INTEGER PRIMARY KEY, since_ms INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS room_activity (
      accounts_only INTEGER NOT NULL, day TEXT NOT NULL, player INTEGER NOT NULL,
      staffname TEXT, entered INTEGER NOT NULL, created INTEGER NOT NULL,
      private_count INTEGER NOT NULL, shared_count INTEGER NOT NULL,
      starts INTEGER NOT NULL, repeats INTEGER NOT NULL, seats INTEGER NOT NULL,
      guesses INTEGER NOT NULL, wins INTEGER NOT NULL, duration_ms INTEGER NOT NULL,
      PRIMARY KEY(accounts_only,day,player)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS room_day_reports (
      accounts_only INTEGER NOT NULL, day TEXT NOT NULL, summary TEXT NOT NULL, details TEXT NOT NULL,
      PRIMARY KEY(accounts_only,day)
    ) WITHOUT ROWID;
  `);
  db.prepare("INSERT OR IGNORE INTO room_reporting_start VALUES(?,?)").run(scope,startedAt);
  const since = db.prepare("SELECT since_ms FROM room_reporting_start WHERE accounts_only=?").get(scope).since_ms;
  const upsert = db.prepare(`
    INSERT INTO room_activity VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(accounts_only,day,player) DO UPDATE SET
      staffname=excluded.staffname,entered=max(entered,excluded.entered),created=created+excluded.created,
      private_count=private_count+excluded.private_count,shared_count=shared_count+excluded.shared_count,
      starts=starts+excluded.starts,repeats=repeats+excluded.repeats,seats=seats+excluded.seats,
      guesses=guesses+excluded.guesses,wins=wins+excluded.wins,duration_ms=duration_ms+excluded.duration_ms
  `);
  const actors = db.prepare(`
    SELECT p.name,a.staffname,a.entered,a.created,a.private_count,a.shared_count,
      a.starts,a.repeats,a.seats,a.guesses,a.wins,a.duration_ms
    FROM room_activity a JOIN players p ON p.id=a.player
    WHERE a.accounts_only=? AND a.day=? ${accountsOnly ? "AND matches_account(a.staffname,p.browser_key)" : ""}
    ORDER BY a.guesses DESC,a.created DESC,a.player`);
  const daysBefore = db.prepare("SELECT DISTINCT day FROM room_activity WHERE accounts_only=? AND day<?");
  const archive = db.prepare("INSERT OR IGNORE INTO room_day_reports VALUES(?,?,?,?)");
  const clear = db.prepare("DELETE FROM room_activity WHERE accounts_only=? AND day<?");
  const history = db.prepare("SELECT day,summary FROM room_day_reports WHERE accounts_only=? AND day>=? AND day<?");
  const stored = db.prepare("SELECT details FROM room_day_reports WHERE accounts_only=? AND day=?");
  const live = db.prepare(`
    SELECT r.status,count(*) n FROM rooms r ${accountsOnly ? "JOIN account_players p ON p.id=r.host_player" : ""}
    WHERE r.updated_at>=? AND r.status IN ('waiting','racing') GROUP BY r.status`);
  let lastDay = "";

  function totals(rows) {
    const created=sum(rows,"created"),privateCount=sum(rows,"private_count"),shared=sum(rows,"shared_count");
    const rounds=sum(rows,"starts"),finished=sum(rows,"wins");
    return {
      created,creators:rows.filter(r=>r.created>0).length,
      public:created-privateCount,private:privateCount,solo:created-shared,shared,
      entered:sum(rows,"entered"),players:rows.filter(r=>r.guesses>0).length,
      rounds,rematches:sum(rows,"repeats"),finished,guesses:sum(rows,"guesses"),
      averagePlayers:rounds ? sum(rows,"seats")/rounds : null,
      averageDurationMs:finished ? Math.round(sum(rows,"duration_ms")/finished) : null
    };
  }
  function details(rows, currentDay) {
    return rows.map(({name,staffname,created,starts,guesses,wins})=>({
      name,...(currentDay ? {staffname} : {}),created,starts,guesses,wins
    }));
  }
  function rollover(day) {
    if (day<=lastDay) return;
    db.exec("SAVEPOINT room_rollover");
    try {
      for (const {day:older} of daysBefore.all(scope,day)) {
        const rows=actors.all(scope,older);
        archive.run(scope,older,JSON.stringify(totals(rows)),JSON.stringify(details(rows,false)));
      }
      clear.run(scope,day);
      db.exec("RELEASE room_rollover");
      lastDay=day;
    } catch (error) {
      db.exec("ROLLBACK TO room_rollover; RELEASE room_rollover");
      throw error;
    }
  }
  rollover(dateKey(startedAt));

  function record(key,player,login,event) {
    if (accountsOnly && (!validLogin(login) || staffKey(login)!==key)) return;
    const day=dateKey(event.time);
    if (day<lastDay) return;
    rollover(day);
    const create=event.kind==="create",start=event.kind==="start",guess=event.kind==="guess";
    const won=guess && event.exact;
    upsert.run(scope,day,player,validLogin(login)?login:null,
      Number(create||event.kind==="join"),Number(create),
      Number(create&&event.visibility==="private"),Number(create&&event.mode==="shared"),
      Number(start),Number(start&&event.roundNo>1),start?event.seats:0,
      Number(guess),Number(won),won?Math.max(0,event.time-event.startedAt):0);
  }

  function snapshot({date,selectedDate,days},nowMs) {
    rollover(date);
    const current = actors.all(scope,date);
    const previous = new Map(history.all(scope,days[0].date,date).map(r=>[r.day,JSON.parse(r.summary)]));
    const currentStatus = Object.fromEntries(live.all(nowMs-86400000).map(r=>[r.status,r.n]));
    const series = days.map(({date:d})=>({
      date:d, metrics:d<dateKey(since) ? null : d===date ? totals(current) : previous.get(d)??totals([])
    }));
    const selected = series.find(day=>day.date===selectedDate).metrics;
    const participants = selectedDate===date ? details(current,true)
      : JSON.parse(stored.get(scope,selectedDate)?.details??'[]');
    return {since:new Date(since).toISOString(),summary:selected,days:series,participants,
      live:selectedDate===date ? {waiting:currentStatus.waiting??0,racing:currentStatus.racing??0} : null};
  }
  return {record,rollover,snapshot};
}
