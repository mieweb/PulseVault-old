import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";

function isAuthorized(request: Request): boolean {
  const expected = process.env.INTERNAL_ADMIN_SECRET;
  if (!expected) return false;
  return request.headers.get("x-internal-admin-secret") === expected;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const existing = await prisma.issue.findUnique({
    where: { id },
    select: { id: true, status: true },
  });

  if (!existing) {
    return NextResponse.json({ error: "Issue not found" }, { status: 404 });
  }

  if (existing.status === "closed") {
    return NextResponse.json({ success: true });
  }

  await prisma.issue.update({
    where: { id },
    data: { status: "closed", closedAt: new Date() },
  });

  return NextResponse.json({ success: true });
}
