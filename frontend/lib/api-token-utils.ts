import crypto from "node:crypto";
import { v4 as uuidv4 } from "uuid";
import prisma from "@/lib/prisma";
import {
  type ApiTokenPermission,
  normalizeApiTokenPermissions,
} from "@/lib/constants/api-token-permissions";

const TOKEN_PREFIX = "pv_live_";
const LOOKUP_PREFIX_LENGTH = 12;

export type VerifyApiTokenErrorCode =
  | "missing"
  | "invalid_format"
  | "not_found"
  | "revoked"
  | "expired"
  | "missing_permission";

export type VerifyApiTokenResult =
  | {
      ok: true;
      record: {
        id: string;
        name: string;
        userId: string;
        permissions: ApiTokenPermission[];
        lastUsedAt: Date | null;
        expiresAt: Date | null;
        revokedAt: Date | null;
      };
    }
  | { ok: false; code: VerifyApiTokenErrorCode; message: string };

export type IssueApiTokenInput = {
  userId: string;
  name: string;
  permissions: ApiTokenPermission[];
  expiresAt?: Date | null;
};

function hashToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

function buildRawToken(): string {
  const randomPart = crypto.randomBytes(32).toString("hex");
  return `${TOKEN_PREFIX}${randomPart}`;
}

function extractLookupPrefix(rawToken: string): string | null {
  if (!rawToken.startsWith(TOKEN_PREFIX)) return null;
  return rawToken.slice(0, TOKEN_PREFIX.length + LOOKUP_PREFIX_LENGTH);
}

export async function issueApiToken(input: IssueApiTokenInput) {
  const name = input.name.trim();
  if (!name) {
    throw new Error("Token name is required");
  }

  const permissions = normalizeApiTokenPermissions(input.permissions);
  if (permissions.length === 0) {
    throw new Error("At least one permission is required");
  }

  const rawToken = buildRawToken();
  const tokenHash = hashToken(rawToken);
  const prefix = extractLookupPrefix(rawToken);

  if (!prefix) {
    throw new Error("Failed to generate token prefix");
  }

  const token = await prisma.apiToken.create({
    data: {
      id: uuidv4(),
      name,
      tokenHash,
      prefix,
      permissions,
      userId: input.userId,
      expiresAt: input.expiresAt ?? null,
    },
    select: {
      id: true,
      name: true,
      userId: true,
      permissions: true,
      createdAt: true,
      expiresAt: true,
      prefix: true,
    },
  });

  return {
    token: rawToken,
    record: token,
  };
}

export async function verifyApiToken(
  rawToken: string | null | undefined,
  requiredPermissions: ApiTokenPermission[] = []
): Promise<VerifyApiTokenResult> {
  if (!rawToken) {
    return { ok: false, code: "missing", message: "Token is required" };
  }

  const prefix = extractLookupPrefix(rawToken);
  if (!prefix) {
    return { ok: false, code: "invalid_format", message: "Invalid token format" };
  }

  const tokenHash = hashToken(rawToken);
  const token = await prisma.apiToken.findFirst({
    where: {
      prefix,
      tokenHash,
    },
    select: {
      id: true,
      name: true,
      userId: true,
      permissions: true,
      lastUsedAt: true,
      expiresAt: true,
      revokedAt: true,
    },
  });

  if (!token) {
    return { ok: false, code: "not_found", message: "Token not found" };
  }

  if (token.revokedAt) {
    return { ok: false, code: "revoked", message: "Token has been revoked" };
  }

  if (token.expiresAt && token.expiresAt.getTime() < Date.now()) {
    return { ok: false, code: "expired", message: "Token has expired" };
  }

  const normalizedPermissions = normalizeApiTokenPermissions(token.permissions);
  const missingPermission = requiredPermissions.find(
    (permission) => !normalizedPermissions.includes(permission)
  );

  if (missingPermission) {
    return {
      ok: false,
      code: "missing_permission",
      message: `Missing required permission: ${missingPermission}`,
    };
  }

  void prisma.apiToken
    .update({
      where: { id: token.id },
      data: { lastUsedAt: new Date() },
    })
    .catch(() => undefined);

  return {
    ok: true,
    record: {
      ...token,
      permissions: normalizedPermissions,
    },
  };
}
