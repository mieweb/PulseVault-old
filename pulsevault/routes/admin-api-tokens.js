'use strict'

module.exports = async function (fastify, opts) {
  function ensureInternalAdmin(request, reply) {
    const expected = fastify.config.internalAdminSecret
    const provided = request.headers['x-internal-admin-secret']

    if (!expected || !provided || provided !== expected) {
      return reply.unauthorized('Unauthorized')
    }

    return null
  }

  function getFrontendBaseUrl() {
    const base = fastify.config.frontendInternalUrl
    if (!base) {
      throw new Error('FRONTEND_INTERNAL_URL is not configured')
    }
    return base.replace(/\/$/, '')
  }

  async function forwardToFrontend(pathname, init) {
    const base = getFrontendBaseUrl()
    const headers = {
      'x-internal-admin-secret': fastify.config.internalAdminSecret
    }

    if (init && init.body != null) {
      headers['content-type'] = 'application/json'
    }

    const response = await fetch(`${base}${pathname}`, {
      ...init,
      headers
    })

    const payload = await response.json().catch(() => null)
    return {
      status: response.status,
      payload
    }
  }

  fastify.get('/admin/api-tokens', async (request, reply) => {
    const guardResponse = ensureInternalAdmin(request, reply)
    if (guardResponse) return guardResponse

    try {
      const result = await forwardToFrontend('/api/internal/admin/api-tokens', {
        method: 'GET'
      })

      return reply.code(result.status).send(result.payload || { error: 'Unexpected response' })
    } catch (err) {
      fastify.log.error({ err }, 'Failed to list admin api tokens')
      return reply.internalServerError('Failed to list API tokens')
    }
  })

  fastify.get('/admin/api-tokens/users', async (request, reply) => {
    const guardResponse = ensureInternalAdmin(request, reply)
    if (guardResponse) return guardResponse

    try {
      const result = await forwardToFrontend('/api/internal/admin/api-tokens/users', {
        method: 'GET'
      })

      return reply.code(result.status).send(result.payload || { error: 'Unexpected response' })
    } catch (err) {
      fastify.log.error({ err }, 'Failed to list admin api token users')
      return reply.internalServerError('Failed to list users')
    }
  })

  fastify.post('/admin/api-tokens', {
    schema: {
      body: {
        type: 'object',
        required: ['userId', 'name', 'permissions'],
        properties: {
          userId: { type: 'string' },
          name: { type: 'string' },
          permissions: {
            type: 'array',
            items: { type: 'string' }
          },
          expiresAt: { type: ['string', 'null'] }
        }
      }
    }
  }, async (request, reply) => {
    const guardResponse = ensureInternalAdmin(request, reply)
    if (guardResponse) return guardResponse

    try {
      const result = await forwardToFrontend('/api/internal/admin/api-tokens', {
        method: 'POST',
        body: JSON.stringify(request.body)
      })

      return reply.code(result.status).send(result.payload || { error: 'Unexpected response' })
    } catch (err) {
      fastify.log.error({ err }, 'Failed to issue admin api token')
      return reply.internalServerError('Failed to issue API token')
    }
  })

  fastify.post('/admin/api-tokens/:id/revoke', async (request, reply) => {
    const guardResponse = ensureInternalAdmin(request, reply)
    if (guardResponse) return guardResponse

    try {
      const { id } = request.params
      const result = await forwardToFrontend(`/api/internal/admin/api-tokens/${id}/revoke`, {
        method: 'POST'
      })

      return reply.code(result.status).send(result.payload || { error: 'Unexpected response' })
    } catch (err) {
      fastify.log.error({ err }, 'Failed to revoke admin api token')
      return reply.internalServerError('Failed to revoke API token')
    }
  })
}
