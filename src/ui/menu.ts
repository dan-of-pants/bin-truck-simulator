import type { GraphicsQuality, NeighborhoodId, SaveProgressData } from '../types';
import {
  APP_VERSION,
  NEIGHBORHOOD_CATALOG,
  exportSaveCode,
  importSaveCode,
  unlockAllNeighborhoods,
} from '../game/progression';

export interface TitleMenuCallbacks {
  onStartGame: (neighborhoodId: NeighborhoodId) => void;
  onResetSave: () => SaveProgressData;
  onUnlockAllNeighborhoods?: () => SaveProgressData;
  onExportSaveCode?: () => string;
  onImportSaveCode?: (
    code: string,
  ) => { ok: true; data: SaveProgressData } | { ok: false; error: string };
  onToggleMute?: () => void;
  onToggleBloom?: () => void;
  onToggleArmRangeCircles?: () => boolean;
  initialShowArmRangeCircles?: boolean;
  onToggleBloodAndGore?: () => boolean;
  initialBloodAndGore?: boolean;
  initialGraphicsQuality?: GraphicsQuality;
  initialShowFpsCounter?: boolean;
  onCycleGraphicsQuality?: () => GraphicsQuality;
  onToggleFpsCounter?: () => boolean;
}

type MenuView = 'main' | 'neighborhood' | 'settings';

const MENU_STYLE_ID = 'bts-title-menu-styles';

function formatMoney(amount: number): string {
  const rounded = Math.round(amount);
  const sign = rounded < 0 ? '-' : '';
  return `${sign}$${Math.abs(rounded).toLocaleString('en-US')}`;
}

const MENU_CSS = `
.bts-menu-root {
  position: fixed;
  inset: 0;
  z-index: 40;
  display: flex;
  align-items: center;
  justify-content: flex-start;
  padding: clamp(20px, 4.5vw, 64px);
  pointer-events: auto;
  user-select: none;
  font-family: 'Trebuchet MS', 'Segoe UI', system-ui, -apple-system, sans-serif;
  color: #1b1f2a;
  background: linear-gradient(
    90deg,
    rgba(15, 23, 42, 0.62) 0%,
    rgba(15, 23, 42, 0.34) 38%,
    rgba(15, 23, 42, 0.04) 64%,
    rgba(15, 23, 42, 0) 100%
  );
  opacity: 1;
  transition: opacity 0.24s ease;
}

.bts-menu-root.hidden {
  display: none;
  opacity: 0;
  pointer-events: none;
}

.bts-menu-root * {
  box-sizing: border-box;
}

.bts-menu-panel {
  width: min(440px, 92vw);
  max-height: calc(100vh - 48px);
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 24px 24px 22px;
  border-radius: 24px;
  border: 4px solid #1b1f2a;
  background: linear-gradient(180deg, rgba(255, 251, 235, 0.96) 0%, rgba(254, 243, 199, 0.94) 100%);
  box-shadow:
    9px 9px 0 #1b1f2a,
    0 22px 48px rgba(15, 23, 42, 0.42);
  backdrop-filter: blur(6px);
  overflow-y: auto;
  animation: bts-menu-slide-in 0.28s cubic-bezier(0.2, 1.3, 0.35, 1) forwards;
}

@keyframes bts-menu-slide-in {
  0% {
    opacity: 0;
    transform: translateX(-24px) scale(0.96);
  }
  100% {
    opacity: 1;
    transform: translateX(0) scale(1);
  }
}

/* Title Header & Logo */
.bts-menu-header {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
}

.bts-menu-logo {
  margin: 0;
  font-size: clamp(30px, 4.2vw, 40px);
  font-weight: 900;
  line-height: 0.98;
  letter-spacing: 0.02em;
  text-transform: uppercase;
  color: #facc15;
  -webkit-text-stroke: 2.5px #1b1f2a;
  paint-order: stroke fill;
  text-shadow:
    -2px -2px 0 #1b1f2a,
     2px -2px 0 #1b1f2a,
    -2px  2px 0 #1b1f2a,
     2px  2px 0 #1b1f2a,
     0px  5px 0 #1b1f2a,
     4px  7px 0 rgba(27, 31, 42, 0.38);
}

.bts-menu-tagline {
  margin: 0;
  font-size: 13px;
  font-weight: 800;
  color: #475569;
  letter-spacing: 0.01em;
}

/* Saved Money Badge */
.bts-menu-save-badge {
  display: none;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 14px;
  border-radius: 14px;
  border: 3px solid #1b1f2a;
  background: linear-gradient(135deg, #dcfce7 0%, #86efac 100%);
  color: #052e16;
  font-size: 14px;
  font-weight: 900;
  letter-spacing: 0.02em;
  font-variant-numeric: tabular-nums;
  box-shadow: 4px 4px 0 #1b1f2a;
}

.bts-menu-save-badge.visible {
  display: flex;
}

.bts-menu-save-pill-tag {
  padding: 2px 8px;
  border-radius: 999px;
  border: 2px solid #1b1f2a;
  background: #fef08a;
  color: #1b1f2a;
  font-size: 10.5px;
  font-weight: 900;
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

/* Views */
.bts-menu-view {
  display: none;
  flex-direction: column;
  gap: 11px;
}

.bts-menu-view.active {
  display: flex;
}

.bts-menu-section-title {
  margin: 2px 0 0;
  font-size: 13px;
  font-weight: 900;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: #9a3412;
  display: flex;
  align-items: center;
  gap: 6px;
}

/* Buttons */
.bts-menu-btn {
  width: 100%;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 14px 18px;
  border-radius: 15px;
  border: 3.5px solid #1b1f2a;
  box-shadow: 5px 5px 0 #1b1f2a;
  font-family: inherit;
  font-size: 17px;
  font-weight: 900;
  letter-spacing: 0.03em;
  color: #1b1f2a;
  background: #ffffff;
  transition: transform 0.08s ease, box-shadow 0.08s ease, filter 0.12s ease, background 0.15s ease;
}

.bts-menu-btn:hover:not(:disabled) {
  filter: brightness(1.05);
  transform: translate(-1px, -1px);
  box-shadow: 6px 6px 0 #1b1f2a;
}

.bts-menu-btn:active:not(:disabled) {
  transform: translate(3px, 3px);
  box-shadow: 2px 2px 0 #1b1f2a;
}

.bts-menu-btn:disabled {
  cursor: not-allowed;
  opacity: 0.6;
  filter: grayscale(0.45);
}

.bts-menu-btn-play {
  padding: 16px 20px;
  font-size: 20px;
  background: linear-gradient(180deg, #4ade80 0%, #16a34a 100%);
  color: #ffffff;
  text-shadow: 2px 2px 0 #1b1f2a;
}

.bts-menu-btn-settings {
  background: linear-gradient(180deg, #e0f2fe 0%, #bae6fd 100%);
  color: #0c4a6e;
}

.bts-menu-btn-back {
  padding: 11px 16px;
  font-size: 14.5px;
  background: linear-gradient(180deg, #f1f5f9 0%, #cbd5e1 100%);
  color: #1e293b;
}

.bts-menu-btn-toggle {
  justify-content: space-between;
  padding: 11px 15px;
  font-size: 14px;
  background: linear-gradient(180deg, #ffffff 0%, #f8fafc 100%);
  color: #0f172a;
}

.bts-menu-toggle-pill {
  padding: 2px 9px;
  border-radius: 999px;
  border: 2px solid #1b1f2a;
  background: #fef08a;
  color: #1b1f2a;
  font-size: 11px;
  font-weight: 900;
  text-transform: uppercase;
}

.bts-menu-toggle-pill.off {
  background: #e2e8f0;
  color: #475569;
}

.bts-menu-toggle-pill.gore-on {
  background: #ef4444;
  color: #ffffff;
}

.bts-menu-toggle-pill.quality-low {
  background: #bbf7d0;
  color: #052e16;
}

.bts-menu-toggle-pill.quality-medium {
  background: #fef08a;
  color: #713f12;
}

.bts-menu-toggle-pill.quality-high {
  background: #bae6fd;
  color: #0c4a6e;
}

.bts-menu-settings-hint {
  margin: -3px 2px 2px;
  font-size: 11.5px;
  font-weight: 700;
  color: #475569;
  line-height: 1.3;
}

.bts-menu-btn-unlock {
  padding: 12px 16px;
  font-size: 14.5px;
  background: linear-gradient(180deg, #fef08a 0%, #86efac 100%);
  color: #052e16;
}

.bts-menu-btn-danger {
  padding: 12px 16px;
  font-size: 14.5px;
  background: linear-gradient(180deg, #fecaca 0%, #fca5a5 100%);
  color: #7f1d1d;
}

.bts-menu-btn-danger.confirming {
  background: linear-gradient(135deg, #dc2626 0%, #ef4444 100%);
  color: #ffffff;
  text-shadow: 1.5px 1.5px 0 #1b1f2a;
  animation: bts-menu-danger-pulse 0.6s ease-in-out infinite;
}

@keyframes bts-menu-danger-pulse {
  0%, 100% {
    box-shadow: 5px 5px 0 #1b1f2a, 0 0 12px rgba(239, 68, 68, 0.72);
  }
  50% {
    box-shadow: 5px 5px 0 #1b1f2a, 0 0 22px rgba(239, 68, 68, 0.98);
  }
}

/* Neighbourhood Cards */
.bts-menu-hood-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.bts-menu-hood-card {
  width: 100%;
  cursor: pointer;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 13px 14px;
  border-radius: 15px;
  border: 3px solid #1b1f2a;
  background: linear-gradient(180deg, #ffffff 0%, #f0fdf4 100%);
  color: #1b1f2a;
  text-align: left;
  font-family: inherit;
  box-shadow: 4px 4px 0 #1b1f2a;
  transition: transform 0.08s ease, box-shadow 0.08s ease, background 0.14s ease;
}

.bts-menu-hood-card:hover:not(:disabled) {
  background: linear-gradient(180deg, #dcfce7 0%, #bbf7d0 100%);
  transform: translate(-1px, -1px);
  box-shadow: 5px 5px 0 #1b1f2a;
}

.bts-menu-hood-card:active:not(:disabled) {
  transform: translate(2px, 2px);
  box-shadow: 2px 2px 0 #1b1f2a;
}

.bts-menu-hood-card.locked {
  cursor: not-allowed;
  background: #e2e8f0;
  color: #64748b;
  opacity: 0.78;
  box-shadow: 3px 3px 0 #475569;
  border-color: #475569;
}

.bts-menu-hood-badge {
  width: 44px;
  height: 44px;
  flex-shrink: 0;
  border-radius: 12px;
  border: 2.5px solid #1b1f2a;
  background: #fef9c3;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 24px;
}

.bts-menu-hood-card.locked .bts-menu-hood-badge {
  background: #cbd5e1;
  border-color: #475569;
  filter: grayscale(0.9);
}

.bts-menu-hood-info {
  min-width: 0;
  flex: 1;
}

.bts-menu-hood-name-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.bts-menu-hood-name {
  font-size: 15.5px;
  font-weight: 900;
  color: #1b1f2a;
}

.bts-menu-hood-card.locked .bts-menu-hood-name {
  color: #475569;
}

.bts-menu-hood-status {
  padding: 2px 8px;
  border-radius: 999px;
  border: 2px solid #1b1f2a;
  background: #4ade80;
  color: #052e16;
  font-size: 10px;
  font-weight: 900;
  text-transform: uppercase;
  white-space: nowrap;
}

.bts-menu-hood-card.locked .bts-menu-hood-status {
  background: #94a3b8;
  border-color: #475569;
  color: #f8fafc;
}

.bts-menu-hood-sub {
  margin-top: 3px;
  font-size: 12px;
  font-weight: 700;
  line-height: 1.28;
  color: #475569;
}

.bts-menu-hood-lock-note {
  margin-top: 4px;
  font-size: 11.5px;
  font-weight: 900;
  color: #9a3412;
}

/* Settings Box */
.bts-menu-settings-box {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 13px;
  border-radius: 14px;
  border: 2.5px solid #1b1f2a;
  background: rgba(255, 255, 255, 0.88);
}

.bts-menu-settings-note {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 10px;
  border-radius: 10px;
  border: 2px dashed #94a3b8;
  background: #f8fafc;
  color: #64748b;
  font-size: 12px;
  font-weight: 800;
}

.bts-menu-status-flash {
  display: none;
  padding: 9px 12px;
  border-radius: 11px;
  border: 2.5px solid #166534;
  background: #dcfce7;
  color: #14532d;
  font-size: 13px;
  font-weight: 900;
  text-align: center;
  box-shadow: 3px 3px 0 #1b1f2a;
}

.bts-menu-status-flash.visible {
  display: block;
}

/* Save Data Transfer Section */
.bts-menu-transfer-box {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 11px 12px;
  border-radius: 14px;
  border: 2.5px solid #1b1f2a;
  background: linear-gradient(180deg, rgba(240, 249, 255, 0.96) 0%, rgba(224, 242, 254, 0.92) 100%);
}

.bts-menu-transfer-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 7px;
}

.bts-menu-btn-transfer {
  padding: 9px 10px;
  border-radius: 12px;
  border-width: 2.5px;
  box-shadow: 3px 3px 0 #1b1f2a;
  font-size: 12.5px;
  gap: 5px;
  background: linear-gradient(180deg, #ffffff 0%, #f1f5f9 100%);
  color: #0f172a;
}

.bts-menu-btn-transfer:hover:not(:disabled) {
  box-shadow: 4px 4px 0 #1b1f2a;
}

.bts-menu-btn-transfer:active:not(:disabled) {
  transform: translate(2px, 2px);
  box-shadow: 1.5px 1.5px 0 #1b1f2a;
}

.bts-menu-btn-transfer-copy {
  background: linear-gradient(180deg, #fef9c3 0%, #fde047 100%);
  color: #422006;
}

.bts-menu-btn-transfer-import {
  background: linear-gradient(180deg, #dcfce7 0%, #bbf7d0 100%);
  color: #052e16;
}

.bts-menu-import-panel {
  display: none;
  flex-direction: column;
  gap: 7px;
  padding: 8px;
  border-radius: 11px;
  border: 2px solid #1b1f2a;
  background: rgba(255, 255, 255, 0.92);
}

.bts-menu-import-panel.visible {
  display: flex;
}

.bts-menu-code-input {
  width: 100%;
  padding: 8px 10px;
  border-radius: 9px;
  border: 2.5px solid #1b1f2a;
  background: #ffffff;
  color: #0f172a;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  font-weight: 700;
  outline: none;
  user-select: text;
}

.bts-menu-code-input:focus {
  border-color: #2563eb;
  box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.25);
}

.bts-menu-import-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 7px;
}

.bts-menu-btn-apply {
  background: linear-gradient(180deg, #4ade80 0%, #16a34a 100%);
  color: #ffffff;
  text-shadow: 1px 1px 0 #1b1f2a;
}

.bts-menu-transfer-status {
  display: none;
  padding: 8px 10px;
  border-radius: 10px;
  border: 2px solid #1b1f2a;
  font-size: 12px;
  font-weight: 900;
  line-height: 1.3;
  text-align: center;
  box-shadow: 2.5px 2.5px 0 #1b1f2a;
  word-break: break-word;
}

.bts-menu-transfer-status.visible {
  display: block;
}

.bts-menu-transfer-status.status-success {
  border-color: #166534;
  background: #dcfce7;
  color: #14532d;
}

.bts-menu-transfer-status.status-error {
  border-color: #991b1b;
  background: #fee2e2;
  color: #7f1d1d;
}

.bts-menu-transfer-status.status-info {
  border-color: #1e40af;
  background: #dbeafe;
  color: #1e3a8a;
}

/* Version Badge */
.bts-menu-version-badge {
  position: fixed;
  right: 18px;
  bottom: 16px;
  z-index: 41;
  padding: 4px 11px;
  border-radius: 999px;
  border: 2.5px solid #1b1f2a;
  background: rgba(255, 251, 235, 0.92);
  color: #334155;
  font-size: 12px;
  font-weight: 900;
  letter-spacing: 0.05em;
  box-shadow: 3px 3px 0 #1b1f2a;
  backdrop-filter: blur(4px);
  pointer-events: none;
}

/* Footer Hint */
.bts-menu-footer-hint {
  margin-top: 2px;
  padding-top: 10px;
  border-top: 2px dashed rgba(27, 31, 42, 0.2);
  font-size: 11.5px;
  font-weight: 800;
  color: #475569;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

/* Glowing Yellow Controller / Keyboard Focus Outline */
.bts-menu-gp-focus {
  outline: 4px solid #facc15 !important;
  outline-offset: 2px;
  box-shadow:
    0 0 0 4px #1b1f2a,
    0 0 20px 5px rgba(250, 204, 21, 0.96) !important;
  transform: scale(1.025);
  position: relative;
  z-index: 2;
}
`;

export class TitleMenuOverlay {
  private readonly rootElement: HTMLElement;
  private readonly callbacks: TitleMenuCallbacks;
  private readonly container: HTMLDivElement;

  private saveData: SaveProgressData;
  private hasSave: boolean;
  private visible = true;
  private currentView: MenuView = 'main';
  private resetConfirmPending = false;
  private showDeletedConfirmation = false;
  private muteLabelState = false;
  private bloomLabelState = true;
  private armRangeCirclesState: boolean;
  private bloodAndGoreState: boolean;
  private graphicsQualityState: GraphicsQuality;
  private showFpsCounterState: boolean;

  // Dynamic elements
  private readonly saveBadgeEl: HTMLDivElement;
  private readonly saveBadgeTextEl: HTMLSpanElement;
  private readonly playBtn: HTMLButtonElement;
  private readonly mainViewEl: HTMLDivElement;
  private readonly neighborhoodViewEl: HTMLDivElement;
  private readonly settingsViewEl: HTMLDivElement;

  // Neighbourhood View elements
  private readonly hoodListEl: HTMLDivElement;

  // Settings View elements
  private readonly graphicsQualityPill: HTMLSpanElement;
  private readonly fpsCounterTogglePill: HTMLSpanElement;
  private readonly armRangeTogglePill: HTMLSpanElement;
  private readonly bloodAndGoreTogglePill: HTMLSpanElement;
  private readonly importPanelEl: HTMLDivElement;
  private readonly importInputEl: HTMLInputElement;
  private readonly importFileInputEl: HTMLInputElement;
  private readonly transferStatusEl: HTMLDivElement;
  private readonly unlockAllBtn: HTMLButtonElement;
  private readonly resetSaveBtn: HTMLButtonElement;
  private readonly deletedFlashEl: HTMLDivElement;
  private importPanelOpen = false;

  // Focus navigation state
  private focusIndex = 0;
  private focusedBtn: HTMLButtonElement | null = null;

  private readonly onKeyDown: (e: KeyboardEvent) => void;

  public constructor(
    rootElement: HTMLElement,
    initialSave: SaveProgressData,
    hasSave: boolean,
    callbacks: TitleMenuCallbacks,
  ) {
    this.rootElement = rootElement;
    this.saveData = initialSave;
    this.hasSave = hasSave;
    this.callbacks = callbacks;
    this.armRangeCirclesState = callbacks.initialShowArmRangeCircles ?? true;
    this.bloodAndGoreState = callbacks.initialBloodAndGore ?? true;
    this.graphicsQualityState = callbacks.initialGraphicsQuality ?? 'low';
    this.showFpsCounterState = callbacks.initialShowFpsCounter ?? false;

    this.injectStyles();

    this.container = document.createElement('div');
    this.container.className = 'bts-menu-root';

    const panel = document.createElement('div');
    panel.className = 'bts-menu-panel';

    // Header & Logo
    const header = document.createElement('div');
    header.className = 'bts-menu-header';

    const logo = document.createElement('h1');
    logo.className = 'bts-menu-logo';
    logo.textContent = 'BIN TRUCK SIMULATOR';

    const tagline = document.createElement('p');
    tagline.className = 'bts-menu-tagline';
    tagline.textContent = 'Collect bins. Yeet lawn gnomes. Outrun the council cops.';

    header.append(logo, tagline);

    // Saved Money Badge (shown ONLY when hasSave === true)
    this.saveBadgeEl = document.createElement('div');
    this.saveBadgeEl.className = 'bts-menu-save-badge';
    this.saveBadgeTextEl = document.createElement('span');
    const saveTag = document.createElement('span');
    saveTag.className = 'bts-menu-save-pill-tag';
    saveTag.textContent = 'SAVED';
    this.saveBadgeEl.append(this.saveBadgeTextEl, saveTag);

    // --- View 1: Main Menu ---
    this.mainViewEl = document.createElement('div');
    this.mainViewEl.className = 'bts-menu-view active';

    this.playBtn = document.createElement('button');
    this.playBtn.type = 'button';
    this.playBtn.className = 'bts-menu-btn bts-menu-btn-play';
    this.playBtn.textContent = '▶ Play';
    this.playBtn.addEventListener('click', () => {
      if (!this.hasSave) {
        this.callbacks.onStartGame('sunnyvale');
      } else {
        this.setView('neighborhood');
      }
    });

    const settingsBtn = document.createElement('button');
    settingsBtn.type = 'button';
    settingsBtn.className = 'bts-menu-btn bts-menu-btn-settings';
    settingsBtn.textContent = '⚙ Settings';
    settingsBtn.addEventListener('click', () => {
      this.setView('settings');
    });

    this.mainViewEl.append(this.playBtn, settingsBtn);

    // --- View 2: Choose Neighbourhood ---
    this.neighborhoodViewEl = document.createElement('div');
    this.neighborhoodViewEl.className = 'bts-menu-view';

    const hoodHeading = document.createElement('div');
    hoodHeading.className = 'bts-menu-section-title';
    hoodHeading.textContent = '🗺️ Choose Neighbourhood';

    this.hoodListEl = document.createElement('div');
    this.hoodListEl.className = 'bts-menu-hood-list';

    const hoodBackBtn = document.createElement('button');
    hoodBackBtn.type = 'button';
    hoodBackBtn.className = 'bts-menu-btn bts-menu-btn-back';
    hoodBackBtn.textContent = '← Back';
    hoodBackBtn.addEventListener('click', () => {
      this.setView('main');
    });

    this.neighborhoodViewEl.append(hoodHeading, this.hoodListEl, hoodBackBtn);

    // --- View 3: Settings ---
    this.settingsViewEl = document.createElement('div');
    this.settingsViewEl.className = 'bts-menu-view';

    const settingsHeading = document.createElement('div');
    settingsHeading.className = 'bts-menu-section-title';
    settingsHeading.textContent = '⚙ Settings';

    const settingsBox = document.createElement('div');
    settingsBox.className = 'bts-menu-settings-box';

    const graphicsQualityBtn = document.createElement('button');
    graphicsQualityBtn.type = 'button';
    graphicsQualityBtn.className = 'bts-menu-btn bts-menu-btn-toggle';
    const graphicsQualityLbl = document.createElement('span');
    graphicsQualityLbl.textContent = '🖥 Graphics Quality';
    this.graphicsQualityPill = document.createElement('span');
    this.graphicsQualityPill.className = 'bts-menu-toggle-pill';
    this.updateGraphicsQualityPill();
    graphicsQualityBtn.append(graphicsQualityLbl, this.graphicsQualityPill);
    graphicsQualityBtn.addEventListener('click', () => {
      const next: GraphicsQuality = this.callbacks.onCycleGraphicsQuality
        ? this.callbacks.onCycleGraphicsQuality()
        : this.graphicsQualityState === 'low'
          ? 'high'
          : 'low';
      this.setGraphicsQuality(next);
    });

    const graphicsHintEl = document.createElement('div');
    graphicsHintEl.className = 'bts-menu-settings-hint';
    graphicsHintEl.textContent =
      'Recommended: Low for laptops & integrated GPUs, High for dedicated GPUs';

    const fpsCounterBtn = document.createElement('button');
    fpsCounterBtn.type = 'button';
    fpsCounterBtn.className = 'bts-menu-btn bts-menu-btn-toggle';
    const fpsCounterLbl = document.createElement('span');
    fpsCounterLbl.textContent = '📊 FPS Counter';
    this.fpsCounterTogglePill = document.createElement('span');
    this.fpsCounterTogglePill.className = 'bts-menu-toggle-pill';
    this.updateFpsCounterTogglePill();
    fpsCounterBtn.append(fpsCounterLbl, this.fpsCounterTogglePill);
    fpsCounterBtn.addEventListener('click', () => {
      const next = this.callbacks.onToggleFpsCounter
        ? this.callbacks.onToggleFpsCounter()
        : !this.showFpsCounterState;
      this.setShowFpsCounter(next);
    });

    settingsBox.append(graphicsQualityBtn, graphicsHintEl, fpsCounterBtn);

    if (this.callbacks.onToggleMute) {
      const muteToggleBtn = document.createElement('button');
      muteToggleBtn.type = 'button';
      muteToggleBtn.className = 'bts-menu-btn bts-menu-btn-toggle';
      const lbl = document.createElement('span');
      lbl.textContent = '🔊 Engine & SFX Audio';
      const muteTogglePill = document.createElement('span');
      muteTogglePill.className = 'bts-menu-toggle-pill';
      muteTogglePill.textContent = 'ON';
      muteToggleBtn.append(lbl, muteTogglePill);
      muteToggleBtn.addEventListener('click', () => {
        this.muteLabelState = !this.muteLabelState;
        muteTogglePill.textContent = this.muteLabelState ? 'MUTED' : 'ON';
        this.callbacks.onToggleMute?.();
      });
      settingsBox.appendChild(muteToggleBtn);
    }

    if (this.callbacks.onToggleBloom) {
      const bloomToggleBtn = document.createElement('button');
      bloomToggleBtn.type = 'button';
      bloomToggleBtn.className = 'bts-menu-btn bts-menu-btn-toggle';
      const lbl = document.createElement('span');
      lbl.textContent = '✨ Selective Bloom Glow';
      const bloomTogglePill = document.createElement('span');
      bloomTogglePill.className = 'bts-menu-toggle-pill';
      bloomTogglePill.textContent = 'ON';
      bloomToggleBtn.append(lbl, bloomTogglePill);
      bloomToggleBtn.addEventListener('click', () => {
        this.bloomLabelState = !this.bloomLabelState;
        bloomTogglePill.textContent = this.bloomLabelState ? 'ON' : 'OFF';
        this.callbacks.onToggleBloom?.();
      });
      settingsBox.appendChild(bloomToggleBtn);
    }

    const armRangeToggleBtn = document.createElement('button');
    armRangeToggleBtn.type = 'button';
    armRangeToggleBtn.className = 'bts-menu-btn bts-menu-btn-toggle';
    const armRangeLbl = document.createElement('span');
    armRangeLbl.textContent = '🎯 Arm Range Circles';
    this.armRangeTogglePill = document.createElement('span');
    this.armRangeTogglePill.className = 'bts-menu-toggle-pill';
    this.updateArmRangeTogglePill();
    armRangeToggleBtn.append(armRangeLbl, this.armRangeTogglePill);
    armRangeToggleBtn.addEventListener('click', () => {
      const next = this.callbacks.onToggleArmRangeCircles
        ? this.callbacks.onToggleArmRangeCircles()
        : !this.armRangeCirclesState;
      this.setShowArmRangeCircles(next);
    });
    settingsBox.appendChild(armRangeToggleBtn);

    const bloodAndGoreToggleBtn = document.createElement('button');
    bloodAndGoreToggleBtn.type = 'button';
    bloodAndGoreToggleBtn.className = 'bts-menu-btn bts-menu-btn-toggle';
    const bloodAndGoreLbl = document.createElement('span');
    bloodAndGoreLbl.textContent = '🩸 Blood & Gore';
    this.bloodAndGoreTogglePill = document.createElement('span');
    this.bloodAndGoreTogglePill.className = 'bts-menu-toggle-pill';
    this.updateBloodAndGoreTogglePill();
    bloodAndGoreToggleBtn.append(bloodAndGoreLbl, this.bloodAndGoreTogglePill);
    bloodAndGoreToggleBtn.addEventListener('click', () => {
      const next = this.callbacks.onToggleBloodAndGore
        ? this.callbacks.onToggleBloodAndGore()
        : !this.bloodAndGoreState;
      this.setBloodAndGore(next);
    });
    settingsBox.appendChild(bloodAndGoreToggleBtn);

    const futureRow2 = document.createElement('div');
    futureRow2.className = 'bts-menu-settings-note';
    futureRow2.innerHTML = `<span>🎛️ More settings coming soon!</span><span>v${APP_VERSION}</span>`;

    settingsBox.append(futureRow2);

    // Save Data Transfer Section (Clipboard + File Export/Import)
    const transferBox = document.createElement('div');
    transferBox.className = 'bts-menu-transfer-box';

    const transferHeading = document.createElement('div');
    transferHeading.className = 'bts-menu-section-title';
    transferHeading.textContent = '💾 Save Data Transfer';

    const transferGrid = document.createElement('div');
    transferGrid.className = 'bts-menu-transfer-grid';

    const copyCodeBtn = document.createElement('button');
    copyCodeBtn.type = 'button';
    copyCodeBtn.className = 'bts-menu-btn bts-menu-btn-transfer bts-menu-btn-transfer-copy';
    copyCodeBtn.textContent = '📋 Copy Save Code';
    copyCodeBtn.addEventListener('click', () => {
      void this.handleCopySaveCode();
    });

    const importCodeBtn = document.createElement('button');
    importCodeBtn.type = 'button';
    importCodeBtn.className = 'bts-menu-btn bts-menu-btn-transfer bts-menu-btn-transfer-import';
    importCodeBtn.textContent = '📥 Import Code';
    importCodeBtn.addEventListener('click', () => {
      this.importPanelOpen = !this.importPanelOpen;
      this.importPanelEl.classList.toggle('visible', this.importPanelOpen);
      if (this.importPanelOpen) {
        this.importInputEl.focus();
      }
      this.syncFocus(false);
    });

    const exportFileBtn = document.createElement('button');
    exportFileBtn.type = 'button';
    exportFileBtn.className = 'bts-menu-btn bts-menu-btn-transfer';
    exportFileBtn.textContent = '💾 Export File';
    exportFileBtn.addEventListener('click', () => {
      this.handleExportSaveFile();
    });

    const importFileBtn = document.createElement('button');
    importFileBtn.type = 'button';
    importFileBtn.className = 'bts-menu-btn bts-menu-btn-transfer';
    importFileBtn.textContent = '📂 Import File';
    importFileBtn.addEventListener('click', () => {
      this.importFileInputEl.value = '';
      this.importFileInputEl.click();
    });

    transferGrid.append(copyCodeBtn, importCodeBtn, exportFileBtn, importFileBtn);

    // Inline code-paste panel
    this.importPanelEl = document.createElement('div');
    this.importPanelEl.className = 'bts-menu-import-panel';

    this.importInputEl = document.createElement('input');
    this.importInputEl.type = 'text';
    this.importInputEl.className = 'bts-menu-code-input';
    this.importInputEl.placeholder = 'Paste BTS1-... save code here';
    this.importInputEl.autocomplete = 'off';
    this.importInputEl.spellcheck = false;
    this.importInputEl.addEventListener('keydown', (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        this.applyImportedCode(this.importInputEl.value);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.importInputEl.blur();
      }
    });

    const importActionsRow = document.createElement('div');
    importActionsRow.className = 'bts-menu-import-actions';

    const pasteBtn = document.createElement('button');
    pasteBtn.type = 'button';
    pasteBtn.className = 'bts-menu-btn bts-menu-btn-transfer';
    pasteBtn.textContent = '📋 Paste';
    pasteBtn.addEventListener('click', () => {
      void this.handlePasteFromClipboard();
    });

    const applyBtn = document.createElement('button');
    applyBtn.type = 'button';
    applyBtn.className = 'bts-menu-btn bts-menu-btn-transfer bts-menu-btn-apply';
    applyBtn.textContent = '✓ Apply';
    applyBtn.addEventListener('click', () => {
      this.applyImportedCode(this.importInputEl.value);
    });

    importActionsRow.append(pasteBtn, applyBtn);
    this.importPanelEl.append(this.importInputEl, importActionsRow);

    this.importFileInputEl = document.createElement('input');
    this.importFileInputEl.type = 'file';
    this.importFileInputEl.accept = '.bts,.txt';
    this.importFileInputEl.style.display = 'none';
    this.importFileInputEl.addEventListener('change', () => {
      void this.handleImportFileChange();
    });

    this.transferStatusEl = document.createElement('div');
    this.transferStatusEl.className = 'bts-menu-transfer-status';

    transferBox.append(
      transferHeading,
      transferGrid,
      this.importPanelEl,
      this.transferStatusEl,
      this.importFileInputEl,
    );

    this.unlockAllBtn = document.createElement('button');
    this.unlockAllBtn.type = 'button';
    this.unlockAllBtn.className = 'bts-menu-btn bts-menu-btn-unlock';
    this.unlockAllBtn.textContent = '🔓 Unlock All Neighbourhoods';
    this.unlockAllBtn.addEventListener('click', () => this.handleUnlockAllNeighborhoodsClick());

    this.resetSaveBtn = document.createElement('button');
    this.resetSaveBtn.type = 'button';
    this.resetSaveBtn.className = 'bts-menu-btn bts-menu-btn-danger';
    this.resetSaveBtn.addEventListener('click', () => this.handleResetSaveClick());

    this.deletedFlashEl = document.createElement('div');
    this.deletedFlashEl.className = 'bts-menu-status-flash';
    this.deletedFlashEl.textContent = '✓ Save Deleted!';

    const settingsBackBtn = document.createElement('button');
    settingsBackBtn.type = 'button';
    settingsBackBtn.className = 'bts-menu-btn bts-menu-btn-back';
    settingsBackBtn.textContent = '← Back';
    settingsBackBtn.addEventListener('click', () => {
      this.setView('main');
    });

    this.settingsViewEl.append(
      settingsHeading,
      settingsBox,
      transferBox,
      this.unlockAllBtn,
      this.resetSaveBtn,
      this.deletedFlashEl,
      settingsBackBtn,
    );

    // Footer control legend
    const footerHint = document.createElement('div');
    footerHint.className = 'bts-menu-footer-hint';
    footerHint.innerHTML =
      '<span>⬆️⬇️ / D-Pad: Navigate</span><span>A / Enter: Select • B / Esc: Back</span>';

    panel.append(
      header,
      this.saveBadgeEl,
      this.mainViewEl,
      this.neighborhoodViewEl,
      this.settingsViewEl,
      footerHint,
    );
    const versionBadge = document.createElement('div');
    versionBadge.className = 'bts-menu-version-badge';
    versionBadge.textContent = `v${APP_VERSION}`;

    this.container.append(panel, versionBadge);
    this.rootElement.appendChild(this.container);

    // Keyboard navigation support while visible
    this.onKeyDown = (e: KeyboardEvent) => {
      if (!this.visible) {
        return;
      }
      if (
        document.activeElement instanceof HTMLInputElement ||
        document.activeElement instanceof HTMLTextAreaElement
      ) {
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') {
        e.preventDefault();
        this.handleGamepad(0, 1, false, false);
      } else if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') {
        e.preventDefault();
        this.handleGamepad(0, -1, false, false);
      } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
        e.preventDefault();
        this.handleGamepad(1, 0, false, false);
      } else if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
        e.preventDefault();
        this.handleGamepad(-1, 0, false, false);
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        this.handleGamepad(0, 0, true, false);
      } else if (e.key === 'Escape' || e.key === 'Backspace') {
        e.preventDefault();
        this.handleGamepad(0, 0, false, true);
      }
    };
    window.addEventListener('keydown', this.onKeyDown);

    this.refreshStateUI();
    this.syncFocus(true);
  }

  public isVisible(): boolean {
    return this.visible;
  }

  public setShowArmRangeCircles(val: boolean): void {
    this.armRangeCirclesState = Boolean(val);
    this.updateArmRangeTogglePill();
  }

  public setBloodAndGore(val: boolean): void {
    this.bloodAndGoreState = Boolean(val);
    this.updateBloodAndGoreTogglePill();
  }

  public setGraphicsQuality(q: GraphicsQuality): void {
    this.graphicsQualityState = q;
    this.updateGraphicsQualityPill();
  }

  public setShowFpsCounter(show: boolean): void {
    this.showFpsCounterState = Boolean(show);
    this.updateFpsCounterTogglePill();
  }

  public hide(): void {
    this.visible = false;
    this.container.classList.add('hidden');
    this.clearFocus();
  }

  public show(save: SaveProgressData, hasSave: boolean): void {
    this.saveData = save;
    this.hasSave = hasSave;
    this.visible = true;
    this.resetConfirmPending = false;
    this.showDeletedConfirmation = false;
    this.importPanelOpen = false;
    this.importPanelEl.classList.remove('visible');
    this.clearTransferStatus();
    this.currentView = 'main';
    this.container.classList.remove('hidden');
    this.refreshStateUI();
    this.applyViewClasses();
    this.syncFocus(true);
  }

  public handleGamepad(
    navX: number,
    navY: number,
    confirmPressed: boolean,
    cancelPressed: boolean,
  ): void {
    if (!this.visible) {
      return;
    }

    const buttons = this.getActiveButtons();
    if (buttons.length === 0) {
      this.clearFocus();
      return;
    }

    if (this.focusIndex < 0 || this.focusIndex >= buttons.length) {
      this.focusIndex = 0;
    }

    const step = navY !== 0 ? Math.sign(navY) : navX !== 0 ? Math.sign(navX) : 0;
    if (step !== 0) {
      this.focusIndex = (this.focusIndex + step + buttons.length) % buttons.length;
    }

    this.applyFocus(buttons[this.focusIndex]);

    if (confirmPressed) {
      buttons[this.focusIndex]?.click();
      return;
    }

    if (cancelPressed) {
      if (this.currentView !== 'main') {
        this.setView('main');
      }
    }
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    this.clearFocus();
    this.container.remove();
  }

  // ---- Internal Helpers ----

  private injectStyles(): void {
    if (document.getElementById(MENU_STYLE_ID)) {
      return;
    }
    const style = document.createElement('style');
    style.id = MENU_STYLE_ID;
    style.textContent = MENU_CSS;
    document.head.appendChild(style);
  }

  private setView(view: MenuView): void {
    this.currentView = view;
    this.resetConfirmPending = false;
    if (view !== 'settings') {
      this.showDeletedConfirmation = false;
      this.importPanelOpen = false;
      this.importPanelEl.classList.remove('visible');
      this.clearTransferStatus();
    }
    this.refreshStateUI();
    this.applyViewClasses();
    this.syncFocus(true);
  }

  private updateGraphicsQualityPill(): void {
    const label =
      this.graphicsQualityState === 'high' ? 'HIGH (Visuals)' : 'LOW (Max FPS)';
    this.graphicsQualityPill.textContent = label;
    this.graphicsQualityPill.classList.toggle('quality-low', this.graphicsQualityState === 'low');
    this.graphicsQualityPill.classList.toggle(
      'quality-high',
      this.graphicsQualityState === 'high',
    );
  }

  private updateFpsCounterTogglePill(): void {
    this.fpsCounterTogglePill.textContent = this.showFpsCounterState ? 'ON' : 'OFF';
    this.fpsCounterTogglePill.classList.toggle('off', !this.showFpsCounterState);
  }

  private updateArmRangeTogglePill(): void {
    this.armRangeTogglePill.textContent = this.armRangeCirclesState ? 'ON' : 'OFF';
    this.armRangeTogglePill.classList.toggle('off', !this.armRangeCirclesState);
  }

  private updateBloodAndGoreTogglePill(): void {
    this.bloodAndGoreTogglePill.textContent = this.bloodAndGoreState ? 'ON' : 'OFF';
    this.bloodAndGoreTogglePill.classList.toggle('off', !this.bloodAndGoreState);
    this.bloodAndGoreTogglePill.classList.toggle('gore-on', this.bloodAndGoreState);
  }

  private applyViewClasses(): void {
    this.mainViewEl.classList.toggle('active', this.currentView === 'main');
    this.neighborhoodViewEl.classList.toggle('active', this.currentView === 'neighborhood');
    this.settingsViewEl.classList.toggle('active', this.currentView === 'settings');
  }

  private refreshSaveDisplay(): void {
    this.refreshStateUI();
  }

  private refreshStateUI(): void {
    // 1. Saved Money Badge (strictly visible ONLY when hasSave === true)
    this.saveBadgeEl.classList.toggle('visible', this.hasSave);
    if (this.hasSave) {
      this.saveBadgeTextEl.textContent = `💰 Banked: ${formatMoney(this.saveData.bankCash)} • Shift #${this.saveData.shiftNumber}`;
    }

    // 1b. Main Play button reflects whether a save exists
    this.playBtn.textContent = this.hasSave ? '▶ Continue' : '▶ Play';

    // 2. Neighbourhood Cards
    this.renderNeighborhoodCards();

    // 2b. Unlock All Neighbourhoods sandbox button
    const allUnlocked = NEIGHBORHOOD_CATALOG.every((def) =>
      this.saveData.unlockedNeighborhoods?.includes(def.id),
    );
    if (allUnlocked) {
      this.unlockAllBtn.disabled = true;
      this.unlockAllBtn.textContent = '✓ All 4 Neighbourhoods Unlocked';
    } else {
      this.unlockAllBtn.disabled = false;
      this.unlockAllBtn.textContent = '🔓 Unlock All Neighbourhoods';
    }

    // 3. Reset Save button & confirmation state
    if (!this.hasSave) {
      this.resetSaveBtn.disabled = true;
      this.resetSaveBtn.classList.remove('confirming');
      this.resetSaveBtn.textContent = '🗑 Reset Save (No Save Found)';
    } else if (this.resetConfirmPending) {
      this.resetSaveBtn.disabled = false;
      this.resetSaveBtn.classList.add('confirming');
      this.resetSaveBtn.textContent = '⚠️ Are you sure? Click again to DELETE save';
    } else {
      this.resetSaveBtn.disabled = false;
      this.resetSaveBtn.classList.remove('confirming');
      this.resetSaveBtn.textContent = '🗑 Reset Save';
    }

    this.deletedFlashEl.classList.toggle('visible', this.showDeletedConfirmation);
  }

  private renderNeighborhoodCards(): void {
    this.hoodListEl.replaceChildren();
    const unlocked = new Set<NeighborhoodId>(
      this.saveData.unlockedNeighborhoods && this.saveData.unlockedNeighborhoods.length > 0
        ? this.saveData.unlockedNeighborhoods
        : ['sunnyvale'],
    );

    for (const def of NEIGHBORHOOD_CATALOG) {
      const isUnlocked = unlocked.has(def.id);
      const cardBtn = document.createElement('button');
      cardBtn.type = 'button';
      cardBtn.className = isUnlocked ? 'bts-menu-hood-card' : 'bts-menu-hood-card locked';
      cardBtn.disabled = !isUnlocked;

      if (isUnlocked) {
        cardBtn.addEventListener('click', () => {
          this.callbacks.onStartGame(def.id);
        });
      }

      const badge = document.createElement('div');
      badge.className = 'bts-menu-hood-badge';
      badge.textContent = isUnlocked ? def.badge : '🔒';

      const info = document.createElement('div');
      info.className = 'bts-menu-hood-info';

      const nameRow = document.createElement('div');
      nameRow.className = 'bts-menu-hood-name-row';

      const nameEl = document.createElement('span');
      nameEl.className = 'bts-menu-hood-name';
      nameEl.textContent = def.name;

      const statusEl = document.createElement('span');
      statusEl.className = 'bts-menu-hood-status';
      statusEl.textContent = isUnlocked ? '▶ Start Shift' : 'Locked';

      nameRow.append(nameEl, statusEl);

      const subEl = document.createElement('div');
      subEl.className = 'bts-menu-hood-sub';
      subEl.textContent = def.subtitle;

      info.append(nameRow, subEl);

      if (!isUnlocked) {
        const lockNote = document.createElement('div');
        lockNote.className = 'bts-menu-hood-lock-note';
        lockNote.textContent =
          def.id === 'area51'
            ? 'Clear all bins in Mt. Snowy Alpine Resort to unlock'
            : def.id === 'alpine'
              ? 'Clear 100% of Bayside Heights bins to unlock'
              : 'Clear 100% of Sunnyvale bins to unlock';
        info.appendChild(lockNote);
      }

      cardBtn.append(badge, info);
      this.hoodListEl.appendChild(cardBtn);
    }
  }

  private handleUnlockAllNeighborhoodsClick(): void {
    const updated = this.callbacks.onUnlockAllNeighborhoods
      ? this.callbacks.onUnlockAllNeighborhoods()
      : (() => {
          unlockAllNeighborhoods(this.saveData);
          return this.saveData;
        })();
    this.saveData = updated;
    this.hasSave = true;
    this.resetConfirmPending = false;
    this.showDeletedConfirmation = false;
    this.refreshStateUI();
    this.setTransferStatus(
      'success',
      '✓ All 4 neighbourhoods unlocked! Select Sector 51 Secret Base from Play!',
    );
    this.syncFocus(false);
  }

  private handleResetSaveClick(): void {
    if (!this.hasSave) {
      return;
    }

    if (!this.resetConfirmPending) {
      this.resetConfirmPending = true;
      this.showDeletedConfirmation = false;
      this.refreshStateUI();
      this.syncFocus(false);
      return;
    }

    // Confirmed 2nd click -> delete save
    const freshSave = this.callbacks.onResetSave();
    this.saveData = freshSave;
    this.hasSave = false;
    this.resetConfirmPending = false;
    this.showDeletedConfirmation = true;
    this.refreshStateUI();
    this.syncFocus(false);
  }

  private setTransferStatus(kind: 'success' | 'error' | 'info', message: string): void {
    this.transferStatusEl.textContent = message;
    this.transferStatusEl.className = `bts-menu-transfer-status visible status-${kind}`;
  }

  private clearTransferStatus(): void {
    this.transferStatusEl.textContent = '';
    this.transferStatusEl.className = 'bts-menu-transfer-status';
  }

  private getCurrentExportCode(): string {
    return this.callbacks.onExportSaveCode
      ? this.callbacks.onExportSaveCode()
      : exportSaveCode(this.saveData);
  }

  private async copyTextToClipboard(text: string): Promise<boolean> {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // Fall through to legacy textarea execCommand fallback
      }
    }

    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.left = '-9999px';
      textarea.style.top = '0';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      const copied =
        typeof document.execCommand === 'function' && document.execCommand('copy');
      textarea.remove();
      return Boolean(copied);
    } catch {
      return false;
    }
  }

  private async handleCopySaveCode(): Promise<void> {
    const code = this.getCurrentExportCode();
    const copied = await this.copyTextToClipboard(code);
    if (copied) {
      this.setTransferStatus('success', '✓ Save code copied to clipboard!');
      return;
    }
    // Clipboard not permitted -> reveal code in input so user can always select & copy manually
    this.importPanelOpen = true;
    this.importPanelEl.classList.add('visible');
    this.importInputEl.value = code;
    this.importInputEl.focus();
    this.importInputEl.select();
    this.setTransferStatus(
      'info',
      'Clipboard blocked — your save code is selected above. Press Ctrl+C to copy!',
    );
    this.syncFocus(false);
  }

  private async handlePasteFromClipboard(): Promise<void> {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
      try {
        const text = await navigator.clipboard.readText();
        if (text && text.trim().length > 0) {
          this.importInputEl.value = text.trim();
          this.importInputEl.focus();
          this.setTransferStatus('info', 'Pasted from clipboard — click ✓ Apply to load!');
          return;
        }
        this.importInputEl.focus();
        this.setTransferStatus('info', 'Clipboard is empty — paste your BTS1-... code with Ctrl+V.');
        return;
      } catch {
        // Browser blocked automatic clipboard read
      }
    }
    this.importInputEl.focus();
    this.setTransferStatus(
      'info',
      'Browser blocked auto-paste — click the box and press Ctrl+V (or Cmd+V)!',
    );
  }

  private handleExportSaveFile(): void {
    const code = this.getCurrentExportCode();
    const blob = new Blob([code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'bin-truck-simulator-save.bts';
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    this.setTransferStatus('success', '✓ Downloaded bin-truck-simulator-save.bts!');
  }

  private async handleImportFileChange(): Promise<void> {
    const file = this.importFileInputEl.files?.[0];
    if (!file) {
      return;
    }
    try {
      let text: string;
      if (typeof file.text === 'function') {
        text = await file.text();
      } else {
        text = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
          reader.onerror = () => reject(new Error('Could not read save file.'));
          reader.readAsText(file);
        });
      }
      this.applyImportedCode(text);
    } catch {
      this.setTransferStatus('error', '✗ Could not read the selected save file.');
    } finally {
      this.importFileInputEl.value = '';
    }
  }

  private applyImportedCode(rawCode: string): void {
    const result = this.callbacks.onImportSaveCode
      ? this.callbacks.onImportSaveCode(rawCode)
      : importSaveCode(rawCode);

    if (result.ok) {
      this.saveData = result.data;
      this.hasSave = true;
      this.resetConfirmPending = false;
      this.showDeletedConfirmation = false;
      this.importInputEl.value = '';
      this.refreshSaveDisplay();
      const townCount = Math.max(1, result.data.unlockedNeighborhoods?.length ?? 1);
      const townWord = townCount === 1 ? 'town' : 'towns';
      this.setTransferStatus(
        'success',
        `✓ Save loaded! (${formatMoney(result.data.bankCash)} • Shift #${result.data.shiftNumber} • ${townCount} ${townWord})`,
      );
      this.syncFocus(false);
    } else {
      this.setTransferStatus('error', `✗ ${result.error}`);
    }
  }

  private getActiveButtons(): HTMLButtonElement[] {
    let viewEl: HTMLDivElement;
    if (this.currentView === 'neighborhood') {
      viewEl = this.neighborhoodViewEl;
    } else if (this.currentView === 'settings') {
      viewEl = this.settingsViewEl;
    } else {
      viewEl = this.mainViewEl;
    }

    return Array.from(viewEl.querySelectorAll<HTMLButtonElement>('button')).filter((btn) => {
      if (btn.disabled || btn.style.display === 'none') {
        return false;
      }
      if (!this.importPanelOpen && this.importPanelEl.contains(btn)) {
        return false;
      }
      return true;
    });
  }

  private syncFocus(resetToFirst: boolean): void {
    if (!this.visible) {
      this.clearFocus();
      return;
    }
    const buttons = this.getActiveButtons();
    if (buttons.length === 0) {
      this.clearFocus();
      return;
    }
    if (resetToFirst) {
      this.focusIndex = 0;
    } else {
      this.focusIndex = Math.max(0, Math.min(this.focusIndex, buttons.length - 1));
    }
    this.applyFocus(buttons[this.focusIndex]);
  }

  private applyFocus(btn: HTMLButtonElement | undefined): void {
    if (this.focusedBtn && this.focusedBtn !== btn) {
      this.focusedBtn.classList.remove('bts-menu-gp-focus');
    }
    this.focusedBtn = btn ?? null;
    if (this.focusedBtn) {
      this.focusedBtn.classList.add('bts-menu-gp-focus');
      if (typeof this.focusedBtn.scrollIntoView === 'function') {
        this.focusedBtn.scrollIntoView({ block: 'nearest' });
      }
    }
  }

  private clearFocus(): void {
    if (this.focusedBtn) {
      this.focusedBtn.classList.remove('bts-menu-gp-focus');
      this.focusedBtn = null;
    }
    this.focusIndex = 0;
  }
}
