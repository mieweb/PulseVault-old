import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  API_TOKEN_PERMISSIONS,
  normalizeApiTokenPermissions,
} from "@/lib/constants/api-token-permissions";
import { issueApiToken } from "@/lib/api-token-utils";

function isAuthorized(request: Request): boolean {
  const expected = process.env.INTERNAL_ADMIN_SECRET;
  if (!expected) return false;
  const header = request.headers.get("x-internal-admin-secret");
  return header === expected;
}

export async function GET(request: Request) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const tokens = await prisma.apiToken.findMany({
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      name: true,
      prefix: true,
      permissions: true,
      userId: true,
      createdAt: true,
      lastUsedAt: true,
      expiresAt: true,
      revokedAt: true,
      user: {
        select: {
          id: true,
          name: true,
          email: true,
        },
      },
    },
  });

  return NextResponse.json({
    tokens,
    permissions: API_TOKEN_PERMISSIONS,
  });
}

export async function POST(request: Request) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = (await request.json()) as {
    userId?: string;
    name?: string;
    permissions?: string[];
    expiresAt?: string | null;
  };

  if (!body.userId || !body.name || !Array.isArray(body.permissions)) {
    return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
  }

  let permissions;
  try {
    permissions = normalizeApiTokenPermissions(body.permissions);
  } catch {
    return NextResponse.json({ error: "Invalid permissions" }, { status: 400 });
  }

  const existingUser = await prisma.user.findUnique({
    where: { id: body.userId },
    select: { id: true },
  });

  if (!existingUser) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  const issued = await issueApiToken({
    userId: body.userId,
    name: body.name,
    permissions,
    expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
  });

  return NextResponse.json({
    token: issued.token,
    record: issued.record,
  });
}
