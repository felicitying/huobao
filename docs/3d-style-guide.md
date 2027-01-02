# 3D 国漫选型与实测

[打开选图](https://felicitying.github.io/huobao/?styles=1) · [看封面和三类实测图](https://felicitying.github.io/huobao/acceptance/index.html)

题材决定故事中有什么，风格决定它们看起来怎样。比如同样写一枚玉佩，青玉仙侠应保留透光和浅金高光，乱世军武更强调磕痕与灰冷侧光。选择现实生活后，后来出场的妖怪也应处在相同的自然光下。

| 方向 | 推荐选项 | 观察依据 |
| --- | --- | --- |
| 修仙、宗门 | [青玉仙侠](https://felicitying.github.io/huobao/acceptance/index.html#3d-jade) | [《一梦青玄，惹不起的团宠小师妹》](https://hongguoduanju.com/detail?series_id=7673908191725358105)的青玉、金边和浅色石阶。[《谁让这个文盲修仙的》第六季](https://hongguoduanju.com/detail?series_id=7703473850738035737)的青色透光与金属刻纹。 |
| 妖族、重甲、神话 | [暗金神怪](https://felicitying.github.io/huobao/acceptance/index.html#3d-myth) | [《万妖图录传》](https://hongguoduanju.com/player/7617687367452724249)开场的毛发、雕花重甲、金色亮边与深色尘雾。 |
| 人物特写、唯美古装 | 3D唯美国漫 | [《聚宝仙盆之杂灵根才是真BOSS》](https://hongguoduanju.com/detail?series_id=7615465407347952664)的暖色人物近景，眼神与发丝细节。[《咱家剑宗团宠小师妹》](https://hongguoduanju.com/detail?series_id=7658588577797786648)中幼年角色的圆脸、大眼适合只在对应角色描述中指定。 |
| 乱世、军旅 | [乱世军武](https://felicitying.github.io/huobao/acceptance/index.html#3d-war) | [《持械入宋》](https://hongguoduanju.com/detail?series_id=7666404568275635224)的冷灰环境光、硬朗骨相和暗色制服。[《一身腱子肉，乱世做谋臣》](https://hongguoduanju.com/detail?series_id=7696066629439867966)的粗布、阵列与扬尘。室内权谋也可以选保留的 3D半写实国漫。 |
| 年代、乡村、都市 | [现实生活](https://felicitying.github.io/huobao/acceptance/index.html#3d-daily) | [《满院亲戚全是上古大妖》](https://hongguoduanju.com/player/7673855639302442008)开场人物的立体轮廓与旧衣纹理。[《穿越八零，我把娘俩宠成宝》推荐帖](https://hongguoduanju.com/community/post/7708804659196199486)关联的[播放器](https://hongguoduanju.com/player/7705824595416190014)显示《八零，我带妻女把日子过的红火》，只参考其旧屋、暗部漫反射和家常衣着。 |

以上为公开首集片段的观察，未推算平台份额。新封面是独立创作。正片画面没有进入仓库或模型请求。

## 怎么复核

1. 在项目启动台打开“原文实测”项目。Windows 本地更新并重新启动前后端后，可用“导入云端实测项目”将随仓库保存的结果写入本地数据库。
2. 在第一集对照原文与 AI 标准剧本，再到素材库核对所有独立出场主体、地点和可交互道具。实测每类选一个代表出图，其他资产保留文字。背景陈设和附着细节随场景、道具记录。
3. 打开验收页，逐张放大。风格对照看建模、颜色、材质和光影。角色版式单独检查左侧正面头肩大图、右侧正面、侧面和背面全身、素面与纯白底。风格符合不代表四视图全部符合。
4. 网页展示快照。实际生成在 GitHub Actions 部署的临时前后端运行，通过浏览器新建项目并点击生图。测试不生成视频或九宫格。
