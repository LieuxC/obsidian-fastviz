import {
  ItemView,
  Notice,
  TFile,
  parseYaml as obsidianParseYaml,
  type App,
  type TAbstractFile,
  type WorkspaceLeaf,
} from "obsidian";
import type { YamlParser } from "../src/core/config/detect";
import { parseFastVizDocument } from "../src/core/config/document";
import {
  FASTVIZ_DOCUMENT_TYPES,
  type FastVizDocumentType,
} from "../src/core/config/templateCatalog";
import { getUiStrings } from "../src/core/i18n";
import { ResourceBag } from "../src/core/runtime/resourceBag";
import type { PlotStyle } from "../src/core/types";
import type { Services } from "../src/main";
import { openFastVizFile } from "./fastvizFileView";
import { ICON_FASTVIZ_ASSETS } from "./fastvizIcons";
import {
  findReferencingNotes,
  openFastVizInspector,
  type FastVizBacklinkEntry,
} from "./fastvizInspectorView";
import { buildRenamedFastVizPath } from "./fastvizPath";
import { ResultModal } from "./fastvizResultModal";
import { copyTextWithNotice, openOrRevealRightView } from "./fastvizUiHelpers";

export const VIEW_TYPE_FASTVIZ_ASSETS = "fastviz-assets";
export type FastVizAssetFilterStatus = "all" | "currentNote" | "orphans" | "invalid";
export type FastVizAssetSortBy = "modified" | "name" | "refs";
export type FastVizAssetGroupBy = "folder" | "type" | "none";

const REFRESH_DEBOUNCE_MS = 300;
const ASSET_PAGE_SIZE = 40;

export interface FastVizAssetEntry {
  readonly file: TFile;
  readonly path: string;
  readonly name: string;
  readonly folder: string;
  readonly mtime: number;
  readonly type: FastVizDocumentType | null;
  readonly title: string | null;
  readonly style: PlotStyle | null;
  readonly tags: readonly string[];
  readonly valid: boolean;
  readonly error: string | null;
  readonly backlinks: readonly FastVizBacklinkEntry[];
  readonly refCount: number;
}

export interface FastVizAssetFilter {
  readonly query: string;
  readonly type: FastVizDocumentType | "all";
  readonly status: FastVizAssetFilterStatus;
  readonly activeNotePath?: string | null;
}

export interface FastVizAssetGroup {
  readonly key: string;
  readonly label: string;
  readonly entries: FastVizAssetEntry[];
}

export interface FastVizAssetManagerOptions {
  parseYaml?: YamlParser;
  onCreateNew?: () => void;
  onOpenInspector?: (file: TFile) => void;
  onOpenCanvas?: (file: TFile) => void;
  onOpenNote?: (sourcePath: string) => void;
  promptRename?: (entry: FastVizAssetEntry) => Promise<string | null>;
  confirmDelete?: (entry: FastVizAssetEntry) => Promise<boolean>;
  confirmCleanOrphans?: (orphans: readonly FastVizAssetEntry[]) => Promise<TFile[] | null>;
}

export async function scanVaultFastVizAssets(
  app: App,
  parseYaml: YamlParser = obsidianParseYaml,
): Promise<FastVizAssetEntry[]> {
  const files = app.vault.getFiles().filter((file) => /\.fastviz$/i.test(file.path));
  const entries: FastVizAssetEntry[] = [];

  for (const file of files) {
    const backlinks = findReferencingNotes(app, file.path);
    const refCount = backlinks.reduce((sum, item) => sum + item.count, 0);
    let type: FastVizDocumentType | null = null;
    let title: string | null = null;
    let style: PlotStyle | null = null;
    let tags: string[] = [];
    let valid = true;
    let error: string | null = null;

    try {
      const content = await app.vault.cachedRead(file);
      const doc = parseFastVizDocument(content, parseYaml);
      type = doc.type;
      title = doc.title ?? null;
      style = doc.style ?? null;
      tags = doc.tags !== undefined ? [...doc.tags] : [];
    } catch (err) {
      valid = false;
      error = err instanceof Error ? err.message : String(err);
    }

    const slashIdx = file.path.lastIndexOf("/");
    const folder = slashIdx > 0 ? file.path.slice(0, slashIdx) : "";
    const mtime = typeof file.stat?.mtime === "number" ? file.stat.mtime : 0;

    entries.push({
      file,
      path: file.path,
      name: file.name,
      folder,
      mtime,
      type,
      title,
      style,
      tags,
      valid,
      error,
      backlinks,
      refCount,
    });
  }

  entries.sort((a, b) => a.path.localeCompare(b.path));
  return entries;
}

export function filterFastVizAssets(
  entries: readonly FastVizAssetEntry[],
  filter: FastVizAssetFilter,
): FastVizAssetEntry[] {
  const query = filter.query.trim().toLowerCase();
  const activeNotePath = filter.activeNotePath ?? null;
  return entries.filter((entry) => {
    if (filter.type !== "all" && entry.type !== filter.type) return false;
    if (filter.status === "orphans" && entry.refCount > 0) return false;
    if (filter.status === "invalid" && entry.valid) return false;
    if (filter.status === "currentNote") {
      if (activeNotePath === null || activeNotePath.length === 0) return false;
      if (!entry.backlinks.some((link) => link.sourcePath === activeNotePath)) return false;
    }
    if (query.length === 0) return true;
    if (entry.name.toLowerCase().includes(query)) return true;
    if (entry.path.toLowerCase().includes(query)) return true;
    if (entry.title !== null && entry.title.toLowerCase().includes(query)) return true;
    return entry.tags.some((tag) => tag.toLowerCase().includes(query));
  });
}

export function sortFastVizAssets(
  entries: readonly FastVizAssetEntry[],
  sortBy: FastVizAssetSortBy,
): FastVizAssetEntry[] {
  const sorted = [...entries];
  if (sortBy === "modified") {
    sorted.sort((a, b) => (b.mtime - a.mtime) || a.path.localeCompare(b.path));
  } else if (sortBy === "refs") {
    sorted.sort((a, b) => (b.refCount - a.refCount) || a.path.localeCompare(b.path));
  } else {
    sorted.sort((a, b) => (a.title ?? a.name).localeCompare(b.title ?? b.name) || a.path.localeCompare(b.path));
  }
  return sorted;
}

export function groupFastVizAssets(
  entries: readonly FastVizAssetEntry[],
  groupBy: FastVizAssetGroupBy,
  labels: { readonly root: string; readonly invalid: string },
): FastVizAssetGroup[] {
  if (groupBy === "none") {
    return entries.length > 0 ? [{ key: "all", label: "", entries: [...entries] }] : [];
  }
  const map = new Map<string, FastVizAssetGroup>();
  for (const entry of entries) {
    let key: string;
    let label: string;
    if (groupBy === "folder") {
      key = entry.folder;
      label = entry.folder.length > 0 ? entry.folder : labels.root;
    } else {
      key = entry.type ?? "invalid";
      label = entry.type !== null ? entry.type.toUpperCase() : labels.invalid;
    }
    const bucket = map.get(key);
    if (bucket !== undefined) {
      bucket.entries.push(entry);
    } else {
      map.set(key, { key, label, entries: [entry] });
    }
  }
  return [...map.values()].sort((a, b) => a.label.localeCompare(b.label));
}

export async function openFastVizAssetManager(
  app: App,
  options?: { reveal?: boolean },
): Promise<WorkspaceLeaf | null> {
  return openOrRevealRightView(app, VIEW_TYPE_FASTVIZ_ASSETS, options);
}

class AssetRenameModal extends ResultModal<string | null> {
  constructor(app: App, private readonly initialBaseName: string) {
    super(app, null);
  }

  override onOpen(): void {
    const ui = getUiStrings().assetManager;
    const { contentEl } = this;
    contentEl.replaceChildren();
    contentEl.classList.add("fastviz-confirm-modal");
    contentEl.createEl("h3", { text: ui.renameTitle });
    const input = contentEl.createEl("input", {
      cls: "fastviz-inspector-input",
      attr: { type: "text", placeholder: ui.renamePlaceholder },
    });
    input.value = this.initialBaseName;
    const actions = contentEl.createDiv({ cls: "fastviz-confirm-modal-actions" });
    const cancelBtn = actions.createEl("button", {
      cls: "fastviz-tool-button",
      text: ui.cancelBtn,
      attr: { type: "button" },
    });
    const confirmBtn = actions.createEl("button", {
      cls: "fastviz-tool-button mod-cta",
      text: ui.renameConfirm,
      attr: { type: "button" },
    });
    cancelBtn.addEventListener("click", () => this.finish(null));
    confirmBtn.addEventListener("click", () => this.finish(input.value));
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        this.finish(input.value);
      }
    });
    input.focus();
    input.select();
  }
}

class AssetDeleteConfirmModal extends ResultModal<boolean> {
  constructor(app: App, private readonly entry: FastVizAssetEntry) {
    super(app, false);
  }

  override onOpen(): void {
    const ui = getUiStrings().assetManager;
    const { contentEl } = this;
    contentEl.replaceChildren();
    contentEl.classList.add("fastviz-confirm-modal");
    contentEl.createEl("h3", { text: ui.deleteTitle });
    contentEl.createEl("p", { text: ui.deleteBody(this.entry.path) });
    if (this.entry.refCount > 0) {
      contentEl.createDiv({
        cls: "fastviz-inspector-error-banner",
        text: ui.deleteReferencedWarning(this.entry.refCount),
      });
      const refsList = contentEl.createDiv({ cls: "fastviz-backlink-list" });
      for (const ref of this.entry.backlinks) {
        const row = refsList.createDiv({ cls: "fastviz-backlink-item" });
        row.createSpan({ cls: "fastviz-backlink-path", text: ref.sourcePath });
        row.createSpan({ cls: "fastviz-backlink-count", text: `${ref.count}×` });
      }
    }
    const actions = contentEl.createDiv({ cls: "fastviz-confirm-modal-actions" });
    const cancelBtn = actions.createEl("button", {
      cls: "fastviz-tool-button",
      text: ui.cancelBtn,
      attr: { type: "button" },
    });
    const confirmBtn = actions.createEl("button", {
      cls: "fastviz-tool-button mod-warning",
      text: ui.deleteConfirm,
      attr: { type: "button" },
    });
    cancelBtn.addEventListener("click", () => this.finish(false));
    confirmBtn.addEventListener("click", () => this.finish(true));
  }
}

class CleanOrphansModal extends ResultModal<TFile[] | null> {
  private readonly selected = new Set<TFile>();

  constructor(app: App, private readonly orphans: readonly FastVizAssetEntry[]) {
    super(app, null);
    for (const item of orphans) this.selected.add(item.file);
  }

  override onOpen(): void {
    const ui = getUiStrings().assetManager;
    const { contentEl } = this;
    contentEl.replaceChildren();
    contentEl.classList.add("fastviz-migration-modal");
    contentEl.createEl("h3", { text: ui.orphanCleanTitle });
    contentEl.createDiv({
      cls: "fastviz-migration-summary",
      text: ui.orphanCleanDesc(this.orphans.length),
    });

    const listEl = contentEl.createDiv({ cls: "fastviz-migration-list" });
    const actions = contentEl.createDiv({ cls: "fastviz-confirm-modal-actions" });
    const cancelBtn = actions.createEl("button", {
      cls: "fastviz-tool-button",
      text: ui.cancelBtn,
      attr: { type: "button" },
    });
    const confirmBtn = actions.createEl("button", {
      cls: "fastviz-tool-button mod-warning",
      attr: { type: "button" },
    });
    const syncBtn = (): void => {
      confirmBtn.textContent = ui.orphanCleanConfirm(this.selected.size);
      confirmBtn.disabled = this.selected.size === 0;
    };

    for (const entry of this.orphans) {
      const row = listEl.createDiv({ cls: "fastviz-migration-row" });
      const checkbox = row.createEl("input", {
        cls: "fastviz-migration-checkbox",
        attr: { type: "checkbox" },
      });
      checkbox.checked = this.selected.has(entry.file);
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) this.selected.add(entry.file);
        else this.selected.delete(entry.file);
        syncBtn();
      });
      const meta = row.createDiv({ cls: "fastviz-migration-meta" });
      meta.createDiv({ cls: "fastviz-migration-source", text: entry.title ?? entry.name });
      meta.createDiv({ cls: "fastviz-migration-target", text: entry.path });
    }

    cancelBtn.addEventListener("click", () => this.finish(null));
    confirmBtn.addEventListener("click", () => this.finish([...this.selected]));
    syncBtn();
  }
}

export class FastVizAssetManagerView extends ItemView {
  private readonly resources: ResourceBag;
  private readonly parseYaml: YamlParser;
  private entries: FastVizAssetEntry[] = [];
  private query = "";
  private filterType: FastVizDocumentType | "all" = "all";
  private filterStatus: FastVizAssetFilterStatus = "all";
  private groupBy: FastVizAssetGroupBy = "folder";
  private sortBy: FastVizAssetSortBy = "modified";
  private visibleLimit = ASSET_PAGE_SIZE;
  private activeNotePath: string | null = null;
  private openMenuPath: string | null = null;
  private readonly expandedPaths = new Set<string>();
  private readonly collapsedGroups = new Set<string>();
  private refreshTimer: number | null = null;
  private statsEl: HTMLDivElement | null = null;
  private listEl: HTMLDivElement | null = null;
  private cleanOrphansBtnEl: HTMLButtonElement | null = null;
  private statusSelectEl: HTMLSelectElement | null = null;
  private typeSelectEl: HTMLSelectElement | null = null;
  private groupSelectEl: HTMLSelectElement | null = null;
  private sortSelectEl: HTMLSelectElement | null = null;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly services: Services,
    private readonly options: FastVizAssetManagerOptions = {},
  ) {
    super(leaf);
    this.resources = new ResourceBag(services.diagnostics);
    this.parseYaml = options.parseYaml ?? obsidianParseYaml;
  }

  get allEntries(): readonly FastVizAssetEntry[] {
    return this.entries;
  }

  override getViewType(): string {
    return VIEW_TYPE_FASTVIZ_ASSETS;
  }

  override getDisplayText(): string {
    return getUiStrings().assetManager.viewTitle;
  }

  override getIcon(): string {
    return ICON_FASTVIZ_ASSETS;
  }

  override async onOpen(): Promise<void> {
    this.contentEl.replaceChildren();
    this.activeNotePath = this.readActiveNotePath();
    const shell = this.contentEl.createDiv({ cls: "fastviz-assets" });

    this.renderShell(shell);
    this.watchVaultAndMetadata();
    await this.refresh();
  }

  override async onClose(): Promise<void> {
    await Promise.resolve();
    this.cancelRefreshTimer();
    this.resources.dispose();
    this.expandedPaths.clear();
    this.collapsedGroups.clear();
    this.openMenuPath = null;
    this.statsEl = null;
    this.listEl = null;
    this.cleanOrphansBtnEl = null;
    this.statusSelectEl = null;
    this.typeSelectEl = null;
    this.groupSelectEl = null;
    this.sortSelectEl = null;
  }

  async refresh(): Promise<void> {
    this.entries = await scanVaultFastVizAssets(this.app, this.parseYaml);
    this.renderDynamicContent();
  }

  setFilter(patch: Partial<FastVizAssetFilter>): void {
    if (patch.query !== undefined) this.query = patch.query;
    if (patch.type !== undefined) this.filterType = patch.type;
    if (patch.status !== undefined) this.filterStatus = patch.status;
    this.visibleLimit = ASSET_PAGE_SIZE;
    this.syncFilterControls();
    this.renderDynamicContent();
  }

  setViewOptions(patch: { groupBy?: FastVizAssetGroupBy; sortBy?: FastVizAssetSortBy }): void {
    if (patch.groupBy !== undefined) this.groupBy = patch.groupBy;
    if (patch.sortBy !== undefined) this.sortBy = patch.sortBy;
    this.visibleLimit = ASSET_PAGE_SIZE;
    this.syncFilterControls();
    this.renderDynamicContent();
  }

  async cleanOrphans(): Promise<number> {
    const orphans = this.entries.filter((entry) => entry.refCount === 0);
    if (orphans.length === 0) return 0;
    const choose = this.options.confirmCleanOrphans
      ?? ((items) => new CleanOrphansModal(this.app, items).wait());
    const chosen = await choose(orphans);
    if (chosen === null || chosen.length === 0) return 0;
    const orphanSet = new Set(orphans.map((o) => o.file.path));
    let trashed = 0;
    for (const file of chosen) {
      if (!orphanSet.has(file.path)) continue;
      await this.app.fileManager.trashFile(file);
      trashed += 1;
    }
    if (trashed > 0) {
      new Notice(getUiStrings().assetManager.orphanCleanedNotice(trashed));
      await this.refresh();
    }
    return trashed;
  }

  private renderShell(shell: HTMLDivElement): void {
    const ui = getUiStrings().assetManager;
    const header = shell.createDiv({ cls: "fastviz-assets-header" });

    const topRow = header.createDiv({ cls: "fastviz-assets-top-row" });
    const titleWrap = topRow.createDiv({ cls: "fastviz-assets-title-wrap" });
    titleWrap.createSpan({ cls: "fastviz-assets-title", text: ui.viewTitle });
    const stats = titleWrap.createDiv({ cls: "fastviz-assets-stats" });
    this.statsEl = stats;

    const actionBar = topRow.createDiv({ cls: "fastviz-assets-actions" });
    if (this.options.onCreateNew !== undefined) {
      const newBtn = actionBar.createEl("button", {
        cls: "fastviz-tool-button mod-cta",
        text: `+ ${ui.newBtn}`,
        attr: { type: "button", "data-action": "new" },
      });
      newBtn.addEventListener("click", () => this.options.onCreateNew?.());
    }
    const refreshBtn = actionBar.createEl("button", {
      cls: "fastviz-inspector-icon-btn",
      text: "↻",
      attr: { type: "button", "aria-label": ui.refreshBtn, title: ui.refreshBtn, "data-action": "refresh" },
    });
    refreshBtn.addEventListener("click", () => {
      void this.refresh();
    });
    const cleanBtn = actionBar.createEl("button", {
      cls: "fastviz-tool-button",
      text: ui.cleanOrphansBtn,
      attr: { type: "button", "data-action": "clean-orphans" },
    });
    cleanBtn.addEventListener("click", () => {
      void this.cleanOrphans();
    });
    this.cleanOrphansBtnEl = cleanBtn;

    const searchInput = header.createEl("input", {
      cls: "fastviz-inspector-input fastviz-assets-search",
      attr: { type: "search", placeholder: ui.searchPlaceholder, "aria-label": ui.searchPlaceholder },
    });
    searchInput.addEventListener("input", () => {
      this.setFilter({ query: searchInput.value });
    });

    const controls = header.createDiv({ cls: "fastviz-assets-controls" });

    const statusSelect = controls.createEl("select", {
      cls: "fastviz-assets-select",
      attr: { "aria-label": ui.scopeLabel, "data-filter": "status" },
    });
    statusSelect.createEl("option", { text: ui.filterAll, attr: { value: "all" } });
    statusSelect.createEl("option", { text: ui.filterCurrentNote, attr: { value: "currentNote" } });
    statusSelect.createEl("option", { text: ui.filterOrphans, attr: { value: "orphans" } });
    statusSelect.createEl("option", { text: ui.filterInvalid, attr: { value: "invalid" } });
    statusSelect.addEventListener("change", () => {
      this.setFilter({ status: statusSelect.value as FastVizAssetFilterStatus });
    });
    this.statusSelectEl = statusSelect;

    const typeSelect = controls.createEl("select", {
      cls: "fastviz-assets-select",
      attr: { "aria-label": ui.typeLabel, "data-filter": "type" },
    });
    typeSelect.createEl("option", { text: ui.typeAll, attr: { value: "all" } });
    for (const typeId of FASTVIZ_DOCUMENT_TYPES) {
      typeSelect.createEl("option", { text: typeId.toUpperCase(), attr: { value: typeId } });
    }
    typeSelect.addEventListener("change", () => {
      this.setFilter({ type: typeSelect.value as FastVizDocumentType | "all" });
    });
    this.typeSelectEl = typeSelect;

    const groupSelect = controls.createEl("select", {
      cls: "fastviz-assets-select",
      attr: { "aria-label": ui.groupLabel, "data-filter": "group" },
    });
    groupSelect.createEl("option", { text: ui.groupFolder, attr: { value: "folder" } });
    groupSelect.createEl("option", { text: ui.groupType, attr: { value: "type" } });
    groupSelect.createEl("option", { text: ui.groupNone, attr: { value: "none" } });
    groupSelect.addEventListener("change", () => {
      this.setViewOptions({ groupBy: groupSelect.value as FastVizAssetGroupBy });
    });
    this.groupSelectEl = groupSelect;

    const sortSelect = controls.createEl("select", {
      cls: "fastviz-assets-select",
      attr: { "aria-label": ui.sortLabel, "data-filter": "sort" },
    });
    sortSelect.createEl("option", { text: ui.sortModified, attr: { value: "modified" } });
    sortSelect.createEl("option", { text: ui.sortName, attr: { value: "name" } });
    sortSelect.createEl("option", { text: ui.sortRefs, attr: { value: "refs" } });
    sortSelect.addEventListener("change", () => {
      this.setViewOptions({ sortBy: sortSelect.value as FastVizAssetSortBy });
    });
    this.sortSelectEl = sortSelect;

    const list = shell.createDiv({ cls: "fastviz-assets-list" });
    this.listEl = list;
    this.syncFilterControls();
  }

  private syncFilterControls(): void {
    if (this.statusSelectEl !== null) this.statusSelectEl.value = this.filterStatus;
    if (this.typeSelectEl !== null) this.typeSelectEl.value = this.filterType;
    if (this.groupSelectEl !== null) this.groupSelectEl.value = this.groupBy;
    if (this.sortSelectEl !== null) this.sortSelectEl.value = this.sortBy;
  }

  private renderDynamicContent(): void {
    const ui = getUiStrings().assetManager;
    const orphanCount = this.entries.filter((e) => e.refCount === 0).length;
    const invalidCount = this.entries.filter((e) => !e.valid).length;

    if (this.statsEl !== null) {
      this.statsEl.replaceChildren();
      this.statsEl.createSpan({ cls: "fastviz-assets-stat-pill", text: ui.statTotal(this.entries.length) });
      if (orphanCount > 0) {
        this.statsEl.createSpan({
          cls: "fastviz-assets-stat-pill is-warn",
          text: ui.statOrphans(orphanCount),
        });
      }
      if (invalidCount > 0) {
        this.statsEl.createSpan({
          cls: "fastviz-assets-stat-pill is-error",
          text: ui.statInvalid(invalidCount),
        });
      }
    }
    if (this.cleanOrphansBtnEl !== null) {
      this.cleanOrphansBtnEl.disabled = orphanCount === 0;
      this.cleanOrphansBtnEl.hidden = orphanCount === 0;
    }

    const listEl = this.listEl;
    if (listEl === null) return;
    listEl.replaceChildren();

    const filtered = sortFastVizAssets(
      filterFastVizAssets(this.entries, {
        query: this.query,
        type: this.filterType,
        status: this.filterStatus,
        activeNotePath: this.activeNotePath,
      }),
      this.sortBy,
    );

    if (filtered.length === 0) {
      const emptyText = this.entries.length === 0
        ? ui.emptyVault
        : (this.filterStatus === "currentNote" ? ui.emptyCurrentNote : ui.emptyFiltered);
      listEl.createDiv({ cls: "fastviz-assets-empty", text: emptyText });
      return;
    }

    const sliced = filtered.slice(0, this.visibleLimit);
    const groups = groupFastVizAssets(sliced, this.groupBy, {
      root: ui.groupRoot,
      invalid: ui.invalidBadge,
    });

    for (const group of groups) {
      if (this.groupBy !== "none") {
        const collapsed = this.collapsedGroups.has(group.key);
        const groupWrap = listEl.createDiv({ cls: "fastviz-asset-group", attr: { "data-group": group.key } });
        const headerBtn = groupWrap.createEl("button", {
          cls: "fastviz-asset-group-header",
          attr: {
            type: "button",
            "aria-expanded": collapsed ? "false" : "true",
            "data-group-toggle": group.key,
          },
        });
        headerBtn.createSpan({ cls: "fastviz-asset-group-chevron", text: collapsed ? "▸" : "▾" });
        headerBtn.createSpan({ cls: "fastviz-asset-group-label", text: group.label });
        headerBtn.createSpan({ cls: "fastviz-asset-group-count", text: String(group.entries.length) });
        headerBtn.addEventListener("click", () => {
          if (this.collapsedGroups.has(group.key)) this.collapsedGroups.delete(group.key);
          else this.collapsedGroups.add(group.key);
          this.renderDynamicContent();
        });

        if (!collapsed) {
          const itemsWrap = groupWrap.createDiv({ cls: "fastviz-asset-group-items" });
          for (const entry of group.entries) {
            this.renderAssetRow(itemsWrap, entry);
          }
        }
      } else {
        for (const entry of group.entries) {
          this.renderAssetRow(listEl, entry);
        }
      }
    }

    const remaining = filtered.length - sliced.length;
    if (remaining > 0) {
      const moreBtn = listEl.createEl("button", {
        cls: "fastviz-tool-button fastviz-assets-load-more",
        text: ui.loadMore(remaining),
        attr: { type: "button", "data-action": "load-more" },
      });
      moreBtn.addEventListener("click", () => {
        this.visibleLimit += ASSET_PAGE_SIZE;
        this.renderDynamicContent();
      });
    }
  }

  private renderAssetRow(parent: HTMLDivElement, entry: FastVizAssetEntry): void {
    const ui = getUiStrings().assetManager;
    const row = parent.createDiv({
      cls: `fastviz-asset-row${!entry.valid ? " is-invalid" : ""}`,
      attr: { "data-path": entry.path },
    });

    const topLine = row.createDiv({ cls: "fastviz-asset-row-top" });
    const mainBtn = topLine.createEl("button", {
      cls: "fastviz-asset-row-main",
      attr: { type: "button", "data-action": "edit", title: entry.path },
    });
    const typeLabel = entry.type ?? "yaml";
    mainBtn.createSpan({
      cls: "fastviz-inspector-type-pill",
      text: typeLabel.toUpperCase(),
      attr: { "data-fv-type": typeLabel },
    });
    mainBtn.createSpan({
      cls: "fastviz-asset-row-title",
      text: entry.title ?? entry.name,
    });
    mainBtn.addEventListener("click", () => {
      if (this.options.onOpenInspector !== undefined) this.options.onOpenInspector(entry.file);
      else void openFastVizInspector(this.app, entry.file);
    });

    const rightActions = topLine.createDiv({ cls: "fastviz-asset-row-actions" });

    const refsLabel = !entry.valid
      ? ui.invalidBadge
      : (entry.refCount === 0 ? ui.orphanBadge : `${entry.refCount}×`);
    const refsCls = !entry.valid
      ? "fastviz-asset-badge is-error"
      : (entry.refCount === 0 ? "fastviz-asset-badge is-warn" : "fastviz-asset-badge");
    const refsBtn = rightActions.createEl("button", {
      cls: `${refsCls} fastviz-asset-badge-btn`,
      text: refsLabel,
      attr: { type: "button", "data-action": "refs", title: ui.btnRefs },
    });
    refsBtn.addEventListener("click", () => {
      if (this.expandedPaths.has(entry.path)) this.expandedPaths.delete(entry.path);
      else this.expandedPaths.add(entry.path);
      this.renderDynamicContent();
    });

    const copyBtn = rightActions.createEl("button", {
      cls: "fastviz-asset-icon-btn",
      text: "⎘",
      attr: { type: "button", "data-action": "copy", "aria-label": ui.btnCopy, title: ui.btnCopy },
    });
    copyBtn.addEventListener("click", () => {
      void this.copyEmbed(entry.path);
    });

    const menuOpen = this.openMenuPath === entry.path;
    const moreBtn = rightActions.createEl("button", {
      cls: `fastviz-asset-icon-btn${menuOpen ? " is-active" : ""}`,
      text: ui.btnMore,
      attr: {
        type: "button",
        "data-action": "more",
        "aria-label": ui.btnMoreAria,
        "aria-expanded": menuOpen ? "true" : "false",
        title: ui.btnMoreAria,
      },
    });
    moreBtn.addEventListener("click", () => {
      this.openMenuPath = this.openMenuPath === entry.path ? null : entry.path;
      this.renderDynamicContent();
    });

    const metaLine = row.createDiv({ cls: "fastviz-asset-row-meta" });
    const displaySubpath = this.groupBy === "folder" ? entry.name : entry.path;
    metaLine.createSpan({
      cls: "fastviz-asset-row-path",
      text: displaySubpath,
      attr: { title: entry.path },
    });
    if (entry.tags.length > 0) {
      const shownTags = entry.tags.slice(0, 2);
      const tagWrap = metaLine.createDiv({ cls: "fastviz-asset-row-tags" });
      for (const tag of shownTags) {
        tagWrap.createSpan({ cls: "fastviz-tag-chip", text: tag });
      }
      if (entry.tags.length > shownTags.length) {
        tagWrap.createSpan({ cls: "fastviz-tag-chip", text: `+${entry.tags.length - shownTags.length}` });
      }
    }

    if (menuOpen) {
      const menu = row.createDiv({ cls: "fastviz-asset-more-menu" });
      const canvasBtn = menu.createEl("button", {
        cls: "fastviz-tool-button",
        text: ui.btnCanvas,
        attr: { type: "button", "data-action": "canvas" },
      });
      canvasBtn.addEventListener("click", () => {
        this.openMenuPath = null;
        if (this.options.onOpenCanvas !== undefined) this.options.onOpenCanvas(entry.file);
        else void openFastVizFile(this.app, entry.file);
      });

      const renameBtn = menu.createEl("button", {
        cls: "fastviz-tool-button",
        text: ui.btnRename,
        attr: { type: "button", "data-action": "rename" },
      });
      renameBtn.addEventListener("click", () => {
        this.openMenuPath = null;
        void this.renameAsset(entry);
      });

      const deleteBtn = menu.createEl("button", {
        cls: "fastviz-tool-button mod-warning",
        text: ui.btnDelete,
        attr: { type: "button", "data-action": "delete" },
      });
      deleteBtn.addEventListener("click", () => {
        this.openMenuPath = null;
        void this.deleteAsset(entry);
      });
    }

    if (!entry.valid && entry.error !== null) {
      row.createDiv({ cls: "fastviz-inspector-error-banner", text: entry.error });
    }

    if (this.expandedPaths.has(entry.path)) {
      const refsWrap = row.createDiv({ cls: "fastviz-asset-refs" });
      if (entry.backlinks.length === 0) {
        refsWrap.createDiv({ cls: "fastviz-inspector-hint", text: ui.noRefs });
      } else {
        const list = refsWrap.createDiv({ cls: "fastviz-backlink-list" });
        for (const ref of entry.backlinks) {
          const item = list.createEl("button", {
            cls: "fastviz-backlink-item",
            attr: { type: "button", title: ref.sourcePath },
          });
          item.createSpan({ cls: "fastviz-backlink-path", text: ref.sourcePath });
          item.createSpan({ cls: "fastviz-backlink-count", text: `${ref.count}×` });
          item.addEventListener("click", () => {
            if (this.options.onOpenNote !== undefined) this.options.onOpenNote(ref.sourcePath);
            else void this.app.workspace.openLinkText(ref.sourcePath, "", false);
          });
        }
      }
    }
  }

  private readActiveNotePath(): string | null {
    const file = typeof this.app.workspace?.getActiveFile === "function"
      ? this.app.workspace.getActiveFile()
      : null;
    if (file === null || file === undefined) return null;
    return /\.md$/i.test(file.path) ? file.path : this.activeNotePath;
  }

  private async copyEmbed(filePath: string): Promise<void> {
    const ui = getUiStrings().assetManager;
    await copyTextWithNotice(`![[${filePath}]]`, ui.copiedEmbed, ui.copyFailed);
  }

  private async renameAsset(entry: FastVizAssetEntry): Promise<void> {
    const ui = getUiStrings().assetManager;
    const prompt = this.options.promptRename ?? ((item) => new AssetRenameModal(this.app, item.name.replace(/\.fastviz$/i, "")).wait());
    const raw = await prompt(entry);
    if (raw === null) return;
    const nextPath = buildRenamedFastVizPath(entry.path, raw);
    if (nextPath === entry.path) return;
    try {
      await this.app.fileManager.renameFile(entry.file, nextPath);
      new Notice(ui.renamedNotice(entry.file.path));
      await this.refresh();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      new Notice(ui.renameFailed(message));
    }
  }

  private async deleteAsset(entry: FastVizAssetEntry): Promise<void> {
    const ui = getUiStrings().assetManager;
    const confirm = this.options.confirmDelete ?? ((item) => new AssetDeleteConfirmModal(this.app, item).wait());
    const ok = await confirm(entry);
    if (!ok) return;
    await this.app.fileManager.trashFile(entry.file);
    new Notice(ui.deletedNotice(entry.path));
    await this.refresh();
  }

  private scheduleRefresh(): void {
    this.cancelRefreshTimer();
    this.refreshTimer = this.resources.timeout(() => {
      this.refreshTimer = null;
      void this.refresh();
    }, REFRESH_DEBOUNCE_MS);
  }

  private cancelRefreshTimer(): void {
    if (this.refreshTimer !== null) {
      this.resources.clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }
  }

  private watchVaultAndMetadata(): void {
    const isFastViz = (file: TAbstractFile | null | undefined): boolean => (
      file !== null && file !== undefined && /\.fastviz$/i.test(file.path)
    );

    const onCreate = (file: TAbstractFile): void => {
      if (isFastViz(file)) this.scheduleRefresh();
    };
    const onDelete = (file: TAbstractFile): void => {
      if (isFastViz(file)) this.scheduleRefresh();
    };
    const onRename = (file: TAbstractFile, oldPath: string): void => {
      if (isFastViz(file) || /\.fastviz$/i.test(oldPath)) this.scheduleRefresh();
    };
    const onModify = (file: TAbstractFile): void => {
      if (isFastViz(file)) this.scheduleRefresh();
    };

    const refs = [
      this.app.vault.on("create", onCreate),
      this.app.vault.on("delete", onDelete),
      this.app.vault.on("rename", onRename),
      this.app.vault.on("modify", onModify),
    ];
    for (const ref of refs) {
      this.services.diagnostics.inc("listeners");
      this.resources.add(() => {
        try {
          this.app.vault.offref(ref);
        } finally {
          this.services.diagnostics.dec("listeners");
        }
      });
    }

    if (typeof this.app.metadataCache?.on === "function") {
      const metaRef = this.app.metadataCache.on("resolved", () => {
        this.scheduleRefresh();
      });
      this.services.diagnostics.inc("listeners");
      this.resources.add(() => {
        try {
          this.app.metadataCache.offref(metaRef);
        } finally {
          this.services.diagnostics.dec("listeners");
        }
      });
    }

    if (typeof this.app.workspace?.on === "function") {
      const leafRef = this.app.workspace.on("active-leaf-change", () => {
        const nextNote = this.readActiveNotePath();
        if (nextNote !== this.activeNotePath) {
          this.activeNotePath = nextNote;
          if (this.filterStatus === "currentNote") {
            this.visibleLimit = ASSET_PAGE_SIZE;
            this.renderDynamicContent();
          }
        }
      });
      this.services.diagnostics.inc("listeners");
      this.resources.add(() => {
        try {
          this.app.workspace.offref(leafRef);
        } finally {
          this.services.diagnostics.dec("listeners");
        }
      });
    }
  }
}
