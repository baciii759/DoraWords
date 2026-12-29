import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

export const revision = "75c43b069aac4d136ba6bc1122f995fedcfd2781";
export const root = new URL("../models/bge-small-zh-v1.5/", import.meta.url);
export const digests = {
  "tokenizer.json": "48cea5d44424912a6fd1ea647bf4fe50b55ab8b1e5879c3275f80e339e8fae26",
  "tokenizer_config.json": "e6f3b96db926a37d4039995fbf5ad17de158dfb8f6343d607e4dbaad18d75f5a",
  "onnx/model_quantized.onnx": "15b717c382bcb518ba457b93ea6850ede7f4f1cd8937454aa06972366cd19bcc"
};

export function verify(file, bytes) {
  if (createHash("sha256").update(bytes).digest("hex") !== digests[file]) {
    throw new Error("Model checksum mismatch: " + file);
  }
  return bytes;
}

export async function readModel(file) {
  return verify(file, await readFile(new URL(file, root)));
}
