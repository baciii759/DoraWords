import { createHmac, randomBytes } from "node:crypto";

export const NEVER_GIVE_UP_MIN = 101;
export const qualifiesNeverGiveUp = guesses =>
  Number.isSafeInteger(guesses) && guesses >= NEVER_GIVE_UP_MIN;

export const ACHIEVEMENT_SERIES = Object.freeze([
  { id: "beginnings", title: "词海初航", subtitle: "从第一次留下名字开始" },
  { id: "persistence", title: "长期主义", subtitle: "时间会记住每一次认真" },
  { id: "precision", title: "精准瞬间", subtitle: "那一下，恰好就是它" },
  { id: "daily", title: "每日赛场", subtitle: "每天零点，重新出发" },
  { id: "secrets", title: "隐藏彩蛋", subtitle: "达成后才会揭晓的秘密" }
]);

export const ACHIEVEMENTS = Object.freeze([
  {
    id: "novice", series: "beginnings", title: "小试牛刀",
    description: "累计完成 100 次有效猜测。", rarity: "common", points: 10, icon: "sprout", goal: 100
  },
  {
    id: "ten-wins", series: "beginnings", title: "十局俱乐部",
    description: "累计猜中 10 局随机题。", rarity: "common", points: 10, icon: "club-ten", goal: 10
  },
  {
    id: "tempered", series: "persistence", title: "千锤百炼",
    description: "累计完成 1000 次有效猜测。", rarity: "advanced", points: 20, icon: "anvil", goal: 1000
  },
  {
    id: "hundred-wins", series: "persistence", title: "百里挑一",
    description: "累计猜中 100 局随机题。", rarity: "rare", points: 40, icon: "hundred-pearl", goal: 100
  },
  {
    id: "thirty-days", series: "persistence", title: "三十日老友",
    description: "在 30 个不同自然日参与过游戏。", rarity: "rare", points: 40, icon: "month-moon", goal: 30
  },
  {
    id: "ten-thousand", series: "persistence", title: "万卷词海",
    description: "累计完成 10000 次有效猜测。", rarity: "legendary", points: 80, icon: "word-ocean", goal: 10000
  },
  {
    id: "ten-step", series: "precision", title: "十步穿杨",
    description: "在 10 次以内猜中一局随机题。", rarity: "advanced", points: 20, icon: "bullseye-arrow", goal: 1
  },
  {
    id: "near-miss", series: "precision", title: "差一点",
    description: "一次未命中的猜测达到 95% 以上。", rarity: "advanced", points: 20, icon: "almost-ring", goal: 1
  },
  {
    id: "never-give-up", series: "precision", title: "百折不挠",
    description: `单局使用超过 ${NEVER_GIVE_UP_MIN - 1} 次猜测后最终命中。`, rarity: "advanced", points: 20, icon: "mountain-flag", goal: 1
  },
  {
    id: "three-step", series: "precision", title: "三步之内",
    description: "在 3 次以内猜中一局随机题。", rarity: "rare", points: 40, icon: "three-steps", goal: 1
  },
  {
    id: "hairline", series: "precision", title: "一线之隔",
    description: "一次未命中的猜测达到 99% 以上。", rarity: "rare", points: 40, icon: "fine-line", goal: 1
  },
  {
    id: "triple-streak", series: "precision", title: "梅开三度",
    description: "连续 3 局随机题都在 10 次以内猜中。", rarity: "rare", points: 40, icon: "triple-bloom", goal: 3
  },
  {
    id: "low-return", series: "precision", title: "低开高走",
    description: "一局首次猜测低于 10%，最终仍然猜中。", rarity: "rare", points: 40, icon: "rising-chart", goal: 1
  },
  {
    id: "one-shot", series: "precision", title: "一击即中",
    description: "随机题第一次猜测就直接命中。", rarity: "legendary", points: 80, icon: "single-bolt", goal: 1
  },
  {
    id: "daily-first", series: "daily", title: "今日出场",
    description: "首次在每日一题提交有效猜测。", rarity: "common", points: 10, icon: "sun-gate", goal: 1
  },
  {
    id: "daily-win", series: "daily", title: "今日上榜",
    description: "首次在每日一题结算时登上榜单。", rarity: "common", points: 10, icon: "victory-flag", goal: 1
  },
  {
    id: "daily-top-ten", series: "daily", title: "日榜前十",
    description: "某天结算时进入当日榜单前十。", rarity: "advanced", points: 20, icon: "top-ten", goal: 1
  },
  {
    id: "daily-three", series: "daily", title: "每日三连",
    description: "连续 3 天猜中每日一题。", rarity: "advanced", points: 20, icon: "three-days", goal: 3
  },
  {
    id: "daily-top-three", series: "daily", title: "三甲之列",
    description: "某天结算时进入当日榜单前三。", rarity: "rare", points: 40, icon: "podium", goal: 1
  },
  {
    id: "daily-seven", series: "daily", title: "七日全勤",
    description: "连续 7 天猜中每日一题。", rarity: "legendary", points: 80, icon: "seven-days", goal: 7
  },
  {
    id: "daily-fastest", series: "daily", title: "最快传说",
    description: "某天结算时排名当日第一。", rarity: "legendary", points: 80, icon: "winged-clock", goal: 1
  },
  {
    id: "night-owl", series: "secrets", title: "夜猫子",
    description: "在北京时间 00:00–04:59 完成一次有效猜测。", rarity: "common", points: 10, icon: "night-owl", goal: 1
  },
  {
    id: "early-bird", series: "secrets", title: "早起的鸟儿",
    description: "在北京时间 05:00–07:59 完成一次有效猜测。", rarity: "common", points: 10, icon: "dawn-bird", goal: 1
  },
  {
    id: "weekend-player", series: "secrets", title: "周末玩家",
    description: "在北京时间周六或周日完成一次有效猜测。", rarity: "common", points: 10, icon: "weekend-camp", goal: 1
  },
  {
    id: "twelve-chars", series: "secrets", title: "十二字挑战",
    description: "提交一次恰好 12 个字的有效猜测。", rarity: "advanced", points: 20, icon: "twelve-tiles", goal: 1
  },
  {
    id: "double-line", series: "secrets", title: "双线作战",
    description: "同一天猜中一局随机题，并猜中当天每日一题。", rarity: "advanced", points: 20, icon: "crossed-paths", goal: 1
  }
]);

const byId = new Map(ACHIEVEMENTS.map(item => [item.id, item]));
function previousDay(day) {
  const value = new Date(day + "T00:00:00.000Z");
  value.setUTCDate(value.getUTCDate() - 1);
  return value.toISOString().slice(0, 10);
}

function iso(value) {
  return new Date(value).toISOString();
}

export function openAchievements(db, clock = Date.now) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS achievement_secret (
      id INTEGER PRIMARY KEY CHECK(id=1), secret BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS achievement_profiles (
      player INTEGER PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
      total_guesses INTEGER NOT NULL DEFAULT 0,
      practice_wins INTEGER NOT NULL DEFAULT 0,
      daily_wins INTEGER NOT NULL DEFAULT 0,
      renamed INTEGER NOT NULL DEFAULT 0,
      daily_streak INTEGER NOT NULL DEFAULT 0,
      last_daily_win_day TEXT,
      quick_win_streak INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS achievement_days (
      player INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      day TEXT NOT NULL,
      participated INTEGER NOT NULL DEFAULT 0,
      practice_win INTEGER NOT NULL DEFAULT 0,
      daily_win INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(player,day)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS achievement_practice_rounds (
      player INTEGER PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
      round_id TEXT NOT NULL,
      guesses INTEGER NOT NULL DEFAULT 0,
      low_start INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS achievement_round_guesses (
      player INTEGER NOT NULL,
      round_id TEXT NOT NULL,
      fingerprint TEXT NOT NULL,
      PRIMARY KEY(player,round_id,fingerprint),
      FOREIGN KEY(player) REFERENCES players(id) ON DELETE CASCADE
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS achievement_long_wins (
      player INTEGER PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
      guesses INTEGER NOT NULL, finished INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS player_achievements (
      player INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      achievement TEXT NOT NULL,
      unlocked_at INTEGER NOT NULL,
      seen INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(player,achievement)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS achievement_unseen
      ON player_achievements(player,seen);
  `);
  db.prepare("INSERT OR IGNORE INTO achievement_secret(id,secret) VALUES(1,?)")
    .run(randomBytes(32));
  const secret = db.prepare("SELECT secret FROM achievement_secret WHERE id=1").get().secret;

  const queries = {
    profile: db.prepare("SELECT * FROM achievement_profiles WHERE player=?"),
    ensureProfile: db.prepare("INSERT OR IGNORE INTO achievement_profiles(player) VALUES(?)"),
    player: db.prepare("SELECT id FROM players WHERE browser_key=?"),
    longWin: db.prepare(`INSERT INTO achievement_long_wins(player,guesses,finished)
      VALUES(?,?,?) ON CONFLICT(player) DO NOTHING`),
    unlock: db.prepare(`INSERT OR IGNORE INTO player_achievements
      (player,achievement,unlocked_at,seen) VALUES(?,?,?,?)`),
    day: db.prepare(`INSERT INTO achievement_days(player,day,participated) VALUES(?,?,1)
      ON CONFLICT(player,day) DO UPDATE SET participated=1`),
    practiceWinDay: db.prepare(`INSERT INTO achievement_days(player,day,practice_win) VALUES(?,?,1)
      ON CONFLICT(player,day) DO UPDATE SET practice_win=1,participated=1`),
    dailyWinDay: db.prepare(`INSERT INTO achievement_days(player,day,daily_win) VALUES(?,?,1)
      ON CONFLICT(player,day) DO UPDATE SET daily_win=1,participated=1`),
    dual: db.prepare(`SELECT practice_win,daily_win FROM achievement_days WHERE player=? AND day=?`),
    round: db.prepare("SELECT * FROM achievement_practice_rounds WHERE player=?"),
    startRound: db.prepare(`INSERT INTO achievement_practice_rounds(player,round_id,guesses,low_start)
      VALUES(?,?,?,?) ON CONFLICT(player) DO UPDATE SET round_id=excluded.round_id,
      guesses=excluded.guesses,low_start=excluded.low_start`),
    clearRound: db.prepare("DELETE FROM achievement_practice_rounds WHERE player=?"),
    clearRoundGuesses: db.prepare("DELETE FROM achievement_round_guesses WHERE player=?"),
    seenWord: db.prepare("SELECT 1 FROM achievement_round_guesses WHERE player=? AND round_id=? AND fingerprint=?"),
    addRoundGuess: db.prepare(`INSERT OR IGNORE INTO achievement_round_guesses(player,round_id,fingerprint)
      VALUES(?,?,?)`)
  };

  function ensureProfile(player) {
    queries.ensureProfile.run(player);
    return queries.profile.get(player);
  }

  function unlock(player, id, timestamp, seen = 0) {
    if (!byId.has(id)) return null;
    const inserted = queries.unlock.run(player, id, timestamp, seen ? 1 : 0).changes;
    if (!inserted) return null;
    return {
      id, title: byId.get(id).title, description: byId.get(id).description,
      icon: byId.get(id).icon, rarity: byId.get(id).rarity, points: byId.get(id).points,
      unlockedAt: iso(timestamp)
    };
  }

  function activeDays(player) {
    return db.prepare("SELECT count(*) AS count FROM achievement_days WHERE player=?").get(player).count;
  }

  function emitCumulative(player, profile, timestamp, unlocked) {
    const add = (condition, id) => {
      if (condition) {
        const item = unlock(player, id, timestamp);
        if (item) unlocked.push(item);
      }
    };
    add(profile.total_guesses >= 100, "novice");
    add(profile.total_guesses >= 1000, "tempered");
    add(profile.total_guesses >= 10000, "ten-thousand");
    add(profile.practice_wins >= 10, "ten-wins");
    add(profile.practice_wins >= 100, "hundred-wins");
    add(activeDays(player) >= 30, "thirty-days");
  }

  function emitCommon(player, word, timestamp, day, unlocked) {
    const length = Array.from(word).length;
    if (length === 12) {
      const item = unlock(player, "twelve-chars", timestamp);
      if (item) unlocked.push(item);
    }
    const hour = new Date(timestamp + 8 * 3600000).getUTCHours();
    if (hour < 5) {
      const item = unlock(player, "night-owl", timestamp);
      if (item) unlocked.push(item);
    } else if (hour < 8) {
      const item = unlock(player, "early-bird", timestamp);
      if (item) unlocked.push(item);
    }
    const weekday = new Date(day + "T00:00:00.000Z").getUTCDay();
    if (weekday === 0 || weekday === 6) {
      const item = unlock(player, "weekend-player", timestamp);
      if (item) unlocked.push(item);
    }
  }

  function emitDual(player, day, timestamp, unlocked) {
    const state = queries.dual.get(player, day);
    if (state?.practice_win && state?.daily_win) {
      const item = unlock(player, "double-line", timestamp);
      if (item) unlocked.push(item);
    }
  }

  function emitWin(player, exact, score, timestamp, output) {
    if (exact || score < 95) return;
    const item = unlock(player, "near-miss", timestamp);
    if (item) output.push(item);
    if (score >= 99) {
      const rare = unlock(player, "hairline", timestamp);
      if (rare) output.push(rare);
    }
  }

  function practiceOpened(player, roundId, replacedRoundId) {
    const current = queries.round.get(player);
    if (!current || current.round_id === roundId) return;
    if (replacedRoundId && current.guesses > 0) {
      db.prepare("UPDATE achievement_profiles SET quick_win_streak=0 WHERE player=?").run(player);
    }
    queries.clearRoundGuesses.run(player);
    queries.clearRound.run(player);
  }

  function practiceScored(player, roundId, word, score, exact, timestamp) {
    ensureProfile(player);
    let current = queries.round.get(player);
    if (!current || !current.round_id || current.round_id !== roundId) {
      queries.clearRoundGuesses.run(player);
      queries.clearRound.run(player);
      current = { round_id: roundId, guesses: 0, low_start: 0 };
      queries.startRound.run(player, roundId, 0, 0);
    }
    const fingerprint = createHmac("sha256", secret)
      .update(player + "/" + roundId + "/" + word.toLowerCase()).digest("hex");
    if (!queries.addRoundGuess.run(player, roundId, fingerprint).changes) return [];

    const unlocked = [];
    const count = current.guesses + 1;
    const lowStart = current.guesses === 0 ? score < 10 : Boolean(current.low_start);
    db.prepare(`UPDATE achievement_practice_rounds
      SET guesses=?,low_start=? WHERE player=? AND round_id=?`)
      .run(count, lowStart ? 1 : 0, player, roundId);
    const day = new Date(timestamp + 8 * 3600000).toISOString().slice(0, 10);
    queries.day.run(player, day);
    db.prepare("UPDATE achievement_profiles SET total_guesses=total_guesses+1 WHERE player=?").run(player);
    let profile = queries.profile.get(player);
    emitCommon(player, word, timestamp, day, unlocked);
    emitCumulative(player, profile, timestamp, unlocked);
    emitWin(player, exact, score, timestamp, unlocked);

    if (exact) {
      const quick = count <= 10;
      db.prepare(`UPDATE achievement_profiles SET practice_wins=practice_wins+1,
        quick_win_streak=? WHERE player=?`).run(quick ? profile.quick_win_streak + 1 : 0, player);
      profile = queries.profile.get(player);
      const add = (condition, id) => {
        if (!condition) return;
        const item = unlock(player, id, timestamp);
        if (item) unlocked.push(item);
      };
      add(count <= 10, "ten-step");
      add(count <= 3, "three-step");
      if (qualifiesNeverGiveUp(count)) {
        // Also record the first verifiable win for holders of the legacy badge.
        queries.longWin.run(player, count, timestamp);
        add(true, "never-give-up");
      }
      add(profile.quick_win_streak >= 3, "triple-streak");
      add(count === 1, "one-shot");
      add(lowStart, "low-return");
      queries.practiceWinDay.run(player, day);
      emitDual(player, day, timestamp, unlocked);
      emitCumulative(player, profile, timestamp, unlocked);
      queries.clearRoundGuesses.run(player);
      queries.clearRound.run(player);
    }
    return unlocked;
  }

  function dailyScored(player, day, word, exact, isNew, rank, timestamp, score) {
    if (!isNew) return [];
    ensureProfile(player);
    const unlocked = [];
    queries.day.run(player, day);
    db.prepare("UPDATE achievement_profiles SET total_guesses=total_guesses+1 WHERE player=?").run(player);
    emitCommon(player, word, timestamp, day, unlocked);
    let profile = queries.profile.get(player);
    const appearance = unlock(player, "daily-first", timestamp);
    if (appearance) unlocked.push(appearance);
    emitWin(player, exact, score, timestamp, unlocked);
    emitCumulative(player, profile, timestamp, unlocked);

    if (exact) {
      const previous = previousDay(day);
      const streak = profile.last_daily_win_day === previous
        ? profile.daily_streak + 1 : popDailyReset(profile, day);
      db.prepare(`UPDATE achievement_profiles SET daily_wins=daily_wins+1,
        daily_streak=?,last_daily_win_day=? WHERE player=?`).run(streak, day, player);
      profile = queries.profile.get(player);
      const add = (condition, id) => {
        if (!condition) return;
        const item = unlock(player, id, timestamp);
        if (item) unlocked.push(item);
      };
      add(true, "daily-win");
      add(streak >= 3, "daily-three");
      add(streak >= 7, "daily-seven");
      if (Number.isInteger(rank)) {
        add(rank <= 10, "daily-top-ten");
        add(rank <= 3, "daily-top-three");
        add(rank === 1, "daily-fastest");
      }
      queries.dailyWinDay.run(player, day);
      emitDual(player, day, timestamp, unlocked);
      emitCumulative(player, profile, timestamp, unlocked);
    }
    return unlocked;
  }

  function popDailyReset(profile, day) {
    if (profile.last_daily_win_day === day) return profile.daily_streak;
    return 1;
  }

  function renamed(player) {
    ensureProfile(player);
    db.prepare("UPDATE achievement_profiles SET renamed=1 WHERE player=?").run(player);
    return [];
  }

  function markSeen(player) {
    db.prepare("UPDATE player_achievements SET seen=1 WHERE player=?").run(player);
  }

  function progressFor(item, profile, unlocked) {
    if (unlocked) return item.goal;
    switch (item.id) {
      case "night-owl": return 0;
      case "novice":
      case "tempered":
      case "ten-thousand": return Math.min(profile.total_guesses, item.goal);
      case "ten-wins":
      case "hundred-wins": return Math.min(profile.practice_wins, item.goal);
      case "thirty-days": return Math.min(profile.days, item.goal);
      case "triple-streak": return Math.min(profile.quick_win_streak, 3);
      case "daily-three": return Math.min(profile.daily_streak, 3);
      case "daily-seven": return Math.min(profile.daily_streak, 7);
      default: return 0;
    }
  }

  function view(key, currentDay) {
    const person = queries.player.get(key);
    const base = {
      total_guesses: 0, practice_wins: 0, daily_wins: 0, renamed: 0,
      daily_streak: 0, quick_win_streak: 0, last_daily_win_day: null
    };
    const profile = person ? (queries.profile.get(person.id) ?? base) : base;
    const rows = person
      ? db.prepare("SELECT achievement,unlocked_at,seen FROM player_achievements WHERE player=?").all(person.id)
      : [];
    const unlocked = new Map(rows.map(row => [row.achievement, row]));
    const context = {
      ...profile,
      daily_streak: profile.last_daily_win_day && profile.last_daily_win_day < previousDay(currentDay)
        ? 0 : profile.daily_streak,
      days: person ? activeDays(person.id) : 0
    };
    let secretIndex = 0;
    const items = ACHIEVEMENTS.map(item => {
      const record = unlocked.get(item.id);
      if (item.series === "secrets" && !record) {
        secretIndex++;
        return {
          id: "secret-" + secretIndex,
          hidden: true,
          title: "???",
          description: "完成隐藏挑战后揭晓。",
          rarity: "hidden",
          points: null,
          icon: "hidden",
          goal: null,
          unlocked: false,
          unlockedAt: null,
          seen: false,
          progress: 0
        };
      }
      const { series, ...publicItem } = item;
      return {
        ...publicItem,
        hidden: item.series === "secrets",
        unlocked: Boolean(record),
        unlockedAt: record ? iso(record.unlocked_at) : null,
        seen: record ? Boolean(record.seen) : false,
        progress: progressFor(item, context, Boolean(record))
      };
    });
    const totalPoints = ACHIEVEMENTS.reduce((sum, item) => sum + item.points, 0);
    const earnedPoints = items.filter(item => item.unlocked)
      .reduce((sum, item) => sum + item.points, 0);
    return {
      currentDay,
      summary: {
        earnedPoints, totalPoints, unlocked: items.filter(item => item.unlocked).length,
        total: items.length, unseen: items.filter(item => item.unlocked && !item.seen).length
      },
      items
    };
  }

  // One-time backfill uses only aggregates that are already stored for leaderboard
  // and metrics. Historical guesses and words are never reconstructed.
  function backfill() {
    const rows = db.prepare(`
      SELECT p.id,
        coalesce((SELECT sum(guesses) FROM finishes WHERE player=p.id),0)
          + coalesce((SELECT count(*) FROM attempts WHERE player=p.id),0)
          + coalesce((SELECT sum(guesses) FROM daily_practice WHERE player=p.id),0) AS total,
        coalesce((SELECT sum(wins) FROM daily_practice WHERE player=p.id),0) AS practice_wins,
        (SELECT count(*) FROM finishes WHERE player=p.id) AS daily_wins,
        (SELECT max(finished) FROM finishes WHERE player=p.id) AS last_finish
      FROM players p
      WHERE NOT EXISTS (SELECT 1 FROM achievement_profiles ap WHERE ap.player=p.id)
    `).all();
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const row of rows) {
        // Players who only browsed a board still get their profile lazily on first play.
        if (row.total === 0) continue;
        const inserted = db.prepare(`INSERT OR IGNORE INTO achievement_profiles
          (player,total_guesses,practice_wins,daily_wins) VALUES(?,?,?,?)`)
          .run(row.id, row.total, row.practice_wins, row.daily_wins).changes;
        if (!inserted) continue;
        const finishes = db.prepare(
          "SELECT day,finished FROM finishes WHERE player=? ORDER BY day"
        ).all(row.id);
        let current = 0;
        let longest = 0;
        let previous = null;
        for (const finish of finishes) {
          current = previous === previousDay(finish.day) ? current + 1 : 1;
          longest = Math.max(longest, current);
          previous = finish.day;
          db.prepare(`INSERT OR IGNORE INTO achievement_days(player,day,participated,daily_win)
            VALUES(?,?,1,1)`).run(row.id, finish.day);
        }
        if (finishes.length) {
          db.prepare(`UPDATE achievement_profiles SET daily_streak=?,last_daily_win_day=?
            WHERE player=?`).run(current, previous, row.id);
        }
        for (const day of db.prepare("SELECT DISTINCT day FROM attempts WHERE player=?").all(row.id)) {
          db.prepare(`INSERT INTO achievement_days(player,day,participated) VALUES(?,?,1)
            ON CONFLICT(player,day) DO UPDATE SET participated=1`).run(row.id, day.day);
        }
        const at = row.last_finish ?? clock();
        const backfillUnlock = id => {
          const item = byId.get(id);
          if (item) queries.unlock.run(row.id, id, at, 1);
        };
        if (finishes.length) {
          backfillUnlock("daily-first");
          backfillUnlock("daily-win");
          if (longest >= 3) backfillUnlock("daily-three");
          if (longest >= 7) backfillUnlock("daily-seven");
        }
        const total = row.total;
        const wins = row.practice_wins;
        const days = db.prepare("SELECT count(*) AS count FROM achievement_days WHERE player=?")
          .get(row.id).count;
        if (total >= 100) backfillUnlock("novice");
        if (total >= 1000) backfillUnlock("tempered");
        if (total >= 10000) backfillUnlock("ten-thousand");
        if (wins >= 10) backfillUnlock("ten-wins");
        if (wins >= 100) backfillUnlock("hundred-wins");
        if (days >= 30) backfillUnlock("thirty-days");
      }
      db.exec("COMMIT");
    } catch (error) {
      if (db.isTransaction !== false) db.exec("ROLLBACK");
      throw error;
    }
  }

  backfill();

  return {
    practiceOpened,
    practiceScored,
    hasPracticeGuess(player, roundId, word) {
      const fingerprint=createHmac("sha256",secret)
        .update(player + "/" + roundId + "/" + word.toLowerCase()).digest("hex");
      return Boolean(queries.seenWord.get(player,roundId,fingerprint));
    },
    dailyScored,
    renamed,
    view: key => view(key, new Date(clock() + 8 * 3600000).toISOString().slice(0, 10)),
    markSeen(key) {
      const person = queries.player.get(key);
      if (!person) return view(key, new Date(clock() + 8 * 3600000).toISOString().slice(0, 10));
      markSeen(person.id);
      return view(key, new Date(clock() + 8 * 3600000).toISOString().slice(0, 10));
    },
    playerId: key => queries.player.get(key)?.id ?? null
  };
}
