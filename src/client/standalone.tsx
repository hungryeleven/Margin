import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { setOfflineProvider } from '../core/dictionary.ts'
import { App } from './App.tsx'
import { embeddedDefine } from './ecdictClient.ts'
import { localPort } from './port.ts'

// The light list is embedded above; it is decoded only when a card first asks.
const port = localPort(embeddedDefine())
setOfflineProvider(port.define?.bind(port))
createRoot(document.getElementById('root')!).render(<App port={port}/>)
