import * as React from 'react'
import { useRef, useState } from 'react'
import { Monitor, Moon, Sun, Trash2, Check, RotateCcw, Unlink, Scan, BookOpen, ListChecks, ChevronDown, TextSelect } from 'lucide-react'
import { kinds, labels, modes, modeLabels, readingMode, type Kind, type Mark, type Reading, type ReadingMode, type Task } from '../core/model.ts'
import type { Anchor } from '../core/text.ts'
import { defaults, Dialog, Dot, IconButton, useOutside, type Preferences } from './ui.tsx'
import { errorText as errorFallback, preference, remember } from './session.ts'
import { ExamOptions, enabledLists, saveLists } from './ExamLists.tsx'
import { autoSidebar } from './sidebar.ts'

export type Controls = { menu: 'full' | 'simple' | 'hidden'; keys: 'classic' | 'simple' | 'intuitive'; local: 'local' | 'later' | 'off' }
export function loadControls(): Controls {
  const menu = preference('menu'), keys = preference('keys'), local = preference('localLookup')
  return { menu: menu === 'hidden' || menu === 'simple' ? menu : 'full',
    keys: keys === 'simple' || keys === 'classic' ? keys : 'intuitive', local: local === 'off' || local === 'later' ? local : 'local' }
}
/** One plain sentence each, shared by settings, help and the first-read guide. */
export function menuNote(menu: Controls['menu']) {
  return menu === 'simple' ? '「精简」只收起划词菜单里的部分动作，选文后点「更多标注」可展开全部。'
    : menu === 'hidden' ? '「隐藏」不弹出划词菜单，数字快捷键、Ctrl 追加片段和 Alt 精选仍可用。' : ''
}
export function keysNote(keys: Controls['keys']) {
  return keys === 'simple' ? '「旧精简」只有 1 不懂、2 重点两个数字键，按 3 不会新增标注。'
    : keys === 'intuitive' ? '当前键位「直觉标注」：1 不懂（自动判断生词、搭配或难句，可在标注中修改），2 重点，3 存疑。'
    : '当前键位「分类标注」：1–6 对应六类标注。'
}
const layouts = {
  standard: ['标准阅读', BookOpen, '正文与标注、伴读'],
  focus: ['专注阅读', Scan, '只看正文，按 F 切换'],
  task: ['任务阅读', ListChecks, '逐题作答与原文证据'],
} as const
export type Layout = keyof typeof layouts
export function LayoutMenu({ value, open, close, show, change }: {
  value: Layout; open: boolean; close(): void; show(): void; change(v: Layout): void
}) {
  const [label, Icon] = layouts[value]
  const ref = useRef<HTMLDivElement>(null)
  useOutside(ref, () => { if (open) close() })
  return <div className="relative">
    <button className={'tool layout-button' + (value !== 'standard' ? ' selected' : '')} title={label}
      aria-label="阅读布局" aria-expanded={open} onClick={() => open ? close() : show()}>
      <Icon size={16}/><span>{label}</span><ChevronDown size={12}/>
    </button>
    {open && <div ref={ref} className="popover layouts" role="menu" aria-label="选择布局">
      {(Object.keys(layouts) as Layout[]).map(key => {
        const [title, Glyph, caption] = layouts[key]
        return <button key={key} role="menuitemradio" aria-checked={key === value} aria-label={title}
          onClick={() => { change(key); close() }}>
          <Glyph size={17}/><span>{title}<small>{caption}</small></span>{key === value && <Check size={15}/>}
        </button>
      })}
    </div>}
  </div>
}

export function TypeMenu({ value, change, close }: { value: Preferences; change(v: Preferences): void; close(): void }) {
  const ref = useRef<HTMLDivElement>(null)
  useOutside(ref, close)
  return <div ref={ref} role="dialog" aria-label="排版与主题" className="popover type-menu stack">
    <div className="row"><b>阅读外观</b><span className="grow"/><IconButton icon={RotateCcw} label="恢复默认外观" onClick={() => change(defaults)}/></div>
    <div className="choice">
      {([['paper', Sun, '明亮'], ['night', Moon, '深色'], ['system', Monitor, '跟随系统']] as const)
        .map(([theme, Icon, label]) => <button key={theme} aria-pressed={value.theme === theme} onClick={() => change({ ...value, theme })}>
          <Icon size={15}/>{label}
        </button>)}
    </div>
    <label>英文字体
      <select aria-label="英文字体" value={value.font} onChange={e => change({ ...value, font: e.target.value as Preferences['font'] })}>
        <option value="serif">Source Serif 4 · 书籍衬线</option>
        <option value="georgia">Georgia · 经典衬线</option>
        <option value="sans">System Sans · 无衬线</option>
      </select>
    </label>
    {([['size', '字号', 16, 30, 1], ['leading', '行距', 1.4, 2.3, 0.02], ['width', '栏宽', 500, 860, 10]] as const)
      .map(([key, label, min, max, step]) => <label className="slider" key={key}>
        {label}<input aria-label={label} type="range" min={min} max={max} step={step} value={value[key]}
          onChange={e => change({ ...value, [key]: Number(e.target.value) })}/><output>{value[key]}</output>
      </label>)}
    <label className="row checkline"><input type="checkbox" checked={value.numbers}
      onChange={e => change({ ...value, numbers: e.target.checked })}/>显示段落编号</label>
  </div>
}

export function ReadingChoice({ mode, change }: { mode: Reading['mode']; change(mode: ReadingMode): void }) {
  const active = readingMode(mode)
  return <section className="reading-choice" role="group" aria-label="阅读方式">
    <b>阅读方式</b>
    <div className="choice">{modes.map(k => <button key={k} type="button" aria-label={modeLabels[k]}
      aria-pressed={k === active} onClick={() => change(k)}>
      {modeLabels[k]}<span>{k === 'extensive' ? '抓主线，判断能否略过' : '对照理解，细看句子关系'}</span>
    </button>)}</div>
    {mode !== active && <p className="subtle">本篇保留旧设置，按泛读提示。选定阅读方式并保存后才会更新。</p>}
  </section>
}
export function Plan({ reading, task, save, close, unlink, controls }: {
  reading: Reading; task: Task | null; controls: Controls; save(data: Pick<Reading, 'goal' | 'mode' | 'assistance'>, settings: Controls): void
  close(): void; unlink?: () => Promise<void>
}) {
  const [mode, setMode] = useState(reading.mode)
  const [goal, setGoal] = useState(reading.goal)
  const [assistance, setHelp] = useState(reading.assistance)
  const [fold, setFold] = useState(autoSidebar)
  const [menu, setMenu] = useState(controls.menu)
  const [keys, setKeys] = useState(controls.keys)
  const [local, setLocal] = useState(controls.local)
  const [lists, setLists] = useState(enabledLists)
  const [info, setInfo] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  return <Dialog title="阅读设置" close={() => { if (!busy) close() }}>
    <form className="stack" onSubmit={e => {
      e.preventDefault()
      if (busy) return
      if (unlink) remember('autoSidebar', fold ? 'on' : 'off')
      remember('menu', menu); remember('keys', keys)
      remember('localLookup', local === 'local' ? 'on' : local)
      saveLists(lists)
      save({ mode, goal, assistance }, { menu, keys, local })
    }}>
      <ReadingChoice mode={mode} change={setMode}/>
      <p className="subtle task-status">{task?.mode === 'strict'
        ? task.submittedAt ? '严格考试已交卷。读完后可在「阅读总结」复盘。' : '严格考试进行中。切换阅读方式不解除限制，交卷后才能请 AI 复盘。'
        : task ? '日常训练保留作答和证据。读完后可在「阅读总结」复盘。'
          : '日常训练和严格考试在「添加练习题」里设置。复盘在「完成阅读」里。'}</p>
      <label>这次想读懂什么？<textarea rows={3} maxLength={600} value={goal} placeholder="写下一个问题或目标（选填）"
        onChange={e => setGoal(e.target.value)}/></label>
      <div className="control-grid">
        <label>划词菜单<select aria-label="划词菜单" value={menu} onChange={e => setMenu(e.target.value as Controls['menu'])}>
          <option value="full">完整</option><option value="simple">精简</option><option value="hidden">隐藏</option>
        </select></label>
        <label>快捷键方案<select aria-label="快捷键方案" value={keys} onChange={e => setKeys(e.target.value as Controls['keys'])}>
          <option value="intuitive">直觉标注 · 1 不懂，2 重点，3 存疑</option>
          <option value="classic">分类标注 · 1–6 六类标注</option><option value="simple">旧精简 · 1 不懂，2 重点</option>
        </select></label>
      </div>
      <p className="subtle">这两项适用于所有文章。{menuNote(menu)}{keysNote(keys)}
        {unlink && '选中后按 Q 原位提问。'}按 ? 查看当前键位。</p>
      <label>标记生词或搭配后<select aria-label="本地词典" value={local}
        onChange={e => setLocal(e.target.value as Controls['local'])}>
        <option value="off">仅记录</option><option value="local">本地查词 · 立即显示</option>
        <option value="later">本地查词 · 稍后查看</option>
      </select></label>
      <p className="subtle">都会收录到词汇本。稍后查看不弹简释，点书本图标或到篇末集中看。严格考试交卷前只记录。</p>
      <ExamOptions value={lists} change={setLists}/>
      <p className="subtle">词表按英文词条匹配，仅供参考。词典提供释义，未命中不会自动联网。</p>
      {unlink ? <>
        <label className="row checkline"><input type="checkbox" checked={fold} onChange={e => setFold(e.target.checked)}/>
          进入 Margin 时收起 DSH 左侧栏（下次进入生效）</label>
        <label>伴读方式
          <select value={assistance} onChange={e => setHelp(e.target.value as Reading['assistance'])}>
            <option value="passive">按需 · 我提问时才帮忙</option>
            <option value="silent">静默 · 只记录，不调用伴读</option>
          </select>
        </label>
        <p className="subtle">提问和总结使用 DSH 模型及额度。要让新标生词触发限次建议，请从顶栏「智能伴读」另行开启。静默会关闭智能伴读和本篇工具。</p>
        {confirm ? <>
          <p className="subtle">将停止本篇智能伴读并断开原会话。旧会话和批注都保留，普通问答只存本篇，下次 AI 总结、集中提问或自动建议会新建会话。此操作立即生效。</p>
          <div className="row">
            <button type="button" disabled={busy} className="secondary" onClick={() => setConfirm(false)}>保持原会话</button>
            <button type="button" disabled={busy} className="link danger" onClick={async () => {
              setBusy(true)
              try { await unlink(); setInfo('已断开旧会话。已保留现有批注，下次需要会话时再连接。') }
              catch (e) { setInfo(errorFallback(e)) }
              finally { setBusy(false); setConfirm(false) }
            }}>确认断开旧会话</button>
          </div>
        </> : <button type="button" className="link" onClick={() => { setInfo(''); setConfirm(true) }}>
          <Unlink size={14}/>重连伴读会话</button>}
        {info && <p className="subtle" role="status">{info}</p>}
      </> : <p className="subtle">离线版不调用模型。可导出 JSON 在 DSH 插件内继续伴读。</p>}
      <footer className="row modal-foot"><span className="grow"/><button type="button" className="secondary" disabled={busy} onClick={close}>取消</button>
        <button className="primary" disabled={busy} type="submit">保存设置</button></footer>
    </form>
  </Dialog>
}

export type MarkChange = Pick<Mark, 'type' | 'interpretation' | 'note' | 'resolved' | 'review' | 'vocabulary'>
export function EditDialog({ mark, anchor, save, close, remove, adjust }: {
  mark?: Mark; anchor: Anchor; save(data: MarkChange): void; close(): void; remove(): void
  adjust(mark: Mark): void
}) {
  const [type, setType] = useState<Kind>(mark?.type ?? 'note')
  const [note, setNote] = useState(mark?.note ?? '')
  const [interpretation, setInterpretation] = useState(mark?.interpretation ?? '')
  const [resolved, setResolved] = useState(mark?.resolved ?? false)
  const [review, setReview] = useState(mark?.review)
  const changes = { type, note, interpretation, resolved, ...(review !== undefined ? { review } : {}) }
  const commit = () => save(changes)
  return <Dialog title={mark ? '编辑标注' : '添加备注'} close={close}>
    <form className="stack" onSubmit={e => { e.preventDefault(); commit() }}
      onKeyDown={e => { if (!e.nativeEvent.isComposing && e.keyCode !== 229 && (e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); commit() } }}>
      <blockquote lang="en" className={'quote ' + type}>{anchor.quote}</blockquote>
      {mark?.guess && <p className="subtle">系统判断为{labels[mark.guess]}。在下方修改主标签，其他标签和笔记会保留。</p>}
      <div className="choice kind-choice">
        {kinds.map(k => <button key={k} type="button" aria-pressed={type === k} onClick={() => setType(k)}><Dot kind={k}/>{labels[k]}</button>)}
      </div>
      <label>我的理解<textarea rows={3} data-focus={type !== 'note' ? '' : undefined} value={interpretation} maxLength={4000}
        onChange={e => setInterpretation(e.target.value)} placeholder="试着用自己的话说说它的意思…"/></label>
      <label>备注<textarea rows={2} data-focus={type === 'note' ? '' : undefined} value={note} maxLength={4000}
        placeholder="想记下的线索、搭配或问题…" onChange={e => setNote(e.target.value)}/></label>
      <label className="row checkline"><input type="checkbox" checked={!!review} onChange={e => setReview(e.target.checked)}/>加入复习</label>
      <details className="legacy-mark"><summary>旧版标记</summary>
        <label className="row checkline"><input type="checkbox" checked={resolved} onChange={e => setResolved(e.target.checked)}/>已解决</label>
      </details>
      <footer className="row modal-foot">
        {mark && <button type="button" className="link danger" onClick={remove}><Trash2 size={15}/>删除标注</button>}
        {mark && !mark.anchor.orphaned && <button type="button" className="link" onClick={() =>
          adjust({ ...mark, ...changes })}><TextSelect size={15}/>调整片段</button>}
        <span className="grow"/>
        <button type="button" className="secondary" onClick={close}>取消</button>
        <button type="submit" className="primary"><Check size={15}/>保存</button>
      </footer>
    </form>
  </Dialog>
}

export function Help({ close, controls, connected }: { close(): void; controls: Controls; connected: boolean }) {
  return <Dialog title="阅读快捷键" close={close}>
    {(menuNote(controls.menu) || keysNote(controls.keys)) && <p className="subtle">{menuNote(controls.menu)}{keysNote(controls.keys)}</p>}
    <div className="shortcuts">
      {controls.keys === 'classic' ? kinds.map((k, i) => <div className="row" key={k}><Dot kind={k}/>{labels[k]}<span className="grow"/><kbd>{i + 1}</kbd></div>) :
        <><div className="row"><Dot kind="word"/>不懂 · 自动判断<span className="grow"/><kbd>1</kbd></div>
          <div className="row"><Dot kind="key"/>重点<span className="grow"/><kbd>2</kbd></div>
          {controls.keys === 'intuitive' && <div className="row"><Dot kind="doubt"/>存疑<span className="grow"/><kbd>3</kbd></div>}</>}
      {connected && <div className="row">原位提问<span className="grow"/><kbd>Q</kbd></div>}
      <div className="row">关联当前题证据<span className="grow"/><kbd>E</kbd></div>
      {[['追加片段', 'Ctrl + 拖选 / 双击'], ['临时精确选择', 'Alt + 拖选'],
        ['打开伴读', 'A'], ['专注阅读', 'F'], ['收起或展开页边栏', 'B'], ['撤销 / 重做', 'Ctrl Z / Ctrl Y'],
        ['保存备注', 'Ctrl Enter'], ['取消选区或关闭菜单', 'Esc'], ['快捷键', '?']].map(([desc, key]) =>
        <div className="row" key={key}>{desc}<span className="grow"/><kbd>{key}</kbd></div>)}
    </div>
    <p className="subtle">重按同一标签即可取消，不同标签可以叠加。按住 Ctrl 追加不相邻的片段，在底栏点片段可移除。点击重叠区域可分别编辑每条标注。</p>
  </Dialog>
}
