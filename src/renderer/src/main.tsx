import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { createMobileReflectApi, isMobileRuntime } from './lib/mobile-api'
import './styles.css'

if (isMobileRuntime()) {
  window.reflect = createMobileReflectApi()
  document.documentElement.classList.add('mobile-runtime')
} else if (typeof window.reflect === 'undefined') {
  // Window-less desktop preview (Vite preview in a plain browser): keep the
  // desktop UI enabled via __REFLECT_E2E_DESKTOP__, while backing its calls
  // with the same local storage adapter used by the mobile shell.
  window.reflect = createMobileReflectApi()
}

const container = document.getElementById('root')
if (!container) throw new Error('Root container missing')

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>
)
