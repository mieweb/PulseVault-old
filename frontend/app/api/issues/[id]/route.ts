import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { verifyApiToken } from "@/lib/api-token-utils";

export async function GET(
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
  const issue = await prisma.issue.findUnique({
    where: { id },
    select: {
      id: true,
      summary: true,
      description: true,
      status: true,
      uploadId: true,
      githubIssueNumber: true,
      githubIssueUrl: true,
      createdAt: true,
      closedAt: true,
    },
  });

  if (!issue) {
    return NextResponse.json({ error: "Issue not found" }, { status: 404 });
  }

  return NextResponse.json({
    issue: {
      ...issue,
      hasZip: issue.uploadId !== null,
      uploadId: undefined,
    },
  });
}
