const user = { id: 1, username: 'Design preview', email: 'preview@example.invalid' }

export async function strapiRequest(path) {
  if (path === '/api/auth/refresh') return { jwt: 'design-preview' }
  if (path === '/api/users/me') return user
  if (path === '/api/auth/logout') return {}
  throw new Error('This design preview uses a sample account.')
}
