'use strict'

const path = require('node:path')
const fs = require('node:fs')
const { Server } = require('@tus/server')
const { FileStore } = require('@tus/file-store')
const { v4: uuidv4 } = require('uuid')

const ZIP_MAGIC_HEADERS = [
  Buffer.from([0x50, 0x4b, 0x03, 0x04]), // local file header
  Buffer.from([0x50, 0x4b, 0x05, 0x06]), // empty archive
  Buffer.from([0x50, 0x4b, 0x07, 0x08])  // spanned archive
]
const ZIP_MIME_TYPES = ['application/zip', 'application/x-zip-compressed', 'multipart/x-zip']
const REPORT_ISSUE_TUS_PATH = '/api/report_issue/tus'
const UNLIMITED_TUS_MAX_SIZE = Number.MAX_SAFE_INTEGER

module.exports = async function (fastify, opts) {
  await fastify.register(require('@fastify/multipart'), {
    limits: {
      files: 1,
      fileSize: fastify.config.reportIssue.maxZipBytes,
      parts: 16,
      fields: 12
    }
  })

  if (!fastify.hasContentTypeParser('application/offset+octet-stream')) {
    fastify.addContentTypeParser('application/offset+octet-stream', (request, payload, done) => {
      done(null)
    })
  }

  const reportIssueTusServer = new Server({
    path: REPORT_ISSUE_TUS_PATH,
    maxSize: UNLIMITED_TUS_MAX_SIZE,
    relativeLocation: true,
    disableTerminationForFinishedUploads: false,
    datastore: new FileStore({
      directory: fastify.config.reportIssue.tusDir,
      expirationPeriodInMilliseconds: fastify.config.reportIssue.tusExpirationMs
    }),
    namingFunction: () => uuidv4(),
    onIncomingRequest: async (req) => {
      validateReportIssueTusRequest(req)
    },
    onUploadFinish: async (req, res, upload) => {
      if (upload && upload.id) {
        fastify.log.info({ uploadId: upload.id, size: upload.size }, 'Report issue zip upload completed')
      }
    }
  })

  const cleanExpiredTusUploads = async () => {
    try {
      await reportIssueTusServer.cleanUpExpiredUploads()
    } catch (err) {
      fastify.log.warn({ err }, 'Failed to clean expired report issue uploads')
    }
  }

  const cleanupIntervalMs = Math.max(5000, fastify.config.reportIssue.tusCleanupIntervalMs)
  const cleanupTimer = setInterval(() => {
    void cleanExpiredTusUploads()
  }, cleanupIntervalMs)

  if (typeof cleanupTimer.unref === 'function') {
    cleanupTimer.unref()
  }

  fastify.addHook('onClose', async () => {
    clearInterval(cleanupTimer)
  })

  fastify.all('/api/report_issue/tus', async (request, reply) => {
    reply.hijack()
    await reportIssueTusServer.handle(request.raw, reply.raw)
  })

  fastify.all('/api/report_issue/tus/*', async (request, reply) => {
    reply.hijack()
    await reportIssueTusServer.handle(request.raw, reply.raw)
  })

  fastify.post('/api/report_issue', {
    schema: {
      consumes: ['multipart/form-data'],
      response: {
        201: {
          type: 'object',
          properties: {
            success: { type: 'boolean' },
            issueId: { type: 'string' },
            issueNumber: { type: 'number' },
            issueUrl: { type: 'string' },
            uploadId: { type: ['string', 'null'] }
          }
        }
      }
    }
  }, async (request, reply) => {
    if (!request.isMultipart()) {
      return reply.badRequest('Content-Type must be multipart/form-data')
    }

    if (!fastify.config.reportIssue.githubToken || !fastify.config.reportIssue.githubRepoOwner || !fastify.config.reportIssue.githubRepoName) {
      fastify.log.error('Report issue endpoint is not configured: missing GitHub environment variables')
      return reply.code(503).send({ error: 'Service unavailable' })
    }
    
    const fields = {}
    let uploadedZip = null

    try {
      for await (const part of request.parts()) {
        if (part.type === 'file') {
          if (part.fieldname !== 'zip') {
            await consumeStream(part.file)
            return reply.badRequest('Only the optional "zip" file field is supported')
          }

          if (uploadedZip) {
            await consumeStream(part.file)
            return reply.badRequest('Only one zip file is allowed')
          }
          
          uploadedZip = await storeZipFile(part, fastify)
        } else {
          fields[part.fieldname] = part.value
        }
      }
    } catch (err) {
      if (uploadedZip) {
        await cleanupUpload(fastify.config.reportIssue.uploadDir, uploadedZip.uploadId)
      }

      if (err && err.statusCode) {
        return reply.code(err.statusCode).send({ error: err.message })
      }

      fastify.log.error({ err }, 'Failed to parse report issue request')
      return reply.internalServerError('Failed to process report issue request')
    }

    const summary = typeof fields.summary === 'string' ? fields.summary.trim() : ''
    const description = typeof fields.description === 'string' ? fields.description.trim() : ''

    if (!summary || summary.length > 200) {
      if (uploadedZip) {
        await cleanupUpload(fastify.config.reportIssue.uploadDir, uploadedZip.uploadId)
      }
      return reply.badRequest('summary is required and must be 1-200 characters')
    }

    if (!description || description.length > 10000) {
      if (uploadedZip) {
        await cleanupUpload(fastify.config.reportIssue.uploadDir, uploadedZip.uploadId)
      }
      return reply.badRequest('description is required and must be 1-10000 characters')
    }

    const zipUploadMode = typeof fields.zipUploadMode === 'string' ? fields.zipUploadMode.trim().toLowerCase() : null
    if (zipUploadMode && zipUploadMode !== 'tus') {
      if (uploadedZip) {
        await cleanupUpload(fastify.config.reportIssue.uploadDir, uploadedZip.uploadId)
      }
      return reply.badRequest('zipUploadMode must be "tus" when provided')
    }

    if (zipUploadMode === 'tus') {
      if (uploadedZip) {
        await cleanupUpload(fastify.config.reportIssue.uploadDir, uploadedZip.uploadId)
        return reply.badRequest('Provide either multipart zip or tus zip metadata, not both')
      }

      try {
        uploadedZip = await materializeTusZipUpload(fields, fastify)
      } catch (err) {
        if (err && err.statusCode) {
          return reply.code(err.statusCode).send({ error: err.message })
        }

        fastify.log.error({ err }, 'Failed to process tus zip upload')
        return reply.internalServerError('Failed to process uploaded zip file')
      }
    }

    // Step 1: Persist the issue in the PulseVault database
    let issueId
    try {
      issueId = await createIssueRecord({
        summary,
        description,
        uploadId: uploadedZip ? uploadedZip.uploadId : null,
        frontendInternalUrl: fastify.config.frontendInternalUrl,
        internalAdminSecret: fastify.config.internalAdminSecret
      })
    } catch (err) {
      if (uploadedZip) {
        await cleanupUpload(fastify.config.reportIssue.uploadDir, uploadedZip.uploadId)
      }
      fastify.log.error({ err }, 'Failed to create issue record in database')
      return reply.internalServerError('Failed to create issue record')
    }

    // Step 2: Build and post the GitHub issue pointing back to PulseVault
    const issueViewUrl = fastify.config.frontendPublicUrl
      ? `${fastify.config.frontendPublicUrl}/issue-view/${issueId}`
      : null
    const issueBody = issueViewUrl
      ? `View this issue on PulseVault: ${issueViewUrl}`
      : `Issue ID: ${issueId}`
    const payload = {
      title: summary,
      body: issueBody
    }

    const issueEndpoint = `https://api.github.com/repos/${encodeURIComponent(fastify.config.reportIssue.githubRepoOwner)}/${encodeURIComponent(fastify.config.reportIssue.githubRepoName)}/issues`

    let ghResponse
    let ghBody
    try {
      ghResponse = await fetchWithTimeout(issueEndpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${fastify.config.reportIssue.githubToken}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      }, fastify.config.reportIssue.githubTimeoutMs)

      ghBody = await ghResponse.json().catch(() => ({}))
    } catch (err) {
      // GitHub call failed — clean up the DB record and any zip
      await deleteIssueRecord(issueId, fastify.config.frontendInternalUrl, fastify.config.internalAdminSecret).catch(() => {})
      if (uploadedZip) {
        await cleanupUpload(fastify.config.reportIssue.uploadDir, uploadedZip.uploadId)
      }
      fastify.log.error({ err }, 'GitHub issue creation request failed')
      return reply.code(502).send({ error: 'Failed to create GitHub issue' })
    }

    if (!ghResponse.ok) {
      await deleteIssueRecord(issueId, fastify.config.frontendInternalUrl, fastify.config.internalAdminSecret).catch(() => {})
      if (uploadedZip) {
        await cleanupUpload(fastify.config.reportIssue.uploadDir, uploadedZip.uploadId)
      }
      fastify.log.warn({ status: ghResponse.status, githubError: ghBody?.message }, 'GitHub issue creation rejected')
      return reply.code(502).send({ error: 'GitHub issue creation failed' })
    }

    // Step 3: Back-fill GitHub metadata onto the issue record
    await updateIssueGithubMeta(issueId, ghBody.number, ghBody.html_url, fastify.config.frontendInternalUrl, fastify.config.internalAdminSecret).catch((err) => {
      fastify.log.warn({ err, issueId }, 'Failed to update issue with GitHub metadata')
    })

    return reply.code(201).send({
      success: true,
      issueId,
      issueNumber: ghBody.number,
      issueUrl: ghBody.html_url,
      uploadId: uploadedZip ? uploadedZip.uploadId : null
    })
  })

  fastify.get('/api/report_issue/download/:uuid', {
    schema: {
      params: {
        type: 'object',
        required: ['uuid'],
        properties: {
          uuid: {
            type: 'string',
            pattern: '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-4[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$'
          }
        }
      }
    }
  }, async (request, reply) => {
    // This endpoint is internal-only; public downloads are proxied through the frontend
    const expectedSecret = fastify.config.internalAdminSecret
    const providedSecret = request.headers['x-internal-admin-secret']
    if (!expectedSecret || !providedSecret || providedSecret !== expectedSecret) {
      return reply.unauthorized('Unauthorized')
    }

    const { uuid } = request.params
    const baseDir = path.resolve(fastify.config.reportIssue.uploadDir)
    const reportPath = path.resolve(baseDir, uuid, 'report.zip')

    if (!reportPath.startsWith(`${baseDir}${path.sep}`)) {
      return reply.forbidden('Invalid path')
    }

    if (!fs.existsSync(reportPath)) {
      return reply.notFound('Report zip not found')
    }

    const zipBuffer = await fs.promises.readFile(reportPath)

    reply
      .header('Content-Type', 'application/zip')
      .header('Content-Disposition', 'attachment; filename="report.zip"')
      .send(zipBuffer)
  })
}

async function createIssueRecord({ summary, description, uploadId, frontendInternalUrl, internalAdminSecret }) {
  if (!frontendInternalUrl || !internalAdminSecret) {
    throw new Error('FRONTEND_INTERNAL_URL or INTERNAL_ADMIN_SECRET is not configured')
  }

  const base = frontendInternalUrl.replace(/\/$/, '')
  const response = await fetch(`${base}/api/internal/issues`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-internal-admin-secret': internalAdminSecret
    },
    body: JSON.stringify({ summary, description, uploadId: uploadId ?? null })
  })

  const payload = await response.json().catch(() => null)
  if (!response.ok || !payload?.issue?.id) {
    throw new Error(payload?.error ?? 'Failed to create issue record')
  }

  return payload.issue.id
}

async function deleteIssueRecord(issueId, frontendInternalUrl, internalAdminSecret) {
  if (!frontendInternalUrl || !internalAdminSecret) return
  const base = frontendInternalUrl.replace(/\/$/, '')
  await fetch(`${base}/api/internal/issues/${issueId}/delete`, {
    method: 'POST',
    headers: { 'x-internal-admin-secret': internalAdminSecret }
  })
}

async function updateIssueGithubMeta(issueId, githubIssueNumber, githubIssueUrl, frontendInternalUrl, internalAdminSecret) {
  if (!frontendInternalUrl || !internalAdminSecret) return
  const base = frontendInternalUrl.replace(/\/$/, '')
  await fetch(`${base}/api/internal/issues/${issueId}`, {
    method: 'PATCH',
    headers: {
      'content-type': 'application/json',
      'x-internal-admin-secret': internalAdminSecret
    },
    body: JSON.stringify({ githubIssueNumber, githubIssueUrl })
  })
}

async function storeZipFile(part, fastify) {
  const uploadId = uuidv4()
  const targetDir = path.join(fastify.config.reportIssue.uploadDir, uploadId)
  const targetFile = path.join(targetDir, 'report.zip')

  const filename = (part.filename || '').toLowerCase()
  const mimetype = (part.mimetype || '').toLowerCase()
  if (!filename.endsWith('.zip')) {
    await consumeStream(part.file)
    throw createHttpError(400, 'Only .zip files are allowed')
  }

  if (mimetype && !ZIP_MIME_TYPES.includes(mimetype)) {
    await consumeStream(part.file)
    throw createHttpError(400, 'Invalid zip content type')
  }

  await fs.promises.mkdir(targetDir, { recursive: true, mode: 0o750 })

  try {
    const chunks = []
    let totalSize = 0
    let header = Buffer.alloc(0)

    for await (const chunk of part.file) {
      totalSize += chunk.length
      if (totalSize > fastify.config.reportIssue.maxZipBytes) {
        throw createHttpError(413, 'Zip file exceeds maximum allowed size')
      }

      if (header.length < 4) {
        header = Buffer.concat([header, chunk]).slice(0, 4)
      }

      chunks.push(chunk)
    }

    if (totalSize === 0) {
      throw createHttpError(400, 'Zip file is empty')
    }

    if (!isValidZipHeader(header)) {
      throw createHttpError(400, 'Uploaded file is not a valid zip archive')
    }

    const fileBuffer = Buffer.concat(chunks)
    await fs.promises.writeFile(targetFile, fileBuffer, { mode: 0o640 })

    return {
      uploadId,
      filePath: targetFile
    }
  } catch (err) {
    await cleanupUpload(fastify.config.reportIssue.uploadDir, uploadId)
    throw err
  }
}

function validateReportIssueTusRequest(req) {
  const method = (req.method || '').toUpperCase()
  if (method !== 'POST') {
    return
  }

  const tusResumable = getRequestHeader(req, 'tus-resumable')
  if (!tusResumable) {
    throw createHttpError(412, 'Tus-Resumable header is required')
  }

  const uploadMetadata = parseTusUploadMetadata(getRequestHeader(req, 'upload-metadata'))

  const filename = typeof uploadMetadata.filename === 'string' ? uploadMetadata.filename.trim() : ''
  const reportId = typeof uploadMetadata.reportId === 'string' ? uploadMetadata.reportId.trim() : ''
  const contentType = typeof uploadMetadata.contentType === 'string' ? uploadMetadata.contentType.trim().toLowerCase() : ''

  if (!filename) {
    throw createHttpError(400, 'Upload-Metadata filename is required')
  }

  if (!reportId) {
    throw createHttpError(400, 'Upload-Metadata reportId is required')
  }

  if (!contentType) {
    throw createHttpError(400, 'Upload-Metadata contentType is required')
  }

  if (!filename.toLowerCase().endsWith('.zip')) {
    throw createHttpError(400, 'Only .zip files are allowed')
  }

  if (contentType !== 'application/zip') {
    throw createHttpError(400, 'contentType must be application/zip')
  }
}

function getRequestHeader(req, headerName) {
  if (!req || !req.headers || !headerName) {
    return ''
  }

  if (typeof req.headers.get === 'function') {
    return req.headers.get(headerName) || req.headers.get(headerName.toLowerCase()) || ''
  }

  const rawValue = req.headers[headerName] ?? req.headers[headerName.toLowerCase()]
  if (Array.isArray(rawValue)) {
    return rawValue[0] || ''
  }

  return typeof rawValue === 'string' ? rawValue : ''
}

function parseTusUploadMetadata(headerValue) {
  if (!headerValue || typeof headerValue !== 'string') {
    return {}
  }

  const pairs = headerValue.split(',')
  const metadata = {}

  for (const pair of pairs) {
    const trimmed = pair.trim()
    if (!trimmed) {
      continue
    }

    const separatorIndex = trimmed.indexOf(' ')
    if (separatorIndex === -1) {
      metadata[trimmed] = ''
      continue
    }

    const key = trimmed.slice(0, separatorIndex)
    const value = trimmed.slice(separatorIndex + 1)
    try {
      metadata[key] = Buffer.from(value, 'base64').toString('utf8')
    } catch (_) {
      metadata[key] = ''
    }
  }

  return metadata
}

async function materializeTusZipUpload(fields, fastify) {
  const tusUploadId = typeof fields.zipTusUploadId === 'string' ? fields.zipTusUploadId.trim() : ''
  if (!tusUploadId) {
    throw createHttpError(400, 'zipTusUploadId is required when zipUploadMode=tus')
  }

  const zipFileName = typeof fields.zipFileName === 'string' ? fields.zipFileName.trim() : ''
  if (zipFileName && !zipFileName.toLowerCase().endsWith('.zip')) {
    throw createHttpError(400, 'zipFileName must be a .zip file')
  }

  const zipContentType = typeof fields.zipContentType === 'string' ? fields.zipContentType.trim().toLowerCase() : ''
  if (zipContentType && !ZIP_MIME_TYPES.includes(zipContentType)) {
    throw createHttpError(400, 'Invalid zipContentType')
  }

  const tusUploadPath = path.join(fastify.config.reportIssue.tusDir, tusUploadId)
  const tusUploadInfoPath = path.join(fastify.config.reportIssue.tusDir, `${tusUploadId}.info`)

  if (!fs.existsSync(tusUploadPath)) {
    throw createHttpError(404, 'TUS upload not found or expired')
  }

  const isComplete = await isTusUploadComplete(tusUploadInfoPath)
  if (!isComplete) {
    throw createHttpError(409, 'TUS upload is incomplete')
  }

  const fileHandle = await fs.promises.open(tusUploadPath, 'r')
  try {
    const header = Buffer.alloc(4)
    const { bytesRead } = await fileHandle.read(header, 0, 4, 0)

    if (bytesRead < 4 || !isValidZipHeader(header)) {
      throw createHttpError(400, 'Uploaded file is not a valid zip archive')
    }
  } finally {
    await fileHandle.close()
  }

  const uploadId = resolveReportUploadId(fields.reportId)
  const targetDir = path.join(fastify.config.reportIssue.uploadDir, uploadId)
  const targetFile = path.join(targetDir, 'report.zip')
  await fs.promises.mkdir(targetDir, { recursive: true, mode: 0o750 })

  try {
    await fs.promises.rename(tusUploadPath, targetFile)
  } catch (err) {
    if (err && err.code === 'EXDEV') {
      await fs.promises.copyFile(tusUploadPath, targetFile)
      await fs.promises.unlink(tusUploadPath)
    } else {
      throw err
    }
  }

  await safeUnlink(tusUploadInfoPath)

  return {
    uploadId,
    filePath: targetFile
  }
}

function resolveReportUploadId(reportId) {
  if (isUuidV4(reportId)) {
    return reportId
  }

  return uuidv4()
}

function isUuidV4(value) {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
}

async function isTusUploadComplete(infoPath) {
  try {
    const infoRaw = await fs.promises.readFile(infoPath, 'utf8')
    const info = JSON.parse(infoRaw)

    const uploadLength = Number(info.size)
    const uploadOffset = Number(info.offset)

    if (Number.isFinite(uploadLength) && Number.isFinite(uploadOffset) && uploadLength >= 0) {
      return uploadOffset >= uploadLength
    }
  } catch (_) {
    // Fall through to best-effort verification via file existence.
  }

  return true
}

function isValidZipHeader(header) {
  return ZIP_MAGIC_HEADERS.some((magic) => header.equals(magic))
}

function getServerBaseUrl(request, config) {
  const protocol = request.headers['x-forwarded-proto'] || request.protocol || 'http'
  const host = request.headers['x-forwarded-host'] || request.headers.host || `${config.host}:${config.port}`
  return `${protocol}://${host}`
}

function createHttpError(statusCode, message) {
  const error = new Error(message)
  error.statusCode = statusCode
  return error
}

async function consumeStream(stream) {
  for await (const _chunk of stream) {
  }
}

async function cleanupUpload(uploadBaseDir, uploadId) {
  const dir = path.join(uploadBaseDir, uploadId)
  try {
    await fs.promises.rm(dir, { recursive: true, force: true })
  } catch (_) {
  }
}

async function safeUnlink(filePath) {
  try {
    await fs.promises.unlink(filePath)
  } catch (_) {
  }
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)

  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal
    })
  } finally {
    clearTimeout(timeout)
  }
}
