import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

export const wordHash = "5515923c7e67cdc7eb42996546e0bad273c8452f3bfad6db0794e51c848d151b";
const dims = 200;
function unit(v) {
  let norm = 0;
  for (const a of v) norm += a*a;
  const k = 1 / (Math.sqrt(norm) || 1);
  for (let j=0;j<v.length;j++) v[j] *= k;
  return v;
}
export function loadWords() {
  const buf = readFileSync(new URL("../../models/light.bin",import.meta.url));
  if (createHash("sha256").update(buf).digest("hex") !== wordHash) throw Error("Unexpected word vector file");
  let pos = buf.indexOf(10)+1;
  const [size,d] = buf.subarray(0,pos).toString().trim().split(" ").map(Number);
  if (d!==dims || size!==143613) throw Error("Unexpected word vector shape");
  const index = new Map();
  const table = new Float32Array(size*d);
  const raw = Buffer.from(table.buffer);
  const mean = new Float64Array(d);
  for (let i=0;i<size;i++) {
    const stop = buf.indexOf(32,pos);
    const word = buf.subarray(pos,stop).toString("utf8").trim();
    pos=stop+1;
    buf.copy(raw,i*d*4,pos,pos+d*4);
    pos+=d*4;
    const row=unit(table.subarray(i*d,(i+1)*d));
    for(let j=0;j<d;j++) mean[j]+=row[j]/size;
    index.set(word,i);
  }
  function lookup(w) {
    const i = index.get(w);
    return i===undefined ? null : table.subarray(i*d,(i+1)*d);
  }
  // An unseen multiword expression uses all its known spans. Longer spans carry more evidence.
  function vector(w) {
    const exact = lookup(w);
    if (exact) return {v:exact,known:1};
    const sum = new Float32Array(d);
    for(let i=0;i<w.length;i++) for(let k=i+1;k<=w.length;k++) {
      const part=lookup(w.slice(i,k));
      if (!part) continue;
      for (let j=0;j<d;j++) sum[j]+=part[j]*(k-i)**3;
    }
    return {v:unit(sum),known:0};
  }
  return {vector,mean,lookup,unit};
}
