import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import { localPort } from './port.ts'

createRoot(document.getElementById('root')!).render(<App port={localPort()}/>)
