import { stripCharacterSheetLayout, withCharacterSheetLayout } from './character-sheet.js'

export type AssetRole = 'character' | 'scene' | 'prop'

const media: Record<string,string> = {
  '3d-jade':'通透仙侠三维动画，青白反光、柔亮金边、轻薄材质。玉质仅用于剧本指定的玉器。',
  '3d-myth':'暗金神怪三维动画，冷墨暗部、暖色轮廓光、雕塑感剪影，毛发与金属分别着色。',
  '3d-war':'历史军武半写实CG，克制的冷暖侧光、磨损与尘土，维持建模感，禁用超自然辉光。',
  '3d-daily':'生活向三维国漫，简化体块与自然漫反射，场景及小物亦须保留动画建模感，禁止真人照片。',
  '3d':'半写实国漫三维建模，保留雕塑感体块、发束分组、层次分明的材质与体积光，拒绝真人照片。',
  anime:'日系二维赛璐璐，边线清晰，阴影为硬边色块，物件也用相同线宽与高光。',
  ghibli:'手绘水粉动画，温暖散射光，轮廓柔和，保留手绘笔触。',
  watercolor:'透明水彩薄染，保留纸白、细微纸纹和色层渗化，金属高光也用留白表现。',
  comic:'粗黑勾线、半调网点、冷暖撞色，物件投影也按印刷漫画处理。',
  guofeng:'国风二点五维插画，细线勾勒、层染与雾化远景，保持丝绢色泽。',
  webtoon:'韩系网漫，细线与粉金柔亮渐变，金属、花瓣和建筑都按漫画简化明暗，拒绝实物照片。',
  noir:'纯黑白漫画，只用墨线、排线、网点和留白。原文的颜色转换为灰阶明度，禁止局部彩色。',
  'film-09':'宣纸水墨飞白，保留淡墨层次与小面积朱红。',
  'film-10':'纤细漫画线条、粉彩平涂和柔和渐变。',
  'film-11':'橙黑限色版画，保留木刻刀痕和粗黑剪影。',
  'film-12':'二维手绘剧场动画，蓝绿空气透视，蓝与青绿清透明亮，阴影仍保留色相和层次。',
  'film-29':'二维赛璐璐，动感墨线与青红高对比。',
  'film-50':'圆润夸张的三维卡通比例，造型简洁，材质柔和。',
  // 新增五种风格：项目画风约束里补上各自媒介，避免只靠风格前缀与参考图。
  '3d-family':'美式三维动画电影媒介，圆润三维建模、柔和体积光与全局光照、细腻毛发与柔软材质。',
  'live-daily':'手机生活流实拍摄影媒介，自然生活光、真实肤质与轻微噪点，日常都市实景。',
  'live-period-film':'年代剧胶片实拍摄影媒介，泛黄褪色、胶片颗粒与柔光晕，年代实景陈设。',
  'live-wasteland':'末世废土写实摄影媒介，灰黄沙尘、粗粝材质与强侧逆光，废墟实景。',
  '2d-motion-comic':'传统动态漫二维绘制媒介，清晰描线与平涂色块、漫画式简化明暗。',
}
const roles = {
  character:'年龄、性别、体态、发型、鞋履与物种按本次资产，封面只提供材质和光色，不借用其脸、性别、首饰或衣裙。根据角色身份与动作需要保留服装剪裁、轮廓和鞋履。上文旧构图与固定四格冲突时，以下方角色四视图规范为准。',
  scene:'无人物环境空镜，无人影、倒影或剪影。按剧本布置空间与时代。未指定文字则保持招牌空白；必须入镜的文字使用剧本指定的内容和语言。',
  prop:'单件道具完整入画，白底无手无人。白底仅限定背景。物体的轮廓、明暗过渡、投影边缘与材质纹理均按项目媒介呈现。',
}
const mark='\n【项目画风约束】'
const directives=/^(?:(?:画风|风格|绘制媒介|渲染风格|style)\s*[:：]\s*)?(?:真人摄影|真人实拍|照片级写实|超写实摄影|产品摄影|标准产品摄影视角|赛璐璐|水彩(?:画风|风格)?|黑白漫画|日漫风格|3D渲染|photorealistic(?: photography)?|live.action|watercolor|anime style|3d render)$/i

export function composeAssetPrompt(value:string,prefix:string,input:string,role:AssetRole,known:string[]) {
  let body=input.split(mark)[0].trim()
  if(role==='character')body=stripCharacterSheetLayout(body)
  // Only remove complete preset prefixes. A physical object such as a watercolour brush is story content.
  for(const p of [...new Set([prefix,...known])].filter(Boolean).sort((a,b)=>b.length-a.length)){
    if(body===p || (body.startsWith(p)&&/^[,，。\s]/.test(body.slice(p.length))))body=body.slice(p.length).replace(/^[,，。\s]+/,'')
  }
  body=body.replace(/(^|[,，；;。\n])([^,，；;。\n]+)/g, (all,sep,t)=>directives.test(t.trim())?'':all).replace(/^[,，；;。\s]+/,'')
  const medium=media[value] || (/^film-(27|41|42|49)$/.test(value)?'高精度三维国漫，统一建模比例、材质和体积光。':
    /^film-\d\d$/.test(value)?'电影实拍，采用项目指定曝光、色彩与镜头质感，保持自然材质。':'')
  const prompt=prefix+', '+body+mark+medium+roles[role]+'题材、时代、地点和人物身份由剧本确定。画面媒介、线条、光影和色彩服从项目风格。'
  return role==='character'?withCharacterSheetLayout(prompt):prompt
}
