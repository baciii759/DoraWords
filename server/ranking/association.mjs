// Same frozen full model. The first five logits predict relation classes in
// N,C,F,H,S order. The sixth ranks guesses. No game history is used.
import { featureNames } from "./features.mjs";

const word = featureNames.indexOf("word");
const topic = featureNames.indexOf("word_topic");
const tag = featureNames.indexOf("word_top");
const scene = featureNames.indexOf("bge_scene");
const peak = featureNames.indexOf("bge_peak");
const domain = featureNames.indexOf("guess_to_domain");
const overlap = featureNames.indexOf("overlap");
const semantic = featureNames.indexOf("bge");
const concept = featureNames.indexOf("combined");
const contains = featureNames.indexOf("containment");
const neighborGap = featureNames.indexOf("near_gap");
const ramp = (value, low, high) => Math.min(1, Math.max(0, (value - low) / (high - low)));

export function associationStrength(logits, features) {
  const relations = logits.subarray(0, 5);
  const max = Math.max(...relations);
  const mass = Array.from(relations, x => Math.exp(x - max));
  const weak = (mass[0] + mass[1]) / mass.reduce((a, b) => a + b, 0);

  // Normalize against the training distribution of category-only and
  // functional pairs. Each encoder gets one vote, even with many tags.
  const lexical = Math.max(
    ramp(features[word], .55, .77), ramp(features[topic], .57, .78), ramp(features[tag], .55, .85));
  const contextual = Math.max(ramp(features[scene], .41, .62), ramp(features[peak], .51, .85));
  const unsupported = 1 - (lexical + contextual) / 2;

  // Taper the penalty in the transition between the same-category and
  // functional anchors, without a hard boundary between score bands.
  const rank = logits[5];
  const strength = 1 / (1 + Math.exp(-rank));
  const penalty = 1.65 * (1 - ramp(strength, .40, .70)) * (.60 * weak + .40 * unsupported);

  // A broad domain, matching characters or weak agreement between the encoders
  // can mislead even a high rank. Exempt independent evidence of a direct link.
  const risk = Math.max(ramp(features[domain] - features[topic], -.05, .10),
    ramp(features[overlap], 0, .25), 1 - ramp(features[semantic], .38, .48));
  const corroboration = Math.max(features[concept], features[contains],
    ramp(features[word], .55, .77), ramp(features[tag], .55, .85), ramp(features[neighborGap], -.16, 0));
  const correction = 1.1 * ramp(strength, .30, .55) * risk * (1 - corroboration);
  return 1 / (1 + Math.exp(penalty + correction - 1.22 * rank));
}
