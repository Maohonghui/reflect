import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { createMobileReflectApi, isMobileRuntime } from './lib/mobile-api'
import './styles.css'

if (isMobileRuntime()) {
  window.reflect = createMobileReflectApi()
  document.documentElement.classList.add('mobile-runtime')
}

const container = document.getElementById('root')
if (!container) throw new Error('Root container missing')

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>
)
