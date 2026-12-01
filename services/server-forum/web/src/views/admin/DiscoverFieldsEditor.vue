<script setup lang="ts">
import { computed } from 'vue'
import { movieCategories } from '@/api/discover'
import { navigationCategories } from '@/lib/navigationDirectory'
const props = defineProps<{ kind: string; modelValue: string }>()
const emit = defineEmits<{ 'update:modelValue': [value: string] }>()
type Field = { key: string; label: string; type?: 'datetime' | 'url'; required?: boolean; max?: number; options?: {key:string;label:string}[] }
const fields: Record<string, Field[]> = {
  banner: [{key:'tag',label:'标签',max:12},{key:'title',label:'标题',required:true,max:60},{key:'byline',label:'署名',max:40},{key:'link',label:'目标（如 topic:12）'}],
  news: [{key:'title',label:'新闻标题',required:true,max:300},{key:'source',label:'来源',required:true,max:30},{key:'url',label:'官方原文',type:'url',required:true},{key:'cover_url',label:'封面地址',type:'url'},{key:'source_published_at',label:'来源发布时间（本地时区，未知留空）',type:'datetime'}],
  nav: [{key:'category',label:'导航分类',required:true,options:[{key:'',label:'请选择分类'},...navigationCategories.map(c=>({key:c.key,label:c.label}))]},{key:'subtype',label:'入口类型',options:[]},{key:'region',label:'地区',options:[{key:'',label:'不标注'},{key:'cn',label:'国产'},{key:'global',label:'海外'}]},{key:'summary',label:'一句话用途',max:120},{key:'logo',label:'图标品牌名',max:60},{key:'name',label:'名称',required:true,max:20},{key:'vendor',label:'厂商',required:true,max:20},{key:'url',label:'官方入口',type:'url',required:true},{key:'brand_color',label:'品牌色 #RRGGBB',required:true},{key:'tint',label:'底色 #RRGGBB',required:true}],
  movie: [
    { key: 'title', label: '影视入口标题', required: true, max: 80 },
    { key: 'cat', label: '类别', required: true, options: movieCategories.map(label => ({ key: label, label })) },
    { key: 'tag', label: '状态标签', required: true, max: 20 },
    { key: 'tone', label: '圆点颜色', required: true, options: [{ key: 'ok', label: '绿色' }, { key: 'muted', label: '灰色' }] },
    { key: 'glyph', label: '徽标字形', required: true, max: 3 },
    { key: 'summary', label: '简介', required: true, max: 200 },
    { key: 'domain', label: '显示域名（可含路径）', required: true, max: 120 },
    { key: 'url', label: '经核实的 HTTPS 入口', type: 'url', required: true },
  ],
  doc: [{key:'product',label:'产品',required:true,max:20},{key:'title',label:'资料标题',required:true,max:60},{key:'subtitle',label:'说明',max:80},{key:'label',label:'类型（guide 导读 / index 索引）',required:true},{key:'url',label:'官方原文',type:'url',required:true}],
  hotword: [{key:'text',label:'热门搜索词',required:true,max:20},{key:'tag',label:'标记',max:4}],
  vendor: [{key:'name',label:'厂商名',required:true,max:20},{key:'brand_color',label:'品牌色 #RRGGBB',required:true},{key:'tint',label:'底色 #RRGGBB',required:true}],
}
const selected = computed(() => (fields[props.kind] ?? []).map(field => {
  if (props.kind !== 'nav' || field.key !== 'subtype') return field
  const category = String(parsed.value?.category || '')
  const options = category === 'models' ? [] : category === 'api' ? [{key:'original',label:'原厂 API'},{key:'router',label:'聚合路由'},{key:'inference',label:'推理服务'},{key:'cloud',label:'云平台'}] : navigationCategories.find(c=>c.key===category)?.filters || []
  return {...field,options:[{key:'',label:'不标注'},...options]}
}))
const parsed = computed<Record<string, unknown> | null>(() => {
  try { const v: unknown = JSON.parse(props.modelValue); return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null } catch { return null }
})
function value(field: Field) {
  const v = parsed.value?.[field.key]
  if (field.type === 'datetime' && typeof v === 'string') {
    const d = new Date(v)
    return Number.isNaN(d.getTime()) ? '' : new Date(d.getTime() - d.getTimezoneOffset()*60000).toISOString().slice(0,16)
  }
  return v == null ? '' : String(v)
}
function update(field: Field, event: Event) {
  if (!parsed.value) return
  const raw = (event.target as HTMLInputElement).value
  const next = field.type === 'datetime' ? (raw ? new Date(raw).toISOString() : null) : raw
  const data = {...parsed.value, [field.key]:next}
  if (props.kind === 'nav' && field.key === 'category') { data.group = navigationCategories.find(c=>c.key===raw)?.label || ''; data.subtype = '' }
  if (props.kind === 'news' && field.key === 'source_published_at') data.time_basis = raw ? 'source_published' : 'collected'
  emit('update:modelValue',JSON.stringify(data,null,2))
}
</script>
<template>
  <div v-if="selected.length" class="wide typed-fields">
    <p v-if="!parsed" class="error" role="alert">JSON 格式有误，修正后可继续使用字段表单。</p>
    <template v-else>
      <div class="adm-form-grid">
        <label v-for="field in selected" :key="field.key" class="field">
          <span>{{ field.label }}</span>
          <select v-if="field.options" class="input" :value="value(field)" :required="field.required" @change="update(field,$event)"><option v-for="option in field.options" :key="option.key" :value="option.key">{{ option.label }}</option></select>
          <input v-else class="input" :type="field.type === 'datetime' ? 'datetime-local' : field.type ?? 'text'" :value="value(field)" :required="field.required" :maxlength="field.max" @change="update(field,$event)" />
        </label>
      </div>
    </template>
  </div>
</template>
<style scoped>.typed-fields{border-block:1px solid var(--line);padding-block:12px;margin-block:4px}.typed-fields p{margin:0 0 10px}</style>
