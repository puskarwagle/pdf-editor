export default {
  root: 'public',
  optimizeDeps: {
    exclude: ['@epam/pdf-highlighter-kit']
  },
  server: {
    fs: {
      // Allow serving files from one level up (node_modules)
      allow: ['..']
    }
  }
}
