import { NextResponse } from "next/server";
import { v4 as uuidv4 } from "uuid";
import prisma from "@/lib/prisma";

function isAuthorized(request: Request): boolean {
  const expected = process.env.INTERNAL_ADMIN_SECRET;
  if (!expected) return false;
  return request.headers.get("x-internal-admin-secret") === expected;
}

export async function GET(request: Request) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const status = searchParams.get("status");

  const where =
    status === "open" || status === "closed" ? { status } : undefined;

  const issues = await prisma.issue.findMany({
    where,
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      summary: true,
      description: true,
      uploadId: true,
      status: true,
      githubIssueNumber: true,
      githubIssueUrl: true,
      createdAt: true,
      updatedAt: true,
      closedAt: true,
    },
  });

  return NextResponse.json({ issues });
}

export async function POST(request: Request) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = (await request.json()) as {
    summary?: string;
    description?: string;
    uploadId?: string | null;
    githubIssueNumber?: number | null;
    githubIssueUrl?: string | null;
  };

  if (
    !body.summary ||
    typeof body.summary !== "string" ||
    body.summary.trim().length === 0
  ) {
    return NextResponse.json({ error: "summary is required" }, { status: 400 });
  }

  if (
    !body.description ||
    typeof body.description !== "string" ||
    body.description.trim().length === 0
  ) {
    return NextResponse.json(
      { error: "description is required" },
      { status: 400 }
    );
  }

  const issue = await prisma.issue.create({
    data: {
      id: uuidv4(),
      summary: body.summary.trim(),
      description: body.description.trim(),
      uploadId: body.uploadId ?? null,
      githubIssueNumber: body.githubIssueNumber ?? null,
      githubIssueUrl: body.githubIssueUrl ?? null,
    },
  });

  return NextResponse.json({ issue }, { status: 201 });
}
