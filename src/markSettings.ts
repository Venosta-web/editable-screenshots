// One searchable row per tool. Render the sample with the same geometry and font as a saved mark.
import { ColorComponent, ExtraButtonComponent, type SettingDefinition } from 'obsidian';
import type { Strings } from './i18n';
import type { LineTool } from './lineStyle';
import { drawLineMark, drawStep, themeFont } from './render';
import type { Settings, SettingsHost } from './settings';
import { isStepSize, lowStepContrast, stepRadii } from './stepStyle';

type Tool = 'step' | LineTool;
type ColourKey = 'stepInkColour' | `${Tool}Colour`;

function drawSample(canvas: HTMLCanvasElement, tool: Tool, settings: Settings): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const unit = 2;
  if (tool === 'step') {
    drawStep(ctx, 56, 48, stepRadii[settings.stepSize] * unit, unit, '1',
      { fill: settings.stepColour, ink: settings.stepInkColour }, themeFont(canvas.doc));
  } else if (tool === 'highlight') {
    drawLineMark(ctx, { type: 'highlight', x: 16, y: 22, w: 80, h: 52,
      size: settings.highlightSize, colour: settings.highlightColour }, unit);
  } else {
    drawLineMark(ctx, { type: 'arrow', x1: 16, y1: 76, x2: 96, y2: 20,
      size: settings.arrowSize, colour: settings.arrowColour }, unit);
  }
}

export function markSetting(plugin: SettingsHost, defaults: Settings, t: Strings, tool: Tool): SettingDefinition {
  const name = tool === 'step' ? t.settingsSteps : t.settingsLine[tool];
  const sizeKey = `${tool}Size` as const;
  return {
    name,
    aliases: [t.menuSize, t.menuColour, ...(tool === 'step' ? [t.customFill, t.customInk] : [])],
    render: (setting) => {
      const { settings } = plugin;
      setting.setName(name).setClass('editable-screenshots-mark-default');
      const sample = setting.nameEl.createEl('canvas', { attr: { width: '112', height: '96', 'aria-hidden': 'true' } });
      setting.nameEl.prepend(sample);
      const paint = () => {
        drawSample(sample, tool, settings);
        if (tool === 'step') {
          setting.descEl.setAttr('role', 'status');
          setting.setDesc(lowStepContrast(settings.stepColour, settings.stepInkColour) ? t.stepLowContrast : '');
        }
      };
      setting.addDropdown((dropdown) => {
        dropdown.selectEl.setAttr('aria-label', `${name} – ${t.menuSize}`);
        dropdown.addOptions(t.stepSizeName).setValue(settings[sizeKey]).onChange(async (size) => {
          if (!isStepSize(size)) return;
          settings[sizeKey] = size;
          paint();
          await plugin.saveSettings();
        });
      });
      const colour = (key: ColourKey, label: string) => {
        const pair = setting.controlEl.createDiv({ cls: 'editable-screenshots-colour' });
        const field = pair.createEl('label', { text: label });
        const change = async (value: string) => {
          settings[key] = value;
          paint();
          await plugin.saveSettings();
        };
        const picker = new ColorComponent(field).setValue(settings[key]).onChange(change);
        field.querySelector('input')?.setAttr('aria-label', `${name} – ${label}`);
        new ExtraButtonComponent(pair).setIcon('rotate-ccw').setTooltip(`${t.reset} – ${name}, ${label}`).onClick(() => {
          picker.setValue(defaults[key]);
          void change(defaults[key]);
        });
      };
      colour(`${tool}Colour`, tool === 'step' ? t.customFill : t.menuColour);
      if (tool === 'step') colour('stepInkColour', t.customInk);
      paint();
    },
  };
}
