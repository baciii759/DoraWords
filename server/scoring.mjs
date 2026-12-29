import { Tokenizer } from "@huggingface/tokenizers";
import * as ort from "onnxruntime-web";
import data from "../data.js";
import { readModel } from "./model-files.mjs";

const entries = new Map(data.lexicon.map(entry => [entry.w, entry]));
const vocabulary = new Set(entries.keys());
const tagCounts = new Map();
const sceneOf = entry => entry.t.join(" ");
for (const entry of entries.values()) {
  vocabulary.add(sceneOf(entry));
  for (const tag of new Set(entry.t)) {
    vocabulary.add(tag);
    tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
  }
}

const unit = x => Math.max(0, Math.min(1, x));
const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);

function partialOverlap(first, second) {
  return !first.includes(second) && !second.includes(first) && [...first].some(c => second.includes(c));
}

export function isGuess(value) {
  return typeof value?.word === "string" && /^[\u3400-\u9fffA-Za-z0-9]{1,12}$/.test(value.word)
    && Number.isInteger(value.targetId) && value.targetId >= 0 && value.targetId < data.lexicon.length;
}

function int64(values) {
  return new ort.Tensor("int64", BigInt64Array.from(values, BigInt), [1, values.length]);
}

export async function createScorer() {
  const tokenizer = new Tokenizer(
    JSON.parse(await readModel("tokenizer.json")),
    JSON.parse(await readModel("tokenizer_config.json"))
  );
  // Run the original ONNX WASM kernels in Node, using local assets only.
  ort.env.wasm.numThreads = 1;
  const model = await ort.InferenceSession.create(await readModel("onnx/model_quantized.onnx"), {
    executionProviders: ["wasm"]
  });
  const cache = new Map();

  async function embed(word) {
    if (cache.has(word)) return cache.get(word);
    const { ids, attention_mask } = tokenizer.encode(word);
    const { last_hidden_state: output } = await model.run({
      input_ids: int64(ids),
      attention_mask: int64(attention_mask),
      token_type_ids: int64(ids.map(() => 0))
    });
    const cls = output.data.subarray(0, output.dims[2]);
    const norm = Math.hypot(...cls);
    if (cls.length !== 512 || !Number.isFinite(norm) || !norm) throw new Error("Invalid embedding");
    const vector = cls.map(x => x / norm);
    // Only keep public lexicon entries. Free-form inputs are not added to the cache.
    if (vocabulary.has(word)) cache.set(word, vector);
    return vector;
  }

  // Compare a word with both the whole scene and its strongest associated term.
  // A generic term that occurs in many scenes is less informative.
  async function association(entry, word, vector, scene) {
    const context = dot(scene, vector);
    let strongest = 0;
    for (const tag of entry.t) {
      let evidence = unit((dot(await embed(tag), vector) - 0.62) / 0.38);
      if (partialOverlap(tag, word)) evidence *= 0.5;
      if (tag.length >= 2 && word.includes(tag)) evidence = Math.max(evidence, 0.9);
      const specificity = 1 / (1 + 0.09 * Math.log2(tagCounts.get(tag)));
      strongest = Math.max(strongest, evidence * specificity);
    }
    return strongest * (0.46 + 0.40 * unit((context - 0.36) / 0.32));
  }

  async function score({ word, targetId }) {
    const target = data.lexicon[targetId];
    if (word.toLowerCase() === target.w.toLowerCase()) {
      return { exact: true, score: 100, cosine: 1 };
    }
    const targetVector = await embed(target.w);
    const guessVector = await embed(word);
    const cosine = dot(guessVector, targetVector);
    const direct = unit((cosine - 0.24) / (0.72 - 0.24)) ** 1.12;
    const targetScene = await embed(sceneOf(target));
    const guess = entries.get(word);
    const guessScene = guess ? await embed(sceneOf(guess)) : guessVector;
    const context = unit((dot(targetScene, guessScene) - 0.28) / 0.38);

    // Short Chinese words can score very high on a single shared character.
    // Reduce only the part of their similarity unsupported by the scenes.
    const weight = partialOverlap(word, target.w) ? 0.85 : (guess ? 0.30 : 0);
    const base = direct - weight * Math.max(0, direct - context);
    const forward = await association(target, word, guessVector, targetScene);
    const reverse = guess ? await association(guess, target.w, targetVector, guessScene) : 0;
    const affinity = base + (1 - base) * Math.max(forward, reverse);
    return { exact: false, score: Math.min(99.99, Math.round(10000 * affinity) / 100), cosine };
  }

  // Warm up and check the model before accepting any requests.
  await embed(data.lexicon[0].w);
  // A single WASM session must finish each run before the next one starts.
  let available = Promise.resolve();
  let pending = 0;
  return function enqueue(guess) {
    if (pending >= 64) return Promise.reject(new Error("Queue full"));
    pending++;
    const result = available.then(() => score(guess));
    const release = () => { pending--; };
    available = result.then(release, release);
    return result;
  };
}
