const sheetHeading = '\n【角色四视图】'

const sheetDirection = [
  '先划分任务：左边绘制一张肖像，右边只展示三具带发型的空白人台。人物描述中的眼神、表情、眉眼唇鼻与妆容只适用于左侧肖像，不向人台复制。',
  '单张16:9横图，纯白无缝背景。只画同一个角色的同一套妆造，固定为四格，从左至右一字排开。',
  '第1格正面头肩特写，正视镜头，双眼自然睁开，中性合唇，头顶、下巴和双肩完整。此格是全图唯一清晰刻画眼睛、眉毛、鼻嘴和面部纹理的视图。',
  '第2格正面全身，身体和双脚正对镜头。第3格严格90度侧面全身，朝画面左，肩胯与脚尖同向。第4格严格背面全身，只见后脑与背部。',
  '后三格是无面部细节的服装展示人台，沿用左图头型、发型、肤色、身材与衣着。第2格和第3格从发际线到下巴是连续光滑的空白素面，只有侧面外轮廓，禁止面罩。RIGHT THREE: faceless costume mannequins with hair, blank smooth heads, no eyes, brows, nose or mouth. Only the left portrait has facial features.',
  '三张全身图等比例等高，双脚对齐，不重叠。头顶、发梢、手指、鞋底完整入镜，三张站姿相同，双臂略离身。正面与背面需展示同一件衣服的前后结构。',
  '采用平视、近正交的50mm等效视角，均匀柔光，弱接触阴影。左格约占宽度三分之一，后三格均分右侧，留白分隔。禁止额外分格、重复头部、道具手持、文字标注、编号、边框和水印。',
].join('')

/** Drop the generated layout section without touching the character's visual description. */
export function stripCharacterSheetLayout(prompt: string): string {
  const start = prompt.indexOf(sheetHeading)
  if (start < 0) return prompt.trim()
  const nextSection = prompt.indexOf('\n【', start + sheetHeading.length)
  return (prompt.slice(0,start) + (nextSection < 0 ? '' : prompt.slice(nextSection))).trim()
}

export function withCharacterSheetLayout(prompt: string): string {
  return stripCharacterSheetLayout(prompt) + sheetHeading + sheetDirection
}

// A geometry guide, separate from identity and art direction. No story details or costume.
export async function characterLayoutGuide() {
  const {default: sharp} = await import('sharp')
  const figure = (x:number, side=false, back=false) => `
    <g transform="translate(${x} 0)">
      <path fill="#d1d4d8" d="${side
        ? 'M-15 85 L18 85 L35 119 L30 233 L26 486 L32 503 L-52 503 L-52 494 L-25 484 L-33 233 L-38 142 Z'
        : 'M-19 84 H19 L65 113 L88 282 L68 285 L42 163 L44 252 L52 483 L66 503 H14 L5 280 H-5 L-14 503 H-66 L-52 483 L-44 252 L-42 163 L-68 285 L-88 282 L-65 113 Z'}"/>
      <ellipse cy="65" rx="34" ry="41" fill="${back?'#939ba3':'#eee6db'}"/>
      ${side?'<path fill="#eee6db" d="M-30 59 L-42 76 L-27 76Z"/>':''}
      ${back?'':'<path d="M-34 61 Q-32 22 0 24 Q35 23 34 61 Q0 36 -34 61" fill="#939ba3"/>'}
    </g>`
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540">
    <rect width="960" height="540" fill="white"/>
    <path d="M6 526 Q15 442 120 412 L125 345 H195 L200 412 Q305 442 314 526Z" fill="#d1d4d8"/>
    <ellipse cx="160" cy="232" rx="141" ry="173" fill="#eee6db"/>
    <path d="M19 214 Q20 57 160 54 Q300 51 301 214 Q160 89 19 214" fill="#939ba3"/>
    <g fill="#535961"><ellipse cx="105" cy="230" rx="15" ry="9"/><ellipse cx="215" cy="230" rx="15" ry="9"/></g>
    <path d="M160 242 L151 278 L168 278 M126 317 Q160 324 194 317" fill="none" stroke="#82746b" stroke-width="4"/>
    ${figure(428)}${figure(638,true)}${figure(846,false,true)}
  </svg>`
  const png=await sharp(Buffer.from(svg)).png().toBuffer()
  return 'data:image/png;base64,'+png.toString('base64')
}
