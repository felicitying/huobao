const sheetHeading = '\n【角色四视图】'

const sheetDirection = [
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
