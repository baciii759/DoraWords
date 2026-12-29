import { dirname, join } from "node:path";
import { createScorer } from "./scoring.mjs";
import { createApp } from "./http.mjs";

const host = process.env.HOST || "127.0.0.1";
const port = Number(process.env.PORT || 4173);
const dbPath = process.env.DORAWORDS_DB || "var/leaderboard.sqlite";
const accessFile = process.env.DORAWORDS_ADMIN_ACCESS_FILE || join(dirname(dbPath), "admin-access.json");
const server = createApp(await createScorer(), { dbPath, accessFile });
server.listen(port, host, () => console.log("DoraWords ready on port " + server.address().port));
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    server.close(() => process.exit(0));
    server.endWatches();
  });
}
