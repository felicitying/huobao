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

## 现场出图记录

3D 漫剧另做了一组现场测试。火宝排队提交陆恒、临崖藏书阁和金龙钮青玉印三项任务，取出项目实际发送的提示词和同一张参考封面，手动转交本次会话的 ChatGPT 生图工具。三张新图分别通过本机适配服务回传，项目完成入库和素材库回显。文字和提取步骤仍使用脚本回放，未调用用户的商业服务。线上展示使用三张任务原图转换的 WebP。

- [任务时间、实际请求和返回尺寸](3d-session.json)
- [素材库回显截图](3d-assets.png)
- [角色四视图](../frontend/app/public/styles/3d-character.webp) · [藏书阁](../frontend/app/public/styles/3d-scene.webp) · [青玉印](../frontend/app/public/styles/3d-prop.webp)

## 云端原文验收

[对照页](https://felicitying.github.io/huobao/acceptance/)与[原文及出处](../frontend/app/public/acceptance/readings.json)独立于回放记录。相同的原文可以用于对比不同画风。资产依据保存的标准剧本提取。剧本改写保留原文人物、时代和地点，项目画风由后端在提交生图时注入。人工补录在验收页单列。

在 GitHub 仓库的 Actions Secrets 中分别保存 HUOBAO_TEXT 和 HUOBAO_IMAGE。每个值是一个 JSON 对象，含 provider、base_url、model、api_key。只在仓库 Secrets 或自己的本机设置中填写密钥，切勿提交到代码、日志或讨论区。

从主分支手动运行 Style acceptance。check 只验证选择器与建项目，pilot 使用付费服务试拍首组，batch 仅在首组完成后运行剩余项目。每个项目最多提交角色、场景、道具各一项。任务中断后请先核对服务商记录与已保存结果。recheck.json 只在修改后触发补跑，跳过同风格曾经提交过的资产类别。补测可指定尚未提交过的固定道具或场景，保留既有实测图。

应用的生产构建在 GitHub 托管运行器临时启动，数据库只用于本次测试。工作流只保存可公开的结果 JSON 与重新编码的图片。素材保存后，在主分支运行 Full stack and Pages 更新展示。完成出图的项目在启动台标为「原文实测」，未完成的仍显示原有样片。风格符合度需要查看图片后另行记录。

## 导入本地项目

在本地代码目录执行 `git pull --ff-only`，重启本地服务，再从启动台点击「导入云端实测项目」。项目使用独立的实测数据标记，导入原文、标准剧本、清单与已保存的图片。未生图的资产也会出现在素材库。再次导入会同步新增的实测素材，保留本地标题、剧本、已有图片和已删资产，不会调用模型。

浏览器联调通过普通素材页验证项目风格、封面参考和编辑后重绘的请求内容。联调用本地响应夹具检查程序行为。风格验收页的实测图来自配置的云端模型，按各组实际出图的类别评审。
