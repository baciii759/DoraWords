import { createEmbedder } from "./embedding.mjs";
import data from "../data.js";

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

export function isWord(word) {
  return typeof word === "string" && /^[\u3400-\u9fffA-Za-z0-9]{1,12}$/.test(word);
}

export function isGuess(value) {
  return isWord(value?.word) && Number.isInteger(value.targetId) && value.targetId >= 0 && value.targetId < data.lexicon.length;
}

export async function createScorer({ sharedEmbed } = {}) {
  const embed = sharedEmbed ?? await createEmbedder(vocabulary);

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
