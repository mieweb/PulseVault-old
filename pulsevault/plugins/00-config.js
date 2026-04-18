'use strict'

const fp = require('fastify-plugin')
const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')

/**
 * Configuration plugin for PulseVault
 * Loads and validates environment variables
 */
module.exports = fp(async function (fastify, opts) {
  // Load .env file if it exists (works in both development and production)
  const envPath = path.join(__dirname, '..', '.env')
  if (fs.existsSync(envPath)) {
    require('dotenv').config({ path: envPath })
  }

  const config = {
    // Server
    port: parseInt(process.env.PORT || '3000', 10),
    host: process.env.HOST || '0.0.0.0',
    nodeEnv: process.env.NODE_ENV || 'development',

    // Storage paths
    mediaRoot: process.env.MEDIA_ROOT || '/mnt/media',
    uploadDir: process.env.UPLOAD_DIR || '/mnt/media/uploads',
    videoDir: process.env.VIDEO_DIR || '/mnt/media/videos',
    auditDir: process.env.AUDIT_DIR || '/mnt/media/audit',

    // Security
    hmacSecret: process.env.HMAC_SECRET || 'change-me-in-production',
    tokenExpirySeconds: parseInt(process.env.TOKEN_EXPIRY_SECONDS || '300', 10),
    requireUploadToken: process.env.REQUIRE_UPLOAD_TOKEN !== 'false', // Default: true (require token)
    internalAdminSecret: process.env.INTERNAL_ADMIN_SECRET || '',
    frontendInternalUrl: process.env.FRONTEND_INTERNAL_URL || process.env.BETTER_AUTH_URL || '',
    frontendPublicUrl: process.env.FRONTEND_PUBLIC_URL || '',

    // Report issue
    reportIssue: {
      uploadDir: process.env.REPORT_ISSUE_UPLOAD_DIR || '/mnt/media/report-issues',
      tusDir: process.env.REPORT_ISSUE_TUS_DIR || '/mnt/media/report-issues/tus',
      maxZipBytes: parseInt(process.env.REPORT_ISSUE_MAX_ZIP_BYTES || '26214400', 10),
      tusExpirationMs: parseInt(process.env.REPORT_ISSUE_TUS_EXPIRATION_MS || '86400000', 10),
      tusCleanupIntervalMs: parseInt(process.env.REPORT_ISSUE_TUS_CLEANUP_INTERVAL_MS || '60000', 10),
      githubToken: process.env.GITHUB_TOKEN || '',
      githubRepoOwner: process.env.GITHUB_REPO_OWNER || '',
      githubRepoName: process.env.GITHUB_REPO_NAME || '',
      githubTimeoutMs: parseInt(process.env.REPORT_ISSUE_TIMEOUT_MS || '10000', 10)
    },

    // Redis
    // Default to Docker container name 'pulsevault-redis' (works in Docker network)
    // Override with REDIS_HOST env var for local development (use 'localhost')
    redis: {
      host: process.env.REDIS_HOST || 'pulsevault-redis',
      port: parseInt(process.env.REDIS_PORT || '6379', 10),
      password: process.env.REDIS_PASSWORD || undefined,
      db: parseInt(process.env.REDIS_DB || '0', 10)
    },

    // Optional Database
    metadataDsn: process.env.METADATA_DSN || null,

    // Transcoding
    transcoding: {
      enabled: process.env.TRANSCODE_ENABLED !== 'false',
      ffmpegThreads: parseInt(process.env.FFMPEG_THREADS || '0', 10),
      renditions: (process.env.RENDITIONS || '240p,360p,480p,720p,1080p').split(','),
      enableHevc: process.env.ENABLE_HEVC === 'true',
      enableAv1: process.env.ENABLE_AV1 === 'true'
    },

    // Observability
    metrics: {
      enabled: process.env.METRICS_ENABLED !== 'false',
      port: parseInt(process.env.METRICS_PORT || '9090', 10)
    },
    logLevel: process.env.LOG_LEVEL || 'info',

    // MinIO (optional)
    minio: {
      enabled: process.env.MINIO_ENABLED === 'true',
      endpoint: process.env.MINIO_ENDPOINT || '',
      accessKey: process.env.MINIO_ACCESS_KEY || '',
      secretKey: process.env.MINIO_SECRET_KEY || '',
      bucket: process.env.MINIO_BUCKET || 'pulsevault-audit'
    }
  }

  // Warn if using default HMAC secret in production
  if (config.nodeEnv === 'production' && config.hmacSecret === 'change-me-in-production') {
    fastify.log.warn('⚠️  Using default HMAC_SECRET in production! Please set a secure secret.')
  }

  if (!config.reportIssue.githubToken || !config.reportIssue.githubRepoOwner || !config.reportIssue.githubRepoName) {
    fastify.log.warn('Report issue GitHub integration is not fully configured (missing GITHUB_TOKEN, GITHUB_REPO_OWNER, or GITHUB_REPO_NAME).')
  }

  if (!config.internalAdminSecret) {
    fastify.log.warn('INTERNAL_ADMIN_SECRET is not configured; admin token routes will reject requests')
  }

  if (!config.frontendInternalUrl) {
    fastify.log.warn('FRONTEND_INTERNAL_URL is not configured; admin token routes cannot reach frontend internal API')
  }

  // Ensure storage directories exist
  const dirs = [config.mediaRoot, config.uploadDir, config.videoDir, config.auditDir, config.reportIssue.uploadDir, config.reportIssue.tusDir]
  for (const dir of dirs) {
    try {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true, mode: 0o750 })
        fastify.log.info(`Created directory: ${dir}`)
      }
    } catch (err) {
      // In test environments, we may not have permission to create /mnt/media
      // Use a temp directory instead
      if ((err.code === 'EACCES' || err.code === 'ENOENT') && config.nodeEnv !== 'production') {
        const tempBase = path.join(os.tmpdir(), 'pulsevault-test')
        config.mediaRoot = tempBase
        config.uploadDir = path.join(tempBase, 'uploads')
        config.videoDir = path.join(tempBase, 'videos')
        config.auditDir = path.join(tempBase, 'audit')
        config.reportIssue.uploadDir = path.join(tempBase, 'report-issues')
        config.reportIssue.tusDir = path.join(tempBase, 'report-issues', 'tus')
        
        // Create temp directories
        for (const tempDir of [config.mediaRoot, config.uploadDir, config.videoDir, config.auditDir, config.reportIssue.uploadDir, config.reportIssue.tusDir]) {
          if (!fs.existsSync(tempDir)) {
            fs.mkdirSync(tempDir, { recursive: true, mode: 0o750 })
          }
        }
        fastify.log.info(`Using temporary directory: ${tempBase}`)
        break
      } else {
        throw err
      }
    }
  }

  // Decorate fastify instance with config
  fastify.decorate('config', config)

  fastify.log.info(`PulseVault configuration loaded (env: ${config.nodeEnv})`)
})
