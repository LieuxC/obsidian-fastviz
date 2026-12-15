export const SANDBOX_UI_CSS = String.raw`:root {
  box-sizing: border-box;
  color-scheme: light dark;
}
*, *::before, *::after {
  box-sizing: inherit;
}
body {
  margin: 0;
  color: var(--fv-text, #1e293b);
  background: transparent;
  font-family: var(--fv-font, system-ui, -apple-system, sans-serif);
  font-size: 14px;
  line-height: 1.5;
}
.fv-root {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 12px;
  color: var(--fv-text, #1e293b);
  font-family: var(--fv-font, system-ui, -apple-system, sans-serif);
}
.fv-card,
.fv-panel {
  background: var(--fv-panel, rgba(148, 163, 184, 0.08));
  border: 1px solid var(--fv-border, rgba(148, 163, 184, 0.25));
  border-radius: 10px;
  padding: 12px 14px;
}
.fv-card {
  background: var(--fv-surface, var(--fv-bg, transparent));
}
.fv-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.fv-col {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.fv-grid {
  display: grid;
  gap: 10px;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
}
.fv-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 30px;
  padding: 0 12px;
  border-radius: 7px;
  border: 1px solid var(--fv-border, rgba(148, 163, 184, 0.35));
  background: var(--fv-panel, transparent);
  color: var(--fv-text, inherit);
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: border-color 140ms ease, opacity 140ms ease, transform 80ms ease;
}
.fv-btn:hover {
  border-color: var(--fv-accent, #0ea5e9);
}
.fv-btn:active {
  transform: translateY(0.5px);
}
.fv-btn-primary {
  background: var(--fv-accent, #0ea5e9);
  border-color: var(--fv-accent, #0ea5e9);
  color: #ffffff;
}
.fv-btn-primary:hover {
  opacity: 0.92;
}
.fv-input,
.fv-select {
  height: 30px;
  padding: 0 10px;
  border-radius: 7px;
  border: 1px solid var(--fv-border, rgba(148, 163, 184, 0.35));
  background: var(--fv-surface, var(--fv-bg, transparent));
  color: var(--fv-text, inherit);
  font: inherit;
  font-size: 13px;
}
.fv-input:focus,
.fv-select:focus {
  outline: none;
  border-color: var(--fv-accent, #0ea5e9);
}
.fv-range {
  width: 100%;
  accent-color: var(--fv-accent, #0ea5e9);
  cursor: pointer;
}
.fv-badge,
.fv-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid var(--fv-border, rgba(148, 163, 184, 0.3));
  background: var(--fv-panel, rgba(148, 163, 184, 0.1));
  color: var(--fv-text, inherit);
  font-size: 12px;
  font-weight: 500;
}
.fv-badge {
  border-color: var(--fv-accent, #0ea5e9);
  color: var(--fv-accent, #0ea5e9);
}
.fv-label {
  display: inline-block;
  font-size: 12px;
  font-weight: 600;
  color: var(--fv-text, inherit);
}
.fv-muted {
  color: var(--fv-muted, #64748b);
  font-size: 12px;
}
.fv-mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-variant-numeric: tabular-nums;
}
.fv-stat {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid var(--fv-border, rgba(148, 163, 184, 0.25));
  background: var(--fv-panel, rgba(148, 163, 184, 0.08));
  font-variant-numeric: tabular-nums;
}`;
