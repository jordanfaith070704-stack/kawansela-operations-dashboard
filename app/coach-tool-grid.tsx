"use client";

import { coachTools, coachToolOrder, type CoachTool } from "./coach-tools";
import styles from "./operator-business-report.module.css";

export function CoachToolGrid({ onOpenTool }: { onOpenTool: (tool: CoachTool) => void }) {
  return (
    <nav className={styles.toolGrid} aria-label="Fitur Kawan Coach">
      {coachToolOrder.map((tool) => (
        <button
          key={tool}
          type="button"
          className={styles.tool}
          data-tool={tool}
          aria-label={coachTools[tool].title}
          onClick={() => onOpenTool(tool)}
        >
          <span className={styles.art} aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
          </span>
          <span aria-hidden="true" className={styles.arrow} />
          <strong>{coachTools[tool].title}</strong>
          <small>{coachTools[tool].hint}</small>
        </button>
      ))}
    </nav>
  );
}
