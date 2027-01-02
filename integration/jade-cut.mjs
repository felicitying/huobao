// Editorial pass after the model used all three slots before the transformation.
// Each row spans three seconds. A camera setup can span multiple rows.
const shots=[
  ['无处容身',1,[1,2,3],[],[
    ['近景·平视·慢推','@哪吒 的手穿过石阶，指尖散成光尘。他惊抬双眼说：「师父，我快散了！」','半透明的 @哪吒 再次握拳，仍攥不住一粒尘。'],
    ['过肩·微俯·固定','越过右侧 @太乙真人 的月白衣袖，见左下 @哪吒 跪在阶前。真人画外问：「你的金身呢？」','@哪吒 低头说：「爹砸了我的金身，」','@哪吒 肩头一颤，低声说：「连行宫也一把火烧了。」'],
    ['中近景·平视·固定','@哪吒 抬眼，强忍眼泪说：「骨肉我都还他了。」','@哪吒 看着自己消散的手，轻声说：「他还要我还什么？」'],
    ['中景·侧面·缓移','右侧 @太乙真人 走下石阶，伸手虚托住徒弟，沉声说：「不必再还了。」','@太乙真人 回头唤道：「金霞，去五莲池。」洞口 @金霞童子 回身。','@太乙真人 说：「两枝莲花，三片荷叶。」@金霞童子 转身出洞，青衣掠过镜头。']
  ]],
  ['莲心一跳',1,[1,2,3],[1,2,3],[
    ['中景·平视·跟移','青衣划出画面，时间跳切至 @金霞童子 从洞口捧回两枝莲花、三片荷叶。','@金霞童子 将花叶放在师徒之间，退到画外。左侧 @哪吒 的魂影已近透明。'],
    ['特写·俯视·固定','右侧 @太乙真人 拂袖分瓣，粉白花瓣铺成三才。','青绿叶梗折作细密关节，三片荷叶依次托起，合成莲台。','@太乙真人 指尖松开，一粒金丹落入莲心，清响一声，金纹亮起。'],
    ['中景·侧面·慢推','右侧 @太乙真人 掐诀向左虚引，@哪吒 唯一的魂影化光没入莲心。','@太乙真人 喝道：「哪吒！不成人形，更待何时！」花瓣合拢，洞内骤静。','一声有力的心跳。莲瓣层层舒展，粉白莲衣裹身的 @哪吒 跃出，双足落地。'],
    ['近景·平视·固定','@哪吒 跪下，掌心按实在同一块石阶上，灰尘从指缝挤出。','@哪吒 缓缓张开手，掌中一粒石屑。他笑中含泪，轻唤：「师父。」']
  ]],
  ['踏轮下山',2,[1,2],[4,5,6,7,8,9],[
    ['中近景·平视·固定','桃花落入左侧 @哪吒 张开的手，他握紧拳头说：「这笔账，我得问个明白。」','右侧 @太乙真人 横递火尖枪，说：「先接稳了。」'],
    ['全景·平视·跟移','@哪吒 右手扣紧枪杆，@太乙真人 松手退后。','@哪吒 转腕挑枪，枪尖带起一弧落花。','@哪吒 弓步收势，枪尖悬在一片桃花前，分毫不动。'],
    ['中景·微俯·慢推','@太乙真人 一挥袖，风火二轮落地，火焰贴着轮缘转动。','@太乙真人 撑开豹皮囊，囊口露出乾坤圈、混天绫与一块金砖。','@哪吒 左手接过囊系于腰间。@太乙真人 说：「往陈塘关走一遭吧。」'],
    ['全景·低角度·上摇','@哪吒 持枪躬身说：「拜谢师父！」起身踩稳风火轮。','双轮腾空，@哪吒 提火尖枪掠出桃园，朝山下陈塘关飞去，桃花在身后回落。']
  ]]
]
export async function recut({p,api,ep,path,save,step,ensure}){
  step('editorial-cut')
  const boards=shots.map(([title,scene_id,character_ids,prop_ids,groups],i)=>{
    const location=p.assets.find(a=>a.role==='scene'&&a.id===scene_id).name
    const time=i===2?'上午':'清晨'
    const atmosphere=i===2?'桃园日光，风声与落花':'洞口青色天光，石壁暖金反光，脚步与回声'
    const lines=[]
    const description=groups.map(([camera,...actions],j)=>{
      for(const action of actions){
        const t=lines.length*3
        lines.push('['+t+'-'+(t+3)+'秒][镜头'+(j+1)+'·'+camera+'] '+(t?'':'@'+location+'，'+atmosphere+'。')+action)
      }
      return '【镜头'+(j+1)+'】'+actions.join('')
    }).join('\n')
    ensure(lines.length===10,'cut-time')
    return {storyboard_number:i+1,scene_id,character_ids,prop_ids,title,description,duration:30,location,time,atmosphere,
      shot_type:groups.map(g=>g[0].split('·')[0]).join(' → '),angle:groups.map(g=>g[0].split('·')[1]).join(' → '),
      movement:groups.map(g=>g[0].split('·')[2]).join(' → '),video_prompt:lines.join('\n')}
  })
  const script=boards.map((b,i)=>'## S0'+(i+1)+' | '+(i===2?'外景':'内景')+' · '+b.location+' | '+b.time+' · '+b.title+'\n\n'+b.description.replace(/【镜头\d+】|@/g,'')).join('\n\n')
  await api(path,{script_content:script},'PUT')
  p.initialScript=p.script
  p.initialOptimization=p.boards
  p.script=script
  p.boards=boards
  p.cut=2
  p.updated=new Date().toISOString()
  await save()
}
