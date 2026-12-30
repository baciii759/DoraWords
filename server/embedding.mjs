import { Tokenizer } from "@huggingface/tokenizers";
import * as ort from "onnxruntime-web";
import { readModel } from "./model-files.mjs";

function int64(values) {
  return new ort.Tensor("int64", BigInt64Array.from(values, BigInt), [1, values.length]);
}

export async function createEmbedder(vocabulary = new Set()) {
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

  return async function embed(word) {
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
  };
}
