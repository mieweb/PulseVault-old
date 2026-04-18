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
    select: { uploadId: true },
  });

  if (!issue) {
    return NextResponse.json({ error: "Issue not found" }, { status: 404 });
  }

  if (!issue.uploadId) {
    return NextResponse.json(
      { error: "No zip attached to this issue" },
      { status: 404 }
    );
  }

  const backendUrl = process.env.BACKEND_URL;
  const internalAdminSecret = process.env.INTERNAL_ADMIN_SECRET;

  if (!backendUrl || !internalAdminSecret) {
    return NextResponse.json(
      { error: "Download service not configured" },
      { status: 503 }
    );
  }

  const upstream = await fetch(
    `${backendUrl}/api/report_issue/download/${issue.uploadId}`,
    {
      headers: { "x-internal-admin-secret": internalAdminSecret },
    }
  );

  if (!upstream.ok) {
    return NextResponse.json(
      { error: "Failed to retrieve zip" },
      { status: upstream.status }
    );
  }

  const blob = await upstream.arrayBuffer();
  return new Response(blob, {
    status: 200,
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": 'attachment; filename="report.zip"',
    },
  });
}
