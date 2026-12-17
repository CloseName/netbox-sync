import {tr} from "./i18n";
import type { sourceQuery } from "./operations";
export function SourceFilters({
  query,
  change,
}: {
  query: ReturnType<typeof sourceQuery>;
  change: (key: string, value: string) => void;
}) {
  return (
    <div className="table-toolbar" role="search" aria-label={tr("Filter sources")}>
      <label className="search-field">
        <span className="sr-only">{tr("Search sources")}</span><input
          type="search"
          value={query.q}
          title={tr("Name, source ID, address or target")}
          placeholder={tr("Search sources")}
          onChange={(e) => change("q", e.target.value)}
        />
      </label>
      <div className="filter-field">
        <label className="sr-only" htmlFor="filter-sync-status">{tr("Sync status")}{" "}</label>
        <select
          id="filter-sync-status"
          value={query.attention}
          onChange={(e) => change("attention", e.target.value)}
        >
          <option value="">{tr("All states")}{" "}</option>
          <option value="yes">{tr("Needs attention")}</option>
          <option value="no">{tr("None reported")}</option>
          <option value="unknown">{tr("Status unavailable")}</option>
        </select>
      </div>
    </div>
  );
}
