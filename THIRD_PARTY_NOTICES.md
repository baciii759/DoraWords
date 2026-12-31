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

## V4 研究资源

本包仅供腾讯内部非商业评分研究。新增关联度网络由本地训练，训练信号为 agy（Gemini Neon High）对合成中文词对的独立判断及既有的关系分类。补充词义材料由 agy 按词条撰写。`server/ranking/references.f32` 为使用上述 BGE 编码器预计算的静态词条特征。实际推理不访问 agy。

`models/phrases.bin` 为本项目整理的搭配统计索引，以 [Tencent AI Lab 中文词向量](https://ai.tencent.com/ailab/nlp/en/embedding.html) 的 [v0.2.0 词表镜像](https://huggingface.co/conanyu/tencent-ailab-embedding-zh-d200-v0.2.0-optim/tree/26b432a69cca98e291a76b6e8e8890f3527b67b5) 为输入，使用排名和邻接词形作特征，已进行筛选与聚合。该资源不包含原始向量矩阵。上游标注了研究用途限制及 [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)。请保留署名、源链接与改动说明，变更使用范围前重新核对上游条款。

## V5 研究资源

V5 继续使用上述服务端 BGE、整词向量、词义与搭配索引。其原有版权、署名和使用范围保持不变。本包仅用于内部非商业实验。

- 新增数值参照和静态概念背景由 agy 的 Gemini Neon High 根据词库词目及合成输入独立生成。评分与候选设计相互隔离，模型未获得上述实验的玩家身份或线上对局数据。
- `cards-v5.i8` 将背景词的 BGE 表征按词条压缩为有符号八位向量。V5 排序网络、校准曲线、背景预测网络与边界判别器由本地训练产生。V5 的神经评分文件还包含一个有权重上限的 V4 冻结参考分支。
- 数值标注代表模型意见，未经过真人群体校准。未经进一步评估不应将得分解释为统计概率。
