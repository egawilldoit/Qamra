import { QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerServiceWorker } from './lib/pwa'
import { queryClient } from './lib/queries'
import { router } from './router'
import { QamraTheme } from './theme/theme-root'

void registerServiceWorker((url) => {
  void router.navigate({ to: url as '/' })
})

const container = document.getElementById('root')
if (!container) throw new Error('Missing #root')
createRoot(container).render(
  <StrictMode>
    <QamraTheme>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </QamraTheme>
  </StrictMode>,
)
