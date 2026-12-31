# 画风与资产联调

在[风格选择器](https://felicitying.github.io/huobao/?styles=1)中按题材筛选，点一张封面，再切换角色、场景或道具。展开测试原文可对照剧情。勾选「将样片原文带入第一集」只复制原文，不会自动调用付费模型。正式应用需先启用图片配置。

[样片库](https://felicitying.github.io/huobao/)提供 64 个示例项目。样片包含 8 个原有画风和 56 个按图谱命名的视觉方案，题材与画风有重叠。图片来自原始参考图及本次生成的设定图，缩略图用于选风格，不代表模型的最终输出分辨率。Pages 只保存当前标签页内的改动。

## 验证范围

[首轮回放记录](style-replay-results.json)包含项目与剧集编号、三类图片落盘尺寸和参考图核验结果。[原文和资产清单](../frontend/app/style-samples.json)保留了后续润色的短篇和对应资产。[图片目录](../frontend/app/public/styles)按画风键和用途命名。

- Chromium 操作新建项目，真实后端创建剧集，保存内容并执行改写、提取、提示词工具与生图任务，最后从素材库读回图片。
- 本地测试服务按固定顺序返回预先编写的工具调用，并将预生成图片返回给图片适配器。它校验了生成请求中的风格提示词和参考图字节。记录不能证明外部模型提取正确率或实际出图质量。
- 测试数据库和任务产物保留在本机 data/style-checks 下，独立于用户数据库。只提交样片、脚本和脱敏结果。

从仓库根目录安装前后端依赖，安装 Chrome，再运行以下命令。

```sh
npm install --prefix integration --no-save --no-audit --no-fund playwright-core@1.56.1
npm run bundle:backend
npm run build:frontend
node integration/style-flow.mjs
```

可选环境变量 CHROME_PATH 指向本地浏览器，STYLE_LIMIT 限定项目数。回放使用本机 15692 端口，不需要真实密钥。
