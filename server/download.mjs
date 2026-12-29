import { mkdir, writeFile, rename, rm } from "node:fs/promises";
import { digests, readModel, revision, root, verify } from "./model-files.mjs";

await mkdir(new URL("onnx/", root), { recursive: true });
for (const file of Object.keys(digests)) {
  try {
    await readModel(file);
    console.log("Verified", file);
    continue;
  } catch (error) {
    if (error.code && error.code !== "ENOENT") throw error;
  }
  const url = "https://huggingface.co/Xenova/bge-small-zh-v1.5/resolve/" + revision + "/" + file;
  const response = await fetch(url, { signal: AbortSignal.timeout(120000) });
  if (!response.ok) throw new Error(file + " HTTP " + response.status);
  const bytes = verify(file, Buffer.from(await response.arrayBuffer()));
  const tmp = new URL(file + "." + process.pid + ".tmp", root);
  try {
    await writeFile(tmp, bytes);
    await rename(tmp, new URL(file, root));
    console.log("Installed", file);
  } finally {
    await rm(tmp, { force: true });
  }
}
