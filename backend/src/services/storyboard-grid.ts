/** Lines cross the whole sheet so unequal panels cannot be mistaken for merged beats. */
export async function storyboardGridGuide(portrait: boolean) {
  const {default: sharp} = await import('sharp')
  const [w,h] = portrait ? [756,1344] : [1344,756]
  const svg = `<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
    <rect width="${w}" height="${h}" fill="#ddd"/>
    <path d="M${w/3} 0V${h} M${w*2/3} 0V${h} M0 ${h/3}H${w} M0 ${h*2/3}H${w}" stroke="white" stroke-width="5"/>
  </svg>`
  const buffer = await sharp(Buffer.from(svg)).png().toBuffer()
  return 'data:image/png;base64,'+buffer.toString('base64')
}

export function storyboardGridPrompt(style:string, description:string) {
  return [style,
    '第一张参考图只给版式。在原位画满九格，三行三列等大，两条横线和两条竖线完整贯穿。禁止合并、跨格、留空和插入大幅主图。',
    '按时间由左向右排布九个瞬间。第一行左、中、右分别呈现初始位置、起始动作、动作回应。第二行左、中、右呈现关键动作准备、发生、直接变化。第三行左、中、右呈现反应、动作落点、结束姿态。动作少则细分同一动作，不添加新剧情。',
    '其余参考图用于保持面貌、服装、人物方位、道具数量与环境光色。每格独立成画，不复制四视图、人台或白底。不同时间状态不能同框，禁止文字、编号和字幕。',description].join('\n')
}
