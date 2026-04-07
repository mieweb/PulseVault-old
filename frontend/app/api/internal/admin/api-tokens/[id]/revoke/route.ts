import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";

function isAuthorized(request: Request): boolean {
  const expected = process.env.INTERNAL_ADMIN_SECRET;
  if (!expected) return false;
  const header = request.headers.get("x-internal-admin-secret");
  return header === expected;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const existing = await prisma.apiToken.findUnique({
    where: { id },
    select: { id: true, revokedAt: true },
  });

  if (!existing) {
    return NextResponse.json({ error: "Token not found" }, { status: 404 });
  }

  if (existing.revokedAt) {
    return NextResponse.json({ success: true });
  }

  await prisma.apiToken.update({
    where: { id },
    data: { revokedAt: new Date() },
  });

  return NextResponse.json({ success: true });
}
