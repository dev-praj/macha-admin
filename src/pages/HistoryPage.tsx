import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { CheckIcon, CopyIcon, RefreshIcon, SearchIcon, SendIcon } from "../components/Icons";
import {
  supabase,
  type NotificationBackendLog,
  type NotificationLog,
  type NotificationRow,
} from "../supabase";
import { copyText, formatFullDateTime, formatRelativeTime } from "../utils";

type FilterMode = "all" | "clean" | "issues";

export function HistoryPage() {
  const [rows, setRows] = useState<NotificationRow[]>([]);
  const [logs, setLogs] = useState<Map<string, NotificationLog>>(new Map());
  const [busy, setBusy] = useState(true);
  const [moreBusy, setMoreBusy] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<FilterMode>("all");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const navigate = useNavigate();
  const pageSize = 20;

  const load = useCallback(async (start: number, append: boolean) => {
    if (append) setMoreBusy(true);
    else setBusy(true);
    setError("");
    const { data, error: queryError } = await supabase
      .from("notifications")
      .select("id,title,body,sent_by,created_at")
      .order("created_at", { ascending: false })
      .range(start, start + pageSize - 1);

    if (queryError) {
      setError("Could not load notification history. Check your connection and admin access.");
      if (append) setMoreBusy(false);
      else setBusy(false);
      return;
    }

    const page = (data ?? []) as NotificationRow[];
    setRows((previous) => (append ? [...previous, ...page] : page));
    setHasMore(page.length === pageSize);

    if (page.length > 0) {
      const ids = page.map((row) => row.id);
      const next = new Map<string, NotificationLog>();

      const { data: logRows } = await supabase
        .from("notification_send_logs")
        .select("notification_id,sent_by_email,recipient_count,failed_count")
        .in("notification_id", ids);

      if (logRows) {
        for (const log of logRows as NotificationLog[]) {
          if (log.notification_id) next.set(log.notification_id, log);
        }
      }

      const missingIds = ids.filter((id) => !next.has(id));
      if (missingIds.length > 0) {
        const { data: backendLogs } = await supabase
          .from("notification_send_log")
          .select("notification_id,success_count,failure_count,invalid_removed")
          .in("notification_id", missingIds);
        if (backendLogs) {
          for (const log of backendLogs as NotificationBackendLog[]) {
            if (!log.notification_id) continue;
            next.set(log.notification_id, {
              notification_id: log.notification_id,
              recipient_count: log.success_count + log.failure_count,
              failed_count: log.failure_count,
              invalid_removed: log.invalid_removed,
            });
          }
        }
      }

      setLogs((previous) => (append ? new Map([...previous, ...next]) : next));
    } else if (!append) {
      setLogs(new Map());
    }

    if (append) setMoreBusy(false);
    else setBusy(false);
  }, []);

  useEffect(() => {
    void load(0, false);
  }, [load]);

  const stats = useMemo(() => {
    let delivered = 0;
    let failed = 0;
    let totalAttempts = 0;
    for (const row of rows) {
      const log = logs.get(row.id);
      if (!log) continue;
      const sent = Math.max(log.recipient_count - log.failed_count, 0);
      delivered += sent;
      failed += log.failed_count;
      totalAttempts += log.recipient_count;
    }
    const rate = totalAttempts > 0 ? Math.round((delivered / totalAttempts) * 100) : null;
    return { total: rows.length, delivered, failed, rate };
  }, [logs, rows]);

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((row) => {
      const log = logs.get(row.id);
      if (filter === "clean" && (!log || log.failed_count > 0)) return false;
      if (filter === "issues" && (!log || log.failed_count === 0)) return false;
      if (!q) return true;
      const sender = (log?.sent_by_email ?? row.sent_by).toLowerCase();
      return (
        row.title.toLowerCase().includes(q) ||
        row.body.toLowerCase().includes(q) ||
        sender.includes(q)
      );
    });
  }, [filter, logs, query, rows]);

  async function handleCopy(row: NotificationRow) {
    if (await copyText(`${row.title}\n${row.body}`)) {
      setCopiedId(row.id);
      window.setTimeout(() => setCopiedId(null), 1600);
    }
  }

  function handleReuse(row: NotificationRow) {
    navigate("/send", {
      state: { prefillTitle: row.title, prefillBody: row.body },
    });
  }

  return (
    <section className="page">
      <div className="page-head">
        <div>
          <p className="kicker">BROADCAST AUDIT / 02</p>
          <h1>Notification history</h1>
          <p className="intro">
            Delivery metrics, sender audit trail, and reusable templates from past broadcasts.
          </p>
        </div>
        <button
          className="quiet-button"
          type="button"
          onClick={() => void load(0, false)}
          disabled={busy}
        >
          <RefreshIcon className={`icon-xs${busy ? " spin" : ""}`} />
          <span>{busy ? "Refreshing…" : "Refresh"}</span>
        </button>
      </div>

      <div className="kpi-grid" aria-label="Broadcast metrics">
        <div className="kpi-card">
          <span>Loaded broadcasts</span>
          <strong>{stats.total}</strong>
        </div>
        <div className="kpi-card">
          <span>Total delivered</span>
          <strong>{stats.delivered}</strong>
        </div>
        <div className="kpi-card">
          <span>Delivery rate</span>
          <strong>{stats.rate === null ? "—" : `${stats.rate}%`}</strong>
        </div>
        <div className="kpi-card">
          <span>Failed deliveries</span>
          <strong className={stats.failed > 0 ? "warn-text" : ""}>{stats.failed}</strong>
        </div>
      </div>

      <section className="history-card">
        <div className="history-head">
          <div>
            <p className="section-index">RECENT ACTIVITY</p>
            <h2>Past broadcasts</h2>
          </div>
          <div className="toolbar-controls">
            <label className="search-field">
              <SearchIcon className="icon-xs" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search title, body, sender…"
                aria-label="Search notifications"
              />
            </label>
            <div className="filter-pills" role="group" aria-label="Delivery filter">
              <button
                type="button"
                className={filter === "all" ? "filter-pill active" : "filter-pill"}
                onClick={() => setFilter("all")}
              >
                All
              </button>
              <button
                type="button"
                className={filter === "clean" ? "filter-pill active" : "filter-pill"}
                onClick={() => setFilter("clean")}
              >
                Clean
              </button>
              <button
                type="button"
                className={filter === "issues" ? "filter-pill active" : "filter-pill"}
                onClick={() => setFilter("issues")}
              >
                Has failures
              </button>
            </div>
          </div>
        </div>

        {error && (
          <p className="notice error spaced" role="alert">
            {error}
          </p>
        )}

        {busy ? (
          <div className="empty-state" role="status">
            <span className="spinner" />
            <span>Loading broadcast history…</span>
          </div>
        ) : filteredRows.length === 0 && !error ? (
          <div className="empty-state">
            <strong>{rows.length === 0 ? "No notifications yet" : "No matching broadcasts"}</strong>
            <span>
              {rows.length === 0
                ? "Broadcasts you send will appear here with delivery stats."
                : "Try clearing your search or switching the delivery filter."}
            </span>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Notification</th>
                  <th>Sent by</th>
                  <th>Delivery</th>
                  <th>Timestamp</th>
                  <th className="actions-col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((row) => {
                  const log = logs.get(row.id);
                  const delivered = log ? Math.max(log.recipient_count - log.failed_count, 0) : null;
                  const failed = log?.failed_count ?? null;
                  return (
                    <tr key={row.id}>
                      <td>
                        <strong>{row.title}</strong>
                        <span className="row-message">{row.body}</span>
                      </td>
                      <td>
                        <span className="sender-chip" title={log?.sent_by_email ?? row.sent_by}>
                          {log?.sent_by_email ?? `${row.sent_by.slice(0, 8)}…`}
                        </span>
                      </td>
                      <td>
                        {log ? (
                          <div className="delivery-badges">
                            <span className="metric-pill good">{delivered} ok</span>
                            {failed !== null && failed > 0 && (
                              <span className="metric-pill bad">{failed} failed</span>
                            )}
                          </div>
                        ) : (
                          <span className="muted-dash">—</span>
                        )}
                      </td>
                      <td>
                        <div className="time-cell" title={formatFullDateTime(row.created_at)}>
                          <span>{formatRelativeTime(row.created_at)}</span>
                          <small>{formatFullDateTime(row.created_at)}</small>
                        </div>
                      </td>
                      <td className="actions-col">
                        <div className="row-actions">
                          <button
                            type="button"
                            className="mini-icon-btn"
                            onClick={() => handleReuse(row)}
                            title="Load into composer"
                          >
                            <SendIcon className="icon-xs" />
                            <span>Reuse</span>
                          </button>
                          <button
                            type="button"
                            className="mini-icon-btn"
                            onClick={() => void handleCopy(row)}
                            title="Copy title and message"
                          >
                            {copiedId === row.id ? (
                              <CheckIcon className="icon-xs" />
                            ) : (
                              <CopyIcon className="icon-xs" />
                            )}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {!busy && hasMore && rows.length > 0 && (
          <div className="load-more-wrap">
            <button
              className="quiet-button"
              type="button"
              disabled={moreBusy}
              onClick={() => void load(rows.length, true)}
            >
              {moreBusy ? "Loading more…" : "Load older broadcasts"}
            </button>
          </div>
        )}
      </section>
    </section>
  );
}
