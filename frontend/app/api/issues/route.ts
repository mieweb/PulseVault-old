import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { verifyApiToken } from "@/lib/api-token-utils";

export async function GET(request: Request) {
  const rawToken =
    request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? null;
  const auth = await verifyApiToken(rawToken, ["issue_view"]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.message }, { status: 401 });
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
      status: true,
      uploadId: true,
      githubIssueNumber: true,
      githubIssueUrl: true,
      createdAt: true,
      closedAt: true,
    },
  });

  return NextResponse.json({
    issues: issues.map((issue) => ({
      ...issue,
      hasZip: issue.uploadId !== null,
      uploadId: undefined,
    })),
  });
}
