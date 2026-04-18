"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ExternalLink, Github } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

const TOKEN_STORAGE_KEY = "pv_issue_token";

type IssueSummary = {
  id: string;
  summary: string;
  status: "open" | "closed";
  hasZip: boolean;
  githubIssueNumber: number | null;
  githubIssueUrl: string | null;
  createdAt: string;
  closedAt: string | null;
};

type Filter = "all" | "open" | "closed";

function StatusBadge({ status }: { status: string }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${
        status === "open"
          ? "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400"
          : "bg-muted text-muted-foreground"
      }`}
    >
      {status}
    </span>
  );
}

function TokenGate({ onSubmit, error }: { onSubmit: (token: string) => void; error: string | null }) {
  const [value, setValue] = useState("");
  return (
    <div className="min-h-screen bg-background flex items-center justify-center px-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Issue Tracker</CardTitle>
          <CardDescription>
            Enter your API token with <code className="text-xs">issue_view</code> permission to access the issue tracker.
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
              Access Issues
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

export default function IssueDashboardClient() {
  const [token, setToken] = useState<string | null>(null);
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [issues, setIssues] = useState<IssueSummary[]>([]);
  const [filter, setFilter] = useState<Filter>("open");
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const initialized = useRef(false);

  const fetchIssues = useCallback(
    async (tok: string, status: Filter) => {
      setLoading(true);
      setFetchError(null);
      const statusParam = status === "all" ? "" : `?status=${status}`;
      const res = await fetch(`/api/issues${statusParam}`, {
        headers: { Authorization: `Bearer ${tok}` },
      });

      if (res.status === 401) {
        localStorage.removeItem(TOKEN_STORAGE_KEY);
        setToken(null);
        setTokenError("Token is invalid or has been revoked. Please enter a valid token.");
        setLoading(false);
        return;
      }

      if (!res.ok) {
        setFetchError("Failed to load issues. Please try again.");
        setLoading(false);
        return;
      }

      const data = (await res.json()) as { issues: IssueSummary[] };
      setIssues(data.issues);
      setLoading(false);
    },
    []
  );

  // On mount, restore token from localStorage
  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    const stored = localStorage.getItem(TOKEN_STORAGE_KEY);
    if (stored) {
      setToken(stored);
      void fetchIssues(stored, "open");
    }
  }, [fetchIssues]);

  const handleTokenSubmit = async (tok: string) => {
    setTokenError(null);
    setLoading(true);
    const res = await fetch("/api/issues?status=open", {
      headers: { Authorization: `Bearer ${tok}` },
    });

    if (res.status === 401) {
      setTokenError("Invalid or expired token.");
      setLoading(false);
      return;
    }

    if (!res.ok) {
      setTokenError("Could not validate token. Please try again.");
      setLoading(false);
      return;
    }

    localStorage.setItem(TOKEN_STORAGE_KEY, tok);
    const data = (await res.json()) as { issues: IssueSummary[] };
    setIssues(data.issues);
    setToken(tok);
    setFilter("open");
    setLoading(false);
  };

  const handleFilterChange = (f: Filter) => {
    setFilter(f);
    if (token) void fetchIssues(token, f);
  };

  if (!token) {
    return <TokenGate onSubmit={handleTokenSubmit} error={tokenError} />;
  }

  return (
    <div className="min-h-screen bg-background">
      <div className="max-w-3xl mx-auto px-4 py-8">
        <div className="mb-6 flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-card-foreground">Issue Tracker</h1>
            <p className="text-sm text-muted-foreground mt-1">
              View and manage reported issues
            </p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              localStorage.removeItem(TOKEN_STORAGE_KEY);
              setToken(null);
              setIssues([]);
            }}
          >
            Sign out
          </Button>
        </div>

        {/* Filter tabs */}
        <div className="flex gap-2 mb-4">
          {(["open", "closed", "all"] as Filter[]).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => handleFilterChange(f)}
              className={`px-3 py-1.5 rounded-md text-sm font-medium border transition-colors ${
                filter === f
                  ? "bg-primary text-primary-foreground border-primary"
                  : "bg-background text-muted-foreground border-border hover:text-card-foreground"
              }`}
            >
              {f.charAt(0).toUpperCase() + f.slice(1)}
            </button>
          ))}
        </div>

        {fetchError && (
          <p className="text-sm text-destructive mb-4">{fetchError}</p>
        )}

        {loading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : issues.length === 0 ? (
          <p className="text-sm text-muted-foreground">No issues found.</p>
        ) : (
          <div className="rounded-md border border-border overflow-hidden">
            {issues.map((issue) => (
              <Link
                key={issue.id}
                href={`/issue-view/${issue.id}`}
                className="flex items-start justify-between gap-4 px-4 py-4 border-b border-border last:border-0 hover:bg-muted/50 transition-colors"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 mb-1">
                    <StatusBadge status={issue.status} />
                    {issue.githubIssueNumber && (
                      <span className="text-xs text-muted-foreground">
                        #{issue.githubIssueNumber}
                      </span>
                    )}
                  </div>
                  <p className="font-medium text-card-foreground truncate">{issue.summary}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Reported {new Date(issue.createdAt).toLocaleDateString()}
                    {issue.closedAt && ` · Closed ${new Date(issue.closedAt).toLocaleDateString()}`}
                    {issue.hasZip && " · Has zip"}
                  </p>
                </div>
                {issue.githubIssueUrl && (
                  <a
                    href={issue.githubIssueUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    className="shrink-0 text-muted-foreground hover:text-card-foreground"
                    title="View on GitHub"
                  >
                    <ExternalLink className="h-4 w-4" />
                  </a>
                )}
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
