<template>
  <div class="picker">
    <div class="picker-top">
      <div class="groups">
        <button type="button" v-for="g in groups" :key="g" :aria-pressed="group===g" @click="group=g">{{g}}</button>
      </div>
      <input v-model.trim="query" @keydown.enter.prevent type="search" class="input" placeholder="搜索风格或题材" aria-label="搜索风格">
    </div>
    <div class="layout">
      <div class="grid" ref="grid">
        <button type="button" v-for="p in filtered" :key="p.value" class="tile" :data-style="p.value"
          :aria-pressed="modelValue===p.value" @click="select(p.value)">
          <img v-if="p.sample" :src="url(p.value,'cover')" loading="lazy" alt="">
          <span v-else class="custom">{{p.name.slice(0,2)}}</span>
          <b>{{p.name}}</b>
          <span v-if="modelValue===p.value" class="badge">✓</span>
        </button>
        <p v-if="!filtered.length">未找到匹配风格</p>
      </div>
      <section v-if="selected" class="inspector" :key="modelValue">
        <template v-if="sample">
          <button type="button" class="hero" aria-label="放大查看" @click="zoom=true">
            <img :src="url(modelValue,active)" :alt="selected.name+' · '+labels[active]">
            <span>⤢</span>
          </button>
          <div class="thumbs">
            <button type="button" v-for="(title,k) in labels" :key="k" :disabled="!available(k)" :aria-pressed="active===k" @click="active=k">
              <img v-if="available(k)" :src="url(modelValue,k)" alt=""><span v-else>未出图</span>{{title}}
            </button>
          </div>
        </template>
        <h3>{{selected.name}}</h3>
        <p>{{selected.description}}</p>
        <p v-if="sample?.verifiedRoles">云端实测 · {{sample.verifiedRoles.length}} / 3 张 · {{sample.inventory.length}} 项资产</p>
        <p v-else-if="sample?.assetPrompts">本组按火宝任务请求现场出图，由 ChatGPT 转接生成。</p>
        <details v-if="sample"><summary>查看测试原文与提取结果</summary>
          <p>{{sample.source}}</p><p>{{sample.script}}</p>
          <p v-if="sample.inventory">{{sample.inventory.join(" · ")}}</p>
          <p v-else>{{sample.who}} · {{sample.place}} · {{sample.prop}}</p>
          <small>{{sample.sourceTitle || "原创短篇样本"}} · 图片为风格参考，实际输出取决于模型。</small>
        </details>
        <div v-if="zoom && sample" class="zoom" @click.self="zoom=false" @keydown.esc.stop="zoom=false">
          <button type="button" @click="zoom=false" autofocus>关闭 ×</button>
          <img :src="url(modelValue,active)" :alt="selected.name" @click="zoom=false">
        </div>
      </section>
    </div>
  </div>
</template>
<script setup>
import samples from '~/style-samples.json'
const props=defineProps({modelValue:String, presets:{type:Array,required:true}})
const emit=defineEmits(['update:modelValue'])
const labels={cover:'预览',character:'角色',scene:'场景',prop:'道具'}
const group=ref('全部'), query=ref(''), active=ref('cover'), zoom=ref(false), grid=ref()
const byKey=new Map(samples.map(s=>[s.value,s]))
const all=computed(()=>props.presets.filter(p=>p.is_active!==false).map(p=>({...p,sample:byKey.get(p.value)})))
const groups=computed(()=>['全部',...new Set(all.value.map(p=>p.sample?.group || '自定义'))])
const selected=computed(()=>all.value.find(p=>p.value===props.modelValue))
const sample=computed(()=>selected.value?.sample)
const filtered=computed(()=>all.value.filter(p=>(group.value==='全部'||(p.sample?.group||'自定义')===group.value)&&
 [p.name,p.value,p.description,p.sample?.place,p.sample?.who,p.sample?.prop].join(' ').toLowerCase().includes(query.value.toLowerCase())))
const base=useRuntimeConfig().app.baseURL
const available=k=>k==='cover'||!sample.value?.verifiedRoles||sample.value.verifiedRoles.includes(k)
const url=(id,k)=>k!=='cover'&&byKey.get(id)?.verifiedRoles
  ?base+'acceptance/results/'+id+'/'+k+'.webp'
  :base+'styles/'+id+'-'+k+'.webp'
function select(value){active.value='cover';emit('update:modelValue',value)}
watch([query,group],()=>{if(grid.value)grid.value.scrollTop=0})
</script>
<style scoped>
.picker-top,.groups,.thumbs{display:flex;gap:5px;align-items:center}
.picker-top{justify-content:space-between;margin-bottom:10px;flex-wrap:wrap}
.picker-top input{width:174px;height:32px;font-size:12px}
.groups{flex-wrap:wrap}
.picker button{font:inherit;color:inherit;border:0;background:none;cursor:pointer}
.groups button{padding:6px 8px;border-radius:8px;font-size:12px;color:var(--text-2)}
.groups button[aria-pressed=true]{background:var(--accent-bg);color:var(--accent-text);font-weight:650}
.layout{display:grid;grid-template-columns:1.55fr 1fr;gap:18px;height:clamp(295px,calc(100dvh - 375px),545px)}
.grid,.inspector{overflow:auto;min-height:0;padding:3px 7px 6px 3px;overscroll-behavior:contain}
.grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px 9px;grid-auto-rows:max-content;align-content:start}
.tile{position:relative;overflow:hidden;border-radius:11px;padding:0;box-shadow:inset 0 0 0 1px var(--border);text-align:left}
.tile img,.custom{width:100%;aspect-ratio:1.65;object-fit:cover;display:block;background:var(--accent-bg)}
.custom{display:grid;place-items:center}
.tile b{display:block;padding:7px 9px;font-size:12px;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
.tile:hover,.tile[aria-pressed=true],.thumbs button[aria-pressed=true] img{outline:2px solid var(--accent);outline-offset:1px}
.picker .badge{position:absolute;top:6px;right:6px;padding:2px 6px;background:var(--accent);color:white;border-radius:50%;font-size:12px}
.hero{width:100%;display:block;position:relative;padding:0}
.hero img{display:block;object-fit:contain;aspect-ratio:1.6;width:100%;border-radius:12px;background:rgba(128,128,128,.09)}
.hero span{position:absolute;bottom:8px;right:8px;padding:2px 6px;background:#161821b0;color:white;border-radius:6px}
.thumbs{margin:11px 0}
.thumbs button{width:25%;padding:2px;font-size:11px}
.thumbs button:disabled{cursor:default;color:var(--text-2)}
.thumbs span{display:grid;place-items:center;aspect-ratio:1.52;background:var(--bg);font-size:11px;margin-bottom:5px}
.thumbs img{display:block;width:100%;aspect-ratio:1.52;object-fit:cover;border-radius:6px;margin-bottom:5px}
.inspector h3{font-size:16px;margin:6px 0}
.inspector p,.inspector details{font-size:12px;line-height:1.65;color:var(--text-2);white-space:pre-line;margin:6px 0}
summary{cursor:pointer;color:var(--accent-text)}
.zoom{position:fixed;inset:0;background:#090c10ed;z-index:1100;display:grid;place-items:center}
.zoom img{width:min(90vw,1040px);height:82vh;object-fit:contain}
.zoom button{position:absolute;right:3%;top:3%;color:white}
@media(max-width:760px){.layout{grid-template-columns:1fr;height:auto}.grid{max-height:225px;height:auto;grid-template-columns:repeat(2,minmax(0,1fr))}.inspector{overflow:visible}.picker-top input{width:100%}}
</style>
