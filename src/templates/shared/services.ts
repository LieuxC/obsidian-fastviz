import type { YamlParser } from "../../core/config/plot3dConfig";
import type { CandidateValidationResult } from "../../core/config/validateCandidate";
import type { Diagnostics } from "../../core/runtime/diagnostics";
import type { FrameScheduler } from "../../core/runtime/frameScheduler";
import type { VisibilityManager } from "../../core/runtime/visibility";
import type { PlotStyle, ThemeInfo, ThemeSource } from "../../core/types";

export type TemplateThemeSource = ThemeSource;

export interface TemplateSettingsSource {
  readonly defaultPlotStyle: PlotStyle;
}

export interface TemplateScheduler {
  request: FrameScheduler["request"];
  cancel: FrameScheduler["cancel"];
}

export interface TemplateVisibility {
  observe: VisibilityManager["observe"];
}

/**
 * Minimal service surface exposed to built-in templates.
 * Deliberately excludes host-only caches, WebGL/sandbox pools, and plugin internals.
 */
export interface TemplateServices {
  readonly isMobile?: boolean;
  settings(): TemplateSettingsSource;
  onSettingsChange?: (listener: (settings: TemplateSettingsSource) => void) => () => void;
  readonly scheduler: FrameScheduler;
  readonly visibility: VisibilityManager;
  readonly diagnostics: Diagnostics;
  readonly theme: TemplateThemeSource;
}

/** Ultra-narrow service contract for pure theme-dependent templates and tests. */
export interface TemplateThemeOnlyServices {
  readonly theme: TemplateThemeSource;
}

export interface ParsedTemplateSource {
  templateId: string;
  directive: string | null;
  rawSource: string;
  bodySource: string;
  parsedYaml: Record<string, unknown> | null;
}

export interface TemplateSaveOptions {
  mode?: "in-place" | "needs-manual";
  reason?: string;
  validateCandidate?: (
    candidateBody: string,
    parseYaml: YamlParser,
    parseTemplate?: (rawSource: string, parseYaml: YamlParser, defaultTemplateId?: string) => ParsedTemplateSource,
  ) => CandidateValidationResult;
}

export interface TemplateExportActions {
  onCopyPng?: (layer: HTMLDivElement) => Promise<void>;
  onExportPng?: (layer: HTMLDivElement, suffix?: string, options?: { annotated?: boolean }) => Promise<void>;
  onSaveSource?: (newBody: string, options?: TemplateSaveOptions) => Promise<boolean>;
}

export interface TemplateIO extends TemplateExportActions {
  readText(path: string, maxBytes: number): Promise<string>;
  readonly services: TemplateServices;
}

export interface TemplateLoadContext {
  rawSource: string;
  bodySource: string;
  directive: string | null;
  parsedYaml: Record<string, unknown> | null;
  defaultTemplateId?: string;
  io: TemplateIO;
}

export interface TemplateInstance {
  mount(host: HTMLElement): void;
  dispose(): void;
  snapshot?(): unknown;
  restore?(snapshot: unknown): void;
}

export interface TemplateFactory {
  id: string;
  /** Legacy YAML-object loader (e.g. pipeline-schedule). */
  load?(params: Record<string, unknown>, io: TemplateIO): Promise<TemplateInstance>;
  /** Unified loader supporting L1 text, @directives, and L2 inline YAML. */
  loadContext?(ctx: TemplateLoadContext): Promise<TemplateInstance>;
  dataPath?(params: Record<string, unknown>): string | null;
}

/**
 * Helper to create a minimal theme-only template instance without constructing
 * a plugin, Vault, scheduler, or full Services bundle.
 */
export function createThemeOnlyTemplateInstance(
  services: TemplateThemeOnlyServices,
  render: (host: HTMLElement, theme: ThemeInfo) => void,
): TemplateInstance {
  let hostEl: HTMLElement | null = null;
  let unsubscribe: (() => void) | null = null;
  let disposed = false;

  return {
    mount(host: HTMLElement): void {
      if (disposed) return;
      hostEl = host;
      render(host, services.theme.current);
      unsubscribe = services.theme.subscribe((theme) => {
        if (!disposed && hostEl !== null) {
          render(hostEl, theme);
        }
      });
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      unsubscribe?.();
      unsubscribe = null;
      hostEl?.replaceChildren();
      hostEl = null;
    },
  };
}
