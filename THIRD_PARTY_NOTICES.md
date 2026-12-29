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
