# Third-Party Notices

本项目的页面与游戏逻辑为原创实现。运行时通过公开 CDN 下载以下第三方开源组件与模型，项目仓库本身未内置模型权重。

## BAAI/bge-small-zh-v1.5

- 作者：Beijing Academy of Artificial Intelligence（BAAI，北京智源人工智能研究院）
- 来源：https://huggingface.co/BAAI/bge-small-zh-v1.5
- 许可证：MIT
- 用途：中文语义向量模型，输出 512 维 embedding。

## Xenova/bge-small-zh-v1.5

- 维护者：Xenova
- 来源：https://huggingface.co/Xenova/bge-small-zh-v1.5
- 许可证：继承上游 BAAI 模型的 MIT 许可证
- 用途：上述模型转换为 ONNX 格式的浏览器版本；运行时下载 `onnx/model_quantized.onnx`、分词器与配置，不修改模型权重。

## Transformers.js

- 作者：Hugging Face
- 包名：`@huggingface/transformers@3.7.5`
- 来源：https://github.com/huggingface/transformers.js
- 许可证：Apache-2.0
- 用途：在浏览器中加载 ONNX 模型、分词和运行特征提取管线。

## ONNX Runtime Web

- 作者：Microsoft
- 来源：https://github.com/microsoft/onnxruntime
- 许可证：MIT
- 用途：由 Transformers.js 调用的 WebAssembly 推理运行时。

## jsDelivr

- 来源：https://www.jsdelivr.com/
- 用途：提供 `@huggingface/transformers@3.7.5` 浏览器模块的 CDN 分发。

## Hugging Face

- 来源：https://huggingface.co/
- 用途：提供 `Xenova/bge-small-zh-v1.5` 模型文件的下载托管。

MIT 与 Apache-2.0 许可证允许使用、修改与再分发，但再分发相应代码或模型时应保留原版权与许可证声明。当前实现仅在浏览器中按需下载公开模型，不声称拥有 BAAI 模型或上述第三方软件的著作权。
