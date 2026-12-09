import { useEffect } from "react";
import "./dataComparison.css";
import { ActivityExplorer } from "./ActivityExplorer";
import { useQueryClient } from "@tanstack/react-query";
import { reportOwner } from "./reportQueries";

/** The Data page: clocked labor organized by activity timer. The cost-code
 * report that used to be its first tab was retired 2026-12-09 (Ammon); the
 * Classic design keeps its own DataHub. */
export function DataComparison() {
  const client = useQueryClient();
  const owner = reportOwner();
  useEffect(() => () => {
    // Keep session snapshots when leaving this page; auth changes purge them.
    void client.cancelQueries({ queryKey: ["dataReview", owner] });
  }, [client, owner]);
  return <div className="data-comparison"><ActivityExplorer active /></div>;
}
