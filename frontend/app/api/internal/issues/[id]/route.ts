import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";

function isAuthorized(request: Request): boolean {
  const expected = process.env.INTERNAL_ADMIN_SECRET;
  if (!expected) return false;
  return request.headers.get("x-internal-admin-secret") === expected;
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const issue = await prisma.issue.findUnique({ where: { id } });

  if (!issue) {
    return NextResponse.json({ error: "Issue not found" }, { status: 404 });
  }

  return NextResponse.json({ issue });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const body = (await request.json()) as {
    githubIssueNumber?: number | null;
    githubIssueUrl?: string | null;
  };

  const existing = await prisma.issue.findUnique({
    where: { id },
    select: { id: true },
  });

  if (!existing) {
    return NextResponse.json({ error: "Issue not found" }, { status: 404 });
  }

  const issue = await prisma.issue.update({
    where: { id },
    data: {
      githubIssueNumber: body.githubIssueNumber ?? undefined,
      githubIssueUrl: body.githubIssueUrl ?? undefined,
    },
  });

  return NextResponse.json({ issue });
}
