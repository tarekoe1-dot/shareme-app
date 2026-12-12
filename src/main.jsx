import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import '@fontsource/syne/700.css'
import '@fontsource/syne/800.css'
import '@fontsource/dm-sans/400.css'
import '@fontsource/dm-sans/500.css'
import 'leaflet/dist/leaflet.css'

// Lock the layout like a native app. iOS browsers deliberately ignore the
// viewport "user-scalable=no", so pinch zoom also has to be blocked here:
// - gesturestart is the iOS Safari pinch gesture.
// - a two-finger touchmove is a pinch; single-finger scrolling is untouched.
document.addEventListener('gesturestart', e => e.preventDefault())
document.addEventListener('touchmove', e => { if (e.touches.length > 1) e.preventDefault() }, { passive: false })

ReactDOM.createRoot(document.getElementById('root')).render(<App />)
