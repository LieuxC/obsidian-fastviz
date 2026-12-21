import { getActiveLocale } from "../../core/i18n";
import { ResourceBag } from "../../core/runtime/resourceBag";
import type { PlotStyle } from "../../core/types";
import type { TemplateInstance, TemplateIO } from "../index";
import { createTemplateFrame, type TemplateFrameElements } from "../shared/templateFrame";
import {
  decodeIeee754,
  encodeIeee754,
  formatHex,
  IEEE754_QUICK_PRESETS,
  maskForBits,
  parseBigIntValue,
  toggleBit,
} from "./bitfield";
import { BitfieldSubView } from "./bitfieldView";
import { RegionsSubView } from "./regionsView";
import type { MemoryArch, MemSpec, StructPack } from "./schema";
import { StructSubView } from "./structView";

let nextMemSvgUid = 1;

interface MemSnapshot {
  style: PlotStyle;
  bitValueHex?: string;
  compareOptimal?: boolean;
  arch?: MemoryArch;
  pack?: StructPack;
}

function isZh(): boolean {
  return getActiveLocale() !== "en";
}

function ownerResizeObserver(win: Window | null): typeof ResizeObserver | null {
  if (win === null) return null;
  return (win as Window & { ResizeObserver?: typeof ResizeObserver }).ResizeObserver ?? null;
}

export class MemTemplateInstance implements TemplateInstance {
  private readonly uid = `fv-mem-${nextMemSvgUid++}`;
  private readonly spec: MemSpec;
  private readonly io: TemplateIO;
  private frame: TemplateFrameElements | null = null;
  private resources: ResourceBag | null = null;
  private controlsResources: ResourceBag | null = null;
  private style: PlotStyle;
  private lastStageWidth = 0;

  private readonly bitfieldView: BitfieldSubView | null;
  private readonly structView: StructSubView | null;
  private readonly regionsView: RegionsSubView | null;

  // Interactive state for bitfield mode
  private currentBits: bigint;
  private activeFieldIndex: number | null = null;
  private bitInputEl: HTMLInputElement | null = null;

  // Interactive state for struct mode
  private compareOptimal: boolean;
  private currentArch: MemoryArch;
  private currentPack: StructPack;

  constructor(spec: MemSpec, io: TemplateIO) {
    this.spec = spec;
    this.io = io;
    this.style = spec.style ?? io.services.settings().defaultPlotStyle;
    this.currentBits = spec.mode === "bitfield" ? spec.initialValue : 0n;
    this.compareOptimal = spec.mode === "memory" && spec.submode === "struct" ? spec.compareOptimal : false;
    this.currentArch = spec.mode === "memory" && spec.submode === "struct" ? spec.arch : "x64";
    this.currentPack = spec.mode === "memory" && spec.submode === "struct" ? spec.pack : "auto";

    this.bitfieldView = spec.mode === "bitfield"
      ? new BitfieldSubView(spec, io.services.diagnostics)
      : null;
    this.structView = spec.mode === "memory" && spec.submode === "struct"
      ? new StructSubView(this.uid, spec, io.services.diagnostics)
      : null;
    this.regionsView = spec.mode === "memory" && spec.submode === "regions"
      ? new RegionsSubView(this.uid, spec, io.services.diagnostics)
      : null;
  }

  mount(host: HTMLElement): void {
    this.dispose();
    const resources = new ResourceBag(this.io.services.diagnostics);
    this.resources = resources;

    const frame = createTemplateFrame(host, {
      kind: "mem",
      title: this.spec.title,
      subtitle: this.spec.subtitle,
      ariaLabel: this.spec.title ?? (this.spec.mode === "bitfield" ? "Bitfield diagram" : "Memory layout diagram"),
      height: this.spec.height,
      minHeight: 140,
      style: this.style,
      diagnostics: this.io.services.diagnostics,
      scheduler: this.io.services.scheduler,
      visibility: this.io.services.visibility,
      isMobile: Boolean(this.io.services.isMobile),
      onStyleChange: (nextStyle) => {
        this.style = nextStyle;
        this.render(true);
      },
      onReset: () => {
        this.resetState();
      },
      onCopyPng: this.io.onCopyPng !== undefined
        ? () => {
          void this.io.onCopyPng?.(frame.staticLayer);
        }
        : undefined,
      onExportPng: this.io.onExportPng !== undefined
        ? (opts) => {
          void this.io.onExportPng?.(frame.staticLayer, this.spec.mode, opts);
        }
        : undefined,
    });
    this.frame = frame;

    resources.add(
      this.io.services.theme.subscribe(() => {
        this.render(true);
      }),
    );

    const Observer = ownerResizeObserver(frame.stage.ownerDocument?.defaultView ?? null);
    if (Observer !== null) {
      const observer = new Observer((entries) => {
        const w = Math.round(entries[0]?.contentRect.width ?? frame.stage.clientWidth ?? 0);
        if (w > 0 && Math.abs(w - this.lastStageWidth) >= 24) {
          this.lastStageWidth = w;
          this.render(false);
        }
      });
      observer.observe(frame.stage);
      resources.observe(observer);
    }

    this.lastStageWidth = Math.round(frame.stage.clientWidth || frame.root.clientWidth || 0);
    this.buildControls();
    this.render(false);
  }

  dispose(): void {
    this.bitfieldView?.dispose();
    this.structView?.dispose();
    this.regionsView?.dispose();
    this.controlsResources?.dispose();
    this.controlsResources = null;
    this.resources?.dispose();
    this.resources = null;
    this.frame?.dispose();
    this.frame = null;
    this.bitInputEl = null;
  }

  snapshot(): MemSnapshot {
    const snap: MemSnapshot = { style: this.style };
    if (this.spec.mode === "bitfield") {
      snap.bitValueHex = this.currentBits.toString(16);
    } else if (this.spec.submode === "struct") {
      snap.compareOptimal = this.compareOptimal;
      snap.arch = this.currentArch;
      snap.pack = this.currentPack;
    }
    return snap;
  }

  restore(snapshot: unknown): void {
    if (typeof snapshot !== "object" || snapshot === null) return;
    const snap = snapshot as Partial<MemSnapshot>;
    let styleChanged = false;
    if (typeof snap.style === "string" && snap.style !== this.style) {
      this.style = snap.style;
      this.frame?.setStyle(this.style);
      styleChanged = true;
    }
    if (this.spec.mode === "bitfield" && typeof snap.bitValueHex === "string") {
      try {
        this.currentBits = BigInt(`0x${snap.bitValueHex}`) & maskForBits(this.spec.bits);
      } catch {
        // Ignore invalid snapshot
      }
    } else if (this.spec.mode === "memory" && this.spec.submode === "struct") {
      if (typeof snap.compareOptimal === "boolean") this.compareOptimal = snap.compareOptimal;
      if (snap.arch === "x64" || snap.arch === "x86") this.currentArch = snap.arch;
      if (snap.pack === "auto" || snap.pack === 1 || snap.pack === 2 || snap.pack === 4 || snap.pack === 8) {
        this.currentPack = snap.pack;
      }
    }
    if (this.frame !== null) {
      if (this.spec.mode === "bitfield" && !styleChanged && this.bitfieldView?.hasSvg()) {
        this.syncBitInput();
        this.bitfieldView.updateInPlace(this.frame, this.currentBits, this.activeFieldIndex);
      } else {
        this.buildControls();
        this.render(true);
      }
    }
  }

  private resetState(): void {
    const frame = this.frame;
    if (frame === null) return;

    if (this.spec.mode === "bitfield") {
      this.currentBits = this.spec.initialValue;
      this.activeFieldIndex = null;
      this.syncBitInput();
      if (this.bitfieldView !== null && this.bitfieldView.updateInPlace(frame, this.currentBits, null)) {
        return;
      }
      this.render(false);
      return;
    }

    if (this.spec.submode === "struct") {
      const layoutChanged =
        this.compareOptimal !== this.spec.compareOptimal
        || this.currentArch !== this.spec.arch
        || this.currentPack !== this.spec.pack;
      this.compareOptimal = this.spec.compareOptimal;
      this.currentArch = this.spec.arch;
      this.currentPack = this.spec.pack;
      if (layoutChanged) {
        this.buildControls();
        this.render(false);
      } else {
        this.structView?.clearSelection(frame);
      }
      return;
    }

    this.regionsView?.clearSelection(frame);
  }

  private updateBitfieldInPlace(): void {
    const frame = this.frame;
    if (frame === null || this.bitfieldView === null) return;
    this.syncBitInput();
    if (!this.bitfieldView.updateInPlace(frame, this.currentBits, this.activeFieldIndex)) {
      this.render(true);
    }
  }

  private buildControls(): void {
    const frame = this.frame;
    if (frame === null) return;

    this.controlsResources?.dispose();
    const ctrlRes = new ResourceBag(this.io.services.diagnostics);
    this.controlsResources = ctrlRes;

    frame.controls.replaceChildren();
    this.bitInputEl = null;

    if (this.spec.mode === "bitfield") {
      if (!this.spec.interactive) return;
      const spec = this.spec;
      const row = frame.controls.createDiv({ cls: "fastviz-param-presets" });

      if (spec.ieee754 !== null) {
        const format = spec.ieee754;
        for (const preset of IEEE754_QUICK_PRESETS) {
          const btn = row.createEl("button", {
            cls: "fastviz-param-preset-btn",
            text: preset.label,
            attr: { type: "button", "data-mem-preset": preset.label },
          });
          ctrlRes.listen(btn, "click", () => {
            this.currentBits = encodeIeee754(format, preset.input);
            this.updateBitfieldInPlace();
          });
        }

        const input = row.createEl("input", {
          cls: "fastviz-param-number fv-control-input-sm",
          type: "text",
          value: decodeIeee754(format, this.currentBits).formattedValue,
          attr: {
            "aria-label": isZh() ? "输入浮点数或十六进制值" : "Float or hex value",
            placeholder: isZh() ? "如 3.14 / 0x..." : "e.g. 3.14 / 0x...",
          },
        });
        this.bitInputEl = input;

        const commitFloat = (): void => {
          const raw = input.value.trim();
          if (raw.length === 0) return;
          if (/^0x[0-9a-f_]+$/i.test(raw) || /^0b[01_]+$/i.test(raw)) {
            const parsed = parseBigIntValue(raw, spec.bits);
            if (parsed !== null) {
              this.currentBits = parsed;
              this.updateBitfieldInPlace();
            }
            return;
          }
          this.currentBits = encodeIeee754(format, raw);
          this.updateBitfieldInPlace();
        };

        ctrlRes.listen(input, "change", commitFloat);
        ctrlRes.listen(input, "keydown", ((ev: KeyboardEvent) => {
          if (ev.key === "Enter") {
            ev.preventDefault();
            commitFloat();
          }
        }) as EventListener);
      } else {
        const quickChips: ReadonlyArray<{ label: string; value: bigint }> = [
          { label: isZh() ? "清零 (0)" : "Zero (0)", value: 0n },
          { label: isZh() ? "全 1" : "All 1s", value: maskForBits(spec.bits) },
          { label: isZh() ? "初始值" : "Initial", value: spec.initialValue },
        ];
        for (const chip of quickChips) {
          const btn = row.createEl("button", {
            cls: "fastviz-param-preset-btn",
            text: chip.label,
            attr: { type: "button" },
          });
          ctrlRes.listen(btn, "click", () => {
            this.currentBits = chip.value;
            this.updateBitfieldInPlace();
          });
        }

        const input = row.createEl("input", {
          cls: "fastviz-param-number fv-control-input-md",
          type: "text",
          value: formatHex(this.currentBits, spec.bits),
          attr: {
            "aria-label": isZh() ? "输入十六进制或整数" : "Hex or integer value",
          },
        });
        this.bitInputEl = input;

        const commitValue = (): void => {
          const parsed = parseBigIntValue(input.value, spec.bits);
          if (parsed !== null) {
            this.currentBits = parsed;
            this.updateBitfieldInPlace();
          } else {
            this.syncBitInput();
          }
        };

        ctrlRes.listen(input, "change", commitValue);
        ctrlRes.listen(input, "keydown", ((ev: KeyboardEvent) => {
          if (ev.key === "Enter") {
            ev.preventDefault();
            commitValue();
          }
        }) as EventListener);
      }
      return;
    }

    if (this.spec.submode === "struct") {
      const row = frame.controls.createDiv({ cls: "fastviz-param-presets" });

      const compareBtn = row.createEl("button", {
        cls: "fastviz-param-preset-btn",
        text: isZh() ? "对比最优重排" : "Compare Optimal Reorder",
        attr: {
          type: "button",
          "aria-pressed": String(this.compareOptimal),
          "data-mem-action": "compare-optimal",
        },
      });
      if (this.compareOptimal) compareBtn.classList.add("is-active");

      ctrlRes.listen(compareBtn, "click", () => {
        this.compareOptimal = !this.compareOptimal;
        compareBtn.setAttribute("aria-pressed", String(this.compareOptimal));
        compareBtn.classList.toggle("is-active", this.compareOptimal);
        this.render(false);
      });

      const archValues: readonly MemoryArch[] = ["x64", "x86"];
      for (const archVal of archValues) {
        const archBtn = row.createEl("button", {
          cls: "fastviz-param-preset-btn",
          text: archVal,
          attr: {
            type: "button",
            "aria-pressed": String(this.currentArch === archVal),
            "data-mem-arch": archVal,
          },
        });
        if (this.currentArch === archVal) archBtn.classList.add("is-active");
        ctrlRes.listen(archBtn, "click", () => {
          if (this.currentArch === archVal) return;
          this.currentArch = archVal;
          this.buildControls();
          this.render(false);
        });
      }

      const packValues: readonly StructPack[] = ["auto", 1, 4, 8];
      for (const packVal of packValues) {
        const packLabel = packVal === "auto" ? "pack: auto" : `pack(${packVal})`;
        const packBtn = row.createEl("button", {
          cls: "fastviz-param-preset-btn",
          text: packLabel,
          attr: {
            type: "button",
            "aria-pressed": String(this.currentPack === packVal),
            "data-mem-pack": String(packVal),
          },
        });
        if (this.currentPack === packVal) packBtn.classList.add("is-active");
        ctrlRes.listen(packBtn, "click", () => {
          if (this.currentPack === packVal) return;
          this.currentPack = packVal;
          this.buildControls();
          this.render(false);
        });
      }
    }
  }

  private syncBitInput(): void {
    if (this.bitInputEl === null || this.spec.mode !== "bitfield") return;
    if (this.spec.ieee754 !== null) {
      this.bitInputEl.value = decodeIeee754(this.spec.ieee754, this.currentBits).formattedValue;
    } else {
      this.bitInputEl.value = formatHex(this.currentBits, this.spec.bits);
    }
  }

  private render(preserveCamera: boolean): void {
    const frame = this.frame;
    if (frame === null) return;
    const theme = this.io.services.theme.current;

    if (this.spec.mode === "bitfield" && this.bitfieldView !== null) {
      const bitSpec = this.spec;
      this.bitfieldView.render(
        frame,
        this.style,
        theme,
        this.currentBits,
        this.activeFieldIndex,
        {
          onBitToggle: (bitIndex, fieldIndex) => {
            this.currentBits = toggleBit(this.currentBits, bitIndex, bitSpec.bits);
            this.activeFieldIndex = fieldIndex;
            this.updateBitfieldInPlace();
          },
          onFieldInspect: (fieldIndex) => {
            if (this.activeFieldIndex === fieldIndex) return;
            this.activeFieldIndex = fieldIndex;
            if (this.frame !== null && this.bitfieldView !== null) {
              this.bitfieldView.updateInPlace(this.frame, this.currentBits, this.activeFieldIndex);
            }
          },
        },
        preserveCamera,
      );
      this.syncBitInput();
      return;
    }

    if (this.structView !== null) {
      this.structView.render(
        frame,
        this.style,
        theme,
        {
          arch: this.currentArch,
          pack: this.currentPack,
          compareOptimal: this.compareOptimal,
        },
        preserveCamera,
      );
      return;
    }

    if (this.regionsView !== null) {
      this.regionsView.render(frame, this.style, theme, preserveCamera);
    }
  }
}
