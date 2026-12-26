import * as React from 'react'
import { useState } from 'react'
import { Dialog, elapsed } from './ui.tsx'
import type { ReadingFile } from '../core/model.ts'
import { preference, remember } from './session.ts'

export function TimeDialog({ doc, seconds, correct, close }: {
  doc: ReadingFile; seconds: number; correct(seconds: number): void; close(): void
}) {
  const [minutes, setMinutes] = useState(Math.floor(seconds / 60).toString())
  const [rest, setRest] = useState((seconds % 60).toString())
  const [auto, setAuto] = useState(() => preference('autoTime') === 'on')
  const done = !!doc.completion.finishedAt
  const previous = doc.completion.previous ?? []
  return <Dialog title="阅读计时" close={close}>
    <form className="stack timer-editor" onSubmit={e => {
      e.preventDefault()
      const total = Number(minutes) * 60 + Number(rest)
      remember('autoTime', auto ? 'on' : 'off')
      if (!done && total !== seconds) correct(total)
      close()
    }}>
      <div>
        <h3>第 {previous.length + 1} 次阅读 · {elapsed(seconds)}</h3>
        {done ? <p className="subtle">本次已完成。回看不增加时长。想重新计时，可在「阅读总结」选择「重新阅读」。</p> :
          <p className="subtle">操作间隔超过 10 分钟会暂停并提醒。若有误计，可以在这里修正本次时长。</p>}
      </div>
      {!done && <div className="row timer-fields">
        <label>分钟<input type="number" aria-label="分钟" min="0" max="999999" required value={minutes}
          onChange={e => setMinutes(e.target.value)}/></label>
        <label>秒<input type="number" aria-label="秒" min="0" max="59" required value={rest}
          onChange={e => setRest(e.target.value)}/></label>
      </div>}
      <label className="row checkline"><input type="checkbox" checked={auto} onChange={e => setAuto(e.target.checked)}/>
        首次在正文中操作时开始计时</label>
      <p className="subtle">适用于本设备的未完成文章。仅打开、恢复位置和切换布局均不计时。切到后台会暂停，回到文章后可手动继续。</p>
      {!!previous.length && <details>
        <summary>以前的阅读记录 · {previous.length} 次</summary>
        {previous.map((pass, i) => <div className="own-summary" key={i}>
          <b>第 {i + 1} 次 · {elapsed(pass.seconds)} · {new Date(pass.finishedAt).toLocaleDateString('zh-CN')}</b>
          {pass.self && <p>{pass.self}</p>}
        </div>)}
      </details>}
      <footer className="row modal-foot">
        <span className="grow"/><button className="secondary" type="button" onClick={close}>取消</button>
        <button type="submit" className="primary">保存计时设置</button>
      </footer>
    </form>
  </Dialog>
}
