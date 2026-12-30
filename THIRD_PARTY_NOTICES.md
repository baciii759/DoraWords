# 第三方声明

DoraWords 在部署时安装分词器和推理运行库，并通过 `npm run model` 下载模型文件。仓库不含模型权重。运行时由 Node.js 进程加载本地文件。

| 组件 | 作者或维护者 | 许可证 | 用途 |
| --- | --- | --- | --- |
| [BAAI/bge-small-zh-v1.5](https://huggingface.co/BAAI/bge-small-zh-v1.5) | 北京智源人工智能研究院（BAAI） | MIT | 将中文词语编码成 512 维语义向量 |
| [Xenova/bge-small-zh-v1.5](https://huggingface.co/Xenova/bge-small-zh-v1.5/tree/75c43b069aac4d136ba6bc1122f995fedcfd2781) | Xenova | MIT，继承上游模型许可 | 提供量化 ONNX 权重、分词器和配置 |
| [@huggingface/tokenizers](https://github.com/huggingface/tokenizers.js) `0.3.0` | Hugging Face | Apache-2.0 | 服务端分词 |
| [onnxruntime-web](https://github.com/microsoft/onnxruntime) `1.22.0-dev.20250409-89f8206ba4` | Microsoft | MIT | 在 Node.js 中通过 WebAssembly 执行 CPU 推理 |

模型文件由 Hugging Face 托管。部署脚本使用 Xenova 仓库的固定版本 `75c43b069aac4d136ba6bc1122f995fedcfd2781`，校验 `onnx/model_quantized.onnx`、`tokenizer.json` 与 `tokenizer_config.json`，不修改模型权重。

再分发相关组件或模型时，请保留上游版权声明、许可证和适用的 NOTICE 文件。

## 完整版关系排序实验的额外资源

- 完整版读取 [Tencent AI Lab Chinese Embedding](https://ailab.tencent.com/ailab/nlp/en/embedding.html) 的 [轻量词向量](https://huggingface.co/shibing624/text2vec-word2vec-tencent-chinese)。原始项目注明研究用途和 CC BY 3.0。该文件仅保存在服务端，用于内部非商业评分实验，按固定版本校验 SHA-256。其他用途需另行核实授权。
- 两版共用的 `models/concepts.json` 是离线词义索引，由离线预处理脚本依据 [Chinese Open Wordnet](https://omwn.org/omw1.html)（Francis Bond、Shan Wang，2013–2014）、[Princeton WordNet 3.0](https://wordnet.princeton.edu/license-and-commercial-use) 和 [CC-CEDICT](https://www.mdbg.net/chinese/dictionary?page=cc-cedict)（社区贡献者，MDBG 发布）构建，进行了中文词形清理、英文释义分词与概念、上下位关系映射。前两者的原许可和版权声明随包保留在 `models/Chinese-Open-Wordnet.txt`、`models/WordNet-license.txt`。CC-CEDICT 及本包加工得到的该索引按 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) 提供；索引与项目代码分开授权。
