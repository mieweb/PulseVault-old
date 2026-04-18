"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Download, ExternalLink, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

const TOKEN_STORAGE_KEY = "pv_issue_token";

type IssueDetail = {
  id: string;
  summary: string;
  description: string;
  status: "open" | "closed";
  hasZip: boolean;
  githubIssueNumber: number | null;
  githubIssueUrl: string | null;
  createdAt: string;
  closedAt: string | null;
};

function StatusBadge({ status }: { status: string }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
        status === "open"
          ? "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400"
          : "bg-muted text-muted-foreground"
      }`}
    >
      {status}
    </span>
  );
}

function TokenGate({
  onSubmit,
  error,
}: {
  onSubmit: (token: string) => void;
  error: string | null;
}) {
  const [value, setValue] = useState("");
  return (
    <div className="min-h-screen bg-background flex items-center justify-center px-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Authentication Required</CardTitle>
          <CardDescription>
            Enter your API token with{" "}
            <code className="text-xs">issue_view</code> permission to view this
            issue.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (value.trim()) onSubmit(value.trim());
            }}
            className="space-y-4"
          >
            <div className="grid gap-2">
              <Label htmlFor="api-token">API Token</Label>
              <Input
                id="api-token"
                type="password"
                placeholder="pv_live_…"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                autoComplete="off"
              />
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
            <Button type="submit" className="w-full" disabled={!value.trim()}>
              View Issue
            </Button>
            <div className="text-center">
              <Link
                href="/issue-view"
                className="text-sm text-muted-foreground hover:text-card-foreground"
              >
                ← Back to issue tracker
              </Link>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

export default function IssueDetailClient({ issueId }: { issueId: string }) {
  const [token, setToken] = useState<string | null>(null);
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [issue, setIssue] = useState<IssueDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const initialized = useRef(false);

  const fetchIssue = useCallback(async (tok: string) => {
    const res = await fetch(`/api/issues/${issueId}`, {
      headers: { Authorization: `Bearer ${tok}` },
    });

    if (res.status === 401) {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
      setToken(null);
      setTokenError(
        "Token is invalid or has been revoked. Please enter a valid token."
      );
      return;
    }

    if (res.status === 404) {
      setLoadError("Issue not found.");
      return;
    }

    if (!res.ok) {
      setLoadError("Failed to load issue. Please try again.");
      return;
    }

    const data = (await res.json()) as { issue: IssueDetail };
    setIssue(data.issue);
  }, [issueId]);

  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    const stored = localStorage.getItem(TOKEN_STORAGE_KEY);
    if (stored) {
      setToken(stored);
      void fetchIssue(stored);
    }
  }, [fetchIssue]);

  const handleTokenSubmit = async (tok: string) => {
    setTokenError(null);
    const res = await fetch(`/api/issues/${issueId}`, {
      headers: { Authorization: `Bearer ${tok}` },
    });

    if (res.status === 401) {
      setTokenError("Invalid or expired token.");
      return;
    }

    if (res.status === 404) {
      // Token is valid but issue not found; store token and show 404
      localStorage.setItem(TOKEN_STORAGE_KEY, tok);
      setToken(tok);
      setLoadError("Issue not found.");
      return;
    }

    if (!res.ok) {
      setTokenError("Could not validate token. Please try again.");
      return;
    }

    localStorage.setItem(TOKEN_STORAGE_KEY, tok);
    const data = (await res.json()) as { issue: IssueDetail };
    setToken(tok);
    setIssue(data.issue);
  };

  const handleClose = async () => {
    if (!token || !issue) return;
    setClosing(true);
    const res = await fetch(`/api/issues/${issue.id}/close`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    setClosing(false);
    if (res.ok) {
      setIssue((prev) =>
        prev ? { ...prev, status: "closed", closedAt: new Date().toISOString() } : prev
      );
    }
  };

  const handleDownload = async () => {
    if (!token || !issue) return;
    setDownloading(true);
    const res = await fetch(`/api/issues/${issue.id}/download`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    setDownloading(false);
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "report.zip";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  if (!token) {
    return <TokenGate onSubmit={handleTokenSubmit} error={tokenError} />;
  }

  if (loadError) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center px-4">
        <div className="text-center">
          <p className="text-muted-foreground mb-4">{loadError}</p>
          <Link href="/issue-view">
            <Button variant="outline">Back to issues</Button>
          </Link>
        </div>
      </div>
    );
  }

  if (!issue) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <p className="text-sm text-muted-foreground">Loading…</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <div className="max-w-3xl mx-auto px-4 py-8">
        <Link href="/issue-view" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-card-foreground mb-6">
          <ArrowLeft className="h-4 w-4" />
          Back to issues
        </Link>

        <div className="bg-card rounded-lg border border-border p-6 space-y-6">
          {/* Header */}
          <div className="space-y-2">
            <div className="flex items-center gap-2 flex-wrap">
              <StatusBadge status={issue.status} />
              {issue.githubIssueNumber && (
                <span className="text-sm text-muted-foreground">
                  #{issue.githubIssueNumber}
                </span>
              )}
              <span className="text-xs text-muted-foreground ml-auto">
                Reported {new Date(issue.createdAt).toLocaleString()}
                {issue.closedAt &&
                  ` · Closed ${new Date(issue.closedAt).toLocaleString()}`}
              </span>
            </div>
            <h1 className="text-xl font-bold text-card-foreground">
              {issue.summary}
            </h1>
          </div>

          {/* Description */}
          <div>
            <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide mb-2">
              Description
            </h2>
            <p className="text-card-foreground whitespace-pre-wrap text-sm leading-relaxed">
              {issue.description}
            </p>
          </div>

          {/* Actions */}
          <div className="flex flex-wrap gap-2 pt-2 border-t border-border">
            {issue.githubIssueUrl && (
              <a
                href={issue.githubIssueUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Button variant="outline" size="sm">
                  <ExternalLink className="h-4 w-4 mr-1" />
                  View on GitHub
                </Button>
              </a>
            )}

            {issue.hasZip && (
              <Button
                variant="outline"
                size="sm"
                onClick={handleDownload}
                disabled={downloading}
              >
                <Download className="h-4 w-4 mr-1" />
                {downloading ? "Downloading…" : "Download diagnostic zip"}
              </Button>
            )}

            {issue.status === "open" && (
              <Button
                variant="outline"
                size="sm"
                onClick={handleClose}
                disabled={closing}
                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
              >
                <X className="h-4 w-4 mr-1" />
                {closing ? "Closing…" : "Close issue"}
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
