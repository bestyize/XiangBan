import { test } from 'node:test'
import { deepStrictEqual, strictEqual } from 'node:assert'
import { activeSectionTab, areaOf, communitySections, sectionTabLocation, sectionTabs, isCommunityRoot, safeReturnPath, sectionOf } from '../src/lib/sections.ts'

test('login destinations keep internal query/hash and reject external or control-character URLs', () => {
  strictEqual(safeReturnPath('/publish?pack=55#details'), true)
  for (const path of ['https://example.com', '//example.com', '/\\example.com', '/\r\nexample.com']) {
    strictEqual(safeReturnPath(path), false)
  }
})

test('details and legacy scheme pages retain their parent navigation', () => {
  for (const name of ['pack', 'schemes', 'scheme', 'scheme-publish']) strictEqual(areaOf({ name, params: {} }), 'create')
  strictEqual(sectionOf({name:'tool-detail',params:{key:'example'}}), 'resources')
  strictEqual(sectionOf({name:'daily-detail',params:{key:'example'}}), 'intel')
  for (const name of ['intel','open-source-project','open-source-collection']) strictEqual(sectionOf({name,params:{}}), 'intel')
  strictEqual(areaOf({name:'content-bookmarks',params:{}}), 'me')
})

test('canonical resource category URLs belong to the resource section',()=>{
 for(const slug of ['resource-help', 'resource-software', 'resource-movies']) strictEqual(sectionOf({name:'category',params:{slug}},[{slug,section:'resources'}]),'resources')
})

test('community navigation matches the mobile sections and contact remains reachable from Mine', () => {
  deepStrictEqual(communitySections.map(item => [item.label, item.path]), [['发现', '/'], ['广场', '/discuss'], ['情报', '/intel'], ['工具箱', '/resources']])
  deepStrictEqual(sectionTabs('home'), [])
  strictEqual(activeSectionTab('discuss', {}), 'all')
  strictEqual(activeSectionTab('intel', {}), 'news')
  strictEqual(activeSectionTab('resources', {}), 'resource-help')
  strictEqual(activeSectionTab('resources', { tab: 'movies' }), 'movies')
  deepStrictEqual(sectionTabLocation('resources', 'movies'), { name: 'resources', query: { tab: 'movies' } })
  deepStrictEqual(sectionTabLocation('intel', 'opensource'), { name: 'intel', query: { tab: 'opensource' } })
  strictEqual(activeSectionTab('intel', { tab: 'reset' }), 'reset')
  deepStrictEqual(sectionTabLocation('intel', 'reset'), { name: 'intel', query: { tab: 'reset' } })
  const route = { name: 'contact', params: {} }
  strictEqual(isCommunityRoot(route), false)
  strictEqual(areaOf(route), 'me')
  strictEqual(areaOf({ name: 'app-works', params: {} }), 'create')
})

test('custom category slugs follow metadata instead of historical prefixes',()=>{
 const categories=[{slug:'my-tools',section:'resources' as const},{slug:'create-example',section:'discuss' as const},{slug:'custom-art',section:'ideas' as const}]
 strictEqual(sectionOf({name:'category',params:{slug:'my-tools'}},categories),'resources')
 strictEqual(sectionOf({name:'category',params:{slug:'create-example'}},categories),'discuss')
 strictEqual(sectionOf({name:'category',params:{slug:'custom-art'}},categories),'home')
})
