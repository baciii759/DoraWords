// Predict only a boundary. The decoder never receives a puzzle word or a score.
function features(text, edge) {
  const keys = new Set(["bias", "size" + Math.min(text.length, 6)]);
  for (let n = 1; n <= Math.min(3, text.length); n++) {
    keys.add("end" + text.slice(-n));
    keys.add("beg" + text.slice(0, n));
  }
  for (const n of [1, 2]) {
    for (let i = 0; i + n <= text.length; i++) keys.add("has" + text.slice(i, i + n));
  }
  keys.add("join" + text.at(-1) + edge);
  keys.add("edge" + edge);
  return keys;
}

export function makeUtteranceReader(model) {
  const { weights, threshold } = model;
  if (weights?.length !== 2 || !Number.isFinite(threshold)) throw Error("Invalid boundary model");
  return function content(raw) {
    if (raw.length < 3) return raw;
    let best = threshold, word = raw;
    for (const side of [0, 1]) {
      const text = side ? [...raw].reverse().join("") : raw;
      for (let n = 2; n < text.length && n <= 8; n++) {
        let evidence = 0;
        for (const k of features(text.slice(0, n), text[n])) evidence += weights[side][k] || 0;
        if (evidence > best) {
          best = evidence;
          word = side ? raw.slice(0, -n) : raw.slice(n);
        }
      }
    }
    return word;
  };
}
