import { sourceSchema, type Source } from './model.ts'

export const emptySource: Source = { path: [], tags: [] }
export function makeSource(group: string, labels: string): Source {
  const path = group.trim() ? group.trim().split(/\s*[>→/\\]\s*/u) : []
  if (path.some(p => !p || p === '.' || p === '..')) throw Error('分组层级不能为空，请用 / 分隔各级名称。')
  const tags = [...new Set(labels.split(/[,，、\n]/u).map(s => s.trim()).filter(Boolean))]
  const result = sourceSchema.safeParse({ path, tags })
  if (!result.success) throw Error('分组最多 8 层、标签最多 24 个，每个名称不超过 60 字。请检查分隔符。')
  return result.data
}
export const groupName = (path: string[]) => path.join(' / ')
export const inGroup = (source: Source | undefined, group: string) => {
  const path = groupName(source?.path ?? [])
  return !group || (group === '/' ? !path : path === group || path.startsWith(group + ' / '))
}
export function sourceOptions(list: { source?: Source }[]) {
  const groups = new Set<string>(), tags = new Set<string>()
  for (const { source } of list) {
    if (!source) continue
    for (let i = 1; i <= source.path.length; i++) groups.add(groupName(source.path.slice(0, i)))
    source.tags.forEach(tag => tags.add(tag))
  }
  const order = new Intl.Collator('zh-CN', { numeric: true })
  return { groups: [...groups].sort(order.compare), tags: [...tags].sort(order.compare) }
}

export function sources(source: Source) {
  const words = [...source.path, ...source.tags].join(' ')
  return {
    course: /教材|教科书|课本|大学英语|精读课|textbook|\bunit\s*\d+/iu.test(words),
    exam: /真题|四级|六级|四六级|\bcet[\s-]*[46]\b/iu.test(words),
  }
}
