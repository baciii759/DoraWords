import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { prepareRoomReview,roomCutoff } from "./room-revision.mjs";
import { createApp } from "./http.mjs";
import { engines, policyReader } from "./engines.mjs";

const host = process.env.HOST || "127.0.0.1";
const port = Number(process.env.PORT || 4173);
const dbPath = process.env.DORAWORDS_DB || "var/leaderboard.sqlite";
const accessFile = process.env.DORAWORDS_ADMIN_ACCESS_FILE || join(dirname(dbPath), "admin-access.json");
const policyFile = process.env.DORAWORDS_ROLLOUT_FILE;
const rollout=policyReader(policyFile);
// Keep V4 available when a later policy reverts only future assignments.
const learned=Boolean(policyFile);
const v5=learned && (rollout().version==="association-v5" || existsSync(new URL("./ranking/association-v5.json",import.meta.url)));
const {legacyScore,fullScore,associationScore,learnedScore,fifthScore}=await engines({full:Boolean(policyFile),learned,v5});
const roomReview=v5 ? await prepareRoomReview(dbPath,roomCutoff(policyFile),fifthScore) : undefined;
const server = createApp(legacyScore, { dbPath, roomReview, accessFile, fullScore, associationScore, learnedScore, fifthScore, rollout });
server.listen(port, host, () => console.log("DoraWords ready on port " + server.address().port));
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    server.close(() => process.exit(0));
    server.endWatches();
  });
}
