import IssueDetailClient from "./issue-detail-client";

type Props = { params: Promise<{ issueId: string }> };

export default async function IssueDetailPage({ params }: Props) {
  const { issueId } = await params;
  return <IssueDetailClient issueId={issueId} />;
}
