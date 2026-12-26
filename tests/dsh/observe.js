// Verification only. Inspect only results from this test's margin_read calls and report booleans.
export const name = 'margin-acceptance-observer'
export const inject = ['sessionController', 'deepseekAccount']
export function apply(ctx) {
  if (process.env.MARGIN_VERIFY_ACCOUNT === '1') {
    void ctx.deepseekAccount.getState().then(view => {
      console.log('[margin-test] DSH account ready=' + (view.status === 'credential-stored'))
    }).catch(() => console.log('[margin-test] account status unavailable'))
  }
  const reads = new Set()
  ctx.on('session/event', (session, event) => {
    if (event.type === 'tool/result' && reads.delete(session.id + '/' + event.data.message.source.callId)) {
      try {
        const data = JSON.parse(event.data.message.content[0].text)
        if (data.title !== 'The Station at Low Water' || !data.focus) return
        const red = data.focus.annotationId === data.latestSentence?.id && data.focus.quote.includes('small brass bell')
        const joint = data.overlapping.some(m => m.fragments?.map(f => f.quote).join('/') === 'so/that')
        const nested = data.overlapping.some(m => m.type === 'word' && m.quote === 'tarnished')
        console.log('[margin-test] verified result red=' + red + ' joint=' + joint + ' word=' + nested +
          ' discussion=' + data.discussion.length)
      } catch { /* An error result has no reading snapshot. */ }
    }
    if (event.type !== 'assistant/message') return
    for (const block of event.data.message.content) {
      if (block.type === 'tool-call' && ['margin_read', 'margin_note', 'margin_locate'].includes(block.name)) {
        if (block.name === 'margin_read') reads.add(session.id + '/' + block.id)
        console.log('[margin-test] tool ' + block.name)
      }
    }
  })
}
