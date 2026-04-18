import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { verifyApiToken } from "@/lib/api-token-utils";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const rawToken =
    request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? null;
  const auth = await verifyApiToken(rawToken, ["issue_view"]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.message }, { status: 401 });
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
