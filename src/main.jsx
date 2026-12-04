import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import SheetNotices from './components/SheetNotices.jsx'
import WaitingCards from './components/WaitingCards.jsx'
import './index.css'
import './styles/design.css'
import App from './App.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
    <SheetNotices />
    <WaitingCards />
  </StrictMode>,
)
